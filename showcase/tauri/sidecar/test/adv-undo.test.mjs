// P3: undo journal — snapshot before edit, restore, list, prune. Real fs in a temp dir.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { UndoJournal } from '../adv-undo.mjs';

const root = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'adv-undo-'));
const journalDir = nodePath.join(root, 'journal');
const work = nodePath.join(root, 'work');
fs.mkdirSync(work, { recursive: true });
const file = (name) => nodePath.join(work, name);
const read = (p) => fs.readFileSync(p, 'utf8');

try {
  const journal = new UndoJournal(journalDir);
  assert.equal(journal.size, 0);
  assert.deepEqual(journal.list(), []);
  assert.equal(journal.undoLast(), null, 'nothing to undo yet');
  assert.equal(journal.latestFor(file('a.txt')), null);

  // Snapshot → edit → restore brings the original bytes back.
  fs.writeFileSync(file('a.txt'), 'original\n');
  const snap = journal.snapshot(file('a.txt'), { label: 'before edit' });
  assert.equal(snap.existed, true);
  assert.equal(snap.size, 9);
  assert.match(snap.hash, /^[0-9a-f]{64}$/);
  assert.equal(snap.label, 'before edit');
  assert.equal(snap.restoredAt, null);
  assert.ok(fs.existsSync(snap.snapshotPath), 'snapshot bytes are on disk');
  fs.writeFileSync(file('a.txt'), 'edited badly\n');
  const restored = journal.restore(snap.id);
  assert.equal(read(file('a.txt')), 'original\n');
  assert.ok(restored.restoredAt, 'restore is marked');
  assert.equal(journal.list()[0].restoredAt, restored.restoredAt, 'mark persists in the journal');

  // Binary content round-trips byte for byte.
  const bin = Buffer.from([0, 1, 2, 250, 251, 252, 10, 13]);
  fs.writeFileSync(file('b.bin'), bin);
  const binSnap = journal.snapshot(file('b.bin'));
  fs.writeFileSync(file('b.bin'), 'clobbered');
  journal.restore(binSnap.id);
  assert.deepEqual(fs.readFileSync(file('b.bin')), bin);

  // A file that did not exist: restore removes whatever the edit created.
  const ghost = journal.snapshot(file('new.txt'));
  assert.equal(ghost.existed, false);
  assert.equal(ghost.snapshotPath, null);
  assert.equal(ghost.hash, null);
  fs.writeFileSync(file('new.txt'), 'created by the edit');
  journal.restore(ghost.id);
  assert.ok(!fs.existsSync(file('new.txt')), 'created file removed on restore');
  journal.restore(ghost.id); // restoring again is a no-op, not an error
  assert.ok(!fs.existsSync(file('new.txt')));

  // Restore recreates parent folders that were deleted meanwhile.
  fs.mkdirSync(file('deep/nested'), { recursive: true });
  fs.writeFileSync(file('deep/nested/c.txt'), 'deep');
  const deepSnap = journal.snapshot(file('deep/nested/c.txt'));
  fs.rmSync(file('deep'), { recursive: true, force: true });
  journal.restore(deepSnap.id);
  assert.equal(read(file('deep/nested/c.txt')), 'deep');

  // list() is newest first; latestFor / undoLast pick the right entry.
  fs.writeFileSync(file('a.txt'), 'v2');
  const snap2 = journal.snapshot(file('a.txt'));
  fs.writeFileSync(file('a.txt'), 'v3');
  assert.equal(journal.list()[0].id, snap2.id);
  assert.equal(journal.latestFor(file('a.txt')).id, snap2.id);
  journal.undoLast(file('a.txt'));
  assert.equal(read(file('a.txt')), 'v2');
  fs.writeFileSync(file('a.txt'), 'v4');
  journal.undoLast(); // newest overall is still snap2
  assert.equal(read(file('a.txt')), 'v2');

  // The journal survives a restart (index.json), and ids stay unique across instances.
  const reopened = new UndoJournal(journalDir);
  assert.equal(reopened.size, journal.size);
  assert.equal(reopened.latestFor(file('a.txt')).id, snap2.id);
  const snap3 = reopened.snapshot(file('a.txt'));
  assert.ok(!journal.list().some((e) => e.id === snap3.id), 'new id does not collide');

  // Unknown / malformed ids throw; a tampered snapshot is refused, not restored.
  assert.throws(() => journal.restore('nope-not-real'), /unknown snapshot id/);
  assert.throws(() => journal.restore('../../etc/passwd'), /unknown snapshot id/);
  fs.writeFileSync(file('d.txt'), 'good');
  const dSnap = journal.snapshot(file('d.txt'));
  fs.writeFileSync(dSnap.snapshotPath, 'tampered!');
  fs.writeFileSync(file('d.txt'), 'current');
  assert.throws(() => journal.restore(dSnap.id), /corrupt/);
  assert.equal(read(file('d.txt')), 'current', 'tampered snapshot never lands');

  // prune by count keeps the newest and deletes the dropped snapshot files.
  const capped = new UndoJournal(nodePath.join(root, 'capped'), { maxEntries: 3 });
  const ids = [];
  for (let i = 0; i < 5; i++) {
    fs.writeFileSync(file('e.txt'), `v${i}`);
    ids.push(capped.snapshot(file('e.txt')).id);
  }
  const removed = capped.prune();
  assert.equal(removed.length, 2);
  assert.deepEqual(removed.map((e) => e.id).sort(), [ids[0], ids[1]].sort());
  assert.deepEqual(
    capped.list().map((e) => e.id),
    [ids[4], ids[3], ids[2]],
  );
  for (const e of removed) assert.ok(!fs.existsSync(e.snapshotPath), 'pruned snapshot file deleted');
  assert.equal(capped.prune().length, 0, 'pruning again removes nothing');

  // prune by age, with an injected clock.
  let clock = new Date('2026-12-17T10:00:00Z');
  const aged = new UndoJournal(nodePath.join(root, 'aged'), { now: () => clock });
  fs.writeFileSync(file('f.txt'), 'old');
  const oldSnap = aged.snapshot(file('f.txt'));
  clock = new Date('2026-12-17T12:00:00Z');
  fs.writeFileSync(file('f.txt'), 'new');
  const newSnap = aged.snapshot(file('f.txt'));
  const agedRemoved = aged.prune({ maxEntries: null, maxAgeMs: 60 * 60 * 1000 });
  assert.deepEqual(
    agedRemoved.map((e) => e.id),
    [oldSnap.id],
  );
  assert.deepEqual(
    aged.list().map((e) => e.id),
    [newSnap.id],
  );

  // A corrupt index starts fresh instead of crashing.
  const corruptDir = nodePath.join(root, 'corrupt');
  fs.mkdirSync(corruptDir, { recursive: true });
  fs.writeFileSync(nodePath.join(corruptDir, 'index.json'), '{not json');
  assert.equal(new UndoJournal(corruptDir).size, 0);

  assert.throws(() => new UndoJournal(), TypeError);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('adv-undo tests: passed');
