// pen-ink.ca/Reid4 — the health details already saved by WellHeard (/Reid) on this device.
// Only these leave the device, and only when the person hasn't switched them off:
//   age as a 10-year range, sex, health conditions, medicines, allergies.
// Never the name, exact age, height or weight.
// Sets window.WHProfile = { read, fromSaved, readGoal, readSeeing, bindBox } (plain script, no build step; also loadable in tests).
/**
 * @typedef {{ ageRange: string, sex: string, conditions: string[], medicines: string[], allergies: string[] }} Profile
 * @typedef {{ name?: unknown, amount?: unknown, unit?: unknown }} SavedMed
 * @typedef {{ answers?: Record<string, unknown>, medsList?: unknown }} SavedStore
 */
(function (/** @type {{ localStorage: Storage, WHProfile?: unknown }} */ root) {
  'use strict';
  var ABOUT_KEY = 'wellheard-about'; // /Reid: { age, sex, sexOther, ft, inch, cm, lb, kg, … }
  var STORE_KEY = 'wellheard-new-v1'; // /Reid: { answers: { conditions, meds, allergies, … }, medsList: [{ name, amount, unit }] }
  var NONE = /^(none( known| yet)?|no|nothing|n\/a|another (condition|allergy))\.?$/i;
  /** @type {Record<string, string>} */
  var SEX = { female: 'female', male: 'male', other: 'another gender' }; // 'none' = prefer not to say: not sent

  /**
   * @param {unknown} text
   * @param {number} max
   * @returns {string[]}
   */
  function list(text, max) {
    return String(text || '')
      .split(/\s*(?:,|;|\n)\s*/)
      .map(function (x) {
        return x.trim().slice(0, 80);
      })
      .filter(function (x) {
        return x && !NONE.test(x);
      })
      .slice(0, max);
  }

  /**
   * @param {unknown} age
   * @returns {string}
   */
  function ageRange(age) {
    var n = parseInt(String(age), 10);
    if (!(n >= 1 && n <= 120)) return '';
    var lo = Math.floor(n / 10) * 10;
    return lo + '-' + (lo + 9);
  }

  /**
   * Build the shareable profile from /Reid's saved data (both parsed JSON, or null).
   * Returns null when there is nothing useful to share.
   * @param {unknown} aboutIn
   * @param {unknown} storeIn
   * @returns {Profile | null}
   */
  function fromSaved(aboutIn, storeIn) {
    var a = /** @type {{ age?: unknown, sex?: unknown }} */ (aboutIn && typeof aboutIn === 'object' ? aboutIn : {});
    var store = /** @type {SavedStore | null} */ (storeIn && typeof storeIn === 'object' ? storeIn : null);
    /** @type {Record<string, unknown>} */
    var answers = store && store.answers && typeof store.answers === 'object' ? store.answers : {};
    /** @type {string[]} */
    var meds = [];
    if (store && Array.isArray(store.medsList)) {
      meds = /** @type {SavedMed[]} */ (store.medsList)
        .filter(function (m) {
          return !!m && typeof m.name === 'string' && !!m.name.trim();
        })
        .map(function (m) {
          var dose = m.amount ? ' ' + String(m.amount).trim() + (m.unit ? ' ' + String(m.unit).trim() : '') : '';
          return (String(m.name).trim() + dose).slice(0, 80);
        })
        .slice(0, 20);
    }
    if (!meds.length) meds = list(String(answers.meds || '').replace(/\n/g, ','), 20);
    var p = {
      ageRange: ageRange(a.age),
      sex: SEX[String(a.sex)] || '',
      conditions: list(answers.conditions, 10),
      medicines: meds,
      allergies: list(answers.allergies, 10),
    };
    var any = p.ageRange || p.sex || p.conditions.length || p.medicines.length || p.allergies.length;
    return any ? p : null;
  }

  /**
   * @param {string} key
   * @returns {unknown}
   */
  function parse(key) {
    try {
      return JSON.parse(root.localStorage.getItem(key) || 'null');
    } catch (e) {
      console.warn('Saved WellHeard details could not be read', key, e);
      return null;
    }
  }

  /** @returns {Profile | null} the profile saved on this device by /Reid, or null */
  function read() {
    return fromSaved(parse(ABOUT_KEY), parse(STORE_KEY));
  }

  /** @returns {string} what the person wants out of this visit, as /Reid saved it ('' if nothing) */
  function readGoal() {
    var store = /** @type {SavedStore | null} */ (parse(STORE_KEY));
    var answers = store && store.answers && typeof store.answers === 'object' ? store.answers : {};
    return list(answers.goal, 10)
      .filter(function (x) {
        return !/^something else$/i.test(x);
      })
      .join(', ')
      .slice(0, 500);
  }

  /** @returns {string} who they are seeing ("Who are you seeing?" in /Reid's appointment details), or '' */
  function readSeeing() {
    var store = /** @type {SavedStore | null} */ (parse(STORE_KEY));
    var who = store && store.answers && typeof store.answers.who === 'string' ? store.answers.who.trim() : '';
    return /^another specialist$/i.test(who) ? '' : who.slice(0, 200);
  }

  var NO_PROFILE = 'reid4:no-profile';

  /**
   * @param {Profile} p
   * @returns {string}
   */
  function describe(p) {
    var parts = [];
    if (p.ageRange) parts.push('Age ' + p.ageRange.replace('-', '–'));
    if (p.sex) parts.push(p.sex);
    if (p.conditions.length) parts.push(p.conditions.join(', '));
    if (p.medicines.length) parts.push('takes ' + p.medicines.join(', '));
    if (p.allergies.length) parts.push('allergic to ' + p.allergies.join(', '));
    return parts.join(' · ');
  }

  /**
   * Show the "Using your saved health details" box (elements #profile, #profile-icon, #profile-state, #profile-what
   * and the #no-profile checkbox) when there is a saved profile, and remember the checkbox on this device.
   * @param {Document} doc
   * @returns {() => Profile | null} gives the profile to send, or null (none saved, or switched off)
   */
  function bindBox(doc) {
    var profile = read();
    var box = doc.getElementById('profile');
    var toggle = /** @type {HTMLInputElement | null} */ (doc.getElementById('no-profile'));
    var icon = doc.getElementById('profile-icon'),
      state = doc.getElementById('profile-state'),
      what = doc.getElementById('profile-what');
    if (!profile || !box || !toggle || !icon || !state || !what) {
      return function () {
        return null;
      };
    }
    var p = profile,
      t = toggle,
      i = icon,
      st = state,
      w = what;
    function show() {
      var off = t.checked;
      i.textContent = off ? '–' : '✓';
      st.textContent = off ? 'Not using your saved health details' : 'Using your saved health details';
      w.textContent = off ? 'Only what you type above is used.' : describe(p);
    }
    try {
      t.checked = root.localStorage.getItem(NO_PROFILE) === '1';
    } catch (e) {
      console.warn('Details choice not restored', e);
    }
    t.addEventListener('change', function () {
      try {
        root.localStorage.setItem(NO_PROFILE, t.checked ? '1' : '0');
      } catch (e) {
        console.warn('Details choice not saved', e);
      }
      show();
    });
    show();
    box.hidden = false;
    return function () {
      return t.checked ? null : p;
    };
  }

  root.WHProfile = { read: read, fromSaved: fromSaved, readGoal: readGoal, readSeeing: readSeeing, bindBox: bindBox };
})(/** @type {{ localStorage: Storage, WHProfile?: unknown }} */ (typeof window !== 'undefined' ? window : globalThis));
