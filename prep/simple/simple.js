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
  css.textContent = '[data-r="handsfree"],[data-r="listen"],[data-s="listen"],[data-s="talkmode"]{display:none!important}'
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
    if (pill) { pill.hidden = k !== 'rec'; if (k === 'rec') { pill.style.background = '#DC2626'; pill.textContent = T('Recording', 'Enregistre'); } }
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
  syncVoiceBarVisuals = paint;
  window.vbState = paint;   // the main app repaints the bar every 200 ms; it now shows this version's states
  toggleListening = function () { if (busy) return; if (R) finish(); else begin(); };

  function level(rms) {
    const wave = document.getElementById('voiceWave'); if (!wave) return;
    const bars = wave.querySelectorAll('.r3-bars i'), v = Math.min(1, rms * 14);
    bars.forEach((b, i) => { const f = [0.55, 0.8, 1, 0.8, 0.55][i]; b.style.height = Math.max(4, Math.round(24 * v * f)) + 'px'; });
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
      const ctx = (CanadaRec.sharedCtx && CanadaRec.sharedCtx()) || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1500))]);
      clip.rate = ctx.sampleRate; clip.ctx = ctx;
      const src = ctx.createMediaStreamSource(stream); let node = null;
      const take = (f) => { const c = new Float32Array(f); clip.blocks.push(c); let s = 0; for (let i = 0; i < c.length; i += 4) s += c[i] * c[i]; level(Math.sqrt(s / (c.length / 4))); };
      if (ctx.audioWorklet && window.AudioWorkletNode) {
        try { await CanadaRec.loadWorklet(ctx); node = new AudioWorkletNode(ctx, 'wh-listen', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 }); node.port.onmessage = (ev) => take(ev.data); } catch (e) { node = null; }
      }
      if (!node) { node = ctx.createScriptProcessor(4096, 1, 1); node.onaudioprocess = (ev) => take(ev.inputBuffer.getChannelData(0)); }
      src.connect(node); node.connect(ctx.destination);
      clip.src = src; clip.node = node;
      const t0 = Date.now();
      clip.timer = setInterval(() => {
        clip.secs = Math.floor((Date.now() - t0) / 1000); paint();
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
    try { if (!CanadaRec.keepMic && !isRecording) CanadaRec.closeMic(); } catch (e) { /* none */ }
    level(0);
  }

  async function finish() {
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
      const box = document.getElementById('answerInput');
      if (box) {
        const had = box.value.trim(); box.value = had ? had + (/[.!?]$/.test(had) ? ' ' : '. ') + text : text;
        box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 260) + 'px';
        handleTextChange();
      }
      try { whConvo('Patient', text); } catch (e) { /* log only */ }
      try { setCompanionState('captured'); } catch (e) { /* no helper */ }
      showToast(T('Here’s what I wrote. Fix anything you like, then tap Next.', 'Voici ce que j’ai écrit. Corrigez si besoin, puis touchez Suivant.'));
    } catch (err) {
      console.warn('Writing it down', err);
      diag('stt-fail ' + String(err && (err.message || err.name) || err).slice(0, 120), clip, n);
      showToast(T('I couldn’t write that down — the connection may be slow. Please try again, or type your answer.', 'Je n’ai pas pu l’écrire — la connexion est peut-être lente. Réessayez, ou écrivez votre réponse.'));
    } finally { busy = false; paint(); }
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
