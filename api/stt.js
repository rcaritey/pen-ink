// /api/stt — turns what the person says into words, for the appointment prep tool (/prep).
// GET  -> {on:true|false}  (is the service set up?)
// POST ?lang=en|fr, body = one spoken phrase as 16 kHz mono 16-bit WAV -> {ok:true, text}
//
// Uses Microsoft Azure AI Speech in the Canada Central region (same key as /api/tts), so the
// sound is processed in Canada. Replaces the browser's own speech recognition, which sends
// the sound to Apple (Safari) or Google (Chrome).
// Privacy: real-time recognition; Azure does not store the audio. Nothing from the request
// or the reply is logged here, only error status codes.
// No npm dependencies on purpose, same as the other functions.

import { LANGS } from './_langs.js';
import { fromWellHeard, limited } from './_guard.js';

const MAX_BYTES = 2_100_000; // about 65 seconds of 16 kHz mono 16-bit audio; Azure's limit is 60 s

/**
 * The request is also the stream of the uploaded audio, read in Buffer chunks.
 * @typedef {AsyncIterable<Buffer> & { method?: string, headers: Record<string, string | string[] | undefined>, socket?: { remoteAddress?: string }, query: Record<string, string | string[] | undefined> }} Req
 * @typedef {{ setHeader(name: string, value: string): void, status(code: number): { json(body: unknown): unknown } }} Res
 */

/**
 * @param {AsyncIterable<Buffer>} req
 * @returns {Promise<Buffer<ArrayBuffer>>}
 */
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BYTES) throw Object.assign(new Error('too big'), { code: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

/**
 * @param {Req} req
 * @param {Res} res
 */
export default async function handler(req, res) {
  const key = process.env.AZURE_SPEECH_KEY;
  const region = process.env.AZURE_SPEECH_REGION || 'canadacentral';
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') return res.status(200).json({ on: !!key });
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!key) return res.status(503).json({ error: 'off' });
  if (!fromWellHeard(req)) return res.status(403).json({ error: 'origin' });
  if (limited(req, 'stt', 400)) return res.status(429).json({ error: 'busy' });

  const want = req.query && String(req.query.lang || '');
  const lang =
    (LANGS[/** @type {keyof typeof LANGS} */ (want)] && LANGS[/** @type {keyof typeof LANGS} */ (want)][1]) ||
    (/^[a-z]{2,3}-[A-Z]{2}$/.test(want) && Object.values(LANGS).some((l) => l[1] === want) ? want : 'en-CA');
  let audio;
  try {
    audio = await readBody(req);
  } catch (err) {
    return res.status(/** @type {{ code?: number }} */ (err).code === 413 ? 413 : 400).json({ error: 'body' });
  }
  // a WAV header is 44 bytes; anything under a tenth of a second is not speech
  if (audio.length < 44 + 3200 || audio.toString('ascii', 0, 4) !== 'RIFF')
    return res.status(400).json({ error: 'audio' });

  try {
    const url =
      `https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1` +
      `?language=${lang}&format=simple&profanity=raw`;
    const send = () =>
      fetch(url, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
          Accept: 'application/json',
          'User-Agent': 'pen-ink-prep',
        },
        body: audio,
      });
    let r = await send();
    // Microsoft busy ("too many requests") or a passing hiccup: wait a moment and try twice more, so the words aren't lost
    for (let i = 0; i < 2 && (r.status === 429 || r.status >= 500); i++) {
      const wait = Math.min(2000, (Number(r.headers.get('retry-after')) || 0) * 1000 || 600 * (i + 1));
      await new Promise((ok) => setTimeout(ok, wait));
      r = await send();
    }
    if (!r.ok) {
      console.error('stt upstream', r.status);
      return res.status(502).json({ error: 'upstream' });
    }
    const d = await r.json().catch(() => ({}));
    // NoMatch / InitialSilenceTimeout: heard sound but no words. Not an error.
    const text = d.RecognitionStatus === 'Success' ? String(d.DisplayText || '').trim() : '';
    return res.status(200).json({ ok: true, text });
  } catch (err) {
    console.error('stt failed', err && /** @type {{ name?: string }} */ (err).name);
    return res.status(502).json({ error: 'failed' });
  }
}
