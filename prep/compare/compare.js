// pen-ink.ca/Reid4 — test page: three ways of making WellHeard's question list, shown as List A, B, C in a random
// order so they can be judged blind. "Show which is which" reveals the method, time and cost of each.
(function () {
  'use strict';
  const DRAFT = 'reid4:compare:draft';
  const METHODS = {
    current: 'Current WellHeard: today’s prompt, one Claude call',
    multi: 'Multi-AI: 3 AIs, then Claude merges them',
    review: 'Claude self-review: today’s list, then Claude checks it',
  };
  const $ = (id) => document.getElementById(id);
  const form = $('ask'),
    worry = $('worry'),
    goal = $('goal'),
    seeing = $('seeing'),
    field = $('f-worry'),
    err = $('worry-err');
  const status = $('status'),
    formerr = $('formerr'),
    results = $('results'),
    reveal = $('reveal');
  const profileToSend = window.WHProfile ? window.WHProfile.bindBox(document) : () => null;
  let busy = false;

  // Keep what they typed if they walk away and come back; start the goal from what /Reid saved
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT) || 'null');
    if (saved && typeof saved === 'object') {
      worry.value = typeof saved.worry === 'string' ? saved.worry : '';
      goal.value = typeof saved.goal === 'string' ? saved.goal : '';
      seeing.value = typeof saved.seeing === 'string' ? saved.seeing : '';
    }
  } catch (e) {
    console.warn('Draft not restored', e);
  }
  if (!goal.value && window.WHProfile) goal.value = window.WHProfile.readGoal();
  if (!seeing.value && window.WHProfile) seeing.value = window.WHProfile.readSeeing();
  function saveDraft() {
    try {
      localStorage.setItem(DRAFT, JSON.stringify({ worry: worry.value, goal: goal.value, seeing: seeing.value }));
    } catch (e) {
      console.warn('Draft not saved', e);
    }
  }
  worry.addEventListener('input', () => {
    saveDraft();
    if (field.classList.contains('bad') && worry.value.trim().length >= 10) showFieldError('');
  });
  goal.addEventListener('input', saveDraft);
  seeing.addEventListener('input', saveDraft);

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
  function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function money(micro) {
    return Number.isInteger(micro) ? 'US$' + (micro / 1e6).toFixed(4) : 'cost not available';
  }

  function card(letter, key, list) {
    const c = el('article', 'card');
    c.setAttribute('aria-labelledby', 'h-' + letter);
    const h = el('h3', '', 'List ' + letter);
    h.id = 'h-' + letter;
    c.append(h);
    const method = el('p', 'method', METHODS[key]);
    method.hidden = true;
    c.append(method);
    if (!list) {
      c.append(el('p', '', 'This list couldn’t be made this time.'));
      return c;
    }
    if (list.urgent === 'now' || list.urgent === 'today') {
      c.append(
        el(
          'p',
          'urgent',
          '⚠ ' +
            (list.urgent === 'now'
              ? 'Flagged as possibly urgent: call 911'
              : 'Flagged: call Health811 or the office today') +
            (list.urgentWhy ? ' — ' + list.urgentWhy : ''),
        ),
      );
    }
    const ol = el('ol', 'qs');
    list.questions.forEach((x) => {
      const li = el('li');
      li.append(el('span', 'q', x.q));
      if (x.why) li.append(el('span', 'why', x.why));
      ol.append(li);
    });
    c.append(ol);
    const meta = el(
      'p',
      'meta',
      'Took ' +
        Math.round(list.ms / 1000) +
        ' s · ' +
        money(list.cost_micro_usd) +
        (list.note ? ' · ' + list.note : ''),
    );
    meta.hidden = true;
    c.append(meta);
    return c;
  }

  function show(d) {
    const box = $('lists');
    box.replaceChildren();
    shuffle(['current', 'multi', 'review']).forEach((key, i) => box.append(card('ABC'[i], key, d.lists[key])));
    $('summary').textContent =
      'Read all three before revealing. Time and cost show after you press “Show which is which”.' +
      (d.usedProfile ? ' Your saved health details were taken into account.' : '');
    setRevealed(false);
    results.hidden = false;
    $('h-results').focus();
  }

  function setRevealed(on) {
    document.querySelectorAll('#lists .method, #lists .meta').forEach((n) => {
      n.hidden = !on;
    });
    reveal.setAttribute('aria-pressed', on ? 'true' : 'false');
    reveal.textContent = on ? 'Hide which is which' : 'Show which is which';
  }
  reveal.addEventListener('click', () => setRevealed(reveal.getAttribute('aria-pressed') !== 'true'));

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (busy) {
      status.textContent = 'Still making the three lists. This can take up to a minute and a half.';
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
    status.textContent = 'Making three lists. This can take up to a minute and a half.';
    const body = { worry: text, goal: goal.value.trim(), seeing: seeing.value.trim() };
    const profile = profileToSend();
    if (profile) body.profile = profile;
    try {
      const r = await fetch('/api/reid4-compare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await r.json().catch(() => ({}));
      status.textContent = '';
      if (!r.ok || !d.ok) {
        const msg = d.error || 'Something went wrong. Your words are still here. Try again in a minute.';
        if (d.field === 'worry') {
          showFieldError(msg);
          worry.focus();
        } else showFormError(msg);
        return;
      }
      show(d);
    } catch (e) {
      console.error('Compare request failed', e);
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
