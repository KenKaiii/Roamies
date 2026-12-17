// SPDX-License-Identifier: AGPL-3.0-only
// Roamies Advanced (P7): multi-agent task board.
// One state machine for every agent's work —
//   queued -> running -> waiting-approval -> running -> done
// with failed/cancelled reachable from any live state — plus scoped
// permissions per agent ({ canClick, canEdit, canNetwork }, all defaulting
// to false), progress, a steer-message queue the user can talk into, and
// JSON serialize/deserialize so a board survives a restart intact.
import { randomBytes } from 'node:crypto';

export const TASK_STATES = Object.freeze(['queued', 'running', 'waiting-approval', 'done', 'failed', 'cancelled']);

/** Legal transitions. Terminal states map to an empty list. */
export const TRANSITIONS = Object.freeze({
  queued: Object.freeze(['running', 'cancelled', 'failed']),
  running: Object.freeze(['waiting-approval', 'done', 'failed', 'cancelled']),
  'waiting-approval': Object.freeze(['running', 'failed', 'cancelled']),
  done: Object.freeze([]),
  failed: Object.freeze([]),
  cancelled: Object.freeze([]),
});

export const TERMINAL_STATES = Object.freeze(['done', 'failed', 'cancelled']);
const isTerminal = (state) => TERMINAL_STATES.includes(state);

/** The three scoped permissions an agent/task can be granted. */
export const SCOPE_KEYS = Object.freeze(['canClick', 'canEdit', 'canNetwork']);
const ACTION_TO_SCOPE = Object.freeze({
  click: 'canClick',
  canclick: 'canClick',
  edit: 'canEdit',
  canedit: 'canEdit',
  network: 'canNetwork',
  cannetwork: 'canNetwork',
});

const clone = (v) => structuredClone(v);

function normaliseScope(scope, base = {}) {
  const out = { canClick: false, canEdit: false, canNetwork: false, ...base };
  if (scope === undefined || scope === null) return out;
  if (typeof scope !== 'object' || Array.isArray(scope)) throw new TypeError('scope must be an object');
  for (const [key, value] of Object.entries(scope)) {
    if (!SCOPE_KEYS.includes(key)) throw new TypeError(`unknown scope key: ${key} (expected ${SCOPE_KEYS.join(', ')})`);
    if (typeof value !== 'boolean') throw new TypeError(`scope.${key} must be a boolean`);
    out[key] = value;
  }
  return out;
}

function scopeKeyFor(action) {
  const key =
    ACTION_TO_SCOPE[
      String(action ?? '')
        .trim()
        .toLowerCase()
    ];
  if (!key) throw new TypeError(`unknown scoped action: ${action} (expected click, edit or network)`);
  return key;
}

export class TaskBoard {
  #tasks = new Map();
  #agents = new Map(); // agentId -> default scope for its new tasks
  #now;
  #idGen;

  constructor({ now, idGen } = {}) {
    this.#now = typeof now === 'function' ? now : () => Date.now();
    this.#idGen = typeof idGen === 'function' ? idGen : () => `task_${randomBytes(6).toString('hex')}`;
  }

  get size() {
    return this.#tasks.size;
  }

  // ---------- agents & scope ----------

  /** Registers an agent's default scope; new tasks for it inherit this. */
  registerAgent(agentId, scope = {}) {
    if (typeof agentId !== 'string' || !agentId.trim()) throw new TypeError('agentId must be a non-empty string');
    const normalised = normaliseScope(scope);
    this.#agents.set(agentId.trim(), normalised);
    return { ...normalised };
  }

  /** The registered default scope for an agent (all-false when unknown). */
  scopeForAgent(agentId) {
    return { ...(this.#agents.get(agentId) ?? normaliseScope()) };
  }

  /** True when the agent's registered scope allows the action. */
  checkAgentScope(agentId, action) {
    return this.scopeForAgent(agentId)[scopeKeyFor(action)] === true;
  }

  // ---------- tasks ----------

  /**
   * Adds a task in `queued`. Accepts { title, agentId?, scope?, id? } or
   * (title, options). Scope defaults to the agent's registered scope.
   */
  addTask(input, maybeOptions = {}) {
    const opts = typeof input === 'string' ? { ...maybeOptions, title: input } : input;
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      throw new TypeError('addTask expects a title string or a task object');
    }
    if (typeof opts.title !== 'string' || !opts.title.trim()) throw new TypeError('task title must be a non-empty string');
    const agentId = opts.agentId ?? opts.agent ?? 'main';
    if (typeof agentId !== 'string' || !agentId.trim()) throw new TypeError('agentId must be a non-empty string');
    const id = opts.id ?? this.#idGen();
    if (typeof id !== 'string' || !id) throw new TypeError('task id must be a non-empty string');
    if (this.#tasks.has(id)) throw new Error(`duplicate task id: ${id}`);
    const at = this.#now();
    const task = {
      id,
      title: opts.title.trim(),
      agentId: agentId.trim(),
      state: 'queued',
      progress: 0,
      scope: normaliseScope(opts.scope ?? opts.permissions, this.scopeForAgent(agentId.trim())),
      steerQueue: [],
      result: null,
      error: null,
      createdAt: at,
      updatedAt: at,
      history: [{ from: null, to: 'queued', at }],
    };
    this.#tasks.set(id, task);
    return clone(task);
  }

  /** Alias for addTask. */
  add(input, options) {
    return this.addTask(input, options);
  }

  #mustGet(id) {
    const task = this.#tasks.get(id);
    if (!task) throw new Error(`unknown task: ${id}`);
    return task;
  }

  get(id) {
    const task = this.#tasks.get(id);
    return task ? clone(task) : null;
  }

  has(id) {
    return this.#tasks.has(id);
  }

  /** All tasks (insertion order), optionally filtered by { state, agentId }. */
  list({ state, agentId } = {}) {
    let out = [...this.#tasks.values()];
    if (state !== undefined) {
      if (!TASK_STATES.includes(state)) throw new TypeError(`unknown task state: ${state}`);
      out = out.filter((t) => t.state === state);
    }
    if (agentId !== undefined) out = out.filter((t) => t.agentId === agentId);
    return clone(out);
  }

  // ---------- state machine ----------

  /**
   * Moves a task to `to`. Throws on an unknown task/state and on any
   * transition the machine does not allow (including leaving a terminal
   * state or staying in place). { result } / { error } are recorded.
   */
  transition(id, to, { result, error } = {}) {
    const task = this.#mustGet(id);
    if (!TASK_STATES.includes(to)) throw new TypeError(`unknown task state: ${to}`);
    const allowed = TRANSITIONS[task.state];
    if (!allowed.includes(to)) {
      throw new Error(
        `invalid task transition: ${task.state} -> ${to}` + (allowed.length ? ` (allowed: ${allowed.join(', ')})` : ' (terminal state)'),
      );
    }
    const at = this.#now();
    task.history.push({ from: task.state, to, at });
    task.state = to;
    task.updatedAt = at;
    if (result !== undefined) task.result = result;
    if (error !== undefined) task.error = error instanceof Error ? error.message : String(error);
    if (to === 'done') task.progress = 100;
    return clone(task);
  }

  start(id) {
    return this.transition(id, 'running');
  }
  requestApproval(id) {
    return this.transition(id, 'waiting-approval');
  }
  /** Approval granted: waiting-approval -> running again. */
  approve(id) {
    return this.transition(id, 'running');
  }
  complete(id, result) {
    return this.transition(id, 'done', { result });
  }
  fail(id, error) {
    return this.transition(id, 'failed', { error: error ?? 'failed' });
  }
  cancel(id) {
    return this.transition(id, 'cancelled');
  }

  // ---------- progress & steering ----------

  /** Sets 0-100 progress. Only live, started tasks report progress. */
  updateProgress(id, progress) {
    const task = this.#mustGet(id);
    if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 100) {
      throw new RangeError('progress must be a number between 0 and 100');
    }
    if (task.state !== 'running' && task.state !== 'waiting-approval') {
      throw new Error(`cannot update progress while task is ${task.state}`);
    }
    task.progress = progress;
    task.updatedAt = this.#now();
    return clone(task);
  }

  /** Queues a steering message for a live task; returns the queue length. */
  steer(id, message) {
    const task = this.#mustGet(id);
    if (typeof message !== 'string' || !message.trim()) throw new TypeError('steer message must be a non-empty string');
    if (isTerminal(task.state)) throw new Error(`cannot steer a ${task.state} task`);
    task.steerQueue.push({ message: message.trim(), at: this.#now() });
    task.updatedAt = this.#now();
    return task.steerQueue.length;
  }

  /** Queued steering messages without clearing them. */
  peekSteer(id) {
    return clone(this.#mustGet(id).steerQueue);
  }

  /** Takes every queued steering message (oldest first) and clears the queue. */
  drainSteer(id) {
    const task = this.#mustGet(id);
    const out = clone(task.steerQueue);
    task.steerQueue = [];
    return out;
  }

  // ---------- scope checks ----------

  /** Merges scope changes into one task (e.g. approval grants canClick). */
  setScope(id, scope) {
    const task = this.#mustGet(id);
    task.scope = normaliseScope(scope, task.scope);
    task.updatedAt = this.#now();
    return clone(task);
  }

  /** True when this task's scope allows 'click' | 'edit' | 'network'. */
  checkScope(id, action) {
    return this.#mustGet(id).scope[scopeKeyFor(action)] === true;
  }

  /** Like checkScope, but throws a clear error when not allowed. */
  assertScope(id, action) {
    const task = this.#mustGet(id);
    if (!this.checkScope(id, action)) {
      throw new Error(`task ${id} (agent ${task.agentId}) is not scoped to ${String(action).toLowerCase()}`);
    }
    return true;
  }

  // ---------- summary & persistence ----------

  /** Counts per state (every state present, even at zero) plus totals. */
  summary() {
    const counts = Object.fromEntries(TASK_STATES.map((s) => [s, 0]));
    let progressSum = 0;
    for (const task of this.#tasks.values()) {
      counts[task.state] += 1;
      progressSum += task.progress;
    }
    const total = this.#tasks.size;
    return {
      total,
      counts,
      byState: counts,
      active: counts.running + counts['waiting-approval'],
      terminal: counts.done + counts.failed + counts.cancelled,
      averageProgress: total ? progressSum / total : 0,
    };
  }

  serialize() {
    return JSON.stringify({
      version: 1,
      agents: Object.fromEntries([...this.#agents].map(([id, scope]) => [id, { ...scope }])),
      tasks: [...this.#tasks.values()],
    });
  }

  toJSON() {
    return JSON.parse(this.serialize());
  }

  /** Rebuilds a board from serialize() output (string or parsed object). */
  static deserialize(json, options = {}) {
    const data = typeof json === 'string' ? JSON.parse(json) : json;
    if (!data || typeof data !== 'object' || data.version !== 1 || !Array.isArray(data.tasks)) {
      throw new Error('not a serialised TaskBoard (expected { version: 1, tasks: [] })');
    }
    const board = new TaskBoard(options);
    for (const [agentId, scope] of Object.entries(data.agents ?? {})) board.registerAgent(agentId, scope);
    for (const raw of data.tasks) {
      if (
        !raw ||
        typeof raw !== 'object' ||
        typeof raw.id !== 'string' ||
        typeof raw.title !== 'string' ||
        !TASK_STATES.includes(raw.state)
      ) {
        throw new Error('serialised TaskBoard contains a malformed task');
      }
      if (board.#tasks.has(raw.id)) throw new Error(`duplicate task id: ${raw.id}`);
      const progress = raw.progress ?? 0;
      if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 100) {
        throw new Error(`serialised task ${raw.id} has invalid progress`);
      }
      board.#tasks.set(raw.id, {
        id: raw.id,
        title: raw.title,
        agentId: typeof raw.agentId === 'string' && raw.agentId ? raw.agentId : 'main',
        state: raw.state,
        progress,
        scope: normaliseScope(raw.scope),
        steerQueue: Array.isArray(raw.steerQueue) ? clone(raw.steerQueue) : [],
        result: raw.result ?? null,
        error: raw.error ?? null,
        createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : board.#now(),
        updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : board.#now(),
        history: Array.isArray(raw.history) ? clone(raw.history) : [],
      });
    }
    return board;
  }

  /** Alias for TaskBoard.deserialize. */
  static fromJSON(json, options) {
    return TaskBoard.deserialize(json, options);
  }
}
