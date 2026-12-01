// POST /api/reid4-compare — test page pen-ink.ca/Reid4: three ways of making WellHeard's question list, judged blind.
//
//   { worry, goal?, seeing?, profile?: { ageRange, sex, conditions[], medicines[], allergies[] }, only?: "current", doctorAsks?: true }
//   seeing      "Who are you seeing?" exactly as /Reid sends it (empty: the prompt assumes a family doctor)
//   only        "current" makes just WellHeard's current list, for testing changes to its prompt
//   doctorAsks  also make WellHeard's "what the doctor may ask you" questions (suggest.js clarify mode, first 5)
//
//   current     the exact prompt and model api/suggest.js uses today (one Claude call)
//   multi       the same prompt and inputs sent to the 3 OpenRouter models (REID4_MODELS), then one Claude call
//               merges them into one best list under WellHeard's rules
//   review      the current list, then a second Claude call asks what important question is missing or wrong for
//               this person and returns a revised list within the same limits
//
// Inputs are built the way /Reid builds them (its picture(): worry = "In their own words", goal, conditions,
// medicines, allergies, and "about"), except "about" is the 10-year age range and sex only: never a name, exact
// age, height or weight. Everything goes through the same name-removal step first; if it can't run, nothing is sent.
// No PubMed. Nothing from the request or replies is logged, only counts, times and status codes.
//
// Config (Vercel env vars): ANTHROPIC_API_KEY, PREP_MODEL (as suggest.js), OPENROUTER_API_KEY, REID4_MODELS,
// CLAUDE_PRICE_PER_MTOK = "input,output" US$ per million tokens for PREP_MODEL (for the cost readout only).

import { removePersonalDetails } from './_pii.js';
import { fromWellHeard, limited } from './_guard.js';
import { clean, parseJson, cleanProfile } from './_grounded.js';
import { SYSTEM, CLARIFY, buildPrompt, QUESTION_SCHEMA, tidy, askClaude, suggestionNotes } from './suggest.js';

const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';

const MERGE = `## Three helpers' lists
Three helpers each wrote a list of questions for this same patient, following the rules above. Their lists are below.

## Your job
Merge them into the one best list for this person. Follow every rule above, and in particular:
- 4 to 6 questions, most important first.
- No specialist-only questions about a condition this doctor doesn't manage.
- No repeats: no two questions the doctor would answer in the same breath, and none of the common questions the app already offers.
- Always cover emergency signs: apply section G of the guide, and include one question about which warning signs mean they should get help sooner (call 911, call Health811 or the office, or come back).
Keep the strongest questions, reword where it helps, and drop weak, generic or repeated ones. Add a question only if something important is missing from all three lists.`;

const REVIEW = `## Your first list
You already wrote the list below for this patient.

## Now review it
What important question is missing or wrong for this person? Check the list against everything above: their own words, their goal, their conditions, medicines and allergies, the guide, and section G.
Then write the revised list: replace questions that are wrong, weak, generic or repeated, and add what is missing. Keep every rule above: 4 to 6 questions, most important first.`;

const say = {
  short: 'Please tell us a little more about what’s worrying you — a sentence or two is enough.',
  off: 'This test isn’t switched on yet. Nothing was sent.',
  blocked:
    'We can’t check for names and personal details right now, so nothing was sent. Your words are still here. Try again in a few minutes.',
  failed: 'The lists couldn’t be made this time. Your words are still here. Try again in a minute.',
  busy: 'That’s a lot of requests in a short time. Wait a few minutes, then try again.',
};

/**
 * @typedef {{ q: string, why: string }} Q
 * @typedef {{ questions: Q[], urgent: string, urgentWhy: string, ms: number, cost_micro_usd: number | null, note: string }} ListResult
 * @typedef {import('./_grounded.js').Profile} Profile
 * @typedef {{ method?: string, headers: Record<string, string | undefined>, body?: unknown, socket?: { remoteAddress?: string } }} Req
 * @typedef {{ setHeader(name: string, value: string): void, status(code: number): { json(body: unknown): unknown } }} Res
 */

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** @returns {string[]} */
function models() {
  return String(process.env.REID4_MODELS || '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => /^[a-z0-9-]+\/[\w.:-]+$/i.test(m))
    .slice(0, 3);
}

/**
 * Cost of a Claude call in whole millionths of a US dollar, or null when CLAUDE_PRICE_PER_MTOK isn't set.
 * @param {{ input_tokens?: number, output_tokens?: number, cache_creation_input_tokens?: number, cache_read_input_tokens?: number } | undefined} u
 * @returns {number | null}
 */
export function claudeCost(u) {
  const [inp, out] = String(process.env.CLAUDE_PRICE_PER_MTOK || '')
    .split(',')
    .map((x) => Number(x));
  if (!(inp >= 0 && out >= 0) || !u) return null;
  const input =
    (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1;
  return Math.round(input * inp + (u.output_tokens || 0) * out); // tokens × US$ per million = millionths of a dollar
}

/**
 * The questions and urgency from a reply in QUESTION_SCHEMA's shape.
 * @param {unknown} reply
 */
function read(reply) {
  const r = /** @type {{ questions?: unknown, urgent?: unknown, urgentWhy?: unknown } | null} */ (
    reply && typeof reply === 'object' ? reply : null
  );
  const questions = tidy(
    /** @type {import('./suggest.js').QuestionItem[]} */ (r && Array.isArray(r.questions) ? r.questions : []),
  ).map((x) => ({ q: x.q, why: x.why }));
  const urgent = r && (r.urgent === 'now' || r.urgent === 'today') ? r.urgent : 'none';
  return { questions, urgent, urgentWhy: urgent === 'none' ? '' : clean(r && r.urgentWhy, 160) };
}

/**
 * One Claude call (PREP_MODEL, the same call suggest.js makes), timed and costed.
 * @param {string} user
 * @param {string} [system]  SYSTEM for the patient's questions, CLARIFY for "what the doctor may ask you"
 */
async function claude(user, system = SYSTEM) {
  const t = Date.now();
  /** @type {{ usage?: import('./suggest.js').ClaudeUsage }} */
  const meta = {};
  const reply = await askClaude(system, user, QUESTION_SCHEMA, 2500, undefined, meta);
  return { ...read(reply), reply, ms: Date.now() - t, cost: claudeCost(meta.usage) };
}

/**
 * The same prompt through one OpenRouter model. Returns its questions and cost; throws on failure.
 * @param {string} model
 * @param {string} user
 */
async function openRouter(model, user) {
  const ctl = new AbortController(),
    timer = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch(OPENROUTER, {
      method: 'POST',
      signal: ctl.signal,
      headers: {
        authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'content-type': 'application/json',
        'HTTP-Referer': 'https://pen-ink.ca/Reid4',
        'X-Title': 'WellHeard test',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: user },
        ],
        response_format: { type: 'json_object' },
        max_tokens: 8000,
        usage: { include: true },
        provider: { data_collection: 'deny' },
      }),
    });
    /** @type {{ error?: { code?: unknown }, usage?: { cost?: unknown }, choices?: { message?: { content?: unknown } }[] } | null} */
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) throw new Error(`openrouter ${r.status}`);
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    const { questions } = read(parseJson(msg ? msg.content : ''));
    if (!questions.length) throw new Error('openrouter reply unreadable');
    return { questions, cost: Math.round((Number(data.usage && data.usage.cost) || 0) * 1e6) };
  } finally {
    clearTimeout(timer);
  }
}

/** @param {Q[]} list */
const asText = (list) => list.map((x, i) => `${i + 1}. ${x.q}${x.why ? ` (why: ${x.why})` : ''}`).join('\n');

/**
 * /Reid's picture() for this test: the worry as "In their own words", the goal, and the saved health details.
 * @param {string} worry
 * @param {string} goal
 * @param {Profile | null} profile
 * @param {string} [seeing]  "Who are you seeing?" as /Reid sends it
 * @returns {import('./suggest.js').Picture}
 */
export function pictureFrom(worry, goal, profile, seeing = '') {
  return {
    seeing,
    purpose: '',
    goal,
    about: profile
      ? [profile.ageRange && `${profile.ageRange} years old`, profile.sex].filter(Boolean).join(' · ')
      : '',
    conditions: profile ? profile.conditions.join(', ') : '',
    team: '',
    changes: '',
    allergies: profile ? profile.allergies.join(', ') : '',
    story: worry,
    meds: profile ? profile.medicines : [],
    tell: [],
    ask: [],
    asked: [],
    history: [],
    details: [],
  };
}

/**
 * @param {Req} req
 * @param {Res} res
 */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }
  if (!fromWellHeard(req)) return res.status(403).json({ ok: false, error: 'Use this from WellHeard.' });
  if (limited(req, 'reid4-compare', 10)) return res.status(429).json({ ok: false, error: say.busy });

  /** @type {unknown} */
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body || '{}');
    } catch {
      body = {};
    }
  }
  const b =
    /** @type {{ worry?: unknown, goal?: unknown, seeing?: unknown, profile?: unknown, only?: unknown, doctorAsks?: unknown }} */ (
      body && typeof body === 'object' ? body : {}
    );
  const worry = clean(b.worry, 2000),
    goal = clean(b.goal, 500),
    seeing = clean(b.seeing, 200); // suggest.js LIMITS.seeing
  if (worry.length < 10) return res.status(400).json({ ok: false, field: 'worry', error: say.short });
  const currentOnly = b.only === 'current';

  const list = models();
  if (!process.env.ANTHROPIC_API_KEY || !process.env.PREP_MODEL || !process.env.OPENROUTER_API_KEY || list.length < 2) {
    console.error(
      'Reid4 compare is not set up: ANTHROPIC_API_KEY, PREP_MODEL, OPENROUTER_API_KEY or REID4_MODELS missing',
    );
    return res.status(503).json({ ok: false, error: say.off });
  }

  // Names and personal details out first, the profile too. If that step can't run, nothing is sent.
  const scrubbed = await removePersonalDetails({ worry, goal, seeing, profile: cleanProfile(b.profile) }, 'en');
  if ('blocked' in scrubbed || !scrubbed.body || typeof scrubbed.body.worry !== 'string')
    return res.status(503).json({ ok: false, error: say.blocked });
  const profile = cleanProfile(scrubbed.body.profile);
  const p = pictureFrom(
    scrubbed.body.worry,
    typeof scrubbed.body.goal === 'string' ? scrubbed.body.goal : '',
    profile,
    typeof scrubbed.body.seeing === 'string' ? scrubbed.body.seeing : '',
  );
  // Exactly what suggest.js sends for WellHeard's question list (no focus, English)
  const user = buildPrompt(p) + suggestionNotes('suggest', 'en', 'en', '');

  /** @param {{ questions: Q[], urgent: string, urgentWhy: string }} r @param {number} ms @param {number | null} cost @param {string} [note] @returns {ListResult} */
  const result = (r, ms, cost, note = '') => ({
    questions: r.questions.map((x) => ({ q: scrubbed.restore(x.q), why: scrubbed.restore(x.why) })),
    urgent: r.urgent,
    urgentWhy: r.urgentWhy,
    ms,
    cost_micro_usd: cost,
    note,
  });

  // 1 and 3 (the review builds on 1) run alongside 2
  const currentAndReview = (async () => {
    const first = await claude(user);
    if (!first.questions.length) throw new Error('current list empty');
    const current = result(first, first.ms, first.cost);
    if (currentOnly) return { current, review: null };
    let review;
    try {
      const second = await claude(`${user}\n\n${REVIEW}\n\n${asText(first.questions)}`);
      review = second.questions.length
        ? result(
            second,
            first.ms + second.ms,
            first.cost === null || second.cost === null ? null : first.cost + second.cost,
          )
        : null;
    } catch (e) {
      console.warn('Self-review failed', why(e));
      review = null;
    }
    return { current, review };
  })();

  const multi = (async () => {
    if (currentOnly) return null;
    const t = Date.now();
    const got = await Promise.allSettled(list.map((m) => openRouter(m, user)));
    const ok = got.flatMap((g, i) => {
      if (g.status === 'fulfilled') return [g.value];
      console.warn('Multi-AI model', i + 1, 'did not answer:', why(g.reason));
      return [];
    });
    if (!ok.length) throw new Error('no model answered');
    const lists = ok.map((x, i) => `List ${i + 1}:\n${asText(x.questions)}`).join('\n\n');
    const merged = await claude(`${user}\n\n${MERGE}\n\n${lists}`);
    if (!merged.questions.length) throw new Error('merge empty');
    const orCost = ok.reduce((sum, x) => sum + x.cost, 0);
    return result(
      merged,
      Date.now() - t,
      merged.cost === null ? null : merged.cost + orCost,
      ok.length < list.length ? `${ok.length} of ${list.length} AIs answered` : '',
    );
  })();

  // "What the doctor may ask you": exactly /Reid's clarify call (details and asked empty), first 5 kept as /Reid does
  const doctorAsks = (async () => {
    if (b.doctorAsks !== true) return null;
    const out = await claude(buildPrompt(p) + suggestionNotes('clarify', 'en', 'en', ''), CLARIFY);
    const items = tidy(
      /** @type {import('./suggest.js').QuestionItem[]} */ (
        out.reply &&
        typeof out.reply === 'object' &&
        Array.isArray(/** @type {{ questions?: unknown }} */ (out.reply).questions)
          ? /** @type {{ questions: unknown[] }} */ (out.reply).questions
          : []
      ),
    ).slice(0, 5);
    return {
      questions: items.map((x) => ({ q: scrubbed.restore(x.q), label: scrubbed.restore(x.label) })),
      urgent: out.urgent,
      ms: out.ms,
      cost_micro_usd: out.cost,
    };
  })();

  const [cr, mu, da] = await Promise.allSettled([currentAndReview, multi, doctorAsks]);
  if (da.status === 'rejected') console.error('Doctor-may-ask list failed', why(da.reason));
  const lists = {
    current: cr.status === 'fulfilled' ? cr.value.current : null,
    review: cr.status === 'fulfilled' ? cr.value.review : null,
    multi: mu.status === 'fulfilled' ? mu.value : null,
  };
  if (cr.status === 'rejected') console.error('Current list failed', why(cr.reason));
  if (mu.status === 'rejected') console.error('Multi-AI list failed', why(mu.reason));
  console.info(
    'reid4-compare',
    JSON.stringify({
      profile: !!profile,
      goal: !!goal,
      ok: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, !!v])),
      ms: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v ? v.ms : null])),
    }),
  );
  if (!lists.current && !lists.review && !lists.multi) return res.status(502).json({ ok: false, error: say.failed });
  return res.status(200).json({
    ok: true,
    usedProfile: !!profile,
    seeing: p.seeing || '',
    lists,
    doctorAsks: da.status === 'fulfilled' ? da.value : null,
  });
}
