// /api/meds?q=vyv&lang=en — medicine names approved in Canada, for the spelling list in WellHeard.
// Looks the typed letters up in Health Canada's Drug Product Database (public API, no key).
// Only the letters typed for a medicine name are sent: nothing about the person.
// Results are cached by Vercel for a day, so the same letters aren't looked up twice.

import { fromWellHeard, limited } from './_guard.js';

/**
 * @typedef {{ method?: string, headers: Record<string, string | string[] | undefined>, socket?: { remoteAddress?: string }, query: Record<string, string | string[] | undefined> }} Req
 * @typedef {{ setHeader(name: string, value: string): void, status(code: number): { json(body: unknown): unknown } }} Res
 * @typedef {{ n: string, codes: Array<string | number> }} Candidate one medicine name and the Health Canada drug codes behind it
 */

/** @param {string} s */
const titleCase = (s) =>
  s
    .toLowerCase()
    .replace(/(^|[\s/(-])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\b(Xr|Cr|Er|Sr|La|Hcl|Odt|Xl|Ec)\b/g, (m) => m.toUpperCase());

// active ingredients of everyday products that happen to have a DIN: toothpaste, mouthwash, hand soap and sanitizer, sunscreen, antiperspirant
const CONSUMER_AI =
  /fluoride|monofluorophosphate|triclosan|chloroxylenol|benzalkonium|benzethonium|cetylpyridinium|alcohol|ethanol|isopropanol|hydrogen peroxide|avobenzone|oxybenzone|octocrylene|homosalate|octinoxate|octisalate|octyl|ecamsule|bemotrizinol|bisoctrizole|drometrizole|ensulizole|titanium dioxide|zinc oxide|aluminum (chlorohydrate|zirconium|chloride)|aluminium/i;
const CONSUMER_WORDS =
  /\b(toothpaste|dentifrice|mouthwash|mouth rinse|rince-bouche|hand ?wash|hand soap|savon|soap|sanitizer|sanitiser|désinfectant|nettoyant|sunscreen|écran solaire|spf|lip balm|antiperspirant|deodorant|déodorant|shampoo|shampooing|body wash|foaming|mint|minty|whitening)\b/i;

/**
 * @param {Req} req
 * @param {Res} res
 */
export default async function handler(req, res) {
  if (!fromWellHeard(req)) return res.status(403).json({ error: 'origin' });
  if (limited(req, 'meds', 600)) return res.status(429).json({ error: 'busy' });
  const q = String(req.query.q || '').trim();
  if (q.length < 3 || q.length > 40 || !/^[\p{L}\d .'/-]+$/u.test(q)) return res.status(200).json({ names: [] });
  const lang = req.query.lang === 'fr' ? 'fr' : 'en';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetch(
      `https://health-products.canada.ca/api/drug/drugproduct/?brandname=${encodeURIComponent(q)}&lang=${lang}&type=json`,
      { signal: ctl.signal },
    );
    if (!r.ok) throw new Error(`DPD ${r.status}`);
    const data = await r.json();
    const lq = q.toLowerCase(),
      byName = new Map();
    (Array.isArray(data) ? data : []).forEach((d) => {
      // people's medicines only: Health Canada's list also holds veterinary drugs and disinfectants
      if (d.class_name && !/^(human|humain)/i.test(String(d.class_name))) return;
      // "VYVANSE 30MG" -> "Vyvanse": drop strengths and forms, keep the name
      const n = titleCase(
        String(d.brand_name || '')
          .replace(/\s+\d.*$/, '')
          .replace(/\s+(TABLETS?|CAPSULES?|CAPLETS?|ORAL SOLUTION|INJECTION|SYRUP|SUSPENSION|CHEWABLE)\b.*$/i, '')
          .trim(),
      );
      if (!n || !n.toLowerCase().includes(lq) || CONSUMER_WORDS.test(n)) return;
      const k = n.toLowerCase();
      if (!byName.has(k)) byName.set(k, { n, codes: [] });
      if (d.drug_code) byName.get(k).codes.push(d.drug_code);
    });
    // Toothpaste, hand soap, sanitizer and sunscreen have DINs too (fluoride, antibacterials and sunscreen agents count as drugs
    // in Canada), so "Hello" brought up toothpastes (Rama, 29 Nov). Drop a name when its products only contain those ingredients.
    const cands = [...byName.values()]
      .sort((a, b) => b.n.toLowerCase().startsWith(lq) - a.n.toLowerCase().startsWith(lq) || a.n.length - b.n.length)
      .slice(0, 14);
    /** @param {Candidate} c */
    const consumerOnly = async (c) => {
      const code = c.codes[0];
      if (!code) return false;
      try {
        const ar = await fetch(
          `https://health-products.canada.ca/api/drug/activeingredient/?id=${encodeURIComponent(code)}&lang=en&type=json`,
          { signal: ctl.signal },
        );
        if (!ar.ok) return false;
        const ais = (await ar.json()) || [];
        const list = (Array.isArray(ais) ? ais : [ais]).map((a) => String(a.ingredient_name || '')).filter(Boolean);
        return list.length > 0 && list.every((x) => CONSUMER_AI.test(x));
      } catch (e) {
        console.warn('meds ingredient lookup:', /** @type {{ message?: string }} */ (e).message);
        return false;
      } // can't tell: keep it
    };
    const drop = await Promise.all(cands.map(consumerOnly));
    const names = cands.filter((c, i) => !drop[i]).map((c) => c.n);
    names.sort((a, b) => b.toLowerCase().startsWith(lq) - a.toLowerCase().startsWith(lq) || a.length - b.length);
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json({ names: names.slice(0, 8) });
  } catch (e) {
    console.warn('meds lookup:', /** @type {{ message?: string }} */ (e).message);
    return res.status(200).json({ names: [] });
  } finally {
    clearTimeout(timer);
  }
}
