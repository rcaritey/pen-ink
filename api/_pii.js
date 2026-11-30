// Removes names and contact details from what WellHeard sends to Claude.
// Uses Azure AI Language (personal information detection) in Canada.
// Switched on only when AZURE_LANGUAGE_KEY and AZURE_LANGUAGE_ENDPOINT are
// set in Vercel. Fails closed (25 Nov 2026, Rama: "stop sending until it's back"):
// if the keys are missing, or Azure can't be reached or skips any piece of text,
// the result is marked blocked and nothing goes to Claude.

/**
 * One personal detail Azure found in a piece of text.
 * @typedef {{ category: string, offset: number, length: number }} Entity
 */
/**
 * Azure's answer for one piece of text.
 * @typedef {{ id: string, entities?: Entity[] }} AnalysedDoc
 */
/**
 * One piece of text sent to Azure.
 * @typedef {{ id: string, language: string, text: string }} AzureDoc
 */
/**
 * A piece of text found in the body, how to put a new version back, and its pieces for Azure.
 * @typedef {{ text: string, set: (t: string) => void, parts: string[] }} Slot
 */
/**
 * Returned when nothing may be sent to Claude.
 * @typedef {{ blocked: true, body: null, restore: (t: string) => string }} Blocked
 */
/**
 * Returned when the body is safe to send: a copy with personal details swapped for tags.
 * @template T
 * @typedef {{ blocked?: undefined, body: T, restore: (text: string, inJson?: boolean) => string }} Scrubbed
 */

const KEEP = new Set(['mode', 'lang', 'docLang', 'focus']);
/** @param {string} c */
const HIDE = (c) => c === 'Person' || c === 'PhoneNumber' || c === 'Email' || c === 'Address' || /^CA/.test(c);
/** @type {Record<string, string | undefined>} */
const LANG = { fr: 'fr', es: 'es', de: 'de', it: 'it', pt: 'pt', ja: 'ja', ko: 'ko', zh: 'zh-hans' };
const MAX = 5000; // Azure takes up to 5,120 characters per piece

/**
 * @param {string} text
 * @returns {string[]}
 */
function pieces(text) {
  /** @type {string[]} */
  const out = [];
  let rest = text;
  while (rest.length > MAX) {
    let cut = rest.lastIndexOf(' ', MAX);
    if (cut < MAX / 2) cut = MAX;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  out.push(rest);
  return out;
}

/**
 * @param {AzureDoc[]} docs
 * @param {string} endpoint
 * @param {string} key
 * @returns {Promise<AnalysedDoc[]>}
 */
async function analyse(docs, endpoint, key) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(`${endpoint.replace(/\/+$/, '')}/language/:analyze-text?api-version=2023-04-01`, {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'Ocp-Apim-Subscription-Key': key },
      body: JSON.stringify({
        kind: 'PiiEntityRecognition',
        analysisInput: { documents: docs },
        parameters: { modelVersion: 'latest', stringIndexType: 'Utf16CodeUnit' },
      }),
    });
    if (!r.ok) throw new Error(`Azure Language ${r.status}`);
    const d = await r.json();
    return (d.results && d.results.documents) || [];
  } finally {
    clearTimeout(timer);
  }
}

// Returns { body, restore }: body has each detail swapped for a tag like
// [P1]; restore(text) puts the real details back into Claude's reply here on
// the server, so Claude never sees them but the person still does.
/**
 * @template T
 * @param {T} body
 * @param {unknown} [lang]
 * @returns {Promise<Blocked | Scrubbed<T>>}
 */
export async function removePersonalDetails(body, lang) {
  /** @type {Scrubbed<T>} */
  const none = { body: body && typeof body === 'object' ? JSON.parse(JSON.stringify(body)) : body, restore: (t) => t }; // always a copy
  /** @type {Blocked} */
  const blocked = { blocked: true, body: null, restore: (t) => t };
  const key = process.env.AZURE_LANGUAGE_KEY,
    endpoint = process.env.AZURE_LANGUAGE_ENDPOINT;
  if (!body || typeof body !== 'object') return none;
  if (!key || !endpoint) {
    console.error('Personal detail removal is not set up: AZURE_LANGUAGE_KEY / AZURE_LANGUAGE_ENDPOINT missing');
    return blocked;
  }
  const language = LANG[/** @type {string} */ (lang)] || 'en';

  // gather every piece of text, remembering where it came from
  /** @type {Slot[]} */
  const slots = [];
  /**
   * @param {unknown} v
   * @param {((t: string) => void) | null} set
   */
  const walk = (v, set) => {
    if (typeof v === 'string') {
      if (v.trim().length >= 3) slots.push(/** @type {Slot} */ ({ text: v, set }));
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) =>
        walk(x, (t) => {
          v[i] = t;
        }),
      );
      return;
    }
    if (v && typeof v === 'object')
      Object.keys(v).forEach((k) => {
        if (!KEEP.has(k))
          walk(/** @type {Record<string, unknown>} */ (v)[k], (t) => {
            /** @type {Record<string, unknown>} */ (v)[k] = t;
          });
      });
  };
  const copy = JSON.parse(JSON.stringify(body));
  walk(copy, null);
  if (!slots.length) return none;

  /** @type {AzureDoc[]} */
  const docs = [];
  slots.forEach((s, si) => {
    s.parts = pieces(s.text);
    s.parts.forEach((p, pi) => docs.push({ id: `${si}.${pi}`, language, text: p }));
  });

  try {
    const batches = [];
    for (let i = 0; i < docs.length; i += 5) batches.push(analyse(docs.slice(i, i + 5), endpoint, key));
    const found = /** @type {Record<string, Entity[] | undefined>} */ ({}),
      tagOf = /** @type {Map<string, string>} */ (new Map()),
      real = /** @type {Record<string, string>} */ ({});
    /** @param {string} text */
    const tag = (text) => {
      const k = text.toLowerCase();
      if (!tagOf.has(k)) {
        const t = `[P${tagOf.size + 1}]`;
        tagOf.set(k, t);
        real[t] = text;
      }
      return tagOf.get(k);
    };
    (await Promise.all(batches)).flat().forEach((d) => {
      found[d.id] = d.entities || [];
    });
    const missed = docs.filter((d) => !found[d.id]).length; // Azure skipped a piece: don't send it unchecked
    if (missed) throw new Error(`${missed} piece(s) not checked`);
    slots.forEach((s, si) => {
      const fixed = s.parts.map((p, pi) => {
        const ents = (found[`${si}.${pi}`] || []).filter((e) => HIDE(e.category)).sort((a, b) => b.offset - a.offset);
        let t = p;
        ents.forEach((e) => {
          t = t.slice(0, e.offset) + tag(t.slice(e.offset, e.offset + e.length)) + t.slice(e.offset + e.length);
        });
        return t;
      });
      s.set(fixed.join(''));
    });
    /**
     * @param {unknown} text
     * @param {boolean} [inJson]
     */
    const restore = (text, inJson) =>
      String(text).replace(/\[P(\d+)\]/g, (m) =>
        real[m] === undefined ? m : inJson ? JSON.stringify(real[m]).slice(1, -1) : real[m],
      );
    return { body: copy, restore };
  } catch (e) {
    console.error('Personal detail removal failed, nothing sent:', /** @type {Error} */ (e).message);
    return blocked;
  }
}
