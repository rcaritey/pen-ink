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
  /\b(cancer\w*|tumou?rs?|malignan\w*|carcinoma\w*|metasta\w*|leuka?emia|lymphoma|neoplasm\w*|stroke|dementia|fatal|terminal|death|dying)\b/gi;

/**
 * True when the question names a frightening condition the worry never mentions.
 * @param {string} q
 * @param {string} worry
 * @returns {boolean}
 */
export function scaryUnraised(q, worry) {
  const said = String(worry || '').toLowerCase();
  return (String(q).match(SCARY) || []).some((w) => !said.includes(w.toLowerCase().replace(/s$/, '')));
}

/**
 * Keep only questions that cite one of the supplied PubMed IDs (and don't raise a frightening condition the patient didn't).
 * @param {unknown} reply  parsed model reply, expected { questions: [{ q, pmid }] }
 * @param {Set<string>} allowed  the PubMed IDs that were sent to the model
 * @param {string} [worry]  what the patient wrote
 * @returns {{ kept: {q: string, pmid: string}[], dropped: number }}
 */
export function keepGrounded(reply, allowed, worry = '') {
  const list = listAt(reply, 'questions') || [];
  /** @type {{q: string, pmid: string}[]} */
  const kept = [];
  const seen = new Set();
  let dropped = 0;
  for (const item of list) {
    const q = clean(fieldOf(item, 'q'), 300),
      pmid = pmidOf(fieldOf(item, 'pmid'));
    const key = q.toLowerCase();
    if (q.length < 8 || !q.endsWith('?') || !pmid || !allowed.has(pmid) || seen.has(key) || scaryUnraised(q, worry)) {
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
 * Check the grouping a model returned: every question number exactly once.
 * @param {unknown} reply
 * @param {number} total
 * @returns {number[][] | null} null when the grouping is unusable
 */
export function checkGroups(reply, total) {
  const groups = listAt(reply, 'groups');
  if (!groups) return null;
  const seen = new Set();
  /** @type {number[][]} */
  const out = [];
  for (const g of groups) {
    if (!Array.isArray(g) || !g.length) return null;
    /** @type {number[]} */
    const ids = [];
    for (const n of g) {
      if (!Number.isInteger(n) || n < 0 || n >= total || seen.has(n)) return null;
      seen.add(n);
      ids.push(n);
    }
    out.push(ids);
  }
  return seen.size === total ? out : null;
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
