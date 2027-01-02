// SPDX-License-Identifier: AGPL-3.0-only
// P7 taskboard: state machine, scoped permissions, progress, steering,
// summary counts, serialize/deserialize. Run: node test/adv-taskboard.test.mjs
import assert from 'node:assert/strict';
import { SCOPE_KEYS, TASK_STATES, TaskBoard, TERMINAL_STATES, TRANSITIONS } from '../adv-taskboard.mjs';

let checks = 0;
const eq = (a, b, m) => {
  checks += 1;
  assert.equal(a, b, m);
};
const deep = (a, b, m) => {
  checks += 1;
  assert.deepEqual(a, b, m);
};
const ok = (v, m) => {
  checks += 1;
  assert.ok(v, m);
};
const throws = (fn, re, m) => {
  checks += 1;
  assert.throws(fn, re, m);
};

let tick = 1000;
const board = new TaskBoard({ now: () => tick++ });

// --- adding tasks ---
const t1 = board.addTask({ title: '  Upload documentary  ', agentId: 'uploader' });
eq(t1.title, 'Upload documentary', 'title trimmed');
eq(t1.state, 'queued', 'new tasks queue');
eq(t1.progress, 0);
deep(t1.scope, { canClick: false, canEdit: false, canNetwork: false }, 'scope defaults to nothing allowed');
deep(t1.steerQueue, []);
ok(t1.id.startsWith('task_'), 'generated id');
const t2 = board.add('Research topic', { agentId: 'researcher' });
eq(t2.agentId, 'researcher', 'add(title, opts) alias works');
eq(board.addTask({ title: 'No agent given' }).agentId, 'main', 'default agent');
eq(board.size, 3);
throws(() => board.addTask({ title: '  ' }), TypeError, 'blank title');
throws(() => board.addTask({}), TypeError, 'missing title');
throws(() => board.addTask({ id: t1.id, title: 'dupe' }), /duplicate task id/);
throws(() => board.addTask({ title: 'x', scope: { canFly: true } }), /unknown scope key/);
throws(() => board.addTask({ title: 'x', scope: { canClick: 'yes' } }), /must be a boolean/);
eq(board.get('nope'), null);
ok(board.has(t1.id) && !board.has('nope'));
eq(board.list().length, 3);
eq(board.list({ agentId: 'uploader' }).length, 1, 'filter by agent');
eq(board.list({ state: 'queued' }).length, 3, 'filter by state');
throws(() => board.list({ state: 'bogus' }), TypeError, 'unknown state filter');
// returned tasks are copies
const copy = board.get(t1.id);
copy.state = 'done';
copy.scope.canClick = true;
eq(board.get(t1.id).state, 'queued', 'board isolated from returned copies');
eq(board.get(t1.id).scope.canClick, false);

// --- the happy-path lifecycle, incl. approval loop ---
eq(board.start(t1.id).state, 'running');
eq(board.requestApproval(t1.id).state, 'waiting-approval');
eq(board.approve(t1.id).state, 'running', 'approval resumes the task');
const done = board.complete(t1.id, { url: 'https://example.invalid/v' });
eq(done.state, 'done');
eq(done.progress, 100, 'done pins progress to 100');
deep(done.result, { url: 'https://example.invalid/v' }, 'result recorded');
deep(
  done.history.map((h) => h.to),
  ['queued', 'running', 'waiting-approval', 'running', 'done'],
  'history records the path',
);
ok(done.updatedAt >= done.createdAt, 'timestamps move forward');

// --- invalid transitions throw ---
const fresh = board.addTask({ title: 'Fresh task' });
throws(() => board.transition(fresh.id, 'done'), /invalid task transition: queued -> done/, 'queued cannot skip to done');
throws(() => board.transition(fresh.id, 'waiting-approval'), /invalid task transition/, 'queued cannot wait for approval');
throws(() => board.transition(fresh.id, 'queued'), /invalid task transition/, 'no self-transition');
throws(() => board.transition(fresh.id, 'bogus'), TypeError, 'unknown target state');
throws(() => board.transition('nope', 'running'), /unknown task/);
throws(() => board.start(t1.id), /invalid task transition: done -> running.*terminal/, 'terminal states are final');
throws(() => board.cancel(t1.id), /terminal/, 'done cannot be cancelled');
// failed / cancelled from live states
const tFail = board.addTask({ title: 'Will fail' });
board.start(tFail.id);
eq(board.fail(tFail.id, new Error('network gaya')).state, 'failed');
eq(board.get(tFail.id).error, 'network gaya', 'Error recorded as message');
throws(() => board.start(tFail.id), /terminal/, 'failed is final');
const tCancel = board.addTask({ title: 'Will cancel' });
eq(board.cancel(tCancel.id).state, 'cancelled', 'queued can be cancelled');
const tWait = board.addTask({ title: 'Denied approval' });
board.start(tWait.id);
board.requestApproval(tWait.id);
eq(board.cancel(tWait.id).state, 'cancelled', 'waiting-approval can be cancelled (denied)');
// transition table itself is sane
deep([...TASK_STATES].sort(), ['cancelled', 'done', 'failed', 'queued', 'running', 'waiting-approval']);
for (const s of TERMINAL_STATES) deep(TRANSITIONS[s], [], `${s} has no outgoing transitions`);
ok(TRANSITIONS.running.includes('waiting-approval') && TRANSITIONS['waiting-approval'].includes('running'), 'approval loop exists');

// --- progress ---
const tProg = board.addTask({ title: 'Progress task' });
throws(() => board.updateProgress(tProg.id, 10), /cannot update progress while task is queued/);
board.start(tProg.id);
eq(board.updateProgress(tProg.id, 40).progress, 40);
board.requestApproval(tProg.id);
eq(board.updateProgress(tProg.id, 55).progress, 55, 'progress allowed while waiting');
throws(() => board.updateProgress(tProg.id, 101), RangeError, 'progress capped at 100');
throws(() => board.updateProgress(tProg.id, -1), RangeError, 'progress floored at 0');
throws(() => board.updateProgress(tProg.id, NaN), RangeError, 'NaN progress rejected');
board.approve(tProg.id);
board.complete(tProg.id);
throws(() => board.updateProgress(tProg.id, 100), /cannot update progress while task is done/);

// --- scoped permissions, per agent and per task ---
const b2 = new TaskBoard();
deep(b2.scopeForAgent('ghost'), { canClick: false, canEdit: false, canNetwork: false }, 'unknown agent: nothing allowed');
eq(b2.checkAgentScope('ghost', 'click'), false);
b2.registerAgent('browser-agent', { canClick: true, canNetwork: true });
deep(b2.scopeForAgent('browser-agent'), { canClick: true, canEdit: false, canNetwork: true });
eq(b2.checkAgentScope('browser-agent', 'click'), true);
eq(b2.checkAgentScope('browser-agent', 'edit'), false);
eq(b2.checkAgentScope('browser-agent', 'canNetwork'), true, 'scope-key spelling accepted');
throws(() => b2.registerAgent('x', { canFly: true }), /unknown scope key/);
throws(() => b2.checkAgentScope('browser-agent', 'fly'), TypeError, 'unknown action');
const inherited = b2.addTask({ title: 'Browse', agentId: 'browser-agent' });
deep(inherited.scope, { canClick: true, canEdit: false, canNetwork: true }, 'task inherits agent scope');
const overridden = b2.addTask({ title: 'Browse read-only', agentId: 'browser-agent', scope: { canClick: false } });
deep(overridden.scope, { canClick: false, canEdit: false, canNetwork: true }, 'task scope overrides agent scope per-key');
eq(b2.checkScope(inherited.id, 'click'), true);
eq(b2.checkScope(inherited.id, 'edit'), false);
eq(b2.assertScope(inherited.id, 'network'), true, 'assertScope passes when allowed');
throws(() => b2.assertScope(inherited.id, 'edit'), /not scoped to edit/, 'assertScope throws when denied');
throws(() => b2.checkScope('nope', 'click'), /unknown task/);
// granting scope mid-flight (e.g. after approval)
b2.setScope(overridden.id, { canEdit: true });
eq(b2.checkScope(overridden.id, 'edit'), true, 'setScope grants');
eq(b2.checkScope(overridden.id, 'network'), true, 'setScope merges, keeps other keys');
throws(() => b2.setScope(overridden.id, { canEdit: 1 }), /must be a boolean/);
deep([...SCOPE_KEYS], ['canClick', 'canEdit', 'canNetwork']);

// --- steering queue ---
const b3 = new TaskBoard({ now: () => 777 });
const tSteer = b3.addTask({ title: 'Long research' });
eq(b3.steer(tSteer.id, '  Hindi sources pehle dekho  '), 1, 'steer returns queue length');
eq(b3.steer(tSteer.id, 'Aur budget wala angle bhi'), 2);
deep(
  b3.peekSteer(tSteer.id).map((s) => s.message),
  ['Hindi sources pehle dekho', 'Aur budget wala angle bhi'],
  'messages trimmed, oldest first',
);
eq(b3.peekSteer(tSteer.id)[0].at, 777, 'steer messages timestamped');
eq(b3.peekSteer(tSteer.id).length, 2, 'peek does not clear');
deep(
  b3.drainSteer(tSteer.id).map((s) => s.message),
  ['Hindi sources pehle dekho', 'Aur budget wala angle bhi'],
  'drain returns all',
);
deep(b3.drainSteer(tSteer.id), [], 'second drain is empty');
throws(() => b3.steer(tSteer.id, '   '), TypeError, 'blank steer rejected');
b3.start(tSteer.id);
b3.complete(tSteer.id);
throws(() => b3.steer(tSteer.id, 'late message'), /cannot steer a done task/, 'terminal tasks cannot be steered');

// --- summary counts ---
const b4 = new TaskBoard();
eq(b4.summary().total, 0);
eq(b4.summary().averageProgress, 0, 'empty board average is 0, not NaN');
const a = b4.addTask({ title: 'A' });
const b = b4.addTask({ title: 'B' });
const c = b4.addTask({ title: 'C' });
b4.addTask({ title: 'D' });
b4.start(a.id);
b4.updateProgress(a.id, 50);
b4.start(b.id);
b4.requestApproval(b.id);
b4.start(c.id);
b4.complete(c.id);
const sum = b4.summary();
eq(sum.total, 4);
deep(sum.counts, { queued: 1, running: 1, 'waiting-approval': 1, done: 1, failed: 0, cancelled: 0 }, 'counts per state, zeros included');
deep(sum.byState, sum.counts, 'byState aliases counts');
eq(sum.active, 2, 'running + waiting-approval');
eq(sum.terminal, 1);
eq(sum.averageProgress, (50 + 0 + 100 + 0) / 4, 'average progress across tasks');

// --- serialize / deserialize ---
const b5 = new TaskBoard({ now: () => 4242 });
b5.registerAgent('browser-agent', { canClick: true });
const keep = b5.addTask({ title: 'Keep me', agentId: 'browser-agent' });
b5.start(keep.id);
b5.updateProgress(keep.id, 30);
b5.steer(keep.id, 'dhyaan se');
const finished = b5.addTask({ title: 'Finished' });
b5.start(finished.id);
b5.complete(finished.id, 'ho gaya');
const restored = TaskBoard.deserialize(b5.serialize());
eq(restored.size, 2);
const rk = restored.get(keep.id);
eq(rk.state, 'running', 'state survives');
eq(rk.progress, 30, 'progress survives');
deep(rk.scope, { canClick: true, canEdit: false, canNetwork: false }, 'scope survives');
deep(
  rk.steerQueue.map((s) => s.message),
  ['dhyaan se'],
  'steer queue survives',
);
eq(restored.get(finished.id).result, 'ho gaya', 'result survives');
eq(restored.checkAgentScope('browser-agent', 'click'), true, 'agent scopes survive');
deep(restored.summary().counts, b5.summary().counts, 'summary identical after restore');
// restored board keeps working under the same rules
eq(restored.requestApproval(keep.id).state, 'waiting-approval');
throws(() => restored.start(finished.id), /terminal/, 'restored terminal task stays final');
eq(TaskBoard.fromJSON(b5.toJSON()).size, 2, 'fromJSON accepts parsed object');
throws(() => TaskBoard.deserialize('{"version":2,"tasks":[]}'), /not a serialised TaskBoard/);
throws(() => TaskBoard.deserialize({ version: 1, tasks: [{ id: 'x', title: 'y', state: 'bogus' }] }), /malformed task/);
throws(() => TaskBoard.deserialize({ version: 1, tasks: [{ id: 'x', title: 'y', state: 'queued', progress: 900 }] }), /invalid progress/);

console.log(`adv-taskboard: ${checks} checks passed`);
