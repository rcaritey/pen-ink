// Technical problem reports from WellHeard (no answers, no health details): what state the sound was in when
// the app had to stop. They show up in the Vercel runtime logs so problems on real phones can be fixed.
/**
 * @typedef {{ method?: string, body?: unknown }} DiagReq
 * @typedef {{ status(code: number): { end(): unknown } }} DiagRes
 */

/**
 * @param {DiagReq} req
 * @param {DiagRes} res
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  /** @type {Record<string, string>} */
  const keep = {};
  for (const k of [
    'reason',
    'ctx',
    'live',
    'beatAge',
    'track',
    'muted',
    'step',
    'mode',
    'ua',
    'session',
    'clock',
    'v',
  ]) {
    if (body && /** @type {Record<string, unknown>} */ (body)[k] !== undefined)
      keep[k] = String(/** @type {Record<string, unknown>} */ (body)[k]).slice(0, 200);
  }
  console.warn('wellheard-diag ' + JSON.stringify(keep));
  return res.status(204).end();
}
