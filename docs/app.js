// MET (Mock Entry Test) engine. Plain vanilla JS, no build step.
'use strict';

const $ = (id) => document.getElementById(id);
const LETTERS = ['A', 'B', 'C', 'D'];

let BANK = [];                 // full question bank
let currentUser = null;        // Supabase user, or null when signed out
let authMode = 'signin';       // 'signin' | 'signup'
let exportRec = null;          // the run currently shown (results or run view), for export
const state = {
  sections: { English: [], Math: [] },
  active: 'English',
  idx: { English: 0, Math: 0, Review: 0 },
  timeLimitMin: 40,
  limitMode: 'hard',
  remaining: 0,                // seconds; negative once into overtime
  overtimeSec: 0,
  snapshot: null,              // score captured at the time limit (soft mode)
  timerId: null,
  finished: false,
  pendingRun: null,            // a finished run awaiting sign-in to be saved
};

// ---------- helpers ----------
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Re-letter a question's options into a random order so the answer key's
// heavy A-bias isn't learnable. Returns a fresh item in shuffled-letter space.
function makeItem(q) {
  const order = shuffle([...LETTERS]);          // e.g. ['C','A','D','B']
  const options = {};
  let answer = 'A';
  order.forEach((origLetter, i) => {
    const newLetter = LETTERS[i];
    options[newLetter] = q.options[origLetter];
    if (origLetter === q.answer) answer = newLetter;
  });
  return {
    id: q.id, stem: q.stem, section: q.section, type: q.type,
    explanation: q.explanation || '',
    options, answer,
    selected: null,   // committed answer (only set by pressing Save)
    pending: null,    // option picked but not yet saved; discarded on navigation
    flagged: false, number: 0,
  };
}

function pick(pool, n) {
  return shuffle([...pool]).slice(0, n);
}

function reviewList() {
  return [...state.sections.English, ...state.sections.Math].filter((q) => q.flagged);
}

function activeList() {
  return state.active === 'Review' ? reviewList() : state.sections[state.active];
}

function currentQ() {
  const list = activeList();
  if (!list.length) return null;
  const i = Math.min(state.idx[state.active], list.length - 1);
  return list[i];
}

// Sections reachable by the Prev/Next Section buttons: any populated
// English/Math plus Review (which always exists, even when empty).
function sectionNavList() {
  const l = [];
  if (state.sections.English.length) l.push('English');
  if (state.sections.Math.length) l.push('Math');
  l.push('Review');
  return l;
}

// ---------- start screen ----------
async function loadBank() {
  BANK = await DB.getQuestions();
  const eng = BANK.filter((q) => q.section === 'English').length;
  const math = BANK.filter((q) => q.section === 'Math').length;
  $('engAvail').textContent = eng;
  $('mathAvail').textContent = math;
  $('totalAvail').textContent = BANK.length;
  $('engCount').max = eng;
  $('mathCount').max = math;
}

function startTest() {
  const engPool = BANK.filter((q) => q.section === 'English');
  const mathPool = BANK.filter((q) => q.section === 'Math');
  const engN = Math.min(parseInt($('engCount').value || '0', 10), engPool.length);
  const mathN = Math.min(parseInt($('mathCount').value || '0', 10), mathPool.length);
  const mins = parseInt($('timeLimit').value || '0', 10);
  if (engN + mathN < 1) { $('startErr').textContent = 'Pick at least one question.'; return; }
  if (mins < 1) { $('startErr').textContent = 'Time limit must be at least 1 minute.'; return; }

  state.sections.English = pick(engPool, engN).map(makeItem);
  state.sections.Math = pick(mathPool, mathN).map(makeItem);
  // global numbering: English first, then Math
  let n = 1;
  state.sections.English.forEach((q) => { q.number = n++; });
  state.sections.Math.forEach((q) => { q.number = n++; });

  state.active = engN > 0 ? 'English' : 'Math';
  state.idx = { English: 0, Math: 0, Review: 0 };
  state.timeLimitMin = mins;
  state.limitMode = document.querySelector('input[name="limitMode"]:checked').value;
  state.remaining = mins * 60;
  state.overtimeSec = 0;
  state.snapshot = null;
  state.finished = false;
  state.pendingRun = null;

  $('startScreen').classList.add('hidden');
  $('resultsScreen').classList.add('hidden');
  $('snapshotBar').classList.add('hidden');
  $('snapshotBar').textContent = '';
  $('saveGate').textContent = '';
  $('saveGate').className = '';
  $('startErr').textContent = '';
  $('testScreen').classList.remove('hidden');
  startTimer();
  render();
}

// ---------- timer ----------
function fmt(sec) {
  const s = Math.abs(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return (sec < 0 ? '-' : '') + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

function startTimer() {
  clearInterval(state.timerId);
  state.timerId = setInterval(tick, 1000);
  paintTimer();
}

function tick() {
  if (state.remaining > 0) {
    state.remaining--;
    if (state.remaining === 0) onTimeUp();
  } else {
    // into overtime (soft mode only — hard mode already submitted)
    state.overtimeSec++;
    state.remaining = -state.overtimeSec;
  }
  paintTimer();
}

function onTimeUp() {
  if (state.limitMode === 'hard') {
    submitTest('Time is up — your hard time limit ended the test.');
  } else {
    state.snapshot = computeScore();
    const sb = $('snapshotBar');
    sb.classList.remove('hidden');
    sb.textContent =
      `⏱ Time limit reached. Snapshot at the limit — English ${state.snapshot.englishCorrect}/${state.snapshot.englishTotal}, ` +
      `Math ${state.snapshot.mathCorrect}/${state.snapshot.mathTotal}, Total ${state.snapshot.totalCorrect}/${state.snapshot.totalTotal}. ` +
      `You are now in overtime — submit when ready.`;
  }
}

function paintTimer() {
  $('timer').textContent = fmt(state.remaining);
  $('timerBox').classList.toggle('overtime', state.remaining < 0);
  $('timerBox').querySelector('.tl').textContent = state.remaining < 0 ? 'Overtime' : 'Remaining';
}

// ---------- render ----------
function render() {
  // tab counts
  $('tabEngCount').textContent = `(${state.sections.English.length})`;
  $('tabMathCount').textContent = `(${state.sections.Math.length})`;
  $('tabReviewCount').textContent = `(${reviewList().length})`;
  document.querySelectorAll('.tab').forEach((t) =>
    t.classList.toggle('active', t.dataset.sec === state.active));

  // section-nav buttons: enable/disable at the ends of the section list
  const secs = sectionNavList();
  const si = secs.indexOf(state.active);
  $('prevSecBtn').disabled = si <= 0;
  $('nextSecBtn').disabled = si >= secs.length - 1;

  const list = activeList();
  if (list.length === 0) {
    $('stem').textContent = state.active === 'Review'
      ? 'No questions flagged for review yet. Tick "Mark for Review" on any question to collect it here.'
      : 'No questions in this section.';
    $('options').innerHTML = '';
    $('qNo').textContent = '0 of 0';
    $('flagChk').checked = false;
    $('saveBtn').disabled = true;
    $('prevBtn').disabled = true;
    $('nextBtn').disabled = true;
    ['savedTag', 'flaggedTag', 'unsavedTag'].forEach((id) => $(id).classList.add('hidden'));
    return;
  }
  let i = state.idx[state.active];
  if (i >= list.length) { i = list.length - 1; state.idx[state.active] = i; }
  const q = list[i];
  const shown = q.pending != null ? q.pending : q.selected;  // what to highlight

  $('qNo').textContent = `Question ${q.number} — ${i + 1} of ${list.length}` +
    (state.active === 'Review' ? ' flagged' : ` in ${state.active}`);
  $('marks').textContent = '1';
  $('stem').textContent = q.stem;

  const box = $('options');
  box.innerHTML = '';
  LETTERS.forEach((L) => {
    const row = document.createElement('label');
    row.className = 'opt' + (shown === L ? ' chosen' : '');
    row.innerHTML =
      `<input type="radio" name="ans" value="${L}" ${shown === L ? 'checked' : ''}>` +
      `<span class="letter">${L})</span><span>${escapeHtml(q.options[L])}</span>`;
    row.querySelector('input').addEventListener('change', () => selectAnswer(q, L));
    box.appendChild(row);
  });

  const unsaved = q.pending != null && q.pending !== q.selected;
  $('prevBtn').disabled = i <= 0;
  $('nextBtn').disabled = i >= list.length - 1;
  $('saveBtn').disabled = !unsaved;            // Save only matters when there's a new pick
  $('flagChk').checked = q.flagged;
  $('savedTag').classList.toggle('hidden', q.selected === null || unsaved);
  $('flaggedTag').classList.toggle('hidden', !q.flagged);
  $('unsavedTag').classList.toggle('hidden', !unsaved);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function selectAnswer(q, L) {
  q.pending = L;                  // picked, but NOT stored until Save is pressed
  render();
}

// Commit the pending pick. Without this, the answer is never stored — this
// mirrors the real exam flow where you must press Save.
function saveCurrent() {
  const q = currentQ();
  if (!q || q.pending == null) return;
  q.selected = q.pending;
  q.pending = null;
  if (q.flagged) persistReview(q);   // keep the on-disk study card's answer current
  render();
}

function toggleFlag() {
  const q = currentQ();
  if (!q) { $('flagChk').checked = false; return; }
  q.flagged = $('flagChk').checked;
  if (q.flagged) persistReview(q);   // also persist to disk as a study set
  render();
}

function step(d) {
  const q = currentQ();
  if (q) q.pending = null;           // leaving discards an unsaved pick
  const list = activeList();
  if (list.length === 0) return;
  let i = state.idx[state.active] + d;
  i = Math.max(0, Math.min(list.length - 1, i));
  state.idx[state.active] = i;
  render();
}

function stepSection(d) {
  const q = currentQ();
  if (q) q.pending = null;           // leaving discards an unsaved pick
  const secs = sectionNavList();
  let i = secs.indexOf(state.active);
  if (i < 0) i = 0;
  i = Math.max(0, Math.min(secs.length - 1, i + d));
  state.active = secs[i];
  render();
}

function switchTab(sec) {
  const q = currentQ();
  if (q) q.pending = null;           // leaving discards an unsaved pick
  state.active = sec;
  render();
}

// ---------- persistence ----------
function persistReview(q) {
  DB.saveReview({
    id: q.id, stem: q.stem, options: q.options, answer: q.answer,
    selected: q.selected, section: q.section, type: q.type, explanation: q.explanation,
  });   // best-effort; app still works if it fails
}

// ---------- scoring & submit ----------
function computeScore() {
  const all = [...state.sections.English, ...state.sections.Math];
  let ec = 0, mc = 0;
  for (const q of all) {
    const ok = q.selected === q.answer;
    if (ok && q.section === 'English') ec++;
    if (ok && q.section === 'Math') mc++;
  }
  return {
    englishCorrect: ec, englishTotal: state.sections.English.length,
    mathCorrect: mc, mathTotal: state.sections.Math.length,
    totalCorrect: ec + mc, totalTotal: all.length,
  };
}

function submitTest(note) {
  if (state.finished) return;
  state.finished = true;
  clearInterval(state.timerId);
  const score = computeScore();
  const all = [...state.sections.English, ...state.sections.Math];
  // Self-contained answer records: stem/options/explanation are stored so a
  // saved run renders fully later without re-deriving the random option shuffle.
  const answers = all.map((q) => ({
    number: q.number, id: q.id, section: q.section, type: q.type,
    stem: q.stem, options: q.options, explanation: q.explanation,
    selected: q.selected, answer: q.answer,
    correct: q.selected === q.answer, flagged: q.flagged,
  }));

  const payload = {
    timeLimitMin: state.timeLimitMin, limitMode: state.limitMode,
    overtimeSec: state.overtimeSec, snapshot: state.snapshot,
    score, answers,
  };
  showResults(score, answers, note);

  // saving is gated behind sign-in (per the gated-save decision)
  if (currentUser) {
    state.pendingRun = null;
    persistRunWithStatus(payload);
  } else {
    state.pendingRun = payload;
    const gate = $('saveGate');
    gate.className = 'gate-msg';
    gate.innerHTML = 'Not signed in — this run is <b>not saved yet</b>. ' +
      '<a href="#" id="saveSignin">Sign in</a> to save it to your logs.';
    $('saveSignin').addEventListener('click', (e) => { e.preventDefault(); openAuthModal('signin'); });
  }
}

// Insert a finished run into the user's logs and report status on the results page.
async function persistRunWithStatus(payload) {
  const gate = $('saveGate');
  gate.className = '';
  gate.textContent = 'Saving…';
  const res = await DB.saveRun(payload);
  gate.className = res ? '' : 'gate-msg';
  gate.textContent = res ? '✓ Saved to your logs.' : 'Could not save this run (see console).';
  return res;
}

// Fill the three score cards.
function fillScores(ids, score) {
  $(ids.eng).textContent = `${score.englishCorrect}/${score.englishTotal}`;
  $(ids.math).textContent = `${score.mathCorrect}/${score.mathTotal}`;
  $(ids.total).textContent = `${score.totalCorrect}/${score.totalTotal}`;
}

function snapshotHtml(snap) {
  if (!snap) return '';
  return `<div class="snapshot">Snapshot at the time limit: ` +
    `English ${snap.englishCorrect}/${snap.englishTotal}, ` +
    `Math ${snap.mathCorrect}/${snap.mathTotal}, ` +
    `Total ${snap.totalCorrect}/${snap.totalTotal} ` +
    `(final score above includes overtime answers).</div>`;
}

// Render a breakdown table body; wrong/unanswered question numbers become
// links that open the question detail (stem + correct answer + explanation).
function renderBreakdown(tbody, answers) {
  tbody.innerHTML = '';
  answers.forEach((a) => {
    const blank = a.selected == null;
    const ok = a.correct;
    const tr = document.createElement('tr');
    tr.className = blank ? 'blank' : (ok ? '' : 'wrong');
    const pill = blank
      ? '<span class="pill na">blank</span>'
      : (ok ? '<span class="pill ok">correct</span>' : '<span class="pill no">wrong</span>');
    const numCell = ok
      ? `${a.number}`
      : `<a href="#" class="qlink" data-n="${a.number}">${a.number}</a>`;
    tr.innerHTML =
      `<td>${numCell}</td><td>${a.section}</td>` +
      `<td>${a.selected || '—'}</td><td>${a.answer}</td>` +
      `<td>${pill}</td><td>${a.flagged ? '★' : ''}</td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll('a.qlink').forEach((lnk) => {
    lnk.addEventListener('click', (e) => {
      e.preventDefault();
      const a = answers.find((x) => x.number === Number(lnk.dataset.n));
      if (a) openQuestionDetail(a);
    });
  });
}

// ---------- question detail modal ----------
function openQuestionDetail(a) {
  $('qmTitle').textContent = `Question ${a.number} — ${a.section} / ${a.type}`;
  $('qmStem').textContent = a.stem || '(question text not stored for this run)';
  const box = $('qmOptions');
  box.innerHTML = '';
  LETTERS.forEach((L) => {
    const isCorrect = L === a.answer;
    const isChosen = L === a.selected;
    const row = document.createElement('div');
    row.className = 'qmopt' + (isCorrect ? ' correct' : '') +
      (isChosen && !isCorrect ? ' chosenwrong' : '');
    let tag = '';
    if (isCorrect) tag += ' <span class="tagok">correct answer</span>';
    if (isChosen) tag += ' <span class="tagyou">your answer</span>';
    const text = a.options ? (a.options[L] || '') : '';
    row.innerHTML = `<span class="letter">${L})</span> <span>${escapeHtml(text)}</span>${tag}`;
    box.appendChild(row);
  });
  $('qmExp').textContent = a.explanation || '';
  $('qmExpWrap').classList.toggle('hidden', !a.explanation);
  $('qModal').classList.remove('hidden');
}

function closeQuestionDetail() { $('qModal').classList.add('hidden'); }

function showResults(score, answers, note) {
  hideScreens();
  $('resultsScreen').classList.remove('hidden');
  fillScores({ eng: 'rEng', math: 'rMath', total: 'rTotal' }, score);

  const meta = [];
  if (note) meta.push(note);
  meta.push(`Time limit: ${state.timeLimitMin} min (${state.limitMode}).`);
  if (state.overtimeSec) meta.push(`Overtime used: ${fmt(-state.overtimeSec).replace('-', '')}.`);
  $('rMeta').textContent = meta.join(' ');
  $('snapshotResult').innerHTML = snapshotHtml(state.snapshot);
  renderBreakdown($('breakdown').querySelector('tbody'), answers);
  exportRec = {
    when: new Date().toLocaleString(),
    timeLimitMin: state.timeLimitMin, limitMode: state.limitMode,
    overtimeSec: state.overtimeSec, snapshot: state.snapshot, score, answers,
  };
}

// ---------- logs as pages ----------
function hideScreens() {
  ['startScreen', 'testScreen', 'resultsScreen', 'logsScreen', 'runViewScreen']
    .forEach((id) => $(id).classList.add('hidden'));
}

function goStart() {
  if (location.hash) { location.hash = ''; }   // also triggers hashchange -> no-op
  hideScreens();
  $('snapshotBar').classList.add('hidden');
  $('startScreen').classList.remove('hidden');
}

async function openLogs() {
  hideScreens();
  $('logsScreen').classList.remove('hidden');
  const tb = $('logsTable').querySelector('tbody');
  const user = currentUser || await DB.getUser();
  if (!user) {
    tb.innerHTML = '<tr><td colspan="5">Please <a href="#" class="runlink" id="logsSignin">sign in</a> to view your saved logs.</td></tr>';
    $('logsSignin').addEventListener('click', (e) => { e.preventDefault(); openAuthModal('signin'); });
    return;
  }
  tb.innerHTML = '<tr><td colspan="5">Loading…</td></tr>';
  const runs = await DB.listRuns();
  if (!runs.length) {
    tb.innerHTML = '<tr><td colspan="5">No saved runs yet. Finish a test to see it here.</td></tr>';
    return;
  }
  tb.innerHTML = '';
  runs.forEach((r) => {
    const s = r.score || {};
    const tr = document.createElement('tr');
    tr.innerHTML =
      `<td><a href="#run=${r.id}" class="runlink">${r.when || r.id}</a></td>` +
      `<td>${s.englishCorrect ?? '?'}/${s.englishTotal ?? '?'}</td>` +
      `<td>${s.mathCorrect ?? '?'}/${s.mathTotal ?? '?'}</td>` +
      `<td>${s.totalCorrect ?? '?'}/${s.totalTotal ?? '?'}</td>` +
      `<td>${r.limitMode || ''}</td>`;
    tb.appendChild(tr);
  });
}

async function openRun(id, qNum) {
  let run;
  try { run = await DB.getRun(id); }
  catch (_e) { alert('Could not load that run.'); return; }
  if (run && run.error) { alert('Run not found.'); return; }
  hideScreens();
  $('runViewScreen').classList.remove('hidden');
  $('rvTitle').textContent = 'Test Log — ' + (_human(id));
  fillScores({ eng: 'rvEng', math: 'rvMath', total: 'rvTotal' }, run.score || {});
  const meta = [`Time limit: ${run.timeLimitMin} min (${run.limitMode}).`];
  if (run.overtimeSec) meta.push(`Overtime used: ${fmt(-run.overtimeSec).replace('-', '')}.`);
  $('rvMeta').textContent = meta.join(' ');
  $('rvSnapshot').innerHTML = snapshotHtml(run.snapshot);
  const answers = run.answers || [];
  renderBreakdown($('rvBreakdown').querySelector('tbody'), answers);
  exportRec = {
    id, when: _human(id),
    timeLimitMin: run.timeLimitMin, limitMode: run.limitMode,
    overtimeSec: run.overtimeSec, snapshot: run.snapshot, score: run.score, answers,
  };
  if (qNum) {
    const a = answers.find((x) => x.number === Number(qNum));
    if (a) openQuestionDetail(a);
  }
}

// ---------- export a run for offline / AI analysis ----------
function downloadFile(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportBaseName() {
  if (exportRec && exportRec.id) return exportRec.id;
  const w = (exportRec && exportRec.when) || new Date().toLocaleString();
  return 'met-run-' + w.replace(/[^0-9A-Za-z]+/g, '-').replace(/(^-|-$)/g, '');
}

// A study-friendly markdown: scores, then each wrong question in full
// (stem, options with correct + your pick marked, explanation), then blanks.
function buildRunMarkdown(rec) {
  const s = rec.score || {};
  const out = [`# Mock Entry Test — Run ${rec.when || ''}`.trim(), ''];
  out.push(`- English: ${s.englishCorrect} / ${s.englishTotal}`);
  out.push(`- Math: ${s.mathCorrect} / ${s.mathTotal}`);
  out.push(`- Total: ${s.totalCorrect} / ${s.totalTotal}`);
  out.push(`- Time limit: ${rec.timeLimitMin} min (${rec.limitMode})`);
  if (rec.overtimeSec) out.push(`- Overtime used: ${rec.overtimeSec}s`);
  if (rec.snapshot) {
    const sn = rec.snapshot;
    out.push(`- Snapshot at limit: English ${sn.englishCorrect}/${sn.englishTotal}, ` +
      `Math ${sn.mathCorrect}/${sn.mathTotal}, Total ${sn.totalCorrect}/${sn.totalTotal}`);
  }
  out.push('');
  const answers = rec.answers || [];
  const wrong = answers.filter((a) => a.selected != null && !a.correct);
  const blank = answers.filter((a) => a.selected == null);
  out.push(`## Wrong answers (${wrong.length})`, '');
  wrong.forEach((a) => {
    out.push(`### Q${a.number} [${a.section} / ${a.type}]`);
    out.push(`**Q:** ${a.stem || ''}`);
    LETTERS.forEach((L) => {
      const tags = [];
      if (L === a.answer) tags.push('← correct answer');
      if (L === a.selected) tags.push('← your answer');
      const text = a.options ? (a.options[L] || '') : '';
      out.push(`- ${L}) ${text}${tags.length ? '  ' + tags.join(' ') : ''}`);
    });
    if (a.explanation) out.push(`**Explanation:** ${a.explanation}`);
    out.push('');
  });
  if (blank.length) {
    out.push(`## Unanswered (${blank.length})`, '');
    out.push(blank.map((a) => `Q${a.number}`).join(', '), '');
  }
  return out.join('\n');
}

function exportRunMd() {
  if (!exportRec) return;
  downloadFile(exportBaseName() + '.md', buildRunMarkdown(exportRec), 'text/markdown');
}

function exportRunJson() {
  if (!exportRec) return;
  downloadFile(exportBaseName() + '.json', JSON.stringify(exportRec, null, 2), 'application/json');
}

function _human(id) {
  const m = /run-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(id || '');
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : id;
}

// Hash routing for deep links (used by the .md log hyperlinks and the logs list).
function handleHash() {
  const h = location.hash.replace(/^#/, '');
  if (!h) return false;
  const p = new URLSearchParams(h);
  if (p.has('run')) { openRun(p.get('run'), p.get('q')); return true; }
  if (p.has('logs')) { openLogs(); return true; }
  return false;
}

// ---------- auth ----------
function showBackendBanner() { $('backendBanner').classList.remove('hidden'); }
function hideBackendBanner() { $('backendBanner').classList.add('hidden'); }

// reject if a promise doesn't settle in time (so a hung backend still falls back)
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_r, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

function refreshAuthUI(user) {
  currentUser = user;
  if (user) hideBackendBanner();   // a live session means the backend is reachable
  $('studentId').textContent = user ? (user.email || 'Signed in') : 'Guest';
  $('authBtn').textContent = user ? 'Sign out' : 'Sign in';
  // if the logs screen is open, re-render it for the new auth state
  if (!$('logsScreen').classList.contains('hidden')) openLogs();
  // if a just-finished run was waiting for sign-in, save it now
  if (user && state.pendingRun && !$('resultsScreen').classList.contains('hidden')) {
    const p = state.pendingRun;
    state.pendingRun = null;
    persistRunWithStatus(p);
  }
}

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === 'signup';
  $('authTitle').textContent = signup ? 'Create account' : 'Sign in';
  $('authSubmit').textContent = signup ? 'Sign up' : 'Sign in';
  $('authSwitchText').textContent = signup ? 'Already have an account?' : 'Need an account?';
  $('authSwitch').textContent = signup ? 'Sign in' : 'Sign up';
}

function openAuthModal(mode) {
  setAuthMode(mode || 'signin');
  $('authErr').textContent = '';
  $('authEmail').value = '';
  $('authPassword').value = '';
  $('authModal').classList.remove('hidden');
  $('authEmail').focus();
}

function closeAuthModal() { $('authModal').classList.add('hidden'); }

async function submitAuth() {
  const email = $('authEmail').value.trim();
  const pw = $('authPassword').value;
  if (!email || !pw) { $('authErr').textContent = 'Enter your email and password.'; return; }
  $('authSubmit').disabled = true;
  $('authErr').textContent = '';
  try {
    if (authMode === 'signup') await DB.signUp(email, pw);
    else await DB.signIn(email, pw);
    closeAuthModal();        // onAuthChange refreshes the UI
  } catch (e) {
    const msg = (e && e.message) || 'Authentication failed.';
    $('authErr').textContent = /fetch|network|load failed|timeout/i.test(msg)
      ? 'Accounts are temporarily unavailable. Please try again later.'
      : msg;
  } finally {
    $('authSubmit').disabled = false;
  }
}

// ---------- wiring ----------
window.addEventListener('DOMContentLoaded', () => {
  loadBank();
  $('startBtn').addEventListener('click', startTest);
  $('prevBtn').addEventListener('click', () => step(-1));
  $('nextBtn').addEventListener('click', () => step(1));
  $('prevSecBtn').addEventListener('click', () => stepSection(-1));
  $('nextSecBtn').addEventListener('click', () => stepSection(1));
  $('saveBtn').addEventListener('click', saveCurrent);
  $('flagChk').addEventListener('change', toggleFlag);
  $('submitBtn').addEventListener('click', () => {
    if (confirm('Submit the test and see your result?')) submitTest('You submitted the test.');
  });
  $('againBtn').addEventListener('click', goStart);
  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => switchTab(t.dataset.sec)));

  // logs-as-pages navigation
  $('viewLogsBtn').addEventListener('click', () => { location.hash = 'logs'; });
  $('resToLogsBtn').addEventListener('click', () => { location.hash = 'logs'; });
  $('logsBackBtn').addEventListener('click', goStart);
  $('rvBackBtn').addEventListener('click', () => { location.hash = 'logs'; });

  // export run (.md / JSON) — from results and from a saved run view
  $('resExportMd').addEventListener('click', exportRunMd);
  $('resExportJson').addEventListener('click', exportRunJson);
  $('rvExportMd').addEventListener('click', exportRunMd);
  $('rvExportJson').addEventListener('click', exportRunJson);

  // question detail modal
  $('qmClose').addEventListener('click', closeQuestionDetail);
  $('qModal').addEventListener('click', (e) => {
    if (e.target === $('qModal')) closeQuestionDetail();   // click backdrop
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeQuestionDetail(); closeAuthModal(); }
  });

  // auth
  refreshAuthUI(null);
  withTimeout(DB.getUser(), 8000)
    .then(refreshAuthUI)                     // restore an existing session
    .catch(() => showBackendBanner());       // paused/unreachable -> graceful notice
  DB.onAuthChange(refreshAuthUI);            // react to sign in/out
  $('backendBannerClose').addEventListener('click', hideBackendBanner);
  $('authBtn').addEventListener('click', async () => {
    if (currentUser) await DB.signOut(); else openAuthModal('signin');
  });
  $('authClose').addEventListener('click', closeAuthModal);
  $('authModal').addEventListener('click', (e) => {
    if (e.target === $('authModal')) closeAuthModal();     // click backdrop
  });
  $('authSwitch').addEventListener('click', (e) => {
    e.preventDefault();
    setAuthMode(authMode === 'signup' ? 'signin' : 'signup');
    $('authErr').textContent = '';
  });
  $('authSubmit').addEventListener('click', submitAuth);
  $('authPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAuth(); });

  // deep links (#logs, #run=<id>&q=<n>) from the logs list and the .md files
  window.addEventListener('hashchange', () => { if (!handleHash()) goStart(); });
  handleHash();   // honor a deep link present on first load
});
