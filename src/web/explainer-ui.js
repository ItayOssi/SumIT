// "סרטון הסבר" (macOS host: lib/modules/explainer.js): a button next to the summary of a lecture opens a dialog where
// the student names one idea of the lecture; the host writes the script and the narration, and here the video is drawn
// (src/web/explainer-core.js), played and recorded as MP4. Hidden until the host answers, so not on Windows.
let explainerInfo = null;   // { available, voice }
let explainerDialog = null; // the open dialog: { el, course, num, requestId, player }

function askExplainer() { send({ type: 'explainer', op: 'ping' }); }

function explainerEvent(m) {
  if (m.op === 'ready') {
    explainerInfo = { available: !!m.available, voice: m.voice || '', azure: m.azure || null };
    if (explainerDialog && !explainerDialog.player && !explainerDialog.busy) explainerHome(); if (S.view === 'course' && S.course && typeof renderLectures === 'function') { try { renderLectures(); } catch { } } return; }
  const d = explainerDialog;
  if (!d) return;
  if (m.op === 'voiceResult') { explainerVoiceResult(m); return; }
  if (m.op === 'list' && m.course === d.course && m.num === d.num) { d.items = m.items || []; d.suggest = m.suggest || []; d.questions = m.questions || []; d.hasSummary = !!m.hasSummary; explainerHome(); return; }
  if (m.requestId && m.requestId !== d.requestId) return;
  if (m.op === 'progress') { explainerProgress(m.text, m.step / (m.steps || 3)); return; }
  if (m.op === 'error') { d.busy = false; explainerHome(m.text); return; }
  if (m.op === 'video') { d.busy = false; explainerPlay(m); return; }
  if (m.op === 'saved' && d.player && d.player.id === m.id) { d.player.mp4 = m.path; explainerPlayerButtons(); }
}

// The button in the lecture's actions, next to "פתח את הסיכום".
function explainerButton(btn, course, s, L) {
  if (!explainerInfo || !explainerInfo.available || !(s.num > 0) || !L.studyPage) return;
  btn('video', 'סרטון הסבר', 'soft', () => openExplainer(course, s), s.busy);
}

function openExplainer(course, s) {
  if (explainerDialog) return;
  const el = h(`<dialog class="explainer-dialog" dir="rtl" aria-labelledby="explainerTitle"><div class="ex-head"><span class="ex-badge">${emo('🎬')}</span>
    <div class="grow"><h2 id="explainerTitle">סרטון הסבר</h2><small class="muted"></small></div><button class="ghost small icon-only" data-close aria-label="סגור"><span data-ic="x"></span></button></div><div class="ex-body"></div></dialog>`);
  el.querySelector('small').textContent = course.name + ' · הרצאה ' + s.num + (s.title ? ' · ' + s.title : '');
  explainerDialog = { el, course: course.name, num: s.num, title: s.title || '', items: null, suggest: [], questions: [], mode: 'principle', question: '', requestId: '', busy: false, player: null, style: 'board' };
  el.querySelector('[data-close]').onclick = () => el.close();
  el.addEventListener('close', () => { explainerStop(); el.remove(); explainerDialog = null; });
  document.body.append(el); icons(el); el.showModal();
  explainerHome();
  send({ type: 'explainer', op: 'list', course: course.name, num: s.num });
}

function explainerHome(error) {
  const d = explainerDialog; if (!d) return;
  explainerStop();
  const body = d.el.querySelector('.ex-body');
  const ex = d.mode === 'exercise';
  body.innerHTML = `<p class="muted ex-lede">סרטון של דקה או שתיים, עם המחשה שזזה וקריינות בעברית. הוא נבנה מהסיכום של ההרצאה.</p>
    <div class="ex-voice" data-voice></div>
    <div class="ex-style" role="radiogroup" aria-label="סוג הסרטון"><span class="muted">מה להסביר:</span><button type="button" data-mode="principle">עיקרון</button><button type="button" data-mode="exercise">פתרון תרגיל</button></div>
    ${ex ? '<label class="ex-field">איזה תרגיל?<select data-question></select></label>' : ''}
    <label class="ex-field">${ex ? 'מה להדגיש? (לא חובה)' : 'איזה עיקרון להסביר?'}<input data-principle maxlength="300" placeholder="${ex ? 'למשל: רק סעיף ב, או למה מכבים את מקור הזרם' : 'למשל: חוק קירכהוף לזרמים, או דוגמה פתורה של שקול תבנין'}"></label>
    ${ex ? '' : '<div class="ex-chips" data-chips></div>'}
    <div class="ex-style" role="radiogroup" aria-label="מראה"><span class="muted">מראה:</span><button type="button" data-style="board">לוח כהה</button><button type="button" data-style="light">דף בהיר</button></div>
    <p class="ex-error" data-error hidden></p>
    <div class="row"><button class="primary" data-make><span data-ic="sparkles"></span>צור סרטון</button></div>
    <div class="ex-progress" hidden><div class="ex-bar"><i></i></div><span></span></div>
    <div class="ex-list" data-list></div>`;
  icons(body);
  const input = body.querySelector('[data-principle]');
  if (d.draft) input.value = d.draft;
  input.oninput = () => { d.draft = input.value; };
  const chips = body.querySelector('[data-chips]');
  if (chips) (d.suggest || []).forEach(t => { const c = h('<button type="button" class="preset"></button>'); c.textContent = t; c.onclick = () => { input.value = d.draft = t; input.focus(); }; chips.append(c); });
  const pick = body.querySelector('[data-question]');
  if (pick) {
    const qs = d.questions || [];
    if (!qs.length) { const o = document.createElement('option'); o.value = ''; o.textContent = d.items ? 'אין תרגילים בסיכום של ההרצאה' : 'טוען…'; pick.append(o); pick.disabled = true; }
    let group = null;
    qs.forEach(q => {
      if (!group || group.label !== (q.group || '')) { group = document.createElement('optgroup'); group.label = q.group || ''; pick.append(group); }
      const o = document.createElement('option'); o.value = q.id; o.textContent = q.title; group.append(o);
    });
    if (qs.length) { if (!qs.some(q => q.id === d.question)) d.question = qs[0].id; pick.value = d.question; }
    pick.onchange = () => { d.question = pick.value; };
  }
  body.querySelectorAll('[data-mode]').forEach(b => {
    b.className = 'preset'; b.setAttribute('aria-pressed', String(b.dataset.mode === d.mode));
    b.onclick = () => { if (d.mode !== b.dataset.mode) { d.mode = b.dataset.mode; d.draft = ''; explainerHome(); } };
  });
  body.querySelectorAll('[data-style]').forEach(b => {
    b.className = 'preset'; b.setAttribute('aria-pressed', String(b.dataset.style === d.style));
    b.onclick = () => { d.style = b.dataset.style; body.querySelectorAll('[data-style]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.style === d.style))); };
  });
  explainerVoiceRow(body.querySelector('[data-voice]'));
  const err = body.querySelector('[data-error]');
  if (error) { err.hidden = false; err.textContent = error; }
  if (d.items && d.hasSummary === false) { err.hidden = false; err.textContent = 'לסרטון צריך סיכום של ההרצאה. צור קודם את הסיכום.'; }
  const make = body.querySelector('[data-make]');
  const go = () => {
    const principle = input.value.trim();
    if (ex ? !d.question : principle.length < 2) { (ex ? pick : input).focus(); return; }
    d.busy = true; d.requestId = 'ex' + Date.now();
    make.disabled = true; err.hidden = true;
    explainerProgress('שולח…', 0.05);
    send({ type: 'explainer', op: 'make', requestId: d.requestId, course: d.course, num: d.num, principle, style: d.style, mode: d.mode, question: ex ? d.question : '' });
  };
  make.onclick = go;
  input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
  if (d.busy) { make.disabled = true; explainerProgress('ממשיך…', 0.3); }
  const list = body.querySelector('[data-list]');
  if (d.items && d.items.length) {
    list.append(h('<h3>סרטונים של ההרצאה</h3>'));
    d.items.forEach(it => {
      const row = h(`<div class="ex-item"><button class="ex-open"><span data-ic="play"></span><div class="grow"><b dir="auto"></b><small class="muted"></small></div></button><button class="ghost small icon-only" data-del aria-label="מחק"><span data-ic="trash"></span></button></div>`);
      row.querySelector('b').textContent = it.title || it.principle;
      row.querySelector('small').textContent = explainerClock(it.duration) + (it.mp4 ? ' · נשמר כ-MP4' : '') + (it.made ? ' · ' + new Date(it.made).toLocaleDateString('he-IL') : '');
      row.querySelector('.ex-open').onclick = () => { d.requestId = 'ex' + Date.now(); explainerProgress('פותח…', 0.5); send({ type: 'explainer', op: 'open', requestId: d.requestId, course: d.course, num: d.num, id: it.id }); };
      const del = row.querySelector('[data-del]');
      del.onclick = () => {
        if (del.dataset.armed) { send({ type: 'explainer', op: 'delete', course: d.course, num: d.num, id: it.id }); return; }
        del.dataset.armed = '1'; del.classList.add('danger'); del.title = 'לחץ שוב כדי למחוק'; setTimeout(() => { delete del.dataset.armed; del.classList.remove('danger'); }, 3000);
      };
      icons(row); list.append(row);
    });
  }
  setTimeout(() => input.focus(), 30);
}

// The narration: which voice reads, and connecting Azure's natural Hebrew voices (הילה, אברי) with the student's key.
function explainerVoiceRow(box) {
  const d = explainerDialog, info = explainerInfo || {}, az = info.azure;
  const names = { hila: 'הילה', avri: 'אברי' };
  const now = az ? 'Azure, בקול של ' + names[az.voice] : info.voice === 'gemini' ? 'Gemini (ואם המכסה נגמרת, ה-Mac)' : 'הקול של ה-Mac';
  box.innerHTML = `<div class="row"><span class="muted">הקריינות: <b></b></span><button type="button" class="ghost small" data-open></button></div>
    <div class="ex-voice-panel" hidden>
      <p class="muted small">קול עברי טבעי של Microsoft Azure, עם מפתח משלך. ב-<b dir="ltr">portal.azure.com</b> יוצרים משאב <b dir="ltr">Speech</b> בתוכנית החינמית <b dir="ltr">Free F0</b>, ומעתיקים מ-<b dir="ltr">Keys and Endpoint</b> את <b dir="ltr">Key 1</b> ואת ה-<b dir="ltr">Location/Region</b>. המפתח נשמר מוצפן במחשב הזה בלבד.</p>
      <label class="ex-field"><span>מפתח: <bdi dir="ltr">Key 1</bdi></span><input type="password" data-key autocomplete="off" spellcheck="false" dir="ltr"></label>
      <label class="ex-field"><span>אזור: <bdi dir="ltr">Location/Region</bdi></span><input data-region dir="ltr" spellcheck="false" placeholder="westeurope"></label>
      <div class="ex-style" role="radiogroup" aria-label="קול"><span class="muted">קול:</span><button type="button" data-v="hila">הילה</button><button type="button" data-v="avri">אברי</button></div>
      <p class="ex-error" data-verr hidden></p>
      <div class="row"><button class="primary small" data-save>חבר ובדוק</button>${az ? '<button class="ghost small" data-forget>נתק</button>' : ''}</div>
    </div>`;
  box.querySelector('b').textContent = now;
  const panel = box.querySelector('.ex-voice-panel'), open = box.querySelector('[data-open]');
  open.textContent = az ? 'שנה' : 'קול טבעי יותר (Azure)';
  open.onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) box.querySelector(az ? '[data-region]' : '[data-key]').focus(); };
  if (d.voiceOpen) panel.hidden = false;
  const key = box.querySelector('[data-key]'), region = box.querySelector('[data-region]');
  if (az) { key.placeholder = 'נשמר. השאר ריק כדי להשאיר אותו'; region.value = az.region; }
  let pick = (az && az.voice) || 'hila';
  const marks = () => box.querySelectorAll('[data-v]').forEach(b => { b.className = 'preset'; b.setAttribute('aria-pressed', String(b.dataset.v === pick)); });
  box.querySelectorAll('[data-v]').forEach(b => { b.onclick = () => { pick = b.dataset.v; marks(); }; });
  marks();
  const save = box.querySelector('[data-save]');
  save.onclick = () => {
    save.disabled = true; save.textContent = 'בודק…'; box.querySelector('[data-verr]').hidden = true; d.voiceOpen = true;
    send({ type: 'explainer', op: 'voiceSetup', key: key.value.trim(), region: region.value.trim(), voice: pick });
  };
  const forget = box.querySelector('[data-forget]');
  if (forget) forget.onclick = () => { d.voiceOpen = false; send({ type: 'explainer', op: 'voiceForget' }); };
}

function explainerVoiceResult(m) {
  const d = explainerDialog, box = d && d.el.querySelector('[data-voice]');
  if (!box) return;
  if (m.ok) {
    d.voiceOpen = false;
    if (m.sample) { try { const ctx = new AudioContext(); explainerAudioBuffer(ctx, m.sample).then(b => { if (!b) return; const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(); s.onended = () => ctx.close(); }); } catch { } }
    if (typeof toast === 'function') toast(m.text);
    return;   // the "ready" that follows draws the row again
  }
  const err = box.querySelector('[data-verr]'), save = box.querySelector('[data-save]');
  if (err) { err.hidden = false; err.textContent = m.text; }
  if (save) { save.disabled = false; save.textContent = 'חבר ובדוק'; }
}

function explainerProgress(text, frac) {
  const d = explainerDialog; if (!d) return;
  const p = d.el.querySelector('.ex-progress'); if (!p) return;
  p.hidden = false; p.querySelector('span').textContent = text; p.querySelector('i').style.width = Math.round(Math.max(0.05, Math.min(1, frac)) * 100) + '%';
}

const explainerClock = (s) => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

// The fonts of the app's tokens, for the canvas (the canvas can't read CSS variables by itself).
function explainerFonts() {
  const css = getComputedStyle(document.documentElement);
  const f = { display: css.getPropertyValue('--font-display').trim(), body: css.getPropertyValue('--font-practice').trim() || css.getPropertyValue('--font-ui').trim() };
  SumitExplainer.setFonts(f);
  return Promise.all(['700 44px ', '400 30px ', '500 30px ', '600 22px '].map((w, i) => document.fonts.load(w + (i ? f.body : f.display)).catch(() => { }))).catch(() => { });
}

function explainerAudioBuffer(ctx, b64) {
  if (!b64) return Promise.resolve(null);
  const bin = atob(b64), buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return ctx.decodeAudioData(buf.buffer).catch(() => null);
}

// ----- the player -----
async function explainerPlay(m) {
  const d = explainerDialog; if (!d) return;
  explainerStop();
  let video;
  try { video = SumitExplainer.timeline(SumitExplainer.normalize(m.video)); } catch (ex) { explainerHome("הסרטון לא נטען: " + ex.message); return; }
  const body = d.el.querySelector('.ex-body');
  body.innerHTML = `<div class="ex-stage"><canvas width="1280" height="720"></canvas><button class="ex-big-play" aria-label="נגן"><span data-ic="play"></span></button></div>
    <div class="ex-controls"><button class="soft small icon-only" data-play aria-label="נגן"><span data-ic="play"></span></button>
    <input type="range" min="0" max="1000" value="0" data-seek aria-label="מיקום בסרטון"><span class="ex-time" data-time>0:00</span>
    <label class="check small"><input type="checkbox" data-subs checked> כתוביות</label></div>
    <div class="row wrap ex-actions"></div><p class="muted ex-note" data-note></p>`;
  icons(body);
  const canvas = body.querySelector('canvas'), cx = canvas.getContext('2d');
  const audioCtx = new AudioContext();
  const P = d.player = { id: m.id, mp4: m.mp4 || '', video, canvas, cx, audioCtx, buffer: null, source: null, playing: false, offset: 0, startAt: 0, clock0: 0, raf: 0, recording: null, subs: true, title: video.title };
  await explainerFonts();
  P.buffer = await explainerAudioBuffer(audioCtx, m.audio);
  if (P.buffer) video.duration = Math.max(video.duration, P.buffer.duration + 0.8);
  if (d.player !== P) return;
  const note = body.querySelector('[data-note]');
  note.textContent = m.voice === 'azure' ? 'הקריינות: Azure' + (m.voiceName ? ', בקול של ' + m.voiceName : '') + '.' : m.voice === 'gemini' ? 'הקריינות: Gemini.' : m.voice === 'mac' ? 'הקריינות: הקול של ה-Mac.' : 'בלי קריינות: הכתוביות מראות את הטקסט.';
  if (m.voice === 'mac' && m.voiceWhy === 'quota') note.textContent = 'הקריינות: הקול של ה-Mac, כי המכסה של Gemini לקריינות נגמרה. בחשבון החינמי של Gemini יש מעט קריאות כאלה, ולפעמים אין בכלל; קול טבעי יותר: חיוב בפרויקט של המפתח ב-Google AI Studio (כמה סנטים לסרטון), או הקול המשופר של כרמית: הגדרות המערכת > נגישות > תוכן מדובר > קול המערכת > ניהול קולות.';
  else if (m.voiceWhy === 'azure-key') note.textContent += ' Azure לא קיבל את המפתח, אז הקול הוחלף. חבר אותו שוב מהמסך הראשי של החלון.';
  else if (m.voiceWhy === 'azure-quota') note.textContent += ' המכסה של Azure נגמרה לעכשיו, אז הקול הוחלף.';
  else if (m.voiceWhy === 'azure-error') note.textContent += ' Azure לא ענה הפעם, אז הקול הוחלף.';
  else if (m.voice === 'mac' && m.voiceWhy === 'error') note.textContent = 'הקריינות: הקול של ה-Mac, כי Gemini לא הצליח להקריא הפעם.';
  const seek = body.querySelector('[data-seek]');
  seek.oninput = () => { explainerSeek(seek.value / 1000 * video.duration); };
  body.querySelector('[data-subs]').onchange = (e) => { P.subs = e.target.checked; explainerFrame(); };
  body.querySelector('[data-play]').onclick = () => explainerToggle();
  body.querySelector('.ex-big-play').onclick = () => explainerToggle();
  canvas.onclick = () => explainerToggle();
  explainerPlayerButtons();
  explainerFrame();
  const loop = () => { if (d.player !== P) return; explainerFrame(); P.raf = requestAnimationFrame(loop); };
  P.raf = requestAnimationFrame(loop);
  if (m.fresh) explainerToggle();
}

function explainerPlayerButtons() {
  const d = explainerDialog; if (!d || !d.player) return;
  const P = d.player, row = d.el.querySelector('.ex-actions'); if (!row) return;
  row.innerHTML = '';
  const add = (ic, text, cls, fn) => { const b = h(`<button class="${cls} small"><span data-ic="${ic}"></span></button>`); b.append(document.createTextNode(text)); b.onclick = fn; row.append(b); return b; };
  if (P.recording) {
    add('x', 'עצור את השמירה', 'danger', () => { P.recording.cancel = true; });
    return;
  }
  add('download', P.mp4 ? 'שמור שוב כ-MP4' : 'שמור כ-MP4', P.mp4 ? 'ghost' : 'primary', () => explainerRecord());
  if (P.mp4) add('folder', 'הצג בתיקייה', 'soft', () => send({ type: 'explainer', op: 'reveal', course: d.course, num: d.num, id: P.id }));
  add('back', 'כל הסרטונים', 'ghost', () => { explainerHome(); send({ type: 'explainer', op: 'list', course: d.course, num: d.num }); });
  icons(row);
}

function explainerNow() {
  const P = explainerDialog && explainerDialog.player; if (!P) return 0;
  if (!P.playing) return P.offset;
  return P.buffer ? P.offset + (P.audioCtx.currentTime - P.startAt) : P.offset + (performance.now() - P.clock0) / 1000;
}

function explainerFrame() {
  const d = explainerDialog; if (!d || !d.player) return;
  const P = d.player, t = explainerNow();
  if (P.playing && t >= P.video.duration) { explainerPause(); P.offset = 0; }
  SumitExplainer.draw(P.cx, P.video, Math.min(t, P.video.duration), { subs: P.subs });
  const seek = d.el.querySelector('[data-seek]'), time = d.el.querySelector('[data-time]');
  if (seek && document.activeElement !== seek) seek.value = String(Math.round(Math.min(1, t / P.video.duration) * 1000));
  if (time) time.textContent = explainerClock(t) + ' / ' + explainerClock(P.video.duration);
  const big = d.el.querySelector('.ex-big-play'); if (big) big.hidden = P.playing || !!P.recording;
  const pb = d.el.querySelector('[data-play]');
  if (pb && pb.dataset.state !== String(P.playing)) { pb.dataset.state = String(P.playing); pb.innerHTML = ''; pb.append(h(`<span data-ic="${P.playing ? 'pause' : 'play'}"></span>`)); pb.setAttribute('aria-label', P.playing ? 'השהה' : 'נגן'); }
}

function explainerToggle() {
  const P = explainerDialog && explainerDialog.player; if (!P || P.recording) return;
  if (P.playing) explainerPause(); else explainerResume();
}
function explainerResume() {
  const P = explainerDialog.player;
  if (P.offset >= P.video.duration - 0.05) P.offset = 0;
  if (P.audioCtx.state === 'suspended') P.audioCtx.resume();
  if (P.buffer && P.offset < P.buffer.duration) {
    P.source = P.audioCtx.createBufferSource(); P.source.buffer = P.buffer; P.source.connect(P.audioCtx.destination);
    P.source.start(0, P.offset);
  }
  P.startAt = P.audioCtx.currentTime; P.clock0 = performance.now(); P.playing = true;
}
function explainerPause() {
  const P = explainerDialog.player;
  P.offset = explainerNow(); P.playing = false;
  if (P.source) { try { P.source.stop(); } catch { } P.source = null; }
}
function explainerSeek(t) {
  const P = explainerDialog && explainerDialog.player; if (!P || P.recording) return;
  const was = P.playing;
  if (was) explainerPause();
  P.offset = Math.max(0, Math.min(P.video.duration, t));
  if (was) explainerResume();
  explainerFrame();
}
function explainerStop() {
  const d = explainerDialog; if (!d || !d.player) return;
  const P = d.player;
  if (P.recording) P.recording.cancel = true;
  if (P.playing) explainerPause();
  cancelAnimationFrame(P.raf);
  try { P.audioCtx.close(); } catch { }
  d.player = null;
}

// ----- MP4 -----
// The same frames, drawn on a canvas of their own in real time, with the narration: MediaRecorder writes them as MP4
// (H.264 and AAC when this Chromium can, else WebM), and the host saves the file next to the lecture.
function explainerMime() {
  const kinds = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
  return kinds.find(k => { try { return MediaRecorder.isTypeSupported(k); } catch { return false; } }) || '';
}

async function explainerRecord() {
  const d = explainerDialog; if (!d || !d.player) return;
  const P = d.player, mime = explainerMime();
  if (!mime || typeof MediaRecorder === 'undefined') { toast('המחשב הזה לא יכול להקליט את הסרטון.', { error: true }); return; }
  if (P.playing) explainerPause();
  const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
  const cx = canvas.getContext('2d');
  const rec = P.recording = { cancel: false };
  explainerPlayerButtons();
  const actx = new AudioContext(), dest = actx.createMediaStreamDestination();
  const stream = canvas.captureStream(30);
  let src = null;
  if (P.buffer) { src = actx.createBufferSource(); src.buffer = P.buffer; src.connect(dest); dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr)); }
  const chunks = [];
  const mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000, audioBitsPerSecond: 160000 });
  mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise(r => { mr.onstop = r; });
  const note = d.el.querySelector('[data-note]');
  SumitExplainer.draw(cx, P.video, 0, { subs: P.subs });
  mr.start(1000);
  if (actx.state === 'suspended') await actx.resume();
  const t0 = actx.currentTime + 0.1;
  if (src) src.start(t0);
  const dur = P.video.duration;
  await new Promise(resolve => {
    const tick = setInterval(() => {
      const t = Math.max(0, actx.currentTime - t0);
      SumitExplainer.draw(cx, P.video, Math.min(t, dur), { subs: P.subs });
      // The player shows the frame that is being written, and how far it is.
      P.offset = Math.min(t, dur);
      if (note) note.textContent = 'שומר את הסרטון… ' + explainerClock(t) + ' / ' + explainerClock(dur) + ' (השמירה נמשכת כמו הסרטון עצמו)';
      if (t >= dur + 0.2 || rec.cancel || !explainerDialog || explainerDialog.player !== P) { clearInterval(tick); resolve(); }
    }, 1000 / 30);
  });
  try { mr.stop(); } catch { }
  await stopped;
  try { if (src) src.stop(); } catch { }
  try { actx.close(); } catch { }
  const live = explainerDialog && explainerDialog.player === P;
  P.recording = null;
  if (rec.cancel || !live) { if (live) { note.textContent = 'השמירה בוטלה.'; explainerPlayerButtons(); } return; }
  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  note.textContent = 'כותב את הקובץ…';
  const data = new Uint8Array(await blob.arrayBuffer());
  send({ type: 'explainer', op: 'saveVideo', course: d.course, num: d.num, id: P.id, mime: blob.type, data });
  note.textContent = mime.startsWith('video/mp4') ? 'נשמר כ-MP4 בתיקיית ההרצאה, תחת "סרטוני הסבר".' : 'נשמר כ-WebM בתיקיית ההרצאה (המחשב לא תומך ב-MP4).';
  explainerPlayerButtons();
}
