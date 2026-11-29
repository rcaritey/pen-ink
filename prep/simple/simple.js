// WellHeard — "record, then write" version (/Reid3), Rama 29 Nov.
// Loaded after the main app. One change, only here: no live back-and-forth voice.
//  - The helper never listens on its own: no hands-free, no spoken commands, no silence timers, no talking over him.
//  - Answering out loud is one clip: tap the microphone, say it all at your own pace (pauses are fine), tap again when done.
//    The clip is written down, shown in the answer box to check or fix, and nothing moves on until the person taps Next.
//  - The helper can still read questions aloud (one-way). Recording the visit is unchanged.
(function () {
  'use strict';
  const T = (en, fr) => (typeof L2 === 'function' ? L2(en, fr) : en);
  const MAX_S = 5 * 60;          // one clip: up to 5 minutes
  const PIECE_S = 25;            // pieces the same size as the live listener's longest phrase, which is proven to work

  // ---------- 1. switch off live listening everywhere ----------
  startRec = function () {};                       // nothing starts the live listener any more
  // no asking for the microphone on the first tap anywhere: its "Allow" box swallowed that tap, so buttons like
  // "Continue where you left off" needed a second tap (Rama, 29 Nov). The microphone is asked for only when they tap to record.
  try { document.removeEventListener('pointerdown', warmMic, true); } catch (e) { /* not there */ }
  warmMic = function () {};
  try { stopRec(); } catch (e) { /* not running */ }
  handsFree = function () { showToast(T('Tap the microphone, say your answer, then tap it again when you’re done.', 'Touchez le micro, dites votre réponse, puis touchez-le de nouveau quand vous avez fini.')); };
  { const sim = setInputMode; setInputMode = function () { const r = sim.apply(this, arguments); isListening = false; paint(); return r; }; }
  inputPreference = 'voice'; isListening = false;  // keep the microphone button on answer screens; it only records when tapped

  // skip the "talk or tap" set-up screen: both are always there
  { let lastIdx = currentIndex; const rcs = renderCurrentStep; renderCurrentStep = function () {
      let guard = 0;
      while (steps[currentIndex] && steps[currentIndex].id === 'setupMode' && guard++ < 4) {
        const j = currentIndex + (currentIndex >= lastIdx ? 1 : -1); if (j < 0 || j >= steps.length) break; currentIndex = j;
      }
      lastIdx = currentIndex;
      if (R && R.step !== steps[currentIndex]) { const c = R; R = null; release(c); }   // left the screen while recording: drop the clip
      const r = rcs.apply(this, arguments); isListening = false; paint(); return r;
    }; }

  // hide hands-free and "listen" switches in the helper's menu and the side menu
  const css = document.createElement('style');
  css.textContent = '#reidPill:not(.r3-show){display:none!important}#r3SayRow{width:100%;padding:0 0 8px;flex-shrink:0}[data-r="handsfree"],[data-r="listen"],[data-s="listen"],[data-s="talkmode"]{display:none!important}'
    + '#speakToggleBtn{min-height:64px!important}#speakToggleBtn.r3-rec{animation:r3p 1.6s ease-in-out infinite}'
    + '@keyframes r3p{0%,100%{box-shadow:0 0 0 0 rgba(220,38,38,.35)}50%{box-shadow:0 0 0 8px rgba(220,38,38,0)}}'
    + '.r3-bars{display:flex;align-items:center;gap:3px;height:24px}.r3-bars i{display:block;width:5px;border-radius:3px;background:#DC2626;height:4px;transition:height .08s}'
    + '@media (prefers-reduced-motion:reduce){#speakToggleBtn.r3-rec{animation:none}}';
  document.head.appendChild(css);

  // ---------- 2. the microphone button: tap to record, tap to finish ----------
  let R = null, busy = false;   // R = the clip being recorded

  const MIC = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="22"></line></svg>';
  const STOP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"></rect></svg>';
  const clock = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

  function paint() {
    const btn = document.getElementById('speakToggleBtn'), badge = document.getElementById('micBadge'), label = document.getElementById('speakBtnLabel'), wave = document.getElementById('voiceWave');
    if (!btn || !badge || !label) return;
    const k = R ? 'rec' : busy ? 'busy' : 'idle';
    const pill = document.getElementById('reidPill');   // the little label under the helper: only "Recording", never "Listening"
    if (pill) { pill.classList.toggle('r3-show', k === 'rec'); pill.hidden = k !== 'rec'; if (k === 'rec') { pill.style.background = '#DC2626'; pill.textContent = T('Recording', 'Enregistre'); } }
    placeRow();
    if (btn.dataset.r3 === k && k !== 'rec') return; btn.dataset.r3 = k;
    const look = {
      idle: { bg: '#F0EBE1', bd: '#D6CFC0', badge: '#3B5E42', icon: MIC, color: '#1E2634', t: T('Tap to say your answer', 'Touchez pour dire votre réponse'), sub: T('Take your time. Tap again when you’re done.', 'Prenez votre temps. Touchez de nouveau quand vous avez fini.') },
      rec: { bg: '#FEE2E2', bd: '#DC2626', badge: '#DC2626', icon: STOP, color: '#991B1B', t: T('Recording', 'Enregistrement') + ' ' + clock(R ? R.secs : 0), sub: T('Tap here when you’re done', 'Touchez ici quand vous avez fini') },
      busy: { bg: '#F0EBE1', bd: '#D6CFC0', badge: '#5D6B7E', icon: '…', color: '#425268', t: T('Writing it down…', 'J’écris…'), sub: T('One moment', 'Un instant') },
    }[k];
    btn.className = 'tactile-btn w-full min-h-[64px] px-4 rounded-[18px] border-2 flex items-center justify-between' + (k === 'rec' ? ' r3-rec' : '');
    btn.style.background = look.bg; btn.style.borderColor = look.bd; btn.style.borderWidth = '2px';
    btn.disabled = k === 'busy'; btn.setAttribute('aria-pressed', String(k === 'rec'));
    badge.className = 'w-10 h-10 rounded-full text-white flex items-center justify-center shrink-0 font-extrabold'; badge.style.background = look.badge; badge.innerHTML = look.icon;
    label.className = 'flex flex-col items-start leading-tight min-w-0 text-left'; label.style.color = look.color;
    label.innerHTML = `<span class="font-extrabold text-[17px]">${look.t}</span><span class="text-[13.5px] font-semibold opacity-90">${look.sub}</span>`;
    btn.setAttribute('aria-label', look.t + '. ' + look.sub);
    if (wave) {
      if (k === 'rec') { if (!wave.querySelector('.r3-bars')) wave.innerHTML = '<span class="r3-bars"><i></i><i></i><i></i><i></i><i></i></span>'; wave.classList.remove('paused-wave'); }
      else { if (wave.querySelector('.r3-bars')) wave.innerHTML = ''; }
    }
  }
  // Screens with boxes and buttons instead of one answer box (age and height, conditions, medicines, appointment):
  // the same "tap to say it" button sits above Back / Next, and the clip is handed to the screen's own understanding
  // of spoken answers ("I'm 82, male, five foot ten, 170 pounds" fills the boxes). Rama, 29 Nov.
  const SAY_MODES = new Set(['about', 'condlist', 'meds', 'apptForm', 'allergies']);
  function formScreen() { const st = steps[currentIndex]; return !!(st && SAY_MODES.has(st.mode)); }
  function placeRow() {
    let row = document.getElementById('r3SayRow');
    const foot = document.querySelector('#appContainer footer') || document.querySelector('footer');
    if (!row && foot) {
      row = document.createElement('div'); row.id = 'r3SayRow';
      row.innerHTML = '<button type="button" id="r3SayBtn" class="tactile-btn w-full min-h-[52px] px-3 rounded-[18px] border-2 flex items-center gap-3 text-left"><span id="r3SayBadge" class="w-9 h-9 rounded-full text-white flex items-center justify-center shrink-0 font-extrabold"></span><span id="r3SayLabel" class="flex flex-col items-start leading-tight min-w-0"></span><span id="r3SayWave" class="ml-auto"></span></button>';
      foot.parentNode.insertBefore(row, foot);
      // act on the touch itself: leaving a number box re-draws the screen, which can move this button before the tap ends
      const sb = row.querySelector('button'); let downAt = 0;
      sb.addEventListener('pointerdown', (e) => { if (e.button > 0) return; downAt = Date.now(); e.preventDefault(); toggleListening(); });
      sb.addEventListener('click', (e) => { if (Date.now() - downAt < 1500) return; toggleListening(); });   // keyboard and screen readers
    }
    if (!row) return;
    const show = formScreen() && !(steps[currentIndex].mode === 'meds' && typeof medDraft === 'object' && medDraft && medDraft.stage === 'sched');
    const want = show ? '' : 'none';
    if (row.style.display !== want) { row.style.display = want; clearTimeout(window.__whFitT); window.__whFitT = setTimeout(() => { if (typeof sizeApp === 'function') sizeApp(); }, 0); }
    if (!show) return;
    const k = R ? 'rec' : busy ? 'busy' : 'idle', b = row.querySelector('button');
    const L = { idle: ['#F0EBE1', '#D6CFC0', '#3B5E42', MIC, '#1E2634', T('Tap to say it instead', 'Touchez pour le dire'), T('For example: “82, male, 5 foot 10, 170 pounds”', 'Par exemple : « 82 ans, homme, 1 m 78, 77 kilos »')],
      rec: ['#FEE2E2', '#DC2626', '#DC2626', STOP, '#991B1B', T('Recording', 'Enregistrement') + ' ' + clock(R ? R.secs : 0), T('Tap here when you’re done', 'Touchez ici quand vous avez fini')],
      busy: ['#F0EBE1', '#D6CFC0', '#5D6B7E', '…', '#425268', T('Writing it down…', 'J’écris…'), T('One moment', 'Un instant')] }[k];
    const ex = { condlist: T('For example: “Parkinson’s, high blood pressure”', 'Par exemple : « Parkinson, hypertension »'), meds: T('Say the medicine names', 'Dites le nom des médicaments'), allergies: T('Say your allergies', 'Dites vos allergies'), apptForm: T('Who it’s with, where, and when', 'Avec qui, où et quand') }[steps[currentIndex].mode];
    b.style.background = L[0]; b.style.borderColor = L[1]; b.disabled = k === 'busy';
    const bd = document.getElementById('r3SayBadge'); bd.style.background = L[2]; bd.innerHTML = L[3];
    const lb = document.getElementById('r3SayLabel'); lb.style.color = L[4];
    // one line, so Back and Next always fit below it (Rama, 29 Nov: they were pushed off the screen); the example is read out by Explain
    lb.innerHTML = `<span class="font-extrabold text-[17px] leading-tight">${k === 'idle' ? T('Tap to say it', 'Touchez pour le dire') : k === 'rec' ? L[5] + ' · ' + T('tap when done', 'touchez à la fin') : L[5]}</span>`;
    b.title = k === 'idle' && ex ? ex : L[6];
    b.setAttribute('aria-label', L[5]); b.classList.toggle('r3-rec', k === 'rec'); b.setAttribute('aria-pressed', String(k === 'rec'));
    const wv = document.getElementById('r3SayWave'); if (k === 'rec') { if (!wv.querySelector('.r3-bars')) wv.innerHTML = '<span class="r3-bars"><i></i><i></i><i></i><i></i><i></i></span>'; } else wv.innerHTML = '';
  }
  syncVoiceBarVisuals = paint;
  window.vbState = paint;   // the main app repaints the bar every 200 ms; it now shows this version's states
  toggleListening = function () { if (busy) return; if (R) finish(); else begin(); };

  function level(rms) {
    const bars = document.querySelectorAll('#voiceWave .r3-bars i, #r3SayWave .r3-bars i'); if (!bars.length) return;
    const all = bars, v = Math.min(1, rms * 14);
    all.forEach((b, i) => { const f = [0.55, 0.8, 1, 0.8, 0.55][i % 5]; b.style.height = Math.max(4, Math.round(24 * v * f)) + 'px'; });
  }

  // after agreeing on the privacy page, Next returns to the screen they came from (Rama, 29 Nov)
  let backTo = null;
  { const gn = goNext; goNext = function () {
      const st = steps[currentIndex];
      if (backTo && st && st.mode === 'consent' && consent && consent.choice === 'yes') {
        const i = steps.indexOf(backTo); backTo = null;
        if (i > -1) { try { saveCurrentStepState(); } catch (e) { /* nothing to save */ } goTo(i);
          showToast(T('Thank you. Now tap the microphone to say your answer.', 'Merci. Touchez maintenant le micro pour dire votre réponse.')); return; }
      }
      if (st && st.mode !== 'consent') backTo = null;
      return gn.apply(this, arguments);
    }; }

  // ---------- 3. reading aloud: play through the main speaker, and report problems ----------
  // An iPhone left in "record" mode plays the helper's voice quietly through the earpiece, and in its default mode the
  // silent switch mutes it. Before every spoken line, outside a recording, switch the sound to plain playback.
  { const s0 = say; let told = false;
    say = function (text) {
      if (!R && !isRecording) { try { CanadaRec.session('playback'); } catch (e) { /* older Safari */ } }
      if (!told && text && readAloud) { told = true;
        let sess = ''; try { sess = navigator.audioSession ? navigator.audioSession.type : 'none'; } catch (e) { /* none */ }
        const c = CanadaRec.sharedCtx && CanadaRec.sharedCtx();
        diag('say first ctx=' + (c ? c.state : 'none') + ' session=' + sess + ' input=' + inputPreference + ' agreed=' + !!(consent && consent.choice === 'yes'), null, 0); }
      return s0.apply(this, arguments);
    }; }
  { const f0 = window.fetch; window.fetch = function (u, o) {
      const p = f0.apply(this, arguments);
      if (/^\/api\/tts/.test(String(u))) p.then((r) => { if (!r.ok) diag('tts ' + r.status, null, 0); }, (e) => diag('tts fail ' + String(e && e.message || e).slice(0, 80), null, 0));
      return p;
    }; }

  async function begin() {
    // nothing leaves the phone until the person agrees on the privacy page: say so before recording, not after
    if (!(consent && consent.choice === 'yes')) {
      showToast(T('To write down what you say, please agree on the privacy page first. Tap here to go there.', 'Pour écrire ce que vous dites, acceptez d’abord la page de confidentialité. Touchez ici pour y aller.'));
      const tb = document.getElementById('toastBanner');
      if (tb) { tb.style.pointerEvents = 'auto'; tb.onclick = () => { tb.onclick = null; tb.classList.add('hidden'); const i = steps.findIndex((x) => x.mode === 'consent'); if (i > -1) { backTo = steps[currentIndex]; goTo(i); } }; }
      return;
    }
    try { hush(false); } catch (e) { /* not talking */ }
    try { ensureCtx(); } catch (e) { /* no sound system */ }
    const clip = { blocks: [], secs: 0, rate: 16000, step: steps[currentIndex] };
    R = clip; paint();
    try {
      CanadaRec.session('play-and-record');
      const stream = await CanadaRec.getMic();
      if (R !== clip) return;   // tapped stop while the "Allow" box was up
      // count as a user of the shared microphone, so other parts of the app don't close it mid-answer (Rama, 29 Nov:
      // the recording stopped while he paused)
      CanadaRec._micUsers = (CanadaRec._micUsers || 0) + 1; clip.shared = true;
      stream.getAudioTracks().forEach((t) => t.addEventListener('ended', () => { if (R === clip) cutOff(); }));
      const ctx = (CanadaRec.sharedCtx && CanadaRec.sharedCtx()) || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1500))]);
      clip.rate = ctx.sampleRate; clip.ctx = ctx;
      const src = ctx.createMediaStreamSource(stream); let node = null;
      const take = (f) => { clip.lastBlock = Date.now(); const c = new Float32Array(f); clip.blocks.push(c); let s = 0; for (let i = 0; i < c.length; i += 4) s += c[i] * c[i]; level(Math.sqrt(s / (c.length / 4))); };
      if (ctx.audioWorklet && window.AudioWorkletNode) {
        try { await CanadaRec.loadWorklet(ctx); node = new AudioWorkletNode(ctx, 'wh-listen', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 }); node.port.onmessage = (ev) => take(ev.data); } catch (e) { node = null; }
      }
      if (!node) { node = ctx.createScriptProcessor(4096, 1, 1); node.onaudioprocess = (ev) => take(ev.inputBuffer.getChannelData(0)); }
      src.connect(node); node.connect(ctx.destination);
      clip.src = src; clip.node = node;
      const t0 = Date.now();
      clip.timer = setInterval(() => {
        clip.secs = Math.floor((Date.now() - t0) / 1000); paint();
        if (Date.now() - (clip.lastBlock || t0) > 2500) { cutOff(); return; }   // no sound at all coming in: the phone took the microphone away
        if (clip.secs >= MAX_S) { showToast(T('That’s 5 minutes — I’ll write down what you said.', 'Ça fait 5 minutes — j’écris ce que vous avez dit.')); finish(); }
      }, 500);
      try { setCompanionState('listening'); } catch (e) { /* no helper */ }
      if (R !== clip) release(clip);
    } catch (err) {
      console.warn('Microphone', err);
      if (R === clip) R = null; release(clip); paint();
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      showToast(denied ? T('The microphone is off for WellHeard. Allow it in your browser settings, or type your answer.', 'Le micro est désactivé pour WellHeard. Autorisez-le dans les réglages du navigateur, ou écrivez votre réponse.')
        : T('The microphone didn’t start. Tap it again, or type your answer.', 'Le micro n’a pas démarré. Touchez-le de nouveau, ou écrivez votre réponse.'));
    }
  }

  function release(clip) {
    clearInterval(clip.timer);
    try { if (clip.node) { if (clip.node.port) clip.node.port.onmessage = null; clip.node.onaudioprocess = null; clip.node.disconnect(); } if (clip.src) clip.src.disconnect(); } catch (e) { /* gone */ }
    clip.node = clip.src = null;
    if (clip.shared) { clip.shared = false; CanadaRec._micUsers = Math.max(0, (CanadaRec._micUsers || 0) - 1); }
    try { if (!CanadaRec.keepMic && !isRecording && !CanadaRec._micUsers) CanadaRec.closeMic(); } catch (e) { /* none */ }
    level(0);
  }

  // the microphone stopped by itself: keep what was said, and say so plainly
  function cutOff() {
    if (!R) return;
    showToast(T('The microphone stopped by itself. I’ll write down what I heard — tap the microphone again to add more.', 'Le micro s’est arrêté tout seul. J’écris ce que j’ai entendu — touchez de nouveau le micro pour ajouter.'));
    diag('mic cut off', R, 0); finish(true);
  }
  async function finish(cut) {
    const clip = R; if (!clip) return; R = null; release(clip);
    try { setCompanionState('paused'); } catch (e) { /* no helper */ }
    let n = 0; clip.blocks.forEach((b) => { n += b.length; });
    if (n < clip.rate * 0.5) { paint(); showToast(T('That was very short. Tap the microphone and try again.', 'C’était très court. Touchez le micro et réessayez.')); return; }
    busy = true; paint();
    const step = clip.step;
    try {
      const pcm = to16k(clip.blocks, clip.rate);
      const parts = []; for (const piece of split(pcm)) { const t = await listen(piece); if (t) parts.push(t); }
      const text = parts.join(' ').replace(/\s+/g, ' ').trim();
      if (steps[currentIndex] !== step) return;   // they moved on while it was being written
      if (!text) { showToast(T('I couldn’t make out any words. Tap the microphone and try again, a little closer.', 'Je n’ai pas compris de mots. Touchez le micro et réessayez, un peu plus près.')); return; }
      if (step && SAY_MODES.has(step.mode)) {
        const low = text.toLowerCase().replace(/[.!,?]/g, '').trim();
        if (/^(next|back|go back|suivant|retour|done|ok|okay)$/.test(low)) { showToast(T('Tap Next when you’re ready.', 'Touchez Suivant quand vous êtes prêt.')); return; }
        let spoken = text;
        // conditions: the AI reads the whole clip against the list, so "remove ADC slip disc, add ADHD and slipped disc"
        // takes one off and adds two, misheard words fixed (Rama, 29 Nov). Without it, the plain rules below.
        if (step.mode === 'condlist') { const d = await listAct(text, step); if (d) {
          if (steps[currentIndex] !== step) return;
          if (d.action === 'list' || d.add.length || d.remove.length || d.remove_all) {
            const same = (a, b) => { const c = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9à-ÿ ]/g, '').trim(); a = c(a); b = c(b); return !!a && !!b && (a === b || a.includes(b) || b.includes(a)); };
            let l = condList(); if (d.remove_all) l = []; else if (d.remove.length) l = l.filter((x) => !d.remove.some((r) => same(r, x)));
            condSet(l, false); if (d.add.length) condAdd(d.add.join(', '));
            renderList(); applyLang(); try { setCompanionState('captured'); } catch (e) { /* no helper */ }
            const msg = d.reply || T('Done. Check the list, then tap Next.', 'C’est fait. Vérifiez la liste, puis touchez Suivant.');
            if (!cut) showToast(msg); try { if (readAloud) say(msg, true); } catch (e) { /* quiet */ }
            return;
          }
          if (d.action === 'none') { if (!cut) showToast(T('I didn’t hear a condition. Tap the microphone and try again.', 'Je n’ai pas entendu de problème de santé. Touchez le micro et réessayez.')); return; }
        } }
        if (step.mode === 'condlist' && !/\b(remove|delete|take off|take out|not|clear|enlève|retire|supprime|efface)\b/i.test(text)) {   // said on the conditions screen = a list of conditions: drop "uh", "um", "and so" and add each one
          spoken = 'add ' + text.replace(/\b(uh+|um+|er+|erm|hmm+|you know|like|so|euh|bon)\b[,.]?/gi, ' ').replace(/\s*[.;]\s*/g, ', ').replace(/(,\s*)+/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '').replace(/\s+/g, ' ');
        }
        try { heard(spoken); } catch (e) { console.warn('screen could not take it', e); }
        try { setCompanionState('captured'); } catch (e) { /* no helper */ }
        const said = text.replace(/[.!?]+$/, ''); if (!cut) showToast(T('I heard: “' + said + '”. Check the screen, fix anything, then tap Next.', 'J’ai entendu : « ' + said + ' ». Vérifiez l’écran, corrigez si besoin, puis touchez Suivant.'));
        return;
      }
      const box = document.getElementById('answerInput');
      if (box) {
        const had = box.value.trim(); box.value = had ? had + (/[.!?]$/.test(had) ? ' ' : '. ') + text : text;
        box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 260) + 'px';
        handleTextChange();
      }
      try { whConvo('Patient', text); } catch (e) { /* log only */ }
      try { setCompanionState('captured'); } catch (e) { /* no helper */ }
      if (!cut) showToast(T('Here’s what I wrote. Fix anything you like, then tap Next.', 'Voici ce que j’ai écrit. Corrigez si besoin, puis touchez Suivant.'));
    } catch (err) {
      console.warn('Writing it down', err);
      diag('stt-fail ' + String(err && (err.message || err.name) || err).slice(0, 120), clip, n);
      showToast(T('I couldn’t write that down — the connection may be slow. Please try again, or type your answer.', 'Je n’ai pas pu l’écrire — la connexion est peut-être lente. Réessayez, ou écrivez votre réponse.'));
    } finally { busy = false; paint(); }
  }

  async function listAct(text, st) {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 15000);
      const h = document.querySelector('#appContainer > section h1, #appContainer > section h2');
      const r = await fetch('/api/suggest', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ mode: 'act', lang, text, kind: 'list', screen: (h ? h.textContent.trim() : '') + ' (' + st.id + ')', question: tr(st.question || ''),
          answer: '', list: condList(), meds: [], buttons: [], last: '', history: [] }) });
      clearTimeout(tm);
      const d = r.ok ? await r.json().catch(() => null) : null;
      if (!d || !d.ok) { diag('act ' + r.status, null, 0); return null; }
      d.add = d.add || []; d.remove = d.remove || []; return d;
    } catch (e) { diag('act fail ' + String(e && e.name || e), null, 0); return null; }
  }
  // the clip as 16 kHz samples (the listening service's format)
  function to16k(blocks, rate) {
    let n = 0; blocks.forEach((b) => { n += b.length; });
    const all = new Float32Array(n); let o = 0; blocks.forEach((b) => { all.set(b, o); o += b.length; });
    if (rate === 16000) return all;
    const step = rate / 16000, out = new Float32Array(Math.floor(n / step));
    for (let i = 0; i < out.length; i++) { const a = Math.floor(i * step), b = Math.min(n, Math.floor((i + 1) * step)); let s = 0; for (let k = a; k < b; k++) s += all[k]; out[i] = b > a ? s / (b - a) : all[a]; }
    return out;
  }
  // pieces of up to 50 s, each cut at the quietest moment of its last 6 s so no word is split
  function split(pcm) {
    const out = [], max = PIECE_S * 16000, look = 4 * 16000, win = 1600;
    let at = 0;
    while (pcm.length - at > max) {
      let best = at + max, bestE = Infinity;
      for (let s = at + max - look; s + win <= at + max; s += win / 2) { let e = 0; for (let k = s; k < s + win; k++) e += pcm[k] * pcm[k]; if (e < bestE) { bestE = e; best = s + win / 2; } }
      out.push(pcm.subarray(at, best)); at = best;
    }
    out.push(pcm.subarray(at)); return out;
  }
  async function listen(pcm) {
    const wav = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const w = (p, s) => { for (let i = 0; i < s.length; i++) wav.setUint8(p + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); wav.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, 16000, true);
    wav.setUint32(28, 32000, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); w(36, 'data'); wav.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) { const s = Math.max(-1, Math.min(1, pcm[i])); wav.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
    const loc = (typeof LOC === 'object' && LOC[lang]) || 'en-CA';
    // a passing network or server hiccup: try up to three times before giving up
    let last = null;
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise((ok) => setTimeout(ok, 800 * i));
      try {
        const r = await fetch('/api/stt?lang=' + encodeURIComponent(loc), { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: new Blob([wav.buffer], { type: 'audio/wav' }) });
        if (r.ok) { const d = await r.json(); return d && d.ok ? String(d.text || '').trim() : ''; }
        last = new Error('stt ' + r.status + ' ' + (await r.text().catch(() => '')).slice(0, 60));
        if (r.status === 400 || r.status === 403 || r.status === 413) break;   // trying again won't help
      } catch (e) { last = e; }
    }
    throw last || new Error('stt');
  }
  // a technical note (no words, no audio) to the server logs so phone problems can be fixed
  function diag(reason, clip, n) {
    try { fetch('/api/diag', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'r3 ' + reason, ctx: clip && clip.rate, live: n, step: clip && clip.step && clip.step.id, ua: navigator.userAgent, v: 'r3' }) }); } catch (e) { /* best effort */ }
  }

  paint();
})();
