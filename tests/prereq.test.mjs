import test from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/load-core.mjs';

const { parsePrereq, normCode, displayCode } = globalThis.PensumCore;

test('normCode accepts dashes, spaces and lowercase', () => {
  assert.equal(normCode('idi-0230'), 'IDI0230');
  assert.equal(normCode(' IDI 0230 '), 'IDI0230');
  assert.equal(normCode(null), '');
  assert.equal(displayCode('IDI0230'), 'IDI-0230');
});

test('empty prerequisite', () => {
  assert.deepEqual(parsePrereq(''), { groups: [], all: false, warnings: [] });
  assert.deepEqual(parsePrereq(undefined).groups, []);
});

test('OR binds tighter than AND', () => {
  const r = parsePrereq('IDI0230 / IDI0210, IDI0240, IDI1250 / IDI1210');
  assert.deepEqual(r.groups, [['IDI0230', 'IDI0210'], ['IDI0240'], ['IDI1250', 'IDI1210']]);
  assert.equal(r.all, false);
});

test('real string with parentheses and duplicate group', () => {
  const r = parsePrereq('IDI2230 / IDI2210, IDI2240 / (IDI2240)');
  assert.deepEqual(r.groups, [['IDI2230', 'IDI2210'], ['IDI2240']]);
  assert.deepEqual(r.warnings, []);
});

test('real string with invalid token: dropped, warned, duplicates deduped', () => {
  const r = parsePrereq('PSI1050, ICS0110 / SOC0100 / bpLEMI-12, PSI1050, SOC0100');
  assert.deepEqual(r.groups, [['PSI1050'], ['ICS0110', 'SOC0100'], ['SOC0100']]);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /bpLEMI-12/);
});

test('group that only had invalid tokens disappears', () => {
  const r = parsePrereq('bpLEMI-12, MAT0140');
  assert.deepEqual(r.groups, [['MAT0140']]);
  assert.equal(r.warnings.length, 1);
});

test('XXX0000 token becomes the all rule, not an edge', () => {
  const r = parsePrereq('IDI0000');
  assert.deepEqual(r, { groups: [], all: true, warnings: [] });
});

test('OR group order of duplicates is irrelevant', () => {
  const r = parsePrereq('AAA1111 / BBB2222, BBB2222 / AAA1111');
  assert.equal(r.groups.length, 1);
});

test('XXX0000 inside an OR group with usable alternatives is ignored with a warning', () => {
  const r = parsePrereq('IDI0000 / ABC1234');
  assert.deepEqual(r.groups, [['ABC1234']]);
  assert.equal(r.all, false);
  assert.match(r.warnings.join('\n'), /dentro de un grupo de alternativas/);
});

test('XXX0000 in an OR group with only unparsable tokens fails closed as the all rule (never an empty passing group)', () => {
  for (const raw of ['IDI0000 / bpLEMI-12', 'bpLEMI-12 / IDI0000', 'IDI0000 / IDI0000 / xx']) {
    const r = parsePrereq('MAT0140, ' + raw);
    assert.deepEqual(r.groups, [['MAT0140']], raw);
    assert.equal(r.all, true, raw);
    assert.match(r.warnings.join('\n'), /se trata como "todas las materias obligatorias"/, raw);
  }
  // an OR group of only unparsable tokens (no all-token) keeps the documented "dropped and warned" behaviour
  const plain = parsePrereq('bpLEMI-12 / bpLEMI-13');
  assert.equal(plain.all, false);
  assert.deepEqual(plain.groups, []);
});
