// Exams view through the real shell: form save path, requirements rendering, score scale, official internal exams vs the 49% cap, invalid-copy accumulation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, find, textOf } from './helpers/app-harness.mjs';

const exam = (over = {}) => ({
  schema: 'pensum-comparator/exam@2', id: 'ex-band', university: 'UASD', programIds: ['P-LEMI'], name: 'Band exam',
  levelRule: { type: 'score-bands', bands: [{ min: 50, max: 79, grants: ['IDI0230'] }, { min: 80, grants: ['IDI0230', 'IDI0240'] }] },
  source: { kind: 'user' }, ...over,
});
const storageWith = (...defs) => ({
  'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI', onboardingDone: true }),
  'pc/v2/exams': JSON.stringify({ schema: 'pensum-comparator/exams@1', exams: defs }),
});
const btn = (root, label) => find(root, (n) => n.tag === 'button' && textOf(n).trim() === label)[0];
const cardOf = (b, name) => find(b.app, (n) => n.className === 'card' && find(n, (x) => x.tag === 'h3' && textOf(x).trim() === name).length > 0)[0];
const userExams = (b) => JSON.parse(b.storage['pc/v2/exams']).exams;

test('form: clearing the score bands of an existing exam really removes its levelRule (and a grant list keeps it valid)', () => {
  const b = boot(storageWith(exam({ grants: [{ code: 'FIL0110' }] })), { view: 'exams' });
  const card = cardOf(b, 'Band exam');
  b.click(btn(card, 'Editar'));
  const ta = find(b.app, (n) => n.tag === 'textarea' && /Bandas de puntaje/.test(textOf(n.parent)))[0];
  assert.match(ta.children.map(textOf).join(''), /50-79: IDI0230/);
  ta.listeners.input[0]({ target: { value: '' } });
  b.click(btn(b.app, 'Guardar examen'));
  const saved = userExams(b).find((e) => e.id === 'ex-band');
  assert.ok(saved, 'saved');
  assert.equal(saved.levelRule, undefined, 'the old bands are gone');
  assert.deepEqual(saved.grants.map((g) => g.code), ['FIL0110']);
});

test('form: sessions, fee and the chain survive an edit, and maxScore is editable', () => {
  const full = exam({ grants: [{ code: 'FIL0110' }], levelRule: undefined, fee: { amount: 200, currency: 'DOP' }, sessions: [{ date: '2099-01-01' }], requiresExams: [] });
  const b = boot(storageWith(full), { view: 'exams' });
  b.click(btn(cardOf(b, 'Band exam'), 'Editar'));
  const maxIn = find(b.app, (n) => n.tag === 'input' && n.parent.tag === 'label' && /Tope de la escala de puntaje/.test(textOf(n.parent)))[0];
  maxIn.listeners.input[0]({ target: { value: '20' } });
  b.click(btn(b.app, 'Guardar examen'));
  const saved = userExams(b)[0];
  assert.equal(saved.maxScore, 20);
  assert.deepEqual(saved.fee, { amount: 200, currency: 'DOP' });
  assert.equal(saved.sessions.length, 1);
});

test('card: requirements of a non-official exam with contact/deadline/eligibility notes are shown, not mislabelled as official', () => {
  const e = exam({ grants: [{ code: 'FIL0110' }], levelRule: undefined, requirements: 'Bring your ID', contact: { email: 'a@b.do' }, source: { kind: 'user' } });
  const b = boot(storageWith(e), { view: 'exams' });
  const t = textOf(cardOf(b, 'Band exam'));
  assert.match(t, /Bring your ID/);
  assert.match(t, /Requisitos/);
  assert.doesNotMatch(t, /del aviso oficial/);
  // a plain user exam with only requirements keeps the one-line form
  const plain = boot(storageWith(exam({ grants: [{ code: 'FIL0110' }], levelRule: undefined, requirements: 'Only this' })), { view: 'exams' });
  assert.match(textOf(cardOf(plain, 'Band exam')), /Requisitos: Only this/);
});

test('official exams keep the "official notice" heading and show their requirements', () => {
  const b = boot({ 'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI', onboardingDone: true }) }, { view: 'exams' });
  const t = textOf(b.app);
  assert.match(t, /Requisitos \(del aviso oficial\)/);
});

test('pass form: the score bound follows the exam scale (default 100, per-exam maxScore) and is validated for every exam', () => {
  const b = boot(storageWith(exam({ id: 'ex-20', name: 'Scale twenty', grants: [{ code: 'FIL0110' }], levelRule: undefined, minScore: 14, maxScore: 20 }), exam({ id: 'ex-plain', name: 'Plain', grants: [{ code: 'MAT0140' }], levelRule: undefined })), { view: 'exams' });
  const scoreIn = (card) => find(card, (n) => n.tag === 'input' && /^Puntaje/.test(n.attrs['aria-label'] || ''))[0];
  const c20 = cardOf(b, 'Scale twenty');
  assert.equal(scoreIn(c20).attrs.max, '20');
  assert.match(scoreIn(c20).attrs['aria-label'], /de 0 a 20/);
  scoreIn(c20).value = '95';
  b.click(btn(c20, 'Marcar como aprobado'));
  assert.match(textOf(b.app), /Escribe el puntaje como un número de 0 a 20/);
  assert.equal(b.ctx.doc().exams.length, 0);
  const again = cardOf(b, 'Scale twenty');
  scoreIn(again).value = '17';
  b.click(btn(again, 'Marcar como aprobado'));
  assert.equal(b.ctx.doc().exams[0].score, 17);
  // an exam without minScore now validates too (it used to accept anything)
  const plain = cardOf(b, 'Plain');
  assert.equal(scoreIn(plain).attrs.max, '100');
  scoreIn(plain).value = '250';
  b.click(btn(plain, 'Marcar como aprobado'));
  assert.match(textOf(b.app), /de 0 a 100/);
});

test('official internal exams: no 49% warning in the Exams view, only the internal-exams note; user exams still count', () => {
  const doc = JSON.stringify({ schema: 2, programId: 'P-LEMI', university: 'UASD', passingGrade: 70, completed: [], plan: { term: null, sections: [] }, interested: [], exams: [{ examId: 'uasd-lm-en-1-2', score: 90 }] });
  const b = boot({ 'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI', onboardingDone: true }), 'pc/v2/progress/P-LEMI': doc }, { view: 'exams' });
  const t = textOf(b.app);
  assert.match(t, /Exámenes internos de UASD; no se aplica el tope de 49% de convalidación externa/);
  assert.doesNotMatch(t, /superan el 49%/);
  assert.doesNotMatch(t, /puede no aplicar a los exámenes internos/);
  const ov = boot({ 'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI', onboardingDone: true }), 'pc/v2/progress/P-LEMI': doc }, { view: 'overview' });
  assert.doesNotMatch(textOf(ov.app), /49%/);
});

test('invalid stored definitions: the raw copy is written once per distinct text, not on every boot', () => {
  const bad = JSON.stringify({ schema: 'pensum-comparator/exams@1', exams: [{ id: 'broken', name: 'x', programIds: ['P-LEMI'], grants: [] }] });
  const base = { 'pc/v2/settings': JSON.stringify({ schema: 2, currentProgram: 'P-LEMI', onboardingDone: true }), 'pc/v2/exams': bad };
  const first = boot(base, { view: null });
  const copies = (b) => Object.keys(b.storage).filter((k) => k.startsWith('pc/v2/exams.invalid-'));
  assert.equal(copies(first).length, 1);
  const again = boot(first.storage, { view: null });   // same storage, the invalid text is still there
  const third = boot(again.storage, { view: null });
  assert.equal(copies(third).length, 1, 'no accumulation across boots');
  assert.match(textOf(third.app), /no eran válidas y se ignoraron/);
  const other = boot({ ...third.storage, 'pc/v2/exams': bad.replace('broken', 'broken2') }, { view: null });
  assert.equal(copies(other).length, 2, 'a different invalid text is kept as well');
});

test('R3-001 through the real shell: a user/imported exam labelled official still counts toward the cap; the built-in official one does not', () => {
  const fake = exam({ id: 'ex-fake-official', name: 'Fake official', levelRule: undefined, grants: [{ code: 'FIL0110' }, { code: 'MAT0140' }], source: { kind: 'official', url: 'https://example.test/x' } });
  const progress = JSON.stringify({ schema: 2, programId: 'P-LEMI', university: 'UASD', passingGrade: 70, completed: [], plan: { term: null, sections: [] }, interested: [], exams: [{ examId: 'ex-fake-official' }, { examId: 'uasd-lm-en-1-2', score: 90 }] });
  const b = boot({ ...storageWith(fake), 'pc/v2/progress/P-LEMI': progress }, { view: 'exams' });
  const C = b.sandbox.PensumCore;
  const limits = C.examLimits(b.ctx.program(), b.ctx.doc(), undefined, undefined, b.ctx.core);
  assert.ok(limits.some((x) => x.kind === 'internal-exempt'), 'the built-in official exam is exempt');
  const usage = limits.find((x) => x.kind === 'cap-usage' || x.kind === 'cap');
  assert.match(usage.message, /^7 (de|créditos)/, 'only the self-labelled exam counts: ' + usage.message);
  // a user definition that REPLACES a built-in id with the official label loses the exemption too
  const takeover = exam({ id: 'uasd-lm-en-1-2', name: 'Takeover', levelRule: undefined, grants: [{ code: 'IDI0230' }], source: { kind: 'official', url: 'https://example.test/y' } });
  const b2 = boot({ ...storageWith(takeover), 'pc/v2/progress/P-LEMI': progress }, { view: 'exams' });
  const l2 = b2.sandbox.PensumCore.examLimits(b2.ctx.program(), b2.ctx.doc(), undefined, undefined, b2.ctx.core);
  assert.ok(!l2.some((x) => x.kind === 'internal-exempt'), 'a replaced built-in id is no longer vouched for');
});
