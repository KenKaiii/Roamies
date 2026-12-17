// P3: undo journal. Before the agent edits a file, snapshot() copies its current bytes into the
// journal directory; restore(id) puts them back (or removes a file that did not exist before).
// Plain fs, synchronous, one index.json — small enough to inspect by hand, no database.
import crypto from 'node:crypto';
import fs from 'node:fs';
import nodePath from 'node:path';

const ID_OK = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export class UndoJournal {
  /**
   * dir: journal folder (created if missing). maxEntries caps how many snapshots prune() keeps.
   * now: clock injection for tests.
   */
  constructor(dir, { maxEntries = 50, now = () => new Date() } = {}) {
    if (!dir) throw new TypeError('UndoJournal needs a directory');
    this.dir = nodePath.resolve(dir);
    this.maxEntries = maxEntries;
    this.now = now;
    this._counter = 0;
    fs.mkdirSync(this.dir, { recursive: true });
    this._indexFile = nodePath.join(this.dir, 'index.json');
    this._entries = this._load();
  }

  _load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this._indexFile, 'utf8'));
      return Array.isArray(parsed) ? parsed.filter((e) => e && ID_OK.test(e.id ?? '')) : [];
    } catch {
      return []; // missing or corrupt index: start fresh rather than crash the agent
    }
  }

  _save() {
    const tmp = `${this._indexFile}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this._entries, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, this._indexFile);
  }

  _newId() {
    const stamp = this.now()
      .toISOString()
      .replace(/[^0-9]/g, '')
      .slice(0, 14);
    return `${stamp}-${String(++this._counter).padStart(4, '0')}-${crypto.randomBytes(4).toString('hex')}`;
  }

  _snapshotPath(id) {
    if (!ID_OK.test(id)) throw new TypeError(`bad snapshot id: ${id}`);
    return nodePath.join(this.dir, `${id}.snap`);
  }

  /**
   * Snapshot a file before editing it. A missing file is recorded as existed:false, so restore()
   * deletes whatever the edit created. Returns the journal entry.
   */
  snapshot(file, { label = '' } = {}) {
    const originalPath = nodePath.resolve(String(file));
    const id = this._newId();
    let existed = true;
    let data = null;
    try {
      data = fs.readFileSync(originalPath);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      existed = false;
    }
    if (existed) fs.writeFileSync(this._snapshotPath(id), data);
    const entry = {
      id,
      originalPath,
      snapshotPath: existed ? this._snapshotPath(id) : null,
      existed,
      size: existed ? data.length : 0,
      hash: existed ? sha256(data) : null,
      label: String(label ?? ''),
      createdAt: this.now().toISOString(),
      restoredAt: null,
    };
    this._entries.push(entry);
    this._save();
    return { ...entry };
  }

  /** All entries, newest first. */
  list() {
    return [...this._entries].reverse().map((e) => ({ ...e }));
  }

  get size() {
    return this._entries.length;
  }

  /** Newest entry for one file, or null. */
  latestFor(file) {
    const target = nodePath.resolve(String(file));
    const found = [...this._entries].reverse().find((e) => e.originalPath === target);
    return found ? { ...found } : null;
  }

  /**
   * Put a snapshot back: original bytes return (parent folders are recreated), or the file is
   * removed when it did not exist at snapshot time. The entry stays, marked restoredAt.
   * Throws on an unknown id or a snapshot file that has gone missing / been tampered with.
   */
  restore(id) {
    const entry = this._entries.find((e) => e.id === id);
    if (!entry) throw new Error(`unknown snapshot id: ${id}`);
    if (entry.existed) {
      const data = fs.readFileSync(this._snapshotPath(id)); // throws if the .snap file is gone
      if (entry.hash && sha256(data) !== entry.hash) throw new Error(`snapshot ${id} is corrupt (hash mismatch)`);
      fs.mkdirSync(nodePath.dirname(entry.originalPath), { recursive: true });
      fs.writeFileSync(entry.originalPath, data);
    } else {
      fs.rmSync(entry.originalPath, { force: true });
    }
    entry.restoredAt = this.now().toISOString();
    this._save();
    return { ...entry };
  }

  /** Restore the newest snapshot overall, or the newest for one file. Null when there is none. */
  undoLast(file = null) {
    const entry = file ? this.latestFor(file) : (this.list()[0] ?? null);
    return entry ? this.restore(entry.id) : null;
  }

  /**
   * Drop old snapshots: keep at most maxEntries newest and/or drop entries older than maxAgeMs.
   * Returns the removed entries. Snapshot files are deleted with their entries.
   */
  prune({ maxEntries = this.maxEntries, maxAgeMs = null } = {}) {
    const cutoff = maxAgeMs == null ? null : this.now().getTime() - maxAgeMs;
    const kept = [];
    const removed = [];
    // Walk newest-first so the cap keeps the newest.
    let keptCount = 0;
    for (const entry of [...this._entries].reverse()) {
      const tooOld = cutoff != null && Date.parse(entry.createdAt) < cutoff;
      const overCap = maxEntries != null && keptCount >= maxEntries;
      if (tooOld || overCap) removed.push(entry);
      else {
        kept.push(entry);
        keptCount++;
      }
    }
    this._entries = kept.reverse();
    for (const entry of removed) {
      if (entry.existed) fs.rmSync(this._snapshotPath(entry.id), { force: true });
    }
    if (removed.length) this._save();
    return removed.map((e) => ({ ...e }));
  }
}
