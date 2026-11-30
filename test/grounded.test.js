import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJson, pmidOf, keepGrounded, safeQuery, keywordQuery, checkGroups, groupByWords, mergeGroups } from '../api/_grounded.js';

const allowed = new Set(['111', '222', '333']);

test('keepGrounded drops questions without a supplied PubMed ID', () => {
  const { kept, dropped } = keepGrounded({ questions: [
    { q: 'Could my new medicine cause this tremor?', pmid: '111' },
    { q: 'Should I see a specialist about this?', pmid: '999' },         // not supplied
    { q: 'Is this normal for my age?', pmid: '' },                       // missing
    { q: 'What tests might you order?', pmid: 'PMID: 222' },             // allowed format
    { q: 'What could cause this', pmid: '333' },                         // not a question
    { q: 'Could my new medicine cause this tremor?', pmid: '333' },      // duplicate
    { q: 'How fast does this usually change?', pmid: 333 },              // number is fine
  ] }, allowed);
  assert.deepEqual(kept.map((x) => x.pmid), ['111', '222', '333']);
  assert.equal(dropped, 4);
});

test('keepGrounded keeps at most 5 and survives junk', () => {
  const many = { questions: Array.from({ length: 7 }, (_, i) => ({ q: `Question number ${i} here?`, pmid: '111' })) };
  assert.equal(keepGrounded(many, allowed).kept.length, 5);
  assert.deepEqual(keepGrounded(null, allowed), { kept: [], dropped: 0 });
  assert.deepEqual(keepGrounded({ questions: 'nope' }, allowed), { kept: [], dropped: 0 });
});

test('pmidOf only accepts plain numbers', () => {
  assert.equal(pmidOf('12345678'), '12345678');
  assert.equal(pmidOf('pmid 42'), '42');
  assert.equal(pmidOf('123abc'), '');
  assert.equal(pmidOf('https://pubmed.ncbi.nlm.nih.gov/123/'), '');
});

test('parseJson reads fenced or wrapped JSON', () => {
  assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJson('Here: {"a":2} done'), { a: 2 });
  assert.equal(parseJson('no json'), null);
});

test('safeQuery refuses field tags and odd symbols', () => {
  assert.equal(safeQuery('parkinson disease AND tremor'), 'parkinson disease AND tremor');
  assert.equal(safeQuery('tremor[mesh] AND x'), '');
  assert.equal(safeQuery('a; DROP'), '');
  assert.equal(safeQuery(''), '');
});

test('keywordQuery uses meaningful words', () => {
  const q = keywordQuery('I have been getting dizzy when standing up lately');
  assert.match(q, /standing/);
  assert.doesNotMatch(q, /lately|been/);
});

test('checkGroups needs every question exactly once', () => {
  assert.deepEqual(checkGroups({ groups: [[0, 2], [1]] }, 3), [[0, 2], [1]]);
  assert.equal(checkGroups({ groups: [[0, 2]] }, 3), null);          // 1 missing
  assert.equal(checkGroups({ groups: [[0, 1], [1, 2]] }, 3), null);  // 1 twice
  assert.equal(checkGroups({ groups: [[0, 5]] }, 3), null);          // out of range
  assert.equal(checkGroups(null, 3), null);
});

test('mergeGroups counts AIs and flags disagreement', () => {
  const qs = [
    { q: 'Could my medicine cause dizziness?', pmid: '111', from: 0 },
    { q: 'Should my blood pressure be checked standing?', pmid: '222', from: 0 },
    { q: 'Might one of my pills be making me dizzy?', pmid: '333', from: 1 },
    { q: 'Could my medication be the cause of the dizziness?', pmid: '111', from: 2 },
  ];
  const out = mergeGroups(qs, [[0, 2, 3], [1]], 3);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { text: 'Could my medicine cause dizziness?', pmids: ['111', '333'], agree: 3, of: 3, flagged: false });
  assert.equal(out[1].flagged, true);
  assert.equal(out[1].agree, 1);
});

test('mergeGroups never flags when only one AI answered', () => {
  const out = mergeGroups([{ q: 'What is this?', pmid: '111', from: 0 }], [[0]], 1);
  assert.equal(out[0].flagged, false);
});

test('groupByWords joins close wordings from different AIs only', () => {
  const qs = [
    { q: 'Could my tremor medication need adjusting?', pmid: '111', from: 0 },
    { q: 'Does my tremor medication need adjusting now?', pmid: '111', from: 1 },
    { q: 'Could my tremor medication need adjusting soon?', pmid: '111', from: 1 },
    { q: 'Should I do balance exercises?', pmid: '222', from: 2 },
  ];
  const groups = groupByWords(qs);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.find((g) => g.includes(3)), [3]);
});

test('keepGrounded drops frightening conditions the patient never raised', () => {
  const reply = { questions: [
    { q: 'Should we check closely for cancer?', pmid: '111' },
    { q: 'Could a bladder stone cause this?', pmid: '222' },
  ] };
  assert.deepEqual(keepGrounded(reply, allowed, 'I see a pink tinge when I pee').kept.map((x) => x.pmid), ['222']);
  assert.equal(keepGrounded(reply, allowed, 'I am scared it is cancer').kept.length, 2);
});
