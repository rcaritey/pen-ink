// POST /api/pilot — the WellHeard pilot's two forms (pen-ink.ca/pilot and /pilot/feedback).
//
//   { kind: "join", ... }      a sign-up     -> wh_pilot_join()          -> text + email to Rama, welcome email to them
//   { kind: "feedback", ... }  after a visit -> wh_pilot_feedback_add()  -> text + email to Rama
//
// Where things go:
// - Rows land in Supabase (pen-ink project, Canada) through two insert-only functions. The
//   tables have row-level security with no policies, so nobody can read them from the web;
//   Rama reads them in Supabase (the wh_pilot_tracker view).
// - Rama's text alert: Twilio when TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM are set,
//   otherwise an email-to-text address in ALERT_SMS_EMAIL (e.g. 4165550123@txt.bell.ca) via Resend.
//   A copy always goes to hello@pen-ink.ca (CONTACT_TO) so nothing is lost if texting isn't set up.
//
// Privacy: these forms ask for contact details only — no health information — and nothing from
// the request is logged here (only error status codes). No npm dependencies on purpose.

import { fromWellHeard, limited } from './_guard.js';

/**
 * The parts of the incoming request this endpoint reads.
 * @typedef {{
 *   method?: string,
 *   headers: Record<string, string | string[] | undefined>,
 *   body?: Record<string, unknown> | string | null,
 *   socket?: { remoteAddress?: string }
 * }} PilotReq
 * @typedef {{ setHeader(name: string, value: string): void, status(code: number): { json(body: unknown): unknown } }} PilotRes
 * @typedef {{ to: string, subject: string, text: string, html?: string, replyTo?: string }} Mail
 * @typedef {Error & { busy?: boolean }} SaveError
 */

const SB_URL = process.env.SUPABASE_URL || 'https://buakvwobwfumigpzvldu.supabase.co';
// Publishable (public) key, the same one the WellHeard pages use. The functions it can call are insert-only.
const SB_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_6qM-aV6OMArnRiCvD-y5vA_a99ssg-q';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
/** @param {unknown} v */
const addrOf = (v) => {
  const m = String(v || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(v || '')).trim();
};
const FROM_ADDR = addrOf(process.env.CONTACT_FROM) || 'forms@pen-ink.ca';
const RAMA_EMAIL = process.env.CONTACT_TO || 'hello@pen-ink.ca';
const RAMA_SMS = process.env.ALERT_SMS_TO || '+14164545597';

const ROLES = {
  patient: 'Patient',
  caregiver: 'Caregiver or family member',
  both: 'Both',
  clinician: 'Clinician',
  other: 'Other',
};
const PREFS = { text: 'Text', call: 'Phone call', email: 'Email' };
const DEVICES = {
  iphone: 'iPhone',
  android: 'Android phone',
  ipad: 'iPad or tablet',
  computer: 'Computer',
  not_sure: 'Not sure',
};
const RECORDING = { worked: 'Worked', problem: 'Had a problem', did_not_try: 'Didn’t try' };
const AGAIN = { yes: 'Yes', maybe: 'Maybe', no: 'No' };

/**
 * @param {unknown} v
 * @param {number} max
 */
const clean = (v, max) =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .replace(/[ \t]+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
/** @param {string} v */
const oneLine = (v) => v.replace(/[\r\n]+/g, ' ').trim();
/** @param {string} v */
const looksLikeEmail = (v) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/.test(v);
/** @param {unknown} v */
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/**
 * v when it is one of the allowed keys, otherwise fallback.
 * @template {Record<string, string>} A
 * @template {string} F
 * @param {unknown} v
 * @param {A} allowed
 * @param {F} fallback
 * @returns {(keyof A & string) | F}
 */
const pick = (v, allowed, fallback) =>
  Object.prototype.hasOwnProperty.call(allowed, /** @type {PropertyKey} */ (v))
    ? /** @type {keyof A & string} */ (v)
    : fallback;

/**
 * @param {unknown} v
 * @returns {string}
 */
function phoneDigits(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d;
}
// Pen & Ink convention: (416) 454-5597
/** @param {string} d */
const showPhone = (d) => (d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);
/** @param {unknown} v */
const rating = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};

/**
 * @param {PilotReq} req
 * @returns {Record<string, unknown>}
 */
function parseBody(req) {
  const b = req.body;
  if (!b) return {};
  if (typeof b === 'object') return b;
  if (typeof b === 'string') {
    const raw = b.trim();
    if (raw.startsWith('{')) {
      try {
        return JSON.parse(raw);
      } catch {
        return {};
      }
    }
    return Object.fromEntries(new URLSearchParams(raw));
  }
  return {};
}

/**
 * @param {string} fn
 * @param {Record<string, unknown>} args
 * @returns {Promise<unknown>}
 */
async function rpc(fn, args) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) {
    const detail = await r.text();
    const err = /** @type {SaveError} */ (new Error(`supabase ${r.status}`));
    err.busy = /busy/.test(detail);
    throw err;
  }
  return r.json();
}

/**
 * @param {Mail} mail
 * @returns {Promise<boolean>}
 */
async function email({ to, subject, text, html, replyTo }) {
  if (!process.env.RESEND_API_KEY) {
    console.error('pilot: RESEND_API_KEY is not set');
    return false;
  }
  const r = await fetch(RESEND_ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: `WellHeard pilot <${FROM_ADDR}>`,
      to: [to],
      subject,
      text,
      ...(html ? { html } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
    }),
  });
  if (!r.ok) console.error('pilot: Resend rejected an email', r.status);
  return r.ok;
}

// Rama's text alert. Short on purpose: no health details ever go in it.
/**
 * @param {string} body
 * @returns {Promise<boolean>}
 */
async function textRama(body) {
  const sid = process.env.TWILIO_ACCOUNT_SID,
    token = process.env.TWILIO_AUTH_TOKEN,
    from = process.env.TWILIO_FROM;
  if (sid && token && from) {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: RAMA_SMS, From: from, Body: body }).toString(),
    });
    if (!r.ok) console.error('pilot: Twilio rejected the text', r.status);
    return r.ok;
  }
  if (process.env.ALERT_SMS_EMAIL) {
    return email({ to: process.env.ALERT_SMS_EMAIL, subject: 'WellHeard', text: body });
  }
  return false;
}

const SITE = 'https://pen-ink.ca';
const F = 'font-family:Georgia,serif;';

/** @param {string} first */
function welcomeEmail(first) {
  const text = [
    `Hi ${first},`,
    '',
    'Thank you for joining the WellHeard pilot. Rama will be in touch within a day or two to set up a short call and help you get started.',
    '',
    `Your getting-started guide: ${SITE}/pilot/welcome/`,
    `WellHeard itself: ${SITE}/Reid`,
    '',
    'Questions any time: text or call Rama at (416) 454-5597, or reply to this email.',
    '',
    'WellHeard writes down what was said at your appointments. It never gives medical advice.',
    '',
    '— Pen & Ink, Toronto',
  ].join('\n');
  const html = `<div style="${F}font-size:17px;line-height:1.55;color:#1B1814;max-width:560px">
<p>Hi ${esc(first)},</p>
<p>Thank you for joining the WellHeard pilot. Rama will be in touch within a day or two to set up a short call and help you get started.</p>
<p><a href="${SITE}/pilot/welcome/" style="color:#8A2E34">Your getting-started guide</a><br><a href="${SITE}/Reid" style="color:#8A2E34">Open WellHeard</a></p>
<p>Questions any time: text or call Rama at <b>(416) 454-5597</b>, or reply to this email.</p>
<p style="font-size:14px;color:#5B5346">WellHeard writes down what was said at your appointments. It never gives medical advice.<br>— Pen &amp; Ink, Toronto</p></div>`;
  return { text, html };
}

/**
 * @param {PilotReq} req
 * @param {PilotRes} res
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }
  if (!fromWellHeard(req)) return res.status(403).json({ ok: false, error: 'Please use the form on pen-ink.ca.' });
  if (limited(req, 'pilot', 8))
    return res
      .status(429)
      .json({ ok: false, error: 'Too many tries. Please wait a few minutes, or text Rama at (416) 454-5597.' });

  const f = parseBody(req);
  if (clean(f.company, 200)) return res.status(200).json({ ok: true }); // honeypot

  const kind = f.kind === 'feedback' ? 'feedback' : 'join';
  const first = oneLine(clean(f.first_name, 80));
  if (!first) return res.status(400).json({ ok: false, field: 'first_name', error: 'Please add your first name.' });

  try {
    if (kind === 'join') {
      const last = oneLine(clean(f.last_name, 80));
      const phone = phoneDigits(f.phone);
      const mail = clean(f.email, 200).toLowerCase();
      const role = pick(f.role, ROLES, '');
      const pref = pick(f.contact_pref, PREFS, 'text');
      if (!role) return res.status(400).json({ ok: false, field: 'role', error: 'Please choose who you are.' });
      if (phone && phone.length !== 10)
        return res
          .status(400)
          .json({ ok: false, field: 'phone', error: 'Please enter a 10-digit phone number, like (416) 555-0123.' });
      if (mail && !looksLikeEmail(mail))
        return res.status(400).json({
          ok: false,
          field: 'email',
          error: 'That email address doesn’t look right. Check it, or leave it empty.',
        });
      if (!phone && !mail)
        return res
          .status(400)
          .json({ ok: false, field: 'phone', error: 'Please add a phone number or an email, so Rama can reach you.' });
      if (pref === 'email' && !mail)
        return res
          .status(400)
          .json({ ok: false, field: 'email', error: 'You chose email — please add your email address.' });
      if (pref !== 'email' && !phone)
        return res
          .status(400)
          .json({ ok: false, field: 'phone', error: 'You chose a text or call — please add your phone number.' });
      if (f.consent !== true && f.consent !== 'yes' && f.consent !== 'on')
        return res
          .status(400)
          .json({ ok: false, field: 'consent', error: 'Please tick the box to say it’s OK for Rama to contact you.' });

      const row = {
        p_first_name: first,
        p_last_name: last,
        p_phone: phone,
        p_email: mail,
        p_role: role,
        p_contact_pref: pref,
        p_device: pick(f.device, DEVICES, 'not_sure'),
        p_next_appointment: oneLine(clean(f.next_appointment, 120)),
        p_heard_from: oneLine(clean(f.heard_from, 120)),
        p_setup_needs: clean(f.setup_needs, 500),
      };
      await rpc('wh_pilot_join', row);

      const reach = pref === 'email' ? mail : showPhone(phone);
      const sms =
        `WellHeard pilot: ${first} ${last}`.trim() +
        ` signed up (${ROLES[role]}). Prefers ${PREFS[pref].toLowerCase()}: ${reach}.`;
      const lines = [
        `Name: ${first} ${last}`.trim(),
        `Who: ${ROLES[role]}`,
        `Phone: ${phone ? showPhone(phone) : '—'}`,
        `Email: ${mail || '—'}`,
        `Best way to reach: ${PREFS[pref]}`,
        `Device: ${DEVICES[row.p_device]}`,
        `Next appointment: ${row.p_next_appointment || '—'}`,
        `Heard about it from: ${row.p_heard_from || '—'}`,
        `Set-up needs: ${row.p_setup_needs || '—'}`,
        '',
        'Next: reach out within a day to book the 15-minute setup call, then move them to "2 contacted" in the tracker.',
      ];
      await Promise.allSettled([
        textRama(sms),
        email({
          to: RAMA_EMAIL,
          subject: `WellHeard pilot sign-up — ${oneLine(`${first} ${last}`)}`,
          text: lines.join('\n'),
          replyTo: mail || undefined,
        }),
        mail
          ? email({ to: mail, subject: 'Welcome to the WellHeard pilot', ...welcomeEmail(first), replyTo: RAMA_EMAIL })
          : null,
      ]);
      return res.status(200).json({ ok: true });
    }

    // feedback
    const contact = oneLine(clean(f.contact, 200));
    const row = {
      p_first_name: first,
      p_contact: contact,
      p_visit_kind: oneLine(clean(f.visit_kind, 120)),
      p_prepare_helpful: rating(f.prepare_helpful),
      p_recording: pick(f.recording, RECORDING, 'did_not_try'),
      p_summary_clear: rating(f.summary_clear),
      p_most_useful: clean(f.most_useful, 2000),
      p_hardest: clean(f.hardest, 2000),
      p_use_again: pick(f.use_again, AGAIN, 'maybe'),
      p_ok_to_call: f.ok_to_call === true || f.ok_to_call === 'yes' || f.ok_to_call === 'on',
    };
    await rpc('wh_pilot_feedback_add', row);
    const sms =
      `WellHeard feedback from ${first}: use again? ${AGAIN[row.p_use_again]}. Recording: ${RECORDING[row.p_recording]}.` +
      (row.p_ok_to_call ? ' OK to call.' : '');
    const lines = [
      `From: ${first}${contact ? ` (${contact})` : ''}`,
      `Visit: ${row.p_visit_kind || '—'}`,
      `Getting ready helped (1–5): ${row.p_prepare_helpful ?? '—'}`,
      `Recording: ${RECORDING[row.p_recording]}`,
      `Summary was clear (1–5): ${row.p_summary_clear ?? '—'}`,
      `Would use again: ${AGAIN[row.p_use_again]}`,
      `OK to call: ${row.p_ok_to_call ? 'Yes' : 'No'}`,
      '',
      'Most useful:',
      row.p_most_useful || '—',
      '',
      'Hardest or most confusing:',
      row.p_hardest || '—',
    ];
    await Promise.allSettled([
      textRama(sms),
      email({ to: RAMA_EMAIL, subject: `WellHeard pilot feedback — ${first}`, text: lines.join('\n') }),
    ]);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('pilot: save failed', /** @type {SaveError} */ (error).message);
    return res.status(/** @type {SaveError} */ (error).busy ? 429 : 502).json({
      ok: false,
      error: 'We couldn’t save that just now. Please try again in a minute, or text Rama at (416) 454-5597.',
    });
  }
}
