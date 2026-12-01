// Pure helpers for /Reid4 (grounded questions): checking what the AIs send back and merging it.
// No network calls here, so it can be tested (test/grounded.test.js).
// Files starting with "_" in /api are not deployed as endpoints.

/** @typedef {{ q: string, pmid: string, from: number }} Question  `from` is the AI's position (never its name) */
/** @typedef {{ text: string, pmids: string[], agree: number, of: number, flagged: boolean }} Merged */

const STOP = new Set(
  (
    'about above after again also been being could does doing down during each from have having here into just like more most much must only other over same should since some such than that their them then there these they this those through very what when where which while will with would your yours mine myself ' +
    'doctor really still because before getting going worried worry think feel feeling things thing week weeks month months year years days lately recently started'
  ).split(' '),
);

/**
 * Remove control characters, squash spaces, trim, cut to `max`. Non-strings become ''.
 * @param {unknown} v
 * @param {number} max
 * @returns {string}
 */
export function clean(v, max) {
  return typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
}

/**
 * Each balanced top-level {...} in a text, in order (braces inside strings are skipped).
 * @param {string} text
 * @returns {string[]}
 */
function objectsIn(text) {
  /** @type {string[]} */
  const out = [];
  let depth = 0,
    start = -1,
    inString = false,
    escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"' && depth > 0) inString = true;
    else if (c === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (c === '}' && depth > 0) {
      depth--;
      if (depth === 0) out.push(text.slice(start, i + 1));
    }
  }
  return out;
}

/**
 * Read JSON from a model reply, allowing ```json fences or text around the object. When a model writes an answer,
 * then corrects itself ("Wait… Corrected:") with a second one, the last readable object wins. Null when unreadable.
 * @param {unknown} text
 * @returns {unknown}
 */
export function parseJson(text) {
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    // not plain JSON: look for the objects inside
  }
  const found = objectsIn(text);
  for (let i = found.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(found[i]);
    } catch {
      // that one wasn't valid JSON: try the one before
    }
  }
  return null;
}

/**
 * The array at `key` of a parsed reply, or null.
 * @param {unknown} reply
 * @param {string} key
 * @returns {unknown[] | null}
 */
function listAt(reply, key) {
  if (!reply || typeof reply !== 'object') return null;
  const v = /** @type {Record<string, unknown>} */ (reply)[key];
  return Array.isArray(v) ? v : null;
}

/**
 * A field of an unknown object, or undefined.
 * @param {unknown} o
 * @param {string} key
 * @returns {unknown}
 */
function fieldOf(o, key) {
  return o && typeof o === 'object' ? /** @type {Record<string, unknown>} */ (o)[key] : undefined;
}

/**
 * A PubMed ID from "12345678", 12345678 or "PMID: 12345678"; '' when it isn't one.
 * @param {unknown} v
 * @returns {string}
 */
export function pmidOf(v) {
  const m = String(v ?? '')
    .trim()
    .match(/^(?:PMID:?\s*)?(\d{1,9})$/i);
  return m ? m[1] : '';
}

// Frightening conditions an AI must not bring up unless the patient did (checked here, not left to the prompt)
const SCARY =
  /\b(cancer\w*|tumou?rs?|malignan\w*|carcinoma\w*|metasta\w*|leuka?emia|lymphoma|neoplasm\w*|oncolog\w*|stroke|dementia|fatal|terminal\w*|death|dying)\b/gi;

// Studies that don't fit a general adult patient unless the worry says so: the frightening conditions above,
// plus palliative and end-of-life care, rare conditions and single cases, children, pregnancy.
const NOT_GENERAL =
  /\b(palliative|hospice|end[- ]of[- ]life|rare|orphan|case reports?|pa?ediatric\w*|child(ren|hood)?|infants?|neonat\w*|pregnan\w*)\b/gi;

/**
 * Words matched by `re` in `text` that the worry never mentions.
 * @param {string} text
 * @param {string} worry
 * @param {RegExp} re  a /g regex
 * @returns {string[]}
 */
function unraised(text, worry, re) {
  const said = String(worry || '').toLowerCase();
  return (String(text).match(re) || []).filter(
    (w) =>
      !said.includes(
        w
          .toLowerCase()
          .replace(/(ren|hood|s)$/, '')
          .replace(/[- ]/g, ' '),
      ),
  );
}

/**
 * True when the question names a frightening condition the worry never mentions.
 * @param {string} q
 * @param {string} worry
 * @returns {boolean}
 */
export function scaryUnraised(q, worry) {
  return unraised(q, worry, SCARY).length > 0;
}

/**
 * True when a study's title is about cancer, palliative or end-of-life care, a rare condition, a single case,
 * children or pregnancy, and the worry doesn't mention that.
 * @param {string} title
 * @param {string} worry
 * @returns {boolean}
 */
export function unsuitableStudy(title, worry) {
  return unraised(title, worry, SCARY).length > 0 || unraised(title, worry, NOT_GENERAL).length > 0;
}

const CAUSE =
  /\b(caus\w*|reasons?|why|find out|behind|due to|related to|coming from|because of|rule out|what else|could (this|it|that|my)|might (this|it|my)|is (this|it) (from|my))\b/i;
const CHECK =
  /\b(check\w*|test\w*|exam\w*|look(ed)? (at|into)|rule out|scan\w*|investigat\w*|measur\w*|x-?rays?|ecg|ekg|blood ?work)\b/i;
const MIND = /\b(stress\w*|anxi\w*|panic\w*|nerves|worr\w*|mental\w*|mood)\b/i;
const BODY =
  /\b(heart|lungs?|chest|blood|medic\w*|pills?|drugs?|doses?|thyroid|iron|ana?emi\w*|kidneys?|bladder|urine|infections?|stones?|prostate|brain|nerves? damage|sugar|diabet\w*|physical\w*|levodopa|body)\b/i;

/**
 * True when the question asks the doctor what could be causing this AND whether it should be checked,
 * and isn't only about stress or anxiety (it must leave room for a physical cause).
 * @param {string} q
 * @returns {boolean}
 */
export function isCauseCheck(q) {
  return CAUSE.test(q) && CHECK.test(q) && (!MIND.test(q) || BODY.test(q));
}

/**
 * Keep only questions that cite one of the supplied PubMed IDs (and don't raise a frightening condition the patient didn't).
 * @param {unknown} reply  parsed model reply, expected { questions: [{ q, pmid }] }
 * @param {Set<string>} allowed  the PubMed IDs that were sent to the model
 * @param {string} [worry]  what the patient wrote (plus their saved conditions, which count as raised)
 * @param {string[]} [allergies]  questions naming one of these (or its drug family) are dropped
 * @returns {{ kept: {q: string, pmid: string}[], dropped: number }}
 */
export function keepGrounded(reply, allowed, worry = '', allergies = []) {
  const list = listAt(reply, 'questions') || [];
  /** @type {{q: string, pmid: string}[]} */
  const kept = [];
  const seen = new Set();
  let dropped = 0;
  for (const item of list) {
    const q = clean(fieldOf(item, 'q'), 300),
      pmid = pmidOf(fieldOf(item, 'pmid'));
    const key = q.toLowerCase();
    if (
      q.length < 8 ||
      !q.endsWith('?') ||
      !pmid ||
      !allowed.has(pmid) ||
      seen.has(key) ||
      scaryUnraised(q, worry) ||
      allergyConflict(q, allergies)
    ) {
      dropped++;
      continue;
    }
    seen.add(key);
    kept.push({ q, pmid });
  }
  if (kept.length > 5) {
    dropped += kept.length - 5;
    kept.length = 5;
  }
  return { kept, dropped };
}

/**
 * A safe PubMed search from a model's suggestion: letters, numbers, quotes, brackets, hyphens only. '' when unusable.
 * @param {unknown} v
 * @returns {string}
 */
export function safeQuery(v) {
  const q = clean(v, 200);
  if (!q || /[^\p{L}\p{N}\s"'()\-/,]/u.test(q)) return '';
  if (!/[\p{L}]{3,}/u.test(q)) return '';
  return q;
}

/**
 * Fallback search when no model could write one: the longest few meaningful words, joined with AND.
 * @param {string} text
 * @param {number} [count]
 * @returns {string}
 */
export function keywordQuery(text, count = 3) {
  const words = [
    ...new Set(
      clean(text, 2000)
        .toLowerCase()
        .match(/[\p{L}]{4,}/gu) || [],
    ),
  ].filter((w) => !STOP.has(w));
  return words
    .sort((a, b) => b.length - a.length)
    .slice(0, count)
    .join(' AND ');
}

/**
 * Check the grouping a model returned: every question number exactly once. A group never keeps two questions from
 * the same AI (an AI doesn't ask the same thing twice, so that means the grouping lumped things together): the
 * first question from each AI stays, and the extra ones become groups of their own.
 * @param {unknown} reply
 * @param {number} total
 * @param {number[]} [writers]  writers[i] = which AI wrote question i
 * @returns {number[][] | null} null when the grouping is unusable
 */
export function checkGroups(reply, total, writers) {
  const groups = listAt(reply, 'groups');
  if (!groups) return null;
  const seen = new Set();
  /** @type {number[][]} */
  const out = [],
    extra = [];
  for (const g of groups) {
    if (!Array.isArray(g) || !g.length) return null;
    /** @type {number[]} */
    const ids = [];
    for (const n of g) {
      if (!Number.isInteger(n) || n < 0 || n >= total || seen.has(n)) return null;
      seen.add(n);
      ids.push(n);
    }
    if (writers) {
      const used = new Set();
      /** @type {number[]} */
      const keep = [];
      for (const i of ids) {
        if (used.has(writers[i])) extra.push([i]);
        else {
          used.add(writers[i]);
          keep.push(i);
        }
      }
      out.push(keep);
    } else out.push(ids);
  }
  return seen.size === total ? out.concat(extra) : null;
}

/**
 * @param {string} q
 * @returns {Set<string>}
 */
const words = (q) => new Set((q.toLowerCase().match(/[\p{L}]{4,}/gu) || []).filter((w) => !STOP.has(w)));

/**
 * Fallback grouping by shared words (used only when the grouping call fails). Never groups two questions from the same AI.
 * @param {Question[]} questions
 * @param {number} [threshold]
 * @returns {number[][]}
 */
export function groupByWords(questions, threshold = 0.5) {
  const parent = questions.map((_, i) => i);
  /** @type {(i: number) => number} */
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const sets = questions.map((x) => words(x.q));
  for (let i = 0; i < questions.length; i++) {
    for (let j = i + 1; j < questions.length; j++) {
      if (questions[i].from === questions[j].from) continue;
      const a = sets[i],
        b = sets[j];
      const shared = [...a].filter((w) => b.has(w)).length,
        all = new Set([...a, ...b]).size;
      if (all && shared / all >= threshold) parent[find(j)] = find(i);
    }
  }
  /** @type {Map<number, number[]>} */
  const byRoot = new Map();
  questions.forEach((_, i) => {
    const r = find(i);
    const g = byRoot.get(r) || [];
    g.push(i);
    byRoot.set(r, g);
  });
  return [...byRoot.values()];
}

/**
 * Merge grouped questions into one list.
 * @param {Question[]} questions
 * @param {number[][]} groups
 * @param {number} answered  how many AIs sent back at least one usable question
 * @returns {Merged[]}
 */
export function mergeGroups(questions, groups, answered) {
  const out = groups.map((g) => {
    const items = g.map((i) => questions[i]).sort((a, b) => a.from - b.from);
    const agree = new Set(items.map((x) => x.from)).size;
    return {
      text: items[0].q,
      pmids: [...new Set(items.map((x) => x.pmid))],
      agree,
      of: answered,
      // the AIs disagreed: only one of them thought this question mattered
      flagged: answered >= 2 && agree === 1,
      first: Math.min(...g),
    };
  });
  out.sort((a, b) => b.agree - a.agree || a.first - b.first);
  return out.map(({ text, pmids, agree, of, flagged }) => ({ text, pmids, agree, of, flagged }));
}

/** @type {Record<string, string>} */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/**
 * @param {string} s
 * @returns {string}
 */
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_m, /** @type {string} */ e) =>
    e[0] === '#'
      ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
      : ENTITIES[e.toLowerCase()],
  );

/**
 * Abstracts from a PubMed efetch reply (XML, rettype=abstract), keyed by PubMed ID.
 * Section labels (Background, Results…) are kept; long abstracts are cut to `max` characters.
 * @param {string} xml
 * @param {number} [max]
 * @returns {Map<string, string>}
 */
export function parseAbstracts(xml, max = 1800) {
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const art of String(xml || '')
    .split(/<PubmedArticle[\s>]/)
    .slice(1)) {
    const id = (art.match(/<PMID[^>]*>(\d{1,9})<\/PMID>/) || [])[1];
    const block = (art.match(/<Abstract>([\s\S]*?)<\/Abstract>/) || [])[1];
    if (!id || !block) continue;
    const parts = [...block.matchAll(/<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/g)]
      .map(([, attrs, body]) => {
        const label = (attrs.match(/Label="([^"]+)"/) || [])[1];
        const text = clean(decode(body.replace(/<[^>]+>/g, '')), 5000);
        return text ? (label ? `${decode(label)}: ${text}` : text) : '';
      })
      .filter(Boolean);
    let text = parts.join(' ');
    if (text.length > max) text = text.slice(0, text.lastIndexOf(' ', max)) + ' …';
    if (text) out.set(id, text);
  }
  return out;
}

/**
 * The study IDs an AI picked, kept only if they were among the candidates; at most `max`, no repeats.
 * @param {unknown} reply
 * @param {string[]} candidates
 * @param {number} max
 * @returns {string[] | null} null when the reply is unusable
 */
export function pickIds(reply, candidates, max) {
  const list = listAt(reply, 'pmids');
  if (!list) return null;
  const ok = new Set(candidates);
  /** @type {string[]} */
  const out = [];
  for (const v of list) {
    const id = pmidOf(v);
    if (id && ok.has(id) && !out.includes(id)) out.push(id);
  }
  return out.slice(0, max);
}

/** @typedef {{ ageRange: string, sex: string, conditions: string[], medicines: string[], allergies: string[] }} Profile */

/**
 * @param {unknown} v
 * @param {number} max
 * @returns {string[]}
 */
function textList(v, max) {
  return (Array.isArray(v) ? v : [])
    .map((x) => clean(x, 80))
    .filter(Boolean)
    .slice(0, max);
}

/**
 * The saved health details sent by the page, checked. Only a 10-year age range, sex, conditions, medicines and
 * allergies are kept; anything else (a name, an exact age, height, weight) is ignored. Null when nothing is left.
 * @param {unknown} raw
 * @returns {Profile | null}
 */
export function cleanProfile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const r = /** @type {Record<string, unknown>} */ (raw);
  const m = typeof r.ageRange === 'string' ? r.ageRange.match(/^(\d{1,3})-(\d{1,3})$/) : null;
  const lo = m ? Number(m[1]) : NaN;
  const ageRange = m && lo % 10 === 0 && Number(m[2]) === lo + 9 && lo <= 120 ? `${lo}-${lo + 9}` : '';
  const sex = ['female', 'male', 'another gender'].includes(String(r.sex)) ? String(r.sex) : '';
  /** @type {Profile} */
  const p = {
    ageRange,
    sex,
    conditions: textList(r.conditions, 10),
    medicines: textList(r.medicines, 20),
    allergies: textList(r.allergies, 10),
  };
  return p.ageRange || p.sex || p.conditions.length || p.medicines.length || p.allergies.length ? p : null;
}

/**
 * The profile as a few plain lines for the AIs.
 * @param {Profile} p
 * @returns {string}
 */
export function profileText(p) {
  return [
    p.ageRange && `Age: ${p.ageRange}`,
    p.sex && `Sex: ${p.sex}`,
    p.conditions.length && `Health conditions: ${p.conditions.join('; ')}`,
    p.medicines.length && `Medicines: ${p.medicines.join('; ')}`,
    p.allergies.length && `Allergies (never suggest these): ${p.allergies.join('; ')}`,
  ]
    .filter(Boolean)
    .join('\n');
}

// Common allergy families: the allergy as people say it -> drug names in that family
/** @type {Record<string, string[]>} */
const ALLERGY_FAMILIES = {
  sulfa: [
    'sulfa',
    'sulpha',
    'sulfonamide',
    'sulfamethoxazole',
    'co-trimoxazole',
    'cotrimoxazole',
    'bactrim',
    'septra',
    'sulfasalazine',
    'sulfadiazine',
  ],
  penicillin: ['penicillin', 'amoxicillin', 'ampicillin', 'cloxacillin', 'piperacillin', 'augmentin', 'amoxiclav'],
  codeine: ['codeine', 'tylenol 3', 'tylenol #3'],
  aspirin: ['aspirin', 'asa', 'acetylsalicylic'],
  nsaid: ['nsaid', 'ibuprofen', 'naproxen', 'advil', 'motrin', 'aleve', 'diclofenac', 'celecoxib'],
  latex: ['latex'],
  iodine: ['iodine', 'contrast dye', 'iodinated'],
};

/**
 * True when a question names something the person is allergic to (or a drug in that family), unless the question
 * is itself about the allergy ("Since I'm allergic to sulfa, is this safe?").
 * @param {string} q
 * @param {string[]} allergies
 * @returns {boolean}
 */
export function allergyConflict(q, allergies) {
  const text = q.toLowerCase();
  if (/\ballerg/.test(text)) return false;
  return allergies.some((a) => {
    const said = a.toLowerCase();
    const family = Object.entries(ALLERGY_FAMILIES).find(
      ([k, names]) => said.includes(k) || names.some((n) => said.includes(n)),
    );
    const names = family ? family[1] : [said.replace(/\s*(drugs?|medicines?|allergy)$/, '').trim()];
    return names.some((n) => n.length >= 3 && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text));
  });
}
