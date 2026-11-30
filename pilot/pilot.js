// WellHeard pilot forms (/pilot and /pilot/feedback). Posts to /api/pilot.
// Rules from Pen & Ink build standards: errors appear next to the field and say how to fix it,
// focus moves to the first problem, nothing typed is ever cleared, and the button is never greyed out.
(function () {
  const form = document.getElementById('pilot-form');
  if (!form) return;
  const kind = form.elements.kind.value;
  const $ = (id) => document.getElementById(id);

  // Phone: format as (416) 555-0123 while typing.
  const phone = form.elements.phone;
  if (phone && phone.type === 'tel') {
    phone.addEventListener('input', () => {
      let d = phone.value.replace(/\D/g, '');
      if (d.length === 11 && d[0] === '1') d = d.slice(1);
      d = d.slice(0, 10);
      phone.value =
        d.length > 6
          ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`
          : d.length > 3
            ? `(${d.slice(0, 3)}) ${d.slice(3)}`
            : d;
    });
  }

  // "No phone? Use email instead"
  const noPhone = $('no-phone');
  if (noPhone) {
    noPhone.addEventListener('click', (e) => {
      e.preventDefault();
      $('f-email').hidden = false;
      const pe = $('pref-email');
      if (pe) {
        pe.hidden = false;
        pe.querySelector('input').checked = true;
      }
      $('phone').labels[0].textContent = 'Phone number';
      form.elements.email.focus();
    });
  }

  function setErr(name, msg) {
    const f = $('f-' + name),
      e = $('e-' + name);
    if (!f || !e) return false;
    f.classList.add('bad');
    e.textContent = msg;
    const input = f.querySelector('input, textarea');
    if (input && input.type !== 'radio' && input.type !== 'checkbox') input.setAttribute('aria-invalid', 'true');
    return true;
  }
  function clearErrs() {
    form.querySelectorAll('.field.bad').forEach((f) => f.classList.remove('bad'));
    form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
    $('formerr').classList.remove('show');
  }
  function focusField(name) {
    const f = $('f-' + name);
    if (!f) return;
    const input = f.querySelector('input:not([type=hidden]), textarea');
    f.scrollIntoView({ block: 'center' });
    if (input) input.focus({ preventScroll: true });
  }

  function values() {
    const out = {};
    for (const el of form.elements) {
      if (!el.name) continue;
      if (el.type === 'radio') {
        if (el.checked) out[el.name] = el.value;
        continue;
      }
      if (el.type === 'checkbox') {
        out[el.name] = el.checked ? 'yes' : '';
        continue;
      }
      out[el.name] = el.value;
    }
    return out;
  }

  function check(v) {
    const errs = [];
    if (!v.first_name || !v.first_name.trim()) errs.push(['first_name', 'Please add your first name.']);
    if (kind === 'join') {
      const d = (v.phone || '').replace(/\D/g, '');
      const emailOpen = !$('f-email').hidden;
      if (d && d.length !== 10) errs.push(['phone', 'Please enter all 10 digits, like (416) 555-0123.']);
      else if (!d && !emailOpen)
        errs.push([
          'phone',
          'Please add your phone number so Rama can text you. No phone? Tap “Use email instead” below.',
        ]);
      else if (!d && emailOpen && !(v.email || '').trim())
        errs.push(['email', 'Please add your email address, or a phone number above.']);
      if ((v.email || '').trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email.trim()))
        errs.push(['email', 'That email address doesn’t look right. Check it for typos.']);
      if (!v.role) errs.push(['role', 'Please tap the line that describes you.']);
      if (v.consent !== 'yes') errs.push(['consent', 'Please tick the box so Rama is allowed to contact you.']);
    }
    return errs;
  }

  let sending = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending) return;
    clearErrs();
    const v = values();
    const errs = check(v);
    if (errs.length) {
      errs.forEach(([n, m]) => setErr(n, m));
      focusField(errs[0][0]);
      return;
    }
    sending = true;
    const btn = $('send'),
      label = btn.textContent;
    btn.textContent = 'Sending…';
    try {
      const r = await fetch('/api/pilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify(v),
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok && data.ok) {
        form.hidden = true;
        const t = $('thanks');
        const nm = $('thanks-name');
        if (nm) nm.textContent = ', ' + v.first_name.trim();
        t.classList.add('show');
        t.scrollIntoView({ block: 'start' });
        t.focus({ preventScroll: true });
        return;
      }
      if (data.field && setErr(data.field, data.error)) {
        focusField(data.field);
        return;
      }
      throw new Error(data.error || '');
    } catch (err) {
      const box = $('formerr');
      box.textContent =
        (err && err.message) || 'We couldn’t send that just now. Please try again, or text Rama at (416) 454-5597.';
      if (!/Rama/.test(box.textContent)) box.textContent += ' You can also text Rama at (416) 454-5597.';
      box.classList.add('show');
      box.focus();
    } finally {
      sending = false;
      btn.textContent = label;
    }
  });
})();
