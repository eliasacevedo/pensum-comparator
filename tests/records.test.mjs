import test from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/load-core.mjs';

const C = globalThis.PensumCore;

const course = (code, name, over) => ({ code, name, credits: 3, kind: 'required', semester: 1, equivalents: [], prereq: { groups: [], all: false }, ...over });
const program = () => ({
  id: 'P', name: 'P', courses: [
    course('MAT0140', 'Cálculo Diferencial'),
    course('MAT0150', 'Cálculo Integral'),
    course('INF1010', 'Introducción a la Programación', { credits: 4 }),
    course('LET0110', 'Lengua Española I', { equivalents: ['LET0130'] }),
    course('LET0120', 'Lengua Española II'),
    course('FIL0110', 'Filosofía General'),
  ],
});
const ctx = () => C.buildContext([program()]);
const analyze = (text, opts) => { const p = C.parseRecord(text, opts); return { p, a: C.analyzeRecord(p.rows, ctx(), 'P', opts) }; };
const codes = (bucket) => bucket.map((i) => i.row.code || i.row.name);

// ---- fixtures -------------------------------------------------------------
const TSV = [
  'Código\tAsignatura\tCréditos\tPeríodo\tNota',
  'MAT-0140\tCálculo Diferencial\t4\t2024-1\t85',
  'INF1010\tIntroducción a la Programación\t4\t2024-1\t92',
  'FIL0110\tFilosofía General\t3\t2024-2\t78',
].join('\n');

const PDF = [
  'UNIVERSIDAD AUTONOMA',
  'HISTORIAL ACADEMICO',
  'MAT0140   CALCULO DIFERENCIAL        4   85',
  'INF1010   INTRODUCCION A LA PROGRAMACION   4   90',
  'Página 1 de 2',
].join('\n');

const CSV = [
  'codigo,nombre,creditos,nota',
  'MAT0140,"Cálculo Diferencial",4,88',
  'FIL0110,Filosofía General,3,71',
].join('\n');

// ---- parsing --------------------------------------------------------------

test('tab-separated portal copy: header skipped, columns inferred, fields parsed', () => {
  const p = C.parseRecord(TSV);
  assert.equal(p.parser.id, 'generic-lines');
  assert.equal(p.skipped.length, 1);
  assert.equal(p.rows.length, 3);
  assert.deepEqual(p.rows.map((r) => [r.code, r.grade, r.credits, r.term]), [['MAT0140', 85, 4, '2024-1'], ['INF1010', 92, 4, '2024-1'], ['FIL0110', 78, 3, '2024-2']]);
  assert.equal(p.rows[0].name, 'Cálculo Diferencial');
  assert.deepEqual(p.columns.map((c) => c.role), ['code', 'name', 'credits', 'term', 'grade']);
});

test('multi-space PDF text parses; junk lines end up failed, never imported', () => {
  const { a } = analyze(PDF);
  assert.deepEqual(codes(a.buckets.matched), ['MAT0140', 'INF1010']);
  assert.equal(a.buckets.matched[0].row.grade, 85);
  assert.equal(a.buckets.matched[0].row.credits, 4);
  assert.ok(a.buckets.failed.some((i) => /UNIVERSIDAD/.test(i.row.raw)));
  assert.equal(C.buildRecordEntries(a).entries.length, 2);
});

test('CSV with quoted names', () => {
  const { p, a } = analyze(CSV);
  assert.equal(p.skipped.length, 1);
  assert.deepEqual(a.buckets.matched.map((i) => [i.row.code, i.row.grade]), [['MAT0140', 88], ['FIL0110', 71]]);
});

test('semicolon CSV and spanish term words', () => {
  const p = C.parseRecord('MAT0140;Cálculo Diferencial;4;Primer Semestre 2024;85\nFIL 0110;Filosofía;3;2024-2;90');
  assert.deepEqual(p.rows.map((r) => [r.code, r.term, r.grade]), [['MAT0140', '2024-1', 85], ['FIL0110', '2024-2', 90]]);
});

test('numbers inside the code or term are never read as grade/credits', () => {
  const r = C.parseRecord('2024-1 MAT-0140 Cálculo Diferencial 3 77').rows[0];
  assert.equal(r.code, 'MAT0140'); assert.equal(r.grade, 77); assert.equal(r.credits, 3); assert.equal(r.term, '2024-1');
});

test('credits heuristic: trailing integer <= 10 after a larger number is credits', () => {
  const r = C.parseRecord('MAT0140 Cálculo Diferencial 85 4').rows[0];
  assert.equal(r.grade, 85); assert.equal(r.credits, 4);
  const single = C.parseRecord('MAT0140 Cálculo Diferencial 85').rows[0];
  assert.equal(single.grade, 85); assert.equal(single.credits, null);
  const low = C.parseRecord('MAT0140 Cálculo Diferencial 3 5').rows[0];
  assert.equal(low.grade, 5); assert.equal(low.credits, 3);
});

test('code without grade is failed with a reason', () => {
  const { a } = analyze('MAT0140 Cálculo Diferencial');
  assert.equal(a.counts.failed, 1);
  assert.match(a.buckets.failed[0].reason, /nota/i);
});

test('letter grades are kept raw, flagged needsMapping, and never converted', () => {
  const { a } = analyze('MAT0140\tCálculo Diferencial\t4\tB\nFIL0110\tFilosofía General\t3\tA');
  assert.equal(a.counts.matched, 2);
  for (const it of a.buckets.matched) { assert.equal(it.row.grade, null); assert.equal(it.needsMapping, true); }
  assert.equal(a.buckets.matched[0].row.rawGrade, 'B');
  // excluded unless the user opts in per row
  assert.equal(C.buildRecordEntries(a, C.defaultRecordSelection(a)).entries.length, 0);
  const sel = C.defaultRecordSelection(a); sel.needsMapping[a.buckets.matched[0].id] = true;
  const { entries } = C.buildRecordEntries(a, sel);
  assert.deepEqual(entries, [{ code: 'MAT0140', rawGrade: 'B', via: 'passed', source: 'record' }]);
});

test('custom parsers can be registered and selected; detect picks the most confident', () => {
  C.registerRecordParser({ id: 'x-test', label: 'X', detect: (t) => (t.startsWith('#X') ? 1 : 0), parse: () => ({ rows: [{ line: 1, raw: 'x', ok: true, code: 'MAT0140', name: 'n', grade: 90 }], columns: null }) });
  assert.equal(C.detectRecordParser('#X data').parser.id, 'x-test');
  assert.equal(C.detectRecordParser(TSV).parser.id, 'generic-lines');
  assert.equal(C.parseRecord('anything', { parserId: 'x-test' }).rows[0].grade, 90);
  C.recordParsers.splice(C.recordParsers.findIndex((p) => p.id === 'x-test'), 1);
  assert.throws(() => C.registerRecordParser({ id: 'bad' }));
});

test('column override re-maps a delimited layout', () => {
  const text = 'MAT0140\t85\t4\tCálculo Diferencial';
  const roles = ['code', 'grade', 'credits', 'name'];
  const r = C.parseRecord(text, { columns: roles }).rows[0];
  assert.deepEqual([r.code, r.grade, r.credits, r.name], ['MAT0140', 85, 4, 'Cálculo Diferencial']);
});

// ---- matching -------------------------------------------------------------

test('matched by code and by equivalent; unmatched valid code; below passing goes to failed', () => {
  const text = ['MAT0140\tCálculo Diferencial\t4\t85', 'LET0130\tLengua Española\t3\t80', 'ZZZ9999\tTaller de Cerámica\t2\t90', 'FIL0110\tFilosofía General\t3\t50'].join('\n');
  const { a } = analyze(text, { passingGrade: 70 });
  assert.deepEqual(a.buckets.matched.map((i) => [i.row.code, i.via]), [['MAT0140', 'code'], ['LET0130', 'equivalent']]);
  assert.deepEqual(codes(a.buckets.unmatched), ['ZZZ9999']);
  assert.equal(a.buckets.failed.length, 1);
  assert.match(a.buckets.failed[0].reason, /Por debajo de la nota mínima/);
  assert.equal(a.passingGrade, 70);
});

test('fuzzy: abbreviations, accents and case match; numerals do not (Lengua I vs II)', () => {
  assert.equal(C.normalizeRecordName('Int. a la Programación'), 'introduccion programacion');
  assert.equal(C.normalizeRecordName('LENG ESPAÑOLA II'), 'lengua espanola 2');
  assert.ok(C.nameSimilarity('Int a la Programacion', 'Introducción a la Programación') > 0.95);
  assert.ok(C.nameSimilarity('Lengua Española I', 'Lengua Española II') <= 0.6);
  const text = ['XXX1111\tInt a la Programacion\t4\t88', 'YYY2222\tLeng Española II\t3\t91', 'QQQ3333\tPintura Moderna\t3\t80', 'Filosofia General  3  95'].join('\n');
  const { a } = analyze(text);
  const f = a.buckets.fuzzy;
  assert.deepEqual(f.map((i) => i.candidates[0].code), ['INF1010', 'LET0120', 'FIL0110']);
  assert.ok(f[0].candidates[0].confidence >= 0.9);
  assert.deepEqual(codes(a.buckets.unmatched), ['QQQ3333']);
  assert.equal(f[2].row.code, null); // name-only line
});

test('name-only line with no similar course is failed', () => {
  const { a } = analyze('Pintura Moderna  3  95');
  assert.equal(a.counts.failed, 1);
  assert.equal(a.counts.fuzzy, 0);
});

test('retakes: latest passing attempt wins, dropped attempts are reported', () => {
  const text = ['MAT0140\tCálculo Diferencial\t4\t2023-1\t45', 'MAT0140\tCálculo Diferencial\t4\t2023-2\t95', 'MAT0140\tCálculo Diferencial\t4\t2024-1\t75', 'FIL0110\tFilosofía General\t3\t2023-1\t40', 'FIL0110\tFilosofía General\t3\t2023-2\t55'].join('\n');
  const { a } = analyze(text);
  assert.equal(a.buckets.matched.length, 1);
  assert.equal(a.buckets.matched[0].row.term, '2024-1'); // latest passing, not best
  assert.equal(a.buckets.matched[0].dropped.length, 2);
  assert.equal(a.retakes.length, 2);
  // never passed: best grade kept, flagged failed
  assert.equal(a.buckets.failed.length, 1);
  assert.equal(a.buckets.failed[0].row.grade, 55);
});

// ---- entries + merge --------------------------------------------------------

test('buildRecordEntries honours fuzzy accept, unmatched toggle and tags entries', () => {
  const text = ['MAT0140\tCálculo Diferencial\t4\t2024-1\t85', 'XXX1111\tInt a la Programacion\t4\t2024-1\t88', 'ZZZ9999\tTaller\t2\t2024-2\t90'].join('\n');
  const { a } = analyze(text);
  const sel = C.defaultRecordSelection(a);
  let r = C.buildRecordEntries(a, sel);
  assert.deepEqual(r.entries.map((e) => e.code), ['MAT0140', 'INF1010']);
  assert.deepEqual(r.entries[0], { code: 'MAT0140', grade: 85, term: '2024-1', via: 'passed', source: 'record' });
  assert.equal(r.entries[1].recordCode, 'XXX1111');
  sel.includeUnmatched = true;
  r = C.buildRecordEntries(a, sel);
  assert.deepEqual(r.counts, { matched: 1, fuzzy: 1, unmatched: 1, needsMappingSkipped: 0 });
  assert.equal(r.entries[2].credits, 2);
  delete sel.fuzzy[a.buckets.fuzzy[0].id];
  assert.deepEqual(C.buildRecordEntries(a, sel).entries.map((e) => e.code), ['MAT0140', 'ZZZ9999']);
});

test('applyRecordEntries: keepExisting vs overwrite, pure, finishes through mergeProgress', () => {
  const doc = C.emptyProgress('P');
  doc.completed = [{ code: 'MAT0140', grade: 90, via: 'passed' }, { code: 'FIL0110' }, { code: 'INF1010', grade: 71 }];
  const before = JSON.stringify(doc);
  const entries = [
    { code: 'MAT0140', grade: 75, term: '2024-1', via: 'passed', source: 'record' },
    { code: 'FIL0110', grade: 80, term: '2024-1', via: 'passed', source: 'record' },
    { code: 'INF1010', grade: 99, via: 'passed', source: 'record' },
    { code: 'LET0110', grade: 85, via: 'passed', source: 'record' },
  ];
  const keep = C.applyRecordEntries(doc, entries, 'keepExisting');
  assert.equal(JSON.stringify(doc), before);
  assert.deepEqual(keep.stats, { added: 1, updated: 1, kept: 2 });
  const g = (d, c) => d.completed.find((e) => e.code === c);
  assert.equal(g(keep.doc, 'MAT0140').grade, 90);
  assert.equal(g(keep.doc, 'FIL0110').grade, 80); // gap filled
  assert.equal(g(keep.doc, 'INF1010').grade, 71);
  assert.equal(g(keep.doc, 'LET0110').source, 'record');
  const over = C.applyRecordEntries(doc, entries, 'overwrite');
  assert.deepEqual(over.stats, { added: 1, updated: 3, kept: 0 });
  assert.equal(g(over.doc, 'MAT0140').grade, 75);
  assert.equal(g(over.doc, 'INF1010').grade, 99);
  assert.equal(over.doc.completed.length, 4);
});

test('summarizeRecordImport phrases the toast', () => {
  assert.equal(C.summarizeRecordImport({ matched: 20, fuzzy: 2, unmatched: 1 }, { kept: 0 }), 'Se importaron 23 materias, 2 aproximadas aceptadas, 1 sin coincidencia');
});

test('mixed junk record end to end', () => {
  const text = [
    'Historial Académico  -  Estudiante: Juan', '', 'Código  Asignatura  Cr  Nota',
    'MAT0140   Cálculo Diferencial   4   85',
    '------------------------------',
    'Promedio general: 82.5',
    'INF1010   Int a la Programacion   4   B',
    'Página 2',
  ].join('\n');
  const { a } = analyze(text);
  assert.deepEqual(codes(a.buckets.matched), ['MAT0140', 'INF1010']);
  assert.equal(a.buckets.matched[1].needsMapping, true);
  assert.equal(C.buildRecordEntries(a).entries.length, 1);
});

test('retakes: a later letter-graded pass supersedes a failing numeric attempt (and an F does not)', () => {
  const mixed = ['MAT0140\tCálculo Diferencial\t4\t2023-1\t45', 'MAT0140\tCálculo Diferencial\t4\t2024-1\tA'].join('\n');
  const { a } = analyze(mixed);
  assert.equal(a.counts.failed, 0);
  assert.equal(a.buckets.matched.length, 1);
  const it = a.buckets.matched[0];
  assert.equal(it.row.letter, 'A');
  assert.equal(it.needsMapping, true);
  assert.equal(it.dropped.length, 1);
  const sel = C.defaultRecordSelection(a);
  assert.equal(C.buildRecordEntries(a, sel).entries.length, 0); // letters need the user's opt-in...
  sel.needsMapping[it.id] = true;
  assert.deepEqual(C.buildRecordEntries(a, sel).entries, [{ code: 'MAT0140', via: 'passed', source: 'record', rawGrade: 'A', term: '2024-1' }]); // ...but it can now be imported
  // an earlier letter does not hide a later failing numeric attempt
  const earlier = ['MAT0140\tCálculo Diferencial\t4\t2023-1\tA', 'MAT0140\tCálculo Diferencial\t4\t2024-1\t45'].join('\n');
  assert.equal(analyze(earlier).a.counts.failed, 1);
  // F is a fail, not a candidate pass
  const failed = ['MAT0140\tCálculo Diferencial\t4\t2023-1\t45', 'MAT0140\tCálculo Diferencial\t4\t2024-1\tF'].join('\n');
  const f = analyze(failed).a;
  assert.equal(f.counts.failed, 1);
  assert.equal(f.buckets.failed[0].row.grade, 45);
});
