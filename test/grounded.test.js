import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickIds,
  parseAbstracts,
  parseJson,
  pmidOf,
  keepGrounded,
  safeQuery,
  keywordQuery,
  checkGroups,
  groupByWords,
  mergeGroups,
} from '../api/_grounded.js';

const allowed = new Set(['111', '222', '333']);

test('keepGrounded drops questions without a supplied PubMed ID', () => {
  const { kept, dropped } = keepGrounded(
    {
      questions: [
        { q: 'Could my new medicine cause this tremor?', pmid: '111' },
        { q: 'Should I see a specialist about this?', pmid: '999' }, // not supplied
        { q: 'Is this normal for my age?', pmid: '' }, // missing
        { q: 'What tests might you order?', pmid: 'PMID: 222' }, // allowed format
        { q: 'What could cause this', pmid: '333' }, // not a question
        { q: 'Could my new medicine cause this tremor?', pmid: '333' }, // duplicate
        { q: 'How fast does this usually change?', pmid: 333 }, // number is fine
      ],
    },
    allowed,
  );
  assert.deepEqual(
    kept.map((x) => x.pmid),
    ['111', '222', '333'],
  );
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
  // a model that corrects itself: the last readable object wins
  assert.deepEqual(parseJson('{"groups":[[0,8],[8]]}\nWait, that repeats 8 twice. Corrected:\n{"groups":[[0],[8]]}'), {
    groups: [[0], [8]],
  });
  // braces inside strings don't confuse it
  assert.deepEqual(parseJson('Here {"q":"Is {this} ok?"} done'), { q: 'Is {this} ok?' });
  assert.deepEqual(parseJson('{"a":1} then {broken'), { a: 1 });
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
  assert.equal(checkGroups({ groups: [[0, 2]] }, 3), null); // 1 missing
  assert.equal(
    checkGroups(
      {
        groups: [
          [0, 1],
          [1, 2],
        ],
      },
      3,
    ),
    null,
  ); // 1 twice
  assert.equal(checkGroups({ groups: [[0, 5]] }, 3), null); // out of range
  assert.equal(checkGroups(null, 3), null);
  // two questions from the same AI in one group: the grouping lumped things together
  assert.deepEqual(checkGroups({ groups: [[0, 1, 2]] }, 3, [0, 0, 1]), [[0, 2], [1]]);
  assert.deepEqual(checkGroups({ groups: [[0, 2], [1]] }, 3, [0, 0, 1]), [[0, 2], [1]]);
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
  assert.deepEqual(out[0], {
    text: 'Could my medicine cause dizziness?',
    pmids: ['111', '333'],
    agree: 3,
    of: 3,
    flagged: false,
  });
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
  assert.deepEqual(
    groups.find((g) => g.includes(3)),
    [3],
  );
});

test('keepGrounded drops frightening conditions the patient never raised', () => {
  const reply = {
    questions: [
      { q: 'Should we check closely for cancer?', pmid: '111' },
      { q: 'Could a bladder stone cause this?', pmid: '222' },
    ],
  };
  assert.deepEqual(
    keepGrounded(reply, allowed, 'I see a pink tinge when I pee').kept.map((x) => x.pmid),
    ['222'],
  );
  assert.equal(keepGrounded(reply, allowed, 'I am scared it is cancer').kept.length, 2);
});

test('parseAbstracts reads labelled sections, entities, and skips articles without one', () => {
  const xml = `<PubmedArticleSet>
<PubmedArticle><MedlineCitation><PMID Version="1">111</PMID><Article><Abstract>
<AbstractText Label="BACKGROUND">Falls &amp; dizziness in <i>older</i> adults.</AbstractText>
<AbstractText Label="RESULTS">Blood pressure dropped &#8805;20 mmHg.</AbstractText></Abstract></Article>
<CommentsCorrectionsList><CommentsCorrections><PMID Version="1">999</PMID></CommentsCorrections></CommentsCorrectionsList></MedlineCitation></PubmedArticle>
<PubmedArticle><MedlineCitation><PMID Version="1">222</PMID><Article><ArticleTitle>No abstract</ArticleTitle></Article></MedlineCitation></PubmedArticle>
</PubmedArticleSet>`;
  const m = parseAbstracts(xml);
  assert.equal(
    m.get('111'),
    'BACKGROUND: Falls & dizziness in older adults. RESULTS: Blood pressure dropped ≥20 mmHg.',
  );
  assert.equal(m.has('222'), false);
  assert.equal(m.has('999'), false);
  assert.ok(
    (
      parseAbstracts(
        `<PubmedArticle><PMID>1</PMID><Abstract><AbstractText>${'word '.repeat(1000)}</AbstractText></Abstract></PubmedArticle>`,
        100,
      ).get('1') || ''
    ).length <= 102,
  );
  assert.equal(parseAbstracts('').size, 0);
});

test('pickIds keeps only candidate studies, in order, without repeats', () => {
  assert.deepEqual(pickIds({ pmids: ['3', 'PMID: 1', '9', '3', 2] }, ['1', '2', '3'], 5), ['3', '1', '2']);
  assert.deepEqual(pickIds({ pmids: ['1', '2', '3'] }, ['1', '2', '3'], 2), ['1', '2']);
  assert.equal(pickIds({ nope: 1 }, ['1'], 5), null);
});

test('unsuitableStudy rejects cancer, palliative, rare, case reports and children unless the worry says so', async () => {
  const { unsuitableStudy } = await import('../api/_grounded.js');
  const worry = 'I get breathless on the stairs and I am stressed at work';
  assert.equal(unsuitableStudy('Breathlessness in advanced cancer: a palliative care review', worry), true);
  assert.equal(unsuitableStudy('Dyspnoea at the end of life', worry), true);
  assert.equal(unsuitableStudy('A rare cause of exertional dyspnea: case report', worry), true);
  assert.equal(unsuitableStudy('Asthma in children', worry), true);
  assert.equal(unsuitableStudy('Exertional dyspnea in primary care: a diagnostic approach', worry), false);
  assert.equal(unsuitableStudy('Anxiety and breathlessness in adults', worry), false);
  // the patient raised it: allowed
  assert.equal(unsuitableStudy('Breathlessness in lung cancer', 'I had lung cancer and now I am breathless'), false);
  assert.equal(unsuitableStudy('Asthma in children', 'my child is wheezing'), false);
});

test('isCauseCheck needs a cause, a check, and room for a physical cause', async () => {
  const { isCauseCheck } = await import('../api/_grounded.js');
  assert.equal(isCauseCheck('What could be causing this, and should my heart or lungs be checked?'), true);
  assert.equal(
    isCauseCheck('Could my new pill be causing this, and should we check my blood pressure standing up?'),
    true,
  );
  assert.equal(isCauseCheck('Should we rule out a problem with my heart?'), true);
  assert.equal(isCauseCheck('Could you check my heart and lungs to find out why?'), true);
  // only anxiety: not enough
  assert.equal(isCauseCheck('Could stress be causing my breathlessness, and should we check my stress levels?'), false);
  // reassurance or coping only
  assert.equal(isCauseCheck('What can I do to feel calmer on the stairs?'), false);
  // a cause without a check
  assert.equal(isCauseCheck('Could my medicine be the cause?'), false);
});
