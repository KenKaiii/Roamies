// Demo: exercises the Advanced modules end to end. Run: node adv-demo.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Budget, classifyAction, groundAndDecide, MemoryStore, parseHinglishReminder, routeTask, t, UndoJournal } from './adv.mjs';

const now = new Date('2026-12-17T10:00:00+05:30');
console.log('1) Hinglish reminder:', parseHinglishReminder('kal subah 9 baje video upload yaad dilana', now));
console.log('2) Weekly:', parseHinglishReminder('har shukravar shaam 7 baje job follow-up yaad dilana', now));
console.log('3) i18n:', t('hinglish', 'greeting', { name: 'Yash' }));

const budget = new Budget({ dailyTokenLimit: 1000, dailyRequestLimit: 2 });
budget.recordUsage({ tokens: 600 });
budget.recordUsage({ tokens: 500 });
console.log('4) Budget after 1100/1000 tokens:', budget.decision());
console.log('5) Route screen task, budget spent:', routeTask({ task: 'screen', online: true, budget }));

console.log('6) Approval file-edit:', classifyAction({ type: 'file-edit', path: '~/notes.txt' }));
console.log('7) Approval banking click:', classifyAction({ type: 'click', app: 'SBI YONO', label: 'Pay' }));

const mem = new MemoryStore();
mem.add('Remind me tomorrow about the YouTube video upload work');
mem.add('MCA viva presentation slides pending');
console.log(
  '8) Semantic recall "kal video ka kaam yaad hai?":',
  mem.semanticSearch('kal video ka kaam yaad hai?', 1).map((r) => r.fact?.text ?? r.text),
);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roamies-adv-demo-'));
const file = path.join(dir, 'note.txt');
fs.writeFileSync(file, 'original');
const journal = new UndoJournal(path.join(dir, 'journal'));
const snap = journal.snapshot(file, { label: 'demo edit' });
fs.writeFileSync(file, 'changed');
journal.restore(snap.id);
console.log('9) Undo restore content:', fs.readFileSync(file, 'utf8'));

console.log(
  '10) Grounding agree:',
  groundAndDecide({
    uiTree: { x: 100, y: 200, confidence: 0.95 },
    ocr: { x: 102, y: 201, confidence: 0.9 },
    vision: { x: 99, y: 200, confidence: 0.85 },
  }),
);
console.log('11) Grounding disagree:', groundAndDecide({ vision: { x: 500, y: 500, confidence: 0.4 } }));
fs.rmSync(dir, { recursive: true, force: true });
console.log('DEMO OK');
