// pen-ink.ca/Reid4 — grounded questions for the doctor (WellHeard test version).
// Sends what the patient typed to /api/reid4, which removes names first, then shows the merged list.
(function () {
  'use strict';
  const DRAFT = 'reid4:draft';
  const $ = (id) => document.getElementById(id);
  const form = $('ask'),
    worry = $('worry'),
    field = $('f-worry'),
    err = $('worry-err');
  const status = $('status'),
    formerr = $('formerr'),
    results = $('results');
  let busy = false;

  // The health details WellHeard (/Reid) saved on this device: age range, sex, conditions, medicines, allergies only
  const NO_PROFILE = 'reid4:no-profile';
  const profile = window.WHProfile ? window.WHProfile.read() : null;
  const noProfile = $('no-profile');
  function showProfile() {
    const off = noProfile.checked;
    $('profile-icon').textContent = off ? '–' : '✓';
    $('profile-state').textContent = off ? 'Not using your saved health details' : 'Using your saved health details';
    $('profile-what').textContent = off ? 'Only what you type above is used.' : describe(profile);
  }
  function describe(p) {
    const parts = [];
    if (p.ageRange) parts.push('Age ' + p.ageRange.replace('-', '–'));
    if (p.sex) parts.push(p.sex);
    if (p.conditions.length) parts.push(p.conditions.join(', '));
    if (p.medicines.length) parts.push('takes ' + p.medicines.join(', '));
    if (p.allergies.length) parts.push('allergic to ' + p.allergies.join(', '));
    return parts.join(' · ');
  }
  if (profile) {
    try {
      noProfile.checked = localStorage.getItem(NO_PROFILE) === '1';
    } catch (e) {
      console.warn('Details choice not restored', e);
    }
    noProfile.addEventListener('change', () => {
      try {
        localStorage.setItem(NO_PROFILE, noProfile.checked ? '1' : '0');
      } catch (e) {
        console.warn('Details choice not saved', e);
      }
      showProfile();
    });
    showProfile();
    $('profile').hidden = false;
  }

  // Keep what they typed if they walk away and come back
  try {
    const saved = localStorage.getItem(DRAFT);
    if (saved) worry.value = saved;
  } catch (e) {
    console.warn('Draft not restored', e);
  }
  worry.addEventListener('input', () => {
    try {
      localStorage.setItem(DRAFT, worry.value);
    } catch (e) {
      console.warn('Draft not saved', e);
    }
    if (field.classList.contains('bad') && worry.value.trim().length >= 10) showFieldError('');
  });

  function showFieldError(msg) {
    field.classList.toggle('bad', !!msg);
    err.textContent = msg;
    if (msg) worry.setAttribute('aria-invalid', 'true');
    else worry.removeAttribute('aria-invalid');
  }
  function showFormError(msg) {
    formerr.textContent = msg;
    formerr.classList.toggle('show', !!msg);
  }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function sourceItem(s, label) {
    const li = el('li');
    const a = el('a', '', label);
    a.href = s.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.append(el('span', 'vh', ' (opens the study on PubMed in a new tab)'));
    li.append(a, el('span', 'about', s.title + (s.year ? ' (' + s.year + ')' : '')));
    return li;
  }
  function agreeLine(q) {
    const p = el('p', 'agree');
    let icon, text;
    if (q.added === 'fixed') {
      icon = '★';
      text = 'Always worth asking. This is a standard question, not from a study.';
    } else if (q.added === 'ai') {
      icon = '✓';
      text = 'Added so you also ask about possible causes. One AI wrote this.';
    } else if (q.of < 2) {
      icon = '•';
      text = 'Only one AI answered this time, so this couldn’t be checked against the others.';
    } else if (q.flagged) {
      icon = '⚠';
      text = 'The AIs disagreed: only 1 of ' + q.of + ' suggested this. Ask your doctor whether it applies to you.';
    } else if (q.agree === q.of) {
      icon = '✓';
      text = 'All ' + q.of + ' AIs suggested this.';
    } else {
      icon = '✓';
      text = q.agree + ' of ' + q.of + ' AIs suggested this.';
    }
    const ic = el('span', 'ic', icon);
    ic.setAttribute('aria-hidden', 'true');
    p.append(ic, el('span', '', text));
    return p;
  }

  function show(d) {
    const list = $('qs');
    list.replaceChildren();
    d.questions.forEach((q) => {
      const li = el('li'),
        card = el('div', 'card' + (q.flagged ? ' flagged' : ''));
      if (q.cause) card.append(el('p', 'kind', 'Ask about possible causes'));
      card.append(el('p', 'q', q.text), agreeLine(q));
      if (q.sources.length) {
        const src = el('ul', 'sources');
        q.sources.forEach((s, i) => src.append(sourceItem(s, q.sources.length > 1 ? 'Source ' + (i + 1) : 'Source')));
        card.append(src);
      }
      li.append(card);
      list.append(li);
    });
    const flagged = d.questions.filter((q) => q.flagged).length;
    $('summary').textContent =
      d.questions.length +
      (d.questions.length === 1 ? ' question' : ' questions') +
      (flagged ? ', ' + flagged + ' marked where the AIs disagreed.' : '.') +
      (d.usedProfile ? ' Your saved health details were taken into account.' : '');
    const studies = $('studies');
    studies.replaceChildren();
    d.studies.forEach((s) => studies.append(sourceItem(s, s.journal || 'Study')));
    $('cost').textContent = Number.isInteger(d.cost_micro_usd)
      ? 'Test run cost: US$' + (d.cost_micro_usd / 1e6).toFixed(4)
      : '';
    results.hidden = false;
    $('h-results').focus();
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (busy) {
      status.textContent = 'Still working on your questions. This can take up to a minute.';
      return;
    }
    showFormError('');
    const text = worry.value.trim();
    if (text.length < 10) {
      showFieldError('Please tell us a little more about what’s worrying you — a sentence or two is enough.');
      worry.focus();
      return;
    }
    showFieldError('');
    busy = true;
    status.textContent = 'Looking up studies and asking three AIs. This can take up to a minute.';
    try {
      const r = await fetch('/api/reid4', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(profile && !noProfile.checked ? { worry: text, profile } : { worry: text }),
      });
      const d = await r.json().catch(() => ({}));
      status.textContent = '';
      if (!r.ok || !d.ok) {
        const msg = d.error || 'Something went wrong. Your words are still here. Try again in a minute.';
        if (d.field === 'worry') {
          showFieldError(msg);
          worry.focus();
        } else {
          showFormError(msg);
        }
        return;
      }
      show(d);
    } catch (e) {
      console.error('Reid4 request failed', e);
      status.textContent = '';
      showFormError('We couldn’t connect. Check your internet, then try again. Your words are still here.');
    } finally {
      busy = false;
    }
  });

  $('again').addEventListener('click', () => {
    results.hidden = true;
    worry.focus();
  });
})();
