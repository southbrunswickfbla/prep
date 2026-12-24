/**
 * SBHS FBLA Prep — backend (Google Apps Script), v4.7
 *
 * Paste this into the Apps Script project attached to the "FBLA Prep Data" Google Sheet,
 * save, then run setup() once. Full steps are in SETUP.md.
 *
 * What it does:
 *  - Checks every request's Google sign-in token (school accounts only, optionally members only).
 *  - Has the AI (Gemini, free tier) write practice questions into the Questions tab.
 *  - Builds drills and full practice tests, grades them, and tracks each member's weak topics.
 *  - Tops up every topic's question bank in the background, a few questions at a time.
 *
 * Script properties (Project Settings → Script properties):
 *  GOOGLE_CLIENT_ID      required. The same OAuth client ID as the chapter site.
 *  AI keys: set at least one. With more than one, AI_PROVIDER picks ("groq", "xai", or "gemini").
 *  GROQ_API_KEY          Groq (console.groq.com). Default model openai/gpt-oss-120b, falling back to openai/gpt-oss-20b.
 *  XAI_API_KEY           xAI Grok (console.x.ai). Set XAI_MODEL to a model name from the xAI console.
 *  GEMINI_API_KEY        Google Gemini (aistudio.google.com).
 *  AI_PROVIDERS          optional order to try providers in, default "groq, gemini, xai". When one runs out for the day, the next takes over.
 *  GEMINI_STUDENT_TEXT   default false: presentation transcripts are never sent to the Gemini backup (its free tier may use
 *                        what it's sent to improve Google's products). Set "true" to allow it.
 *  GROQ_MODEL, GROQ_FALLBACK_MODEL, XAI_MODEL, GEMINI_MODEL, GEMINI_FALLBACK_MODEL: optional model names.
 *  Reading the guidelines PDFs needs the Drive API service: in the editor, Services (+) → Drive API → Add.
 *  ADMIN_EMAILS          comma-separated officer emails that can use the Admin page.
 *  ALLOWED_DOMAINS       default "sbstudents.org,sbschools.org".
 *  STAFF_DOMAIN          default "sbschools.org". Staff can practice and skip the member check.
 *  MEMBER_SHEET_ID       optional. If set, only students on this sheet can sign in.
 *  MEMBER_SHEET_TAB      default "Attendance".
 *  GEMINI_MODEL          default "gemini-flash-latest". Any free-tier text model from AI Studio works.
 *  BANK_TARGET           default 24 questions per topic (8 at each difficulty), more for events with few topics.
 *  QUESTION_CHECKS       default 2: how many separate AI checks a question must pass to count as checked. Each check
 *                        answers the question without seeing the key; any disagreement or flaw throws it out. Checks run
 *                        only on the timer, never while a member waits, so starting a test never needs AI credits.
 *  CHECK_BATCH           default 25 questions per check call (fewer calls, less repeated instructions).
 *  BUILD_MODE            set by startBuildMode / stopBuildMode. While on, the timer writes twice as many questions
 *                        (BUILD_MULTIPLIER, default 2), checks every question 3 times with more thinking, re-checks
 *                        questions already in use with the strongest model, and uses the whole day's free AI
 *                        limits. It steps aside for an hour whenever a member practices.
 *  CHECK_ON_GEMINI       default true: when GEMINI_API_KEY is set, the second check goes to Gemini, which has its own
 *                        free limits and is a fully independent model.
 *  GROW_MAX              default 4: banks grow as members use them up, to at most this many times BANK_TARGET.
 *  GROW_WHEN_LEFT        default 6: a topic grows once a member has fewer than this many unseen questions left at a difficulty.
 *  TOPUP_ALL             default true: the timer fills every event on its own. "false" fills only practiced and priority events.
 *  PRIORITY_EVENTS       optional comma list of event names to fill first (for example the RCE tests with the most sign-ups).
 *  TOPUP_DAILY_TOKENS    default 400000: the most the timer spends per day, so members keep enough AI for practice.
 *  FILL_HARD_LAST        default false: "true" fills easy and medium questions for every test before any hard ones.
 *  STYLE_SINCE           set automatically by v4.7: when questions started being written in the harder, more specific
 *                        State-level style. Medium and hard questions written before it are replaced topic by topic.
 *  GROQ_MODELS           optional comma list of Groq models to rotate through, strongest first, like
 *                        "openai/gpt-oss-120b, openai/gpt-oss-20b, qwen/qwen3.8-27b". Each has its own free daily limit.
 *  GROQ_STRONG_MODELS    optional comma list of models trusted with scoring and hard questions. Default: the first in GROQ_MODELS.
 *  FULL_TEST_SIZE        default 100.   FULL_TEST_MINUTES   default 50.
 *  FLAG_HIDE_AT          default 2 reports before a question is hidden.
 *  TOPUP_BATCHES_PER_RUN default 2 (each batch is one AI call of up to 10 questions).
 *  GEMINI_FALLBACK_MODEL default "gemini-flash-lite-latest". Used when the main model stays overloaded. "none" turns it off.
 *  AI_MIN_GAP_MS        default 6000. Minimum time between AI calls, to stay under the free per-minute limit.
 */

const VERSION = 'v4.7';
const DEFAULT_MODEL = 'gemini-flash-latest';

const TABS = {
  Events:    ['id', 'name', 'category', 'topics', 'active', 'updated', 'guide', 'note'],
  Questions: ['id', 'eventId', 'topic', 'difficulty', 'stem', 'choices', 'answer', 'explanation', 'flags', 'status', 'created', 'source', 'objective'],
  Stats:     ['email', 'eventId', 'topic', 'attempts', 'correct', 'seen', 'updated', 'missed'],
  Sessions:  ['id', 'email', 'eventId', 'eventName', 'mode', 'total', 'correct', 'pct', 'seconds', 'started', 'submitted', 'detail', 'level'],
  Users:     ['email', 'name', 'firstSeen', 'lastSeen', 'sessions'],
  Flags:     ['time', 'email', 'questionId', 'reason'],
  Notes:     ['eventId', 'topic', 'content', 'updated', 'source'],
  Pool:      ['id', 'eventId', 'type', 'json', 'created', 'uses'],
  Judging:   ['id', 'name', 'category', 'guide', 'rubric', 'presentMin', 'qaMin', 'prepMin', 'format', 'note', 'updated', 'active', 'kind', 'indicators'],
  Presentations: ['id', 'email', 'eventId', 'eventName', 'title', 'submitted', 'seconds', 'words', 'wpm', 'fillers', 'pauses', 'score', 'max', 'pct', 'detail', 'transcript'],
};

/*
 * Practice levels. Questions are written at three difficulties, and each level draws a different mix.
 * RCE: fundamentals. SLC: applied. NLC: the hardest, national-level questions.
 */
const LEVELS = {
  rce: { label: 'RCE', mix: { easy: 0.35, medium: 0.5, hard: 0.15 } },
  slc: { label: 'SLC', mix: { easy: 0.1, medium: 0.55, hard: 0.35 } },
  nlc: { label: 'NLC', mix: { medium: 0.3, hard: 0.7 } },
};
const DIFFICULTY_GUIDE = {
  easy: 'Regional (RCE) level: the real regional test is not a vocabulary quiz. Test the exact terms and concepts named in the objectives, often inside a one- or two-sentence situation, with wrong choices that are closely related terms a student could mix up. Nothing a student could answer by common sense alone.',
  medium: 'State (SLC) level, harder and more specific than regional: most questions are a two- to four-sentence business situation with concrete details (who, what happened, numbers where they fit) that asks which exact term, law, principle, step, or result applies. Every wrong choice is a real, closely related term or a plausible result from the same objective, so only a student who knows the precise definitions can tell them apart. Some ask for the BEST, MOST likely, or FIRST action, or which choice does NOT apply. Include one- or two-step calculations where the topic has them.',
  hard: 'National (NLC) level: the hardest questions: multi-step situations and calculations, specific named laws, acts, standards, models, and frameworks from the objectives, and choices that differ in one precise detail, so only a student who knows the material exactly gets it right.',
};
function levelOf(v) { return LEVELS[String(v || '').toLowerCase()] ? String(v).toLowerCase() : 'rce'; }
function diffOf(q) { return ['easy', 'medium', 'hard'].indexOf(q.difficulty) >= 0 ? q.difficulty : 'medium'; }

/* ---------- v4.7: the harder, more specific State-level style ----------
 * Members said practice questions were easier and more general than the real test. From v4.7 the writer tests exact
 * terms inside specific situations. Medium and hard questions written before that ("older style") stay in use only
 * until their topic has a full set in the new style; then they retire. STYLE_SINCE holds when the new style began. */
function styleSince() {
  if (CFG_MEMO.__styleT) return CFG_MEMO.__styleT;
  let v = prop('STYLE_SINCE', '');
  if (!v || !isFinite(Date.parse(v))) {
    v = nowIso();
    try { PropertiesService.getScriptProperties().setProperty('STYLE_SINCE', v); } catch (_) { /* next run sets it */ }
  }
  CFG_MEMO.__styleT = Date.parse(v);
  return CFG_MEMO.__styleT;
}
function timeOf(v) { if (v instanceof Date) return v.getTime(); const t = Date.parse(String(v || '')); return isFinite(t) ? t : 0; }
/** A medium or hard question written before the State-level style. Easy (regional) questions are never older style. */
function olderStyle(q) { return diffOf(q) !== 'easy' && timeOf(q.created) < styleSince(); }

/* ====================== Web app entry points ====================== */

function doGet() {
  return reply({ ok: true, data: { service: 'FBLA Prep', version: VERSION } });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (_) {
    return reply({ ok: false, code: 'bad_request', error: 'The request couldn’t be read.' });
  }
  try {
    const who = body.session ? fromSession(String(body.session)) : { user: verifyUser(body.idToken), issued: 0 };
    const data = route(String(body.action || ''), body, who.user);
    // Hand back a fresh 30-day sign-in after a Google sign-in, and about once a day after that.
    const renew = !who.issued || Date.now() - who.issued > 86400000 ? makeSession(who.user) : undefined;
    return reply({ ok: true, data: data, session: renew });
  } catch (err) {
    const code = err && err.appCode;
    if (!code) console.error((err && err.stack) || err);
    return reply({
      ok: false,
      code: code || 'server',
      error: code ? err.message : 'Something went wrong on the server. Try again in a minute.',
    });
  }
}

const MEMBER_ACTIONS = { start: 1, submit: 1, notes: 1, practicePrompt: 1, slidesText: 1, transcribe: 1, judgeQuestions: 1, judgePresentation: 1, roleplayScenario: 1, roleplayInterject: 1 };
function route(action, b, user) {
  if (MEMBER_ACTIONS[action]) markActive();
  switch (action) {
    case 'dashboard': return dashboard(user);
    case 'start': return startSession(user, String(b.eventId || ''), String(b.mode || 'drill'), b.topic ? String(b.topic) : '', levelOf(b.level));
    case 'notes': return studyNotes(user, String(b.eventId || ''), String(b.topic || ''), !!b.regenerate);
    case 'flashcards': return flashcards(String(b.eventId || ''), b.topic ? String(b.topic) : '');
    case 'submit': return submitSession(user, String(b.sessionId || ''), b.answers || {}, Number(b.seconds) || 0);
    case 'results': return sessionResults(user, String(b.sessionId || ''));
    case 'flag': return flagQuestion(user, String(b.questionId || ''), String(b.reason || '').slice(0, 200));
    case 'presentEvents': return presentEvents(user);
    case 'presentEvent': return presentEvent(user, String(b.eventId || ''));
    case 'practicePrompt': return practicePrompt(String(b.eventId || ''));
    case 'slidesText': return slidesText(String(b.pdf || ''));
    case 'transcribe': return transcribe(String(b.audio || ''), String(b.mime || 'audio/webm'));
    case 'judgeQuestions': return judgeQuestions(String(b.eventId || ''), String(b.title || ''), String(b.transcript || ''), String(b.slides || ''), String(b.prompt || ''));
    case 'judgePresentation': return judgePresentation(user, b);
    case 'presentResult': return presentResult(user, String(b.id || ''));
    case 'roleplayScenario': return roleplayScenario(String(b.eventId || ''), user);
    case 'roleplayInterject': return roleplayInterject(String(b.eventId || ''), b.scenario || {}, String(b.transcript || ''), Number(b.atSeconds) || 0);
  }
  if (!user.admin) throw fail('forbidden', 'Only officers can do that.');
  switch (action) {
    case 'adminOverview': return adminOverview();
    case 'addEvents': return addEvents(Array.isArray(b.names) ? b.names : []);
    case 'saveEvent': return saveEvent(b.event || {});
    case 'deleteEvent': return deleteEvent(String(b.id || ''));
    case 'suggestTopics': return suggestTopics(String(b.name || ''), String(b.guideText || ''));
    case 'generate': return adminGenerate(String(b.eventId || ''), String(b.topic || ''), Number(b.count) || 10);
    case 'setQuestionStatus': return setQuestionStatus(String(b.id || ''), String(b.status || ''));
    case 'loadFbla': return adminLoadFbla(Array.isArray(b.skip) ? b.skip.map(String) : []);
    case 'reloadTopics': return adminReloadTopics(String(b.eventId || ''));
    case 'readiness': return adminReadiness();
    case 'loadJudging': return adminLoadJudging(Array.isArray(b.skip) ? b.skip.map(String) : []);
    case 'reloadRubric': return adminReloadRubric(String(b.eventId || ''));
  }
  throw fail('bad_request', 'Unknown action.');
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function fail(code, message) {
  const e = new Error(message);
  e.appCode = code;
  return e;
}

/* ====================== Settings ====================== */

function prop(key, fallback) {
  const v = PropertiesService.getScriptProperties().getProperty(key);
  return v === null || v === '' ? fallback : v;
}
function num(key, fallback) {
  const n = Number(prop(key, ''));
  return isFinite(n) && n > 0 ? n : fallback;
}
/** Settings read inside loops over every question, read once per run. */
const CFG_MEMO = {};
function resetCfg() { Object.keys(CFG_MEMO).forEach(function (k) { delete CFG_MEMO[k]; }); }
function cfg(key, fallback) {
  if (!(key in CFG_MEMO)) CFG_MEMO[key] = prop(key, null);
  const v = CFG_MEMO[key];
  return v === null || v === '' ? fallback : v;
}

/* ---------- Build mode: while members are away, write lots of questions and check everything thoroughly ---------- */
function buildOn() { return String(cfg('BUILD_MODE', '')).toLowerCase() === 'true'; }
/** True for an hour after any member practices; build mode then stays inside the normal daily budget. */
function membersActive() { return !!CacheService.getScriptCache().get('member_active'); }
function markActive() { try { CacheService.getScriptCache().put('member_active', '1', 3600); } catch (_) { /* never blocks a member */ } }
function ensureTimer() {
  if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'topUpBanks'; })) {
    ScriptApp.newTrigger('topUpBanks').timeBased().everyMinutes(10).create();
    return true;
  }
  return false;
}
/** Editor function: run when members won't be practicing for a while. */
function startBuildMode() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('BUILD_MODE', 'true');
  CFG_MEMO.BUILD_MODE = 'true';
  if (String(props.getProperty('QUESTION_CHECKS') || '').trim() === '0') {
    props.deleteProperty('QUESTION_CHECKS');
    console.log('Question checks were turned off (QUESTION_CHECKS = 0). Turned them back on.');
  }
  if (ensureTimer()) console.log('The question timer wasn’t running. Turned it back on.');
  console.log('Build mode is on. Every 10 minutes the timer writes more questions (up to ' + num('BUILD_MULTIPLIER', 2) + 'x the usual bank), checks each new or unchecked question ' + checkCount() + ' times, and re-checks questions already in use with the strongest model, using the whole day’s free AI limits. Whenever a member practices, it steps aside for an hour so they have credits. Run stopBuildMode when members are back.');
}
function stopBuildMode() {
  PropertiesService.getScriptProperties().deleteProperty('BUILD_MODE');
  CFG_MEMO.BUILD_MODE = '';
  console.log('Build mode is off. The timer is back to its normal daily budget, and questions stay as checked as they are.');
}
function list(key, fallback) {
  return String(prop(key, fallback)).split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(String);
}

/* ====================== Sign-in ====================== */

function verifyUser(idToken) {
  if (!idToken) throw fail('auth', 'Sign in with your school Google account first.');
  const clientId = prop('GOOGLE_CLIENT_ID', '');
  if (!clientId) throw fail('setup', 'Google sign-in isn’t set up on the server. Add GOOGLE_CLIENT_ID.');

  const cache = CacheService.getScriptCache();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken);
  const key = 'tok_' + Utilities.base64EncodeWebSafe(digest).slice(0, 43);
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw fail('auth', 'Your sign-in expired. Sign in again.');
  const t = JSON.parse(res.getContentText());
  if (t.aud !== clientId) throw fail('auth', 'That sign-in wasn’t made for FBLA Prep. Sign in again.');
  if (String(t.email_verified) !== 'true') throw fail('auth', 'Your Google account’s email isn’t verified.');
  if (Number(t.exp) * 1000 < Date.now()) throw fail('auth', 'Your sign-in expired. Sign in again.');

  const email = String(t.email || '').toLowerCase();
  const domain = email.split('@')[1] || '';
  const allowed = list('ALLOWED_DOMAINS', 'sbstudents.org,sbschools.org');
  if (allowed.indexOf(domain) < 0) throw fail('domain', 'Use your school Google account (@' + allowed[0] + ').');

  const admin = list('ADMIN_EMAILS', '').indexOf(email) >= 0;
  const staff = domain === String(prop('STAFF_DOMAIN', 'sbschools.org')).toLowerCase();
  if (!admin && !staff && !isMember(email)) {
    throw fail('not_member', 'FBLA Prep is for South Brunswick FBLA members. If you just joined, ask an officer to add you to the membership sheet.');
  }

  const user = { email: email, name: String(t.name || t.given_name || email.split('@')[0]), picture: String(t.picture || ''), admin: admin, staff: staff };
  const ttl = Math.max(60, Math.min(3000, Number(t.exp) - Math.floor(Date.now() / 1000) - 30));
  cache.put(key, JSON.stringify(user), ttl);
  return user;
}

/* ---------- Staying signed in ----------
 * Google's sign-in tokens only last an hour. After checking one, the backend signs its own token (HMAC with a
 * secret kept in Script properties) that lasts SESSION_DAYS (default 30) and renews as the member uses the site.
 * Deleting SESSION_SECRET signs everyone out. */
function sessionSecret() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('SESSION_SECRET');
  if (!secret) { secret = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('SESSION_SECRET', secret); }
  return secret;
}
function sign(text) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, sessionSecret())); }
function makeSession(user) {
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({ e: user.email, n: user.name, p: user.picture, i: Date.now(), x: Date.now() + num('SESSION_DAYS', 30) * 86400000 }));
  return payload + '.' + sign(payload);
}
function fromSession(token) {
  const parts = token.split('.');
  if (parts.length !== 2 || sign(parts[0]) !== parts[1]) throw fail('auth', 'Please sign in again.');
  let d = null;
  try { d = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString()); } catch (_) { d = null; }
  if (!d || !d.e || Number(d.x) < Date.now()) throw fail('auth', 'Your sign-in expired. Sign in again.');
  const email = String(d.e).toLowerCase();
  const domain = email.split('@')[1] || '';
  const allowed = list('ALLOWED_DOMAINS', 'sbstudents.org,sbschools.org');
  if (allowed.indexOf(domain) < 0) throw fail('auth', 'Please sign in again.');
  const admin = list('ADMIN_EMAILS', '').indexOf(email) >= 0;
  const staff = domain === String(prop('STAFF_DOMAIN', 'sbschools.org')).toLowerCase();
  if (!admin && !staff && !isMember(email)) throw fail('not_member', 'FBLA Prep is for South Brunswick FBLA members. If you just joined, ask an officer to add you to the membership sheet.');
  return { user: { email: email, name: String(d.n || email.split('@')[0]), picture: String(d.p || ''), admin: admin, staff: staff }, issued: Number(d.i) || 0 };
}

/** When MEMBER_SHEET_ID is set, students must be on the membership sheet (school emails are student IDs). */
function isMember(email) {
  const sheetId = prop('MEMBER_SHEET_ID', '');
  if (!sheetId) return true;
  const cache = CacheService.getScriptCache();
  let ids = cache.get('memberIds');
  if (ids === null) {
    const sh = SpreadsheetApp.openById(sheetId).getSheetByName(prop('MEMBER_SHEET_TAB', 'Attendance'));
    if (!sh) throw fail('setup', 'The membership tab wasn’t found. Check MEMBER_SHEET_TAB.');
    const vals = sh.getDataRange().getDisplayValues();
    let headerRow = -1, col = -1;
    for (let r = 0; r < Math.min(6, vals.length) && col < 0; r++) {
      for (let c = 0; c < vals[r].length; c++) {
        if (/student\s*id/i.test(vals[r][c])) { headerRow = r; col = c; break; }
      }
    }
    if (col < 0) throw fail('setup', 'The membership sheet has no Student ID column.');
    const found = [];
    for (let r = headerRow + 1; r < vals.length; r++) {
      const v = String(vals[r][col]).trim().toLowerCase();
      if (v) found.push(v);
    }
    ids = ',' + found.join(',') + ',';
    try { cache.put('memberIds', ids, 600); } catch (_) { /* too big to cache; fine */ }
  }
  return ids.indexOf(',' + email.split('@')[0] + ',') >= 0;
}

function touchUser(user) {
  const cache = CacheService.getScriptCache();
  const key = 'seen_' + Utilities.base64EncodeWebSafe(user.email).slice(0, 200);
  if (cache.get(key)) return;
  withLock(function () {
    const ex = readRows('Users', rowsWhere('Users', 'email', user.email))[0];
    const now = nowIso();
    if (ex) writeRow('Users', ex._row, { email: user.email, name: user.name, firstSeen: ex.firstSeen, lastSeen: now, sessions: Number(ex.sessions) || 0 });
    else appendRows('Users', [{ email: user.email, name: user.name, firstSeen: now, lastSeen: now, sessions: 0 }]);
  });
  cache.put(key, '1', 21600);
}

/* ====================== Sheet helpers ====================== */

function book() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet(name) {
  let sh = book().getSheetByName(name);
  if (!sh) {
    sh = book().insertSheet(name);
    sh.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Reads a tab as objects. Pass upTo to read only the first N columns (skips big JSON columns). */
function readAll(name, upTo) {
  const sh = sheet(name);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const cols = TABS[name].slice(0, upTo || TABS[name].length);
  const vals = sh.getRange(2, 1, last - 1, cols.length).getValues();
  const out = [];
  for (let i = 0; i < vals.length; i++) {
    const o = { _row: i + 2 };
    for (let j = 0; j < cols.length; j++) {
      const v = vals[i][j];
      o[cols[j]] = v instanceof Date ? v.toISOString() : v;
    }
    out.push(o);
  }
  return out;
}

/** Reads one column of a tab, by name. Lets a page skip a big column that sits before it. */
function readColumn(name, col) {
  const sh = sheet(name);
  const last = sh.getLastRow();
  const idx = TABS[name].indexOf(col);
  if (last < 2 || idx < 0) return [];
  return sh.getRange(2, idx + 1, last - 1, 1).getValues().map(function (r) { return r[0]; });
}

function toCells(name, obj) {
  return TABS[name].map(function (c) {
    const v = obj[c];
    if (v === undefined || v === null) return '';
    // Keep text that starts with = + - @ from turning into a formula.
    if (typeof v === 'string' && /^[=+\-@']/.test(v)) return "'" + v;
    return v;
  });
}
function appendRows(name, objs) {
  if (!objs.length) return 0;
  const sh = sheet(name);
  const first = sh.getLastRow() + 1;
  sh.getRange(first, 1, objs.length, TABS[name].length).setValues(objs.map(function (o) { return toCells(name, o); }));
  return first;
}
/** Row numbers whose column equals a value, reading only that column. */
function rowsWhere(name, col, value) {
  const vals = readColumn(name, col);
  const out = [];
  for (let i = 0; i < vals.length; i++) if (String(vals[i]) === value) out.push(i + 2);
  return out;
}
/** Reads only these rows, as objects. Neighbouring rows are read in one go. */
function readRows(name, rows, upTo) {
  if (!rows.length) return [];
  const sh = sheet(name);
  const cols = TABS[name].slice(0, upTo || TABS[name].length);
  const want = {};
  rows.forEach(function (r) { want[r] = true; });
  const sorted = rows.slice().sort(function (a, b) { return a - b; });
  const out = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] - sorted[j] <= 8) j++;
    const start = sorted[i], count = sorted[j] - sorted[i] + 1;
    const vals = sh.getRange(start, 1, count, cols.length).getValues();
    vals.forEach(function (v, k) {
      if (!want[start + k]) return;
      const o = { _row: start + k };
      cols.forEach(function (c, ci) { o[c] = v[ci] instanceof Date ? v[ci].toISOString() : v[ci]; });
      out.push(o);
    });
    i = j + 1;
  }
  return out;
}

/* ====================== Fast reads ======================
 * The sheets are the record. What members read on every click is also kept in Apps Script's cache (up to 6
 * hours), so a click doesn't read 20,000 questions. Every write updates or drops the cached copy, and anything
 * missing from the cache is simply read from the sheet. */
const CACHE_SECONDS = 21600;
/** Stores a value of any size: JSON, gzipped, split into pieces under the 100 KB limit. */
function cacheSetBig(key, value) {
  try {
    const packed = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(value), 'application/json')).getBytes());
    const size = 95000;
    const n = Math.max(1, Math.ceil(packed.length / size));
    const parts = {};
    for (let i = 0; i < n; i++) parts[key + '#' + i] = packed.slice(i * size, (i + 1) * size);
    parts[key] = String(n);
    CacheService.getScriptCache().putAll(parts, CACHE_SECONDS);
  } catch (err) { console.warn('Cache write skipped (' + key + '): ' + err.message); }
}
function cacheGetBig(key) {
  try {
    const cache = CacheService.getScriptCache();
    const n = Number(cache.get(key));
    if (!n) return null;
    const keys = [];
    for (let i = 0; i < n; i++) keys.push(key + '#' + i);
    const got = cache.getAll(keys);
    let packed = '';
    for (let i = 0; i < n; i++) { if (got[keys[i]] == null) return null; packed += got[keys[i]]; }
    return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(packed), 'application/x-gzip')).getDataAsString());
  } catch (_) { return null; }
}
function cacheDrop(keys) { try { CacheService.getScriptCache().removeAll(keys); } catch (_) { /* fine */ } }
function userKey(email) { return Utilities.base64EncodeWebSafe(email).slice(0, 200); }

/* ---------- One test's questions ---------- */
function usableStatus(st) { return st !== 'retired' && st !== 'deleted'; }
function packQ(q) { return [q.id, q.topic, q.difficulty, q.stem, q.choices, q.answer, q.explanation, q.flags, q.status, q._row, q.created || '']; }
function unpackQ(a, eventId) {
  return { id: a[0], eventId: eventId, topic: a[1], difficulty: a[2], stem: a[3], choices: a[4], answer: a[5], explanation: a[6], flags: a[7], status: a[8], _row: a[9], created: a[10] || '' };
}
function putEventQuestions(eventId, qs) {
  cacheSetBig('qs:' + eventId, qs.map(packQ));
  const n = {};
  qs.forEach(function (q) { if (q.status === 'active' || q.status === 'legacy') n[q.topic] = (n[q.topic] || 0) + 1; });
  try { CacheService.getScriptCache().put('qn:' + eventId, JSON.stringify(n), CACHE_SECONDS); } catch (_) { /* fine */ }
}
/** A test's usable questions (checked, unchecked, hidden; not retired), from the cache when it has them. */
function eventQuestions(eventId) {
  const hit = cacheGetBig('qs:' + eventId);
  if (hit) return hit.map(function (a) { return unpackQ(a, eventId); });
  const qs = readAll('Questions').filter(function (r) { return r.id && r.eventId === eventId && usableStatus(r.status); }).map(qFromRow);
  putEventQuestions(eventId, qs);
  return qs;
}
/** Timer: fills the cache for every test that isn't cached, with one read of the sheet. */
function warmQuestionCache() {
  const ids = readEvents().map(function (e) { return e.id; });
  const heads = CacheService.getScriptCache().getAll(ids.map(function (id) { return 'qs:' + id; }));
  const missing = ids.filter(function (id) { return !heads['qs:' + id]; });
  if (!missing.length) return 0;
  const want = {};
  missing.forEach(function (id) { want[id] = []; });
  readAll('Questions').forEach(function (r) { if (r.id && want[r.eventId] && usableStatus(r.status)) want[r.eventId].push(qFromRow(r)); });
  missing.forEach(function (id) { putEventQuestions(id, want[id]); });
  return missing.length;
}
/** After new questions are saved: add them to their tests' cached lists. */
function questionsAdded(rows, firstRow) {
  const byEvent = {};
  rows.forEach(function (r, i) { (byEvent[r.eventId] = byEvent[r.eventId] || []).push(qFromRow(Object.assign({}, r, { _row: firstRow + i }))); });
  Object.keys(byEvent).forEach(function (id) {
    const hit = cacheGetBig('qs:' + id);
    if (!hit) return; // the timer or the next reader caches it
    const qs = hit.map(function (a) { return unpackQ(a, id); }).concat(byEvent[id].filter(function (q) { return usableStatus(q.status); }));
    putEventQuestions(id, qs);
  });
}
/**
 * After rows change: apply the changes to the cached lists of these tests. A row that becomes usable but isn't in
 * the cached list (a repaired question) drops that test's cache instead, so it's read fresh.
 */
function questionsChanged(eventIds, changes) {
  eventIds.forEach(function (id) {
    const hit = cacheGetBig('qs:' + id);
    if (!hit) return;
    const qs = hit.map(function (a) { return unpackQ(a, id); });
    const byRow = {};
    qs.forEach(function (q) { byRow[q._row] = q; });
    let stale = false;
    Object.keys(changes).forEach(function (row) {
      const c = changes[row], q = byRow[row];
      if (!q) { if (c.status && usableStatus(c.status) && (c.eventId === id || eventIds.length === 1)) stale = true; return; }
      if (c.status !== undefined) q.status = c.status;
      if (c.choices !== undefined) q.choices = typeof c.choices === 'string' ? jsonArr(c.choices).map(String) : c.choices;
      if (c.answer !== undefined) q.answer = Number(c.answer);
      if (c.flags !== undefined) q.flags = Number(c.flags) || 0;
    });
    if (stale) { cacheDrop(['qs:' + id, 'qn:' + id]); return; }
    putEventQuestions(id, qs.filter(function (q) { return usableStatus(q.status); }));
  });
}
/** Question counts per topic for every test, for the dashboard, without reading questions. */
function questionCounts(ids) {
  const cache = CacheService.getScriptCache();
  const got = cache.getAll(ids.map(function (id) { return 'qn:' + id; }));
  const out = {};
  const missing = [];
  ids.forEach(function (id) { const v = got['qn:' + id]; if (v) { try { out[id] = JSON.parse(v); return; } catch (_) { /* reread */ } } missing.push(id); });
  if (missing.length) {
    const ev = readColumn('Questions', 'eventId'), tp = readColumn('Questions', 'topic'), st = readColumn('Questions', 'status');
    const fresh = {};
    missing.forEach(function (id) { fresh[id] = {}; });
    for (let i = 0; i < ev.length; i++) {
      const f = fresh[ev[i]];
      if (f && (st[i] === 'active' || st[i] === 'legacy')) f[tp[i]] = (f[tp[i]] || 0) + 1;
    }
    const put = {};
    missing.forEach(function (id) { out[id] = fresh[id]; put['qn:' + id] = JSON.stringify(fresh[id]); });
    try { cache.putAll(put, CACHE_SECONDS); } catch (_) { /* fine */ }
  }
  return out;
}
function writeRow(name, row, obj) {
  sheet(name).getRange(row, 1, 1, TABS[name].length).setValues([toCells(name, obj)]);
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw fail('busy', 'FBLA Prep is busy right now. Try again in a few seconds.');
  try { return fn(); } finally { lock.releaseLock(); }
}

function nowIso() { return new Date().toISOString(); }
function jsonArr(v) { try { const a = JSON.parse(String(v || '[]')); return Array.isArray(a) ? a : []; } catch (_) { return []; } }
function shuffled(a) {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = b[i]; b[i] = b[j]; b[j] = t; }
  return b;
}
function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function slug(s) { return norm(s).replace(/ /g, '-').slice(0, 60) || 'event'; }

/* ====================== Events and questions ====================== */

function parseTopics(v) {
  return jsonArr(v).filter(function (t) { return t && t.name; }).map(function (t) {
    const o = { name: String(t.name), weight: Number(t.weight) || 0, objectives: String(t.objectives || '') };
    if (Number(t.items) > 0) o.items = Number(t.items);
    return o;
  });
}
function readEvents(includeInactive) {
  return readAll('Events').filter(function (e) {
    return e.id && (includeInactive || String(e.active).toUpperCase() !== 'FALSE');
  }).map(function (e) {
    return {
      id: String(e.id), name: String(e.name), category: String(e.category || ''), topics: parseTopics(e.topics),
      guide: String(e.guide || ''), note: String(e.note || ''), _row: e._row, active: e.active,
    };
  });
}
function eventRow(e, changes) {
  const o = { id: e.id, name: e.name, category: e.category, topics: JSON.stringify(e.topics), active: e.active === false || String(e.active).toUpperCase() === 'FALSE' ? false : true, updated: nowIso(), guide: e.guide || '', note: e.note || '' };
  Object.keys(changes || {}).forEach(function (k) { o[k] = changes[k]; });
  return o;
}
function qFromRow(r) {
  return {
    id: String(r.id), eventId: String(r.eventId), topic: String(r.topic), difficulty: String(r.difficulty || ''),
    stem: String(r.stem), choices: jsonArr(r.choices).map(String), answer: Number(r.answer),
    explanation: String(r.explanation || ''), flags: Number(r.flags) || 0, status: String(r.status || 'active'), _row: r._row,
    objective: String(r.objective || ''), created: r.created instanceof Date ? r.created.toISOString() : String(r.created || ''),
  };
}
function readQuestions(eventId) {
  return readAll('Questions').filter(function (r) {
    return r.id && (!eventId || r.eventId === eventId) && r.status !== 'deleted';
  }).map(qFromRow);
}
function eventSummaries(events) {
  const counts = questionCounts(events.map(function (e) { return e.id; }));
  return events.map(function (e) {
    const bankByTopic = {};
    let bank = 0;
    e.topics.forEach(function (t) {
      const n = (counts[e.id] && counts[e.id][t.name]) || 0;
      bankByTopic[t.name] = n;
      bank += n;
    });
    return { id: e.id, name: e.name, category: e.category, topics: e.topics, bank: bank, bankByTopic: bankByTopic, guide: e.guide, note: e.note };
  });
}

/* ====================== Member actions ====================== */

function dashboard(user) {
  touchUser(user);
  const key = 'dash:' + userKey(user.email);
  let mine = cacheGetBig(key);
  if (!mine) { mine = memberProgress(user.email); cacheSetBig(key, mine); }
  return {
    me: { email: user.email, name: user.name, picture: user.picture, admin: user.admin, staff: user.staff },
    events: eventSummaries(readEvents()),
    mastery: mine.mastery, missed: mine.missed, bests: mine.bests, recent: mine.recent,
  };
}
/** A member's progress for the dashboard: mastery, mistakes to review, best full tests, recent sessions. */
function memberProgress(email) {
  const statRows = readRows('Stats', rowsWhere('Stats', 'email', email));
  const mastery = statRows.map(function (r) {
    return { eventId: String(r.eventId), topic: String(r.topic), attempts: Number(r.attempts) || 0, correct: Number(r.correct) || 0 };
  });
  const missed = {};
  statRows.forEach(function (r) { missed[r.eventId] = (missed[r.eventId] || 0) + jsonArr(r.missed).length; });
  const rows = sessionRowsFor(email);
  const bests = {};
  rows.forEach(function (r) {
    if (r.mode !== 'full') return;
    const k = r.eventId + '|' + r.level;
    const b = bests[k] || (bests[k] = { eventId: String(r.eventId), level: r.level, best: 0, count: 0, last: 0, lastAt: '' });
    b.count++;
    b.best = Math.max(b.best, Number(r.pct) || 0);
    if (String(r.submitted) > b.lastAt) { b.lastAt = String(r.submitted); b.last = Number(r.pct) || 0; }
  });
  return {
    mastery: mastery,
    missed: Object.keys(missed).map(function (k) { return { eventId: k, count: missed[k] }; }).filter(function (m) { return m.count > 0; }),
    bests: Object.keys(bests).map(function (k) { return bests[k]; }),
    recent: rows.sort(function (a, b) { return String(b.submitted).localeCompare(String(a.submitted)); }).slice(0, 30).map(sessionSummary),
  };
}
/** A member's sessions without the big answer column, with each one's level. */
function sessionRowsFor(email) {
  const rows = readAll('Sessions', 11);
  const levels = readColumn('Sessions', 'level');
  return rows.map(function (r, i) { r.level = levelOf(levels[i]); return r; }).filter(function (r) { return r.email === email; });
}
function sessionSummary(r) {
  return { id: String(r.id), eventId: String(r.eventId), eventName: String(r.eventName), mode: String(r.mode), level: levelOf(r.level),
    total: Number(r.total) || 0, correct: Number(r.correct) || 0, pct: Number(r.pct) || 0, submitted: String(r.submitted) };
}

/** One member's stat rows for one test, reading only two narrow columns plus those rows. */
function statRowsFor(email, eventId) {
  const emails = readColumn('Stats', 'email');
  const events = readColumn('Stats', 'eventId');
  const rows = [];
  for (let i = 0; i < emails.length; i++) if (emails[i] === email && events[i] === eventId) rows.push(i + 2);
  return readRows('Stats', rows);
}
function readStats(email, eventId) {
  const out = {};
  statRowsFor(email, eventId).forEach(function (r) {
    const seen = {};
    jsonArr(r.seen).forEach(function (id, i) { seen[id] = i + 1; }); // 1 = seen longest ago
    out[r.topic] = { attempts: Number(r.attempts) || 0, correct: Number(r.correct) || 0, seen: seen, missed: jsonArr(r.missed) };
  });
  return out;
}

/** How many questions to take from each topic. */
function planCounts(topics, size, mode, stats) {
  const w = topics.map(function (t) {
    if (mode === 'weak') {
      const s = stats[t.name];
      const mastery = s ? (s.correct + 1) / (s.attempts + 2) : 0.5;
      return Math.max(0.05, 1 - mastery);
    }
    return t.weight > 0 ? t.weight : 1;
  });
  const total = w.reduce(function (a, b) { return a + b; }, 0);
  const plan = {};
  if (mode === 'full') {
    // Largest-remainder split, so a 100-question test follows the event's test composition.
    const raw = w.map(function (x) { return (x / total) * size; });
    const base = raw.map(Math.floor);
    let left = size - base.reduce(function (a, b) { return a + b; }, 0);
    raw.map(function (x, i) { return [x - base[i], i]; }).sort(function (a, b) { return b[0] - a[0]; })
      .forEach(function (p) { if (left > 0) { base[p[1]]++; left--; } });
    topics.forEach(function (t, i) { if (base[i] > 0) plan[t.name] = base[i]; });
    return plan;
  }
  for (let k = 0; k < size; k++) {
    let r = Math.random() * total, i = 0;
    for (; i < w.length - 1; i++) { r -= w[i]; if (r <= 0) break; }
    plan[topics[i].name] = (plan[topics[i].name] || 0) + 1;
  }
  return plan;
}

function startSession(user, eventId, mode, topic, level) {
  if (['drill', 'weak', 'full', 'review'].indexOf(mode) < 0) throw fail('bad_request', 'Unknown practice type.');
  const ev = readEvents().filter(function (e) { return e.id === eventId; })[0];
  if (!ev) throw fail('not_found', 'That event isn’t available.');
  if (!ev.topics.length) throw fail('not_ready', 'This event isn’t set up yet. Ask an officer to load its topics.');
  if (topic && !ev.topics.some(function (t) { return t.name === topic; })) throw fail('not_found', 'That topic isn’t part of this event.');

  const allQs = eventQuestions(ev.id);
  let bank = allQs.filter(function (q) { return q.status === 'active'; }); // checked questions
  const legacy = allQs.filter(function (q) { return q.status === 'legacy'; }); // old ones, only to fill gaps
  const stats = readStats(user.email, ev.id);
  const mix = LEVELS[level].mix;
  let chosen = [];
  let generated = 0;

  if (mode === 'review') {
    // Questions this member got wrong and hasn't answered correctly since.
    const ids = {};
    Object.keys(stats).forEach(function (t) { stats[t].missed.forEach(function (id) { ids[id] = true; }); });
    chosen = shuffled(bank.concat(legacy).filter(function (q) { return ids[q.id]; })).slice(0, 10);
    if (!chosen.length) throw fail('nothing_missed', 'No missed questions to review for this event. Nice work.');
  } else {
    const size = mode === 'full' ? num('FULL_TEST_SIZE', 100) : 10;
    const topics = topic ? ev.topics.filter(function (t) { return t.name === topic; }) : ev.topics;
    const plan = planCounts(topics, size, mode, stats);
    const allowed = function (q) { return mix[diffOf(q)] > 0; };

    // Starting a test never calls the AI: it uses checked questions first, then unchecked ones, then repeats.
    // Writing and checking happen on the timer (noteDemand below tells it where members are running low).

    const used = {};
    Object.keys(plan).forEach(function (name) {
      const seen = stats[name] ? stats[name].seen : {};
      const old = {};
      legacy.forEach(function (q) { old[q.id] = true; });
      const pool = shuffled(bank.concat(legacy).filter(function (q) { return q.topic === name; }))
        .sort(function (a, b) { return (seen[a.id] || 0) - (seen[b.id] || 0); }); // unseen first, then oldest seen
      for (let k = 0; k < plan[name]; k++) {
        const want = pickDifficulty(mix);
        // Checked questions first (new, then repeats); old unchecked ones only when nothing checked is left.
        // Among unseen checked questions, ones in the State-level style come before older-style ones.
        const order = [
          function (q) { return !old[q.id] && diffOf(q) === want && !seen[q.id] && !olderStyle(q); },
          function (q) { return !old[q.id] && diffOf(q) === want && !seen[q.id]; },
          function (q) { return !old[q.id] && allowed(q) && !seen[q.id] && !olderStyle(q); },
          function (q) { return !old[q.id] && allowed(q) && !seen[q.id]; },
          function (q) { return !old[q.id] && allowed(q); },
          function (q) { return old[q.id] && allowed(q) && !seen[q.id]; },
          function (q) { return old[q.id] && allowed(q); },
          function () { return true; },
        ];
        let q = null;
        for (let o = 0; o < order.length && !q; o++) q = pool.filter(function (x) { return !used[x.id] && order[o](x); })[0] || null;
        if (!q) break;
        used[q.id] = true;
        chosen.push(q);
      }
    });
    // If a topic ran short, fill from the other topics.
    if (chosen.length < size) {
      const names = topics.map(function (t) { return t.name; });
      const rest = shuffled(bank.filter(function (q) { return !used[q.id] && names.indexOf(q.topic) >= 0; }))
        .concat(shuffled(legacy.filter(function (q) { return !used[q.id] && names.indexOf(q.topic) >= 0; })));
      const later = function (q) { return (allowed(q) ? 0 : 4) + (q.status === 'legacy' ? 2 : 0) + (olderStyle(q) ? 1 : 0); };
      rest.sort(function (a, b) { return later(a) - later(b); });
      rest.slice(0, size - chosen.length).forEach(function (q) { chosen.push(q); });
    }
    if (!chosen.length) {
      markWanted(ev.id);
      throw fail('not_ready', topic ? 'No questions for this topic yet. They’re being written; try another topic for now.' : 'No questions for this event yet. They’re being written; check back soon.');
    }
    noteDemand(ev, bank, stats, mix, topics.map(function (t) { return t.name; }), used);
  }
  chosen = shuffled(chosen);

  const sessionId = 's' + Utilities.getUuid().replace(/-/g, '').slice(0, 14);
  const timeLimit = mode === 'full' ? Math.round((num('FULL_TEST_MINUTES', 50) * 60 * chosen.length) / num('FULL_TEST_SIZE', 100)) : null;
  // The session keeps its own questions, so grading it never reads the question sheet.
  cacheSetBig('sess:' + sessionId, {
    email: user.email, eventId: ev.id, eventName: ev.name, mode: mode, level: level,
    qids: chosen.map(function (q) { return q.id; }), started: nowIso(),
    qs: chosen.map(packQ),
  });

  return {
    sessionId: sessionId, mode: mode, level: level, eventId: ev.id, eventName: ev.name, timeLimit: timeLimit, generated: generated,
    questions: chosen.map(function (q) {
      const base = { id: q.id, topic: q.topic, stem: q.stem, choices: q.choices, difficulty: diffOf(q) };
      if (mode !== 'full') { base.answer = q.answer; base.explanation = q.explanation; }
      return base;
    }),
  };
}
function pickDifficulty(mix) {
  let r = Math.random();
  const keys = Object.keys(mix);
  for (let i = 0; i < keys.length; i++) { r -= mix[keys[i]]; if (r <= 0) return keys[i]; }
  return keys[keys.length - 1];
}
/** The difficulty this level uses that the topic has fewest questions of, relative to how much the level uses it. */
function neediestDifficulty(bank, topicName, mix) {
  let best = null, bestScore = Infinity;
  Object.keys(mix).forEach(function (d) {
    const n = bank.filter(function (q) { return q.topic === topicName && diffOf(q) === d; }).length;
    const score = n / mix[d];
    if (score < bestScore) { bestScore = score; best = d; }
  });
  return best || 'medium';
}

/* ---------- Growing banks ----------
 * Every topic starts with a base bank (perBucket per difficulty). When a member is about to run out of questions
 * they haven't seen in a topic at a difficulty, that bucket's target goes up, the timer writes more in the
 * background, and quick drills write a batch on the spot. Targets are saved per event in Script properties. */
function readGrow(eventId, all) {
  const raw = all ? all['grow_' + eventId] : PropertiesService.getScriptProperties().getProperty('grow_' + eventId);
  try { return JSON.parse(raw || '{}') || {}; } catch (_) { return {}; }
}
function growCap(e, d) { return perBucket(e, d) * Math.max(1, num('GROW_MAX', 4)); }
/** How many questions a topic should hold at one difficulty: the base target, or more once members have used it up. */
function bucketTarget(e, grow, topicName, d) {
  return Math.min(growCap(e, d), Math.max(perBucket(e, d), Number(grow[topicName + '|' + d]) || 0));
}
/**
 * After a session is picked: for each topic and difficulty it used, if this member now has fewer than GROW_WHEN_LEFT
 * unseen questions left, raise that bucket's target by one step. Setting a target (rather than adding to it) means two
 * members running out at the same moment ask for the same thing.
 */
function noteDemand(ev, bank, stats, mix, topicNames, used) {
  const left = num('GROW_WHEN_LEFT', 6);
  const want = {};
  topicNames.forEach(function (name) {
    const seen = stats[name] ? stats[name].seen : {};
    Object.keys(mix).forEach(function (d) {
      if (!(mix[d] > 0)) return;
      const step = perBucket(ev, d), cap = growCap(ev, d);
      const bucket = bank.filter(function (q) { return q.topic === name && diffOf(q) === d; });
      const unseen = bucket.filter(function (q) { return !seen[q.id] && !used[q.id]; }).length;
      if (unseen < left && bucket.length < cap) want[name + '|' + d] = Math.min(cap, bucket.length + step);
    });
  });
  const keys = Object.keys(want);
  if (!keys.length) return;
  try {
    withLock(function () {
      const grow = readGrow(ev.id);
      let changed = false;
      keys.forEach(function (k) { if (!(Number(grow[k]) >= want[k])) { grow[k] = want[k]; changed = true; } });
      if (changed) PropertiesService.getScriptProperties().setProperty('grow_' + ev.id, JSON.stringify(grow));
    });
  } catch (err) { console.warn('Couldn’t save growth for ' + ev.name + ': ' + err.message); }
}

function submitSession(user, sessionId, answers, seconds) {
  const cache = CacheService.getScriptCache();
  let s = cacheGetBig('sess:' + sessionId);
  if (!s) { const raw = cache.get('sess_' + sessionId); if (raw) s = JSON.parse(raw); } // started before v4.6
  if (!s) {
    const prior = readRows('Sessions', rowsWhere('Sessions', 'id', sessionId)).filter(function (r) { return r.email === user.email; })[0];
    if (prior) return buildResults(prior);
    throw fail('expired', 'This practice session expired. Start a new one.');
  }
  if (s.email !== user.email) throw fail('forbidden', 'This practice session belongs to someone else.');

  const byId = {};
  if (s.qs) s.qs.forEach(function (a) { const q = unpackQ(a, s.eventId); byId[q.id] = q; });
  else eventQuestions(s.eventId).forEach(function (q) { byId[q.id] = q; });
  const detail = s.qids.filter(function (id) { return byId[id]; }).map(function (id) {
    const c = answers[id];
    return { q: id, c: typeof c === 'number' && c >= 0 && c <= 3 ? c : null };
  });

  let correct = 0;
  const perTopic = {};
  detail.forEach(function (d) {
    const q = byId[d.q];
    const ok = d.c === q.answer;
    if (ok) correct++;
    const t = perTopic[q.topic] || (perTopic[q.topic] = { attempts: 0, correct: 0, ids: [], wrong: [], right: [] });
    t.attempts++;
    if (ok) t.correct++;
    t.ids.push(q.id);
    (ok ? t.right : t.wrong).push(q.id);
  });
  const total = detail.length;
  const row = {
    id: sessionId, email: user.email, eventId: s.eventId, eventName: s.eventName, mode: s.mode,
    total: total, correct: correct, pct: total ? Math.round((correct / total) * 100) : 0,
    seconds: Math.max(0, Math.round(seconds)), started: s.started, submitted: nowIso(), detail: JSON.stringify(detail),
    level: levelOf(s.level),
  };

  withLock(function () {
    const stats = statRowsFor(user.email, s.eventId);
    Object.keys(perTopic).forEach(function (topic) {
      const t = perTopic[topic];
      const ex = stats.filter(function (r) { return r.topic === topic; })[0];
      const seen = jsonArr(ex && ex.seen).filter(function (id) { return t.ids.indexOf(id) < 0; }).concat(t.ids).slice(-300);
      // Wrong answers go on the review list; a later right answer takes them off.
      const missed = jsonArr(ex && ex.missed).filter(function (id) { return t.right.indexOf(id) < 0 && t.wrong.indexOf(id) < 0; }).concat(t.wrong).slice(-200);
      const obj = {
        email: user.email, eventId: s.eventId, topic: topic,
        attempts: (ex ? Number(ex.attempts) || 0 : 0) + t.attempts,
        correct: (ex ? Number(ex.correct) || 0 : 0) + t.correct,
        seen: JSON.stringify(seen), updated: nowIso(), missed: JSON.stringify(missed),
      };
      if (ex) writeRow('Stats', ex._row, obj); else appendRows('Stats', [obj]);
    });
    appendRows('Sessions', [row]);
    const u = readRows('Users', rowsWhere('Users', 'email', user.email))[0];
    if (u) writeRow('Users', u._row, { email: u.email, name: user.name, firstSeen: u.firstSeen, lastSeen: nowIso(), sessions: (Number(u.sessions) || 0) + 1 });
  });
  cache.remove('sess_' + sessionId);
  cacheDrop(['sess:' + sessionId, 'dash:' + userKey(user.email)]);
  return buildResults(row, byId);
}

/** Results for a session. byId: the session's questions when they're at hand; otherwise the test's cached ones. */
function buildResults(row, byId) {
  if (!byId) {
    byId = {};
    eventQuestions(row.eventId).forEach(function (q) { byId[q.id] = q; });
    // A question retired since then isn't cached: read just those rows.
    const missing = jsonArr(row.detail).map(function (d) { return d.q; }).filter(function (id) { return !byId[id]; });
    if (missing.length) {
      const ids = readColumn('Questions', 'id');
      const rows = [];
      ids.forEach(function (id, i) { if (missing.indexOf(String(id)) >= 0) rows.push(i + 2); });
      readRows('Questions', rows).forEach(function (r) { byId[r.id] = qFromRow(r); });
    }
  }
  const ev = readEvents(true).filter(function (e) { return e.id === row.eventId; })[0];
  const review = jsonArr(row.detail).filter(function (d) { return byId[d.q]; }).map(function (d) {
    const q = byId[d.q];
    return { id: q.id, topic: q.topic, stem: q.stem, choices: q.choices, answer: q.answer, chosen: d.c, correct: d.c === q.answer, explanation: q.explanation };
  });
  const order = ev ? ev.topics.map(function (t) { return t.name; }) : [];
  review.forEach(function (r) { if (order.indexOf(r.topic) < 0) order.push(r.topic); });
  const byTopic = order.map(function (name) {
    const items = review.filter(function (r) { return r.topic === name; });
    return { topic: name, total: items.length, correct: items.filter(function (r) { return r.correct; }).length };
  }).filter(function (t) { return t.total > 0; });
  const correct = review.filter(function (r) { return r.correct; }).length;
  return {
    sessionId: String(row.id), eventId: String(row.eventId), eventName: String(row.eventName), mode: String(row.mode), level: levelOf(row.level),
    total: review.length, correct: correct, pct: review.length ? Math.round((correct / review.length) * 100) : 0,
    seconds: Number(row.seconds) || 0, submitted: String(row.submitted), byTopic: byTopic, review: review,
  };
}

function sessionResults(user, sessionId) {
  const row = readRows('Sessions', rowsWhere('Sessions', 'id', sessionId)).filter(function (r) { return r.email === user.email || user.admin; })[0];
  if (!row) throw fail('not_found', 'Those results aren’t available.');
  return buildResults(row);
}

function flagQuestion(user, questionId, reason) {
  return withLock(function () {
    const flags = readRows('Flags', rowsWhere('Flags', 'questionId', questionId));
    if (flags.some(function (f) { return f.email === user.email; })) return { hidden: false };
    const r = readRows('Questions', rowsWhere('Questions', 'id', questionId))[0];
    if (!r) throw fail('not_found', 'That question no longer exists.');
    const q = qFromRow(r);
    const count = q.flags + 1;
    const hidden = count >= num('FLAG_HIDE_AT', 2) && (q.status === 'active' || q.status === 'legacy');
    r.flags = count;
    if (hidden) r.status = 'hidden';
    writeRow('Questions', r._row, r);
    const ch = {};
    ch[r._row] = { status: r.status, flags: count, eventId: r.eventId };
    questionsChanged([String(r.eventId)], ch);
    appendRows('Flags', [{ time: nowIso(), email: user.email, questionId: questionId, reason: reason || 'No reason given' }]);
    return { hidden: hidden };
  });
}

/* ====================== AI ====================== */

/* ---------- Choosing an AI provider ---------- */

/**
 * Every AI provider with a key, in the order to try them. When one runs out for the day, the next takes over.
 * AI_PROVIDERS can set the order (default "groq, gemini, xai"); AI_PROVIDER, if set, always goes first.
 */
function aiProviders() {
  const has = { groq: !!prop('GROQ_API_KEY', ''), xai: !!(prop('XAI_API_KEY', '') && prop('XAI_MODEL', '')), gemini: !!prop('GEMINI_API_KEY', '') };
  const first = String(prop('AI_PROVIDER', '')).toLowerCase();
  const order = (first ? [first] : []).concat(splitList(prop('AI_PROVIDERS', 'groq, gemini, xai')).map(function (x) { return x.toLowerCase(); }), ['groq', 'gemini', 'xai']);
  return order.filter(function (p, i) { return has[p] && order.indexOf(p) === i; });
}
function aiProvider() { return aiProviders()[0] || ''; }
function aiModelLabel() {
  return aiProviders().map(function (p) {
    if (p === 'groq') return 'Groq (' + groqModels().join(', ') + ')';
    if (p === 'xai') return 'xAI Grok (' + prop('XAI_MODEL', '') + ')';
    return 'Gemini (' + prop('GEMINI_MODEL', DEFAULT_MODEL) + ')';
  }).join(', then ') || 'none';
}

/* Gemini's free quota resets at midnight Pacific. A used-up Gemini is skipped until then (rechecked every 6 hours at most). */
function geminiSpent() { return !!CacheService.getScriptCache().get('gemini_spent'); }
function markGeminiSpent() {
  const now = new Date();
  const hourPT = Number(Utilities.formatDate(now, 'America/Los_Angeles', 'H'));
  const minPT = Number(Utilities.formatDate(now, 'America/Los_Angeles', 'm'));
  const secsLeft = Math.max(60, (24 - hourPT) * 3600 - minPT * 60);
  CacheService.getScriptCache().put('gemini_spent', '1', Math.min(21600, secsLeft));
}
/** Whether students' own words (presentation transcripts) may go to the Gemini backup. Off by default. */
function studentTextToGemini() { return String(prop('GEMINI_STUDENT_TEXT', 'false')).toLowerCase() === 'true'; }

/**
 * Sends a prompt to the AI and returns the parsed JSON reply, trying each provider in turn.
 * input is a string, or (Gemini only) a list of parts that can include a PDF.
 * schema is a Gemini-style schema; for other providers it becomes a JSON Schema.
 * opts: heavy (needs the strongest model), label (for the usage tally), maxTokens, student (contains students' words).
 */
/** The model that answered the last AI call, so a check can go to a different one. */
const AI_LAST = { model: '' };

function aiCall(input, schema, temperature, opts) {
  opts = opts || {};
  AI_LAST.model = '';
  const chain = aiProviders().filter(function (p) {
    if (p !== 'gemini') return true;
    if (opts.student && !studentTextToGemini()) return false; // free-tier Gemini may use what it's sent to improve Google's products
    return !geminiSpent();
  });
  if (!aiProviders().length) throw fail('ai', 'The AI isn’t connected yet. Add GROQ_API_KEY (or GEMINI_API_KEY) in Script properties.');
  if (!chain.length) throw fail('ai_limit', 'Today’s free AI limits are used up. Questions already written still work.');
  if (opts.prefer && chain.indexOf(opts.prefer) > 0) { chain.splice(chain.indexOf(opts.prefer), 1); chain.unshift(opts.prefer); }
  const text = typeof input === 'string' ? input : (input || []).map(function (x) { return x.text || ''; }).join('\n');
  let busy = null, spent = null, other = null;
  for (let i = 0; i < chain.length; i++) {
    const p = chain[i];
    try {
      if (p === 'gemini') { const g = gemini(input, schema, temperature, opts); AI_LAST.model = 'gemini'; return g; }
      return openAiCompatCall(p, text, schema, temperature, opts);
    } catch (err) {
      if (p === 'gemini' && err.appCode === 'ai_limit') markGeminiSpent();
      if (err.appCode === 'ai_busy') { busy = busy || err; continue; }
      if (err.appCode === 'ai_limit') { spent = spent || err; continue; }
      if (err.appCode === 'ai' || err.appCode === 'ai_model') { other = other || err; continue; }
      throw err;
    }
  }
  if (busy) throw busy;
  if (spent) throw fail('ai_limit', chain.length > 1 ? 'Today’s free AI limits are used up. More is available after ' + groqResetTime() + ' Eastern. Questions already written still work.' : spent.message);
  throw other || fail('ai', 'The AI didn’t answer. Try again.');
}

/* ---------- Usage tracking, so officers can see where credits go ---------- */

function usageKey(d) { return 'usage:' + Utilities.formatDate(d || new Date(), 'America/New_York', 'yyyy-MM-dd'); }
/** Adds one call (and its tokens or audio seconds) to today's tally. Approximate: good enough to see trends. */
function recordUsage(label, tokens, seconds, model) {
  try {
    const props = PropertiesService.getScriptProperties();
    const key = usageKey();
    let u = {};
    try { u = JSON.parse(props.getProperty(key) || '{}'); } catch (_) { u = {}; }
    const r = u[label] || (u[label] = { calls: 0, tokens: 0, seconds: 0 });
    r.calls++;
    r.tokens += Math.max(0, Math.round(tokens || 0));
    r.seconds += Math.max(0, Math.round(seconds || 0));
    if (model) {
      const ms = u.__models || (u.__models = {});
      const m = ms[model] || (ms[model] = { calls: 0, tokens: 0 });
      m.calls++;
      m.tokens += Math.max(0, Math.round(tokens || 0));
    }
    props.setProperty(key, JSON.stringify(u));
  } catch (_) { /* tracking never blocks the real work */ }
}
function usageReport() {
  const props = PropertiesService.getScriptProperties();
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(Date.now() - i * 86400000);
    let u = {};
    try { u = JSON.parse(props.getProperty(usageKey(d)) || '{}'); } catch (_) { u = {}; }
    const labels = Object.keys(u).filter(function (k) { return k !== '__models'; }).map(function (k) { return { label: k, calls: u[k].calls || 0, tokens: u[k].tokens || 0, seconds: u[k].seconds || 0 }; })
      .sort(function (a, b) { return b.tokens - a.tokens || b.calls - a.calls; });
    const models = Object.keys(u.__models || {}).map(function (k) { return { model: k, calls: u.__models[k].calls || 0, tokens: u.__models[k].tokens || 0 }; });
    days.push({ date: Utilities.formatDate(d, 'America/New_York', 'yyyy-MM-dd'), labels: labels, models: models });
  }
  // Old days fall off after two weeks.
  try {
    const cutoff = usageKey(new Date(Date.now() - 14 * 86400000));
    props.getKeys().forEach(function (k) { if (k.indexOf('usage:') === 0 && k < cutoff) props.deleteProperty(k); });
  } catch (_) { /* fine */ }
  return days;
}

/** Groq and xAI both use the OpenAI chat format. */
/* ---------- Groq model list and rotation ---------- */

/** When Groq's daily limits reset (midnight UTC), in Eastern time. */
function groqResetTime() { const next = new Date(); next.setUTCHours(24, 0, 0, 0); return Utilities.formatDate(next, 'America/New_York', 'h a'); }
function allSpentMessage() {
  return 'Every Groq model’s free limit is used up for today. It resets at ' + groqResetTime() + ' Eastern. Questions already written still work.';
}
function splitList(v) { return String(v || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x && x !== 'none'; }); }

/** Every Groq model to use, strongest first. GROQ_MODELS overrides; otherwise GROQ_MODEL and GROQ_FAST_MODEL. */
function groqModels() {
  const listed = splitList(prop('GROQ_MODELS', ''));
  const models = listed.length ? listed : [prop('GROQ_MODEL', 'openai/gpt-oss-120b'), prop('GROQ_FAST_MODEL', prop('GROQ_FALLBACK_MODEL', 'openai/gpt-oss-20b'))];
  return models.filter(function (m, i, a) { return m && a.indexOf(m) === i; });
}
/** Models trusted with scoring, hard questions, and reading guidelines. Default: the first one listed. */
function groqStrong(models) {
  const listed = splitList(prop('GROQ_STRONG_MODELS', ''));
  const strong = (listed.length ? listed : [models[0]]).filter(function (m) { return models.indexOf(m) >= 0; });
  return strong.length ? strong : [models[0]];
}

/* Models that hit their daily limit are skipped until Groq's day resets (midnight UTC). */
function spentKey() { return 'spent:' + new Date().toISOString().slice(0, 10); }
function spentToday() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(spentKey()) || '[]'); } catch (_) { return []; }
}
function markSpent(model) {
  try {
    const props = PropertiesService.getScriptProperties();
    const list = spentToday();
    if (list.indexOf(model) < 0) { list.push(model); props.setProperty(spentKey(), JSON.stringify(list)); }
    props.getKeys().forEach(function (k) { if (k.indexOf('spent:') === 0 && k !== spentKey()) props.deleteProperty(k); });
  } catch (_) { /* fine */ }
}

/**
 * The order to try models in. Heavy jobs: strong models first. Light jobs: the other models first, taking
 * turns so no single model's allowance drains, and strong models last. Used-up models are left out.
 */
function modelOrder(heavy) {
  const all = groqModels();
  const strong = groqStrong(all);
  const spent = spentToday();
  const light = all.filter(function (m) { return strong.indexOf(m) < 0; });
  let lightTurn = light;
  if (light.length > 1) {
    const cache = CacheService.getScriptCache();
    const turn = (Number(cache.get('model_turn')) || 0) + 1;
    cache.put('model_turn', String(turn % 1000), 21600);
    lightTurn = light.slice(turn % light.length).concat(light.slice(0, turn % light.length));
  }
  const order = heavy ? strong.concat(light) : lightTurn.concat(strong);
  const usable = order.filter(function (m) { return spent.indexOf(m) < 0; });
  return usable;
}

function openAiCompatCall(provider, text, schema, temperature, opts) {
  opts = opts || {};
  const cfg = provider === 'groq'
    ? { url: 'https://api.groq.com/openai/v1/chat/completions', key: prop('GROQ_API_KEY', ''), models: modelOrder(!!opts.heavy), name: 'Groq' }
    : { url: 'https://api.x.ai/v1/chat/completions', key: prop('XAI_API_KEY', ''), models: [prop('XAI_MODEL', '')], name: 'xAI' };
  cfg.opts = opts;
  let models = cfg.models.filter(function (m, i, a) { return m && m !== 'none' && a.indexOf(m) === i; });
  // opts.avoid: models to use only if nothing else is left (so a question's check isn't done by the model that wrote it).
  // When every model is in the list, the earliest-listed goes first (a writer solving blind beats a repeat checker).
  if (opts.avoid && opts.avoid.length) {
    const fresh = models.filter(function (m) { return opts.avoid.indexOf(m) < 0; });
    const used = models.filter(function (m) { return opts.avoid.indexOf(m) >= 0; })
      .sort(function (a, b) { return opts.avoid.indexOf(a) - opts.avoid.indexOf(b); });
    models = fresh.concat(used);
  }
  if (!models.length) {
    if (provider === 'groq') throw fail('ai_limit', allSpentMessage());
    throw fail('ai', 'Set XAI_MODEL in Script properties to a model name from the xAI console.');
  }
  const wrapped = schema && String(schema.type).toUpperCase() === 'ARRAY';
  const jsonSchema = schema ? toJsonSchema(wrapped ? { type: 'OBJECT', properties: { items: schema }, required: ['items'] } : schema) : null;
  const prompt = text + (wrapped ? '\n\nReturn a JSON object with one key, "items", holding the array.' : '') + '\n\nReply with JSON only.';
  let lastBusy = null, lastLimit = null, lastOther = null;
  for (let m = 0; m < models.length; m++) {
    const isLast = m === models.length - 1;
    try {
      const out = openAiCompatOnce(cfg, models[m], prompt, jsonSchema, temperature, !isLast);
      AI_LAST.model = models[m];
      if (wrapped) return out && Array.isArray(out.items) ? out.items : (Array.isArray(out) ? out : (out && Array.isArray(out.questions) ? out.questions : []));
      return out;
    } catch (err) {
      // Limits are per model: a used-up, busy, or incompatible model just passes the job to the next one.
      if (err.appCode === 'ai_limit') { if (provider === 'groq') markSpent(models[m]); lastLimit = err; continue; }
      if (err.appCode === 'ai_busy') { lastBusy = err; continue; }
      if (err.appCode === 'ai_model') { lastOther = err; continue; }
      throw err;
    }
  }
  if (lastBusy) throw lastBusy;
  if (lastLimit) throw fail('ai_limit', allSpentMessage());
  throw lastOther || fail('ai_busy', cfg.name + ' is busy right now. Try again in a few minutes.');
}

/** One model. With moveOn set, a per-minute limit hands the job to the next model right away instead of waiting. */
/* Some models (Qwen especially) slip into Chinese. Lists keep their clean items; anything else is redone by the next model. */
const FOREIGN = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff]/;
function hasForeign(v) { return FOREIGN.test(typeof v === 'string' ? v : JSON.stringify(v)); }
function englishOnly(out, model) {
  if (!hasForeign(out)) return out;
  const strike = function () {
    const cache = CacheService.getScriptCache();
    const n = (Number(cache.get('foreign_' + model)) || 0) + 1;
    cache.put('foreign_' + model, String(n), 21600);
    if (n >= 3) { console.warn(model + ' keeps answering in other languages; skipping it for today.'); markSpent(model); }
  };
  const listKey = out && Array.isArray(out.items) ? 'items' : out && Array.isArray(out.questions) ? 'questions' : out && Array.isArray(out.topics) ? 'topics' : '';
  if (Array.isArray(out) || listKey) {
    const arr = Array.isArray(out) ? out : out[listKey];
    const clean = arr.filter(function (x) { return !hasForeign(x); });
    if (clean.length >= Math.ceil(arr.length / 2)) {
      if (clean.length < arr.length) strike();
      if (Array.isArray(out)) return clean;
      const copy = Object.assign({}, out); copy[listKey] = clean;
      if (!hasForeign(copy)) return copy;
    }
  }
  strike();
  throw fail('ai_model', model + ' replied in another language.');
}

/** Run by setup: removes any saved AI text that slipped into another language, so it gets rewritten in English. */
function cleanForeignText() {
  let removed = 0;
  withLock(function () {
    readAll('Questions').forEach(function (r) {
      if (r.status !== 'deleted' && hasForeign([r.stem, r.choices, r.explanation].join(' '))) { r.status = 'deleted'; writeRow('Questions', r._row, r); removed++; }
    });
    readAll('Pool').forEach(function (r) { if (r.type !== 'removed' && hasForeign(r.json)) { r.type = 'removed'; writeRow('Pool', r._row, r); removed++; } });
    readAll('Notes').forEach(function (r) { if (hasForeign(r.content)) { r.content = ''; writeRow('Notes', r._row, r); removed++; } });
  });
  return removed;
}

/** Rough token count for a piece of text (about 3.5 characters per token for English). */
function estimateTokens(text) { return Math.ceil(String(text || '').length / 3.5) + 20; }

function openAiCompatOnce(cfg, model, prompt, jsonSchema, temperature, moveOn) {
  let format = jsonSchema ? 'schema' : 'object';
  let thinking = true;
  // Groq counts the reply length asked for against its per-minute token limit (8,000 on the free tier),
  // so ask for no more than what fits after the prompt. Asking for more gets the request rejected outright.
  const system = 'You write accurate study material and practice questions for FBLA high school competitive events. Write in English only: never use Chinese, Japanese, Korean, or any other non-English characters. Always reply with valid JSON only.';
  const tpm = cfg.name === 'Groq' ? num('GROQ_TPM', 8000) : 0;
  const inputTokens = estimateTokens(system + prompt + (jsonSchema ? JSON.stringify(jsonSchema) : ''));
  let maxOut = (cfg.opts && cfg.opts.maxTokens) || 6000;
  if (tpm) {
    const room = tpm - inputTokens - 400;
    if (room < 300) throw fail('ai_model', 'That request is too long for ' + model + '’s per-minute limit.');
    maxOut = Math.min(maxOut, room);
  }
  const waits = [4000, 8000, 15000];
  for (let attempt = 0; attempt <= waits.length; attempt++) {
    paceAi(model);
    const body = {
      model: model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt },
      ],
      temperature: temperature === undefined ? 0.7 : temperature,
      response_format: format === 'schema' ? { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema: jsonSchema } } : { type: 'json_object' },
    };
    // Thinking tokens count against the limit, so keep thinking low except for scoring and reading guidelines.
    if (thinking && /gpt-oss/.test(model)) body.reasoning_effort = (cfg.opts && cfg.opts.effort) || (cfg.opts && cfg.opts.heavy ? 'medium' : 'low');
    if (thinking && /qwen/i.test(model)) body.reasoning_format = 'hidden';
    body.max_completion_tokens = Math.max(200, Math.round(maxOut));
    const res = UrlFetchApp.fetch(cfg.url, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + cfg.key }, payload: JSON.stringify(body),
    });
    const code = res.getResponseCode();
    const textOut = res.getContentText();
    if (code === 200) {
      const j = JSON.parse(textOut);
      const msg = j.choices && j.choices[0] && j.choices[0].message;
      const content = msg && msg.content;
      recordUsage((cfg.opts && cfg.opts.label) || 'other', j.usage && j.usage.total_tokens, 0, model);
      if (!content) throw fail('ai_model', model + ' sent back nothing.');
      return englishOnly(parseJsonLoose(String(content).replace(/<think>[\s\S]*?<\/think>/g, '').trim()), model);
    }
    if (code === 401 || code === 403) throw fail('ai', 'The ' + cfg.name + ' API key was rejected. Check it in Script properties.');
    if (code === 413 || /request too large/i.test(textOut)) {
      // Asked for more than the per-minute limit allows: shrink by the overage and try again.
      const lim = textOut.match(/Limit\s+(\d+)/i), req = textOut.match(/Requested\s+(\d+)/i);
      const over = lim && req ? Number(req[1]) - Number(lim[1]) : 1500;
      maxOut = body.max_completion_tokens - over - 300;
      if (maxOut >= 300) { continue; }
      throw fail('ai_model', 'That request is too long for ' + model + '’s per-minute limit.');
    }
    if (code === 404 || (code === 400 && /model/i.test(textOut) && /not (found|exist)|decommissioned|does not exist/i.test(textOut))) {
      console.warn('Model not available: ' + model);
      throw fail('ai_model', 'The model "' + model + '" isn’t available on ' + cfg.name + '. Check GROQ_MODELS.');
    }
    if (code === 400 && thinking && /reasoning/i.test(textOut)) { thinking = false; continue; } // this model doesn't take thinking settings
    if (code === 400 && format === 'schema') { format = 'object'; continue; } // this model doesn't do strict schemas
    if (code === 400) { console.warn(model + ' rejected the request: ' + textOut.slice(0, 300)); throw fail('ai_model', model + ' couldn’t handle this request.'); }
    if (code === 429) {
      if (/per day|\(TPD\)|\(RPD\)|daily/i.test(textOut)) throw fail('ai_limit', 'Today’s free ' + cfg.name + ' limit for ' + model + ' is used up.');
      if (moveOn) throw fail('ai_busy', model + ' is at its per-minute limit.');
      if (attempt < 2) { Utilities.sleep(retryAfterMs(res, textOut)); continue; }
      throw fail('ai_busy', 'Too many AI requests this minute. Wait a minute and try again.');
    }
    if (code >= 500) {
      if (moveOn && attempt >= 1) throw fail('ai_busy', model + ' is overloaded.');
      if (attempt < waits.length) { Utilities.sleep(waits[attempt]); continue; }
      throw fail('ai_busy', cfg.name + ' is overloaded right now. Try again in a few minutes.');
    }
    console.error(cfg.name + ' error ' + code + ': ' + textOut.slice(0, 600));
    throw fail('ai_model', cfg.name + ' returned an error (' + code + ') for ' + model + '.');
  }
  throw fail('ai_busy', cfg.name + ' is busy right now. Try again in a few minutes.');
}

/** How long a 429 reply asks us to wait (Retry-After header, or "try again in 12.5s"), capped at 40 seconds. */
function retryAfterMs(res, text) {
  let ms = 0;
  try {
    const h = res.getHeaders() || {};
    const v = h['retry-after'] || h['Retry-After'];
    if (v && isFinite(Number(v))) ms = Number(v) * 1000;
  } catch (_) { /* no headers */ }
  const m = String(text).match(/try again in\s*(?:(\d+)m)?\s*([\d.]+)s/i);
  if (!ms && m) ms = ((Number(m[1]) || 0) * 60 + Number(m[2])) * 1000;
  return Math.min(Math.max(ms + 500, 3000), 40000);
}

/** Turns a Gemini-style schema (OBJECT, STRING, ...) into a strict JSON Schema. */
function toJsonSchema(s) {
  const t = String(s.type || '').toLowerCase();
  if (t === 'object') {
    const props = {};
    Object.keys(s.properties || {}).forEach(function (k) { props[k] = toJsonSchema(s.properties[k]); });
    return { type: 'object', properties: props, required: Object.keys(props), additionalProperties: false };
  }
  if (t === 'array') return { type: 'array', items: toJsonSchema(s.items || { type: 'STRING' }) };
  const out = { type: t === 'integer' ? 'integer' : t === 'number' ? 'number' : t === 'boolean' ? 'boolean' : 'string' };
  if (s.enum) out.enum = s.enum;
  return out;
}

/**
 * Calls Gemini. Free-tier friendly: spaces calls out, waits through "overloaded" (503) replies,
 * honors Google's retry delay on rate limits (429), and falls back to a lighter model when the main one stays busy.
 */
function gemini(input, schema, temperature, opts) {
  const key = prop('GEMINI_API_KEY', '');
  if (!key) throw fail('ai', 'The AI isn’t connected yet. An officer needs to add the Gemini API key.');
  const models = [prop('GEMINI_MODEL', DEFAULT_MODEL)];
  const fallback = prop('GEMINI_FALLBACK_MODEL', 'gemini-flash-lite-latest');
  if (fallback && fallback !== 'none' && fallback !== models[0]) models.push(fallback);
  let lastBusy = null;
  for (let m = 0; m < models.length; m++) {
    try { return geminiOnce(key, models[m], input, schema, temperature, m > 0, opts || {}); }
    catch (err) {
      if (err.appCode === 'ai_busy' || err.appCode === 'ai_fallback_missing') { lastBusy = err; continue; }
      throw err;
    }
  }
  throw (lastBusy && lastBusy.appCode === 'ai_busy') ? lastBusy : fail('ai_busy', 'Google’s AI is overloaded right now. Try again in a few minutes.');
}

function geminiOnce(key, model, input, schema, temperature, isFallback, opts) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  let useSchema = !!schema;
  const waits = [5000, 10000, 15000];
  for (let attempt = 0; attempt <= waits.length; attempt++) {
    paceAi(model);
    const config = { temperature: temperature === undefined ? 0.7 : temperature, responseMimeType: 'application/json' };
    if (useSchema) config.responseSchema = schema;
    const res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-goog-api-key': key },
      payload: JSON.stringify({ contents: [{ role: 'user', parts: typeof input === 'string' ? [{ text: input }] : input }], generationConfig: config }),
    });
    const code = res.getResponseCode();
    const text = res.getContentText();
    if (code === 200) {
      const j = JSON.parse(text);
      const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
      const out = parts.map(function (p) { return p.text || ''; }).join('');
      recordUsage((opts && opts.label) || 'other', j.usageMetadata && j.usageMetadata.totalTokenCount, 0, 'gemini/' + model);
      if (!out) throw fail('ai', 'The AI didn’t send anything back. Try again.');
      return parseJsonLoose(out);
    }
    if (/API key not valid|API_KEY_INVALID/.test(text)) throw fail('ai', 'The Gemini API key was rejected. Check GEMINI_API_KEY.');
    if (code === 400 && useSchema) { useSchema = false; continue; }
    if (code === 404 && isFallback) throw fail('ai_fallback_missing', 'Fallback model not found.');
    if (code === 429) {
      const info = rateLimitInfo(text);
      if (info.daily) throw fail('ai_limit', 'Today’s free AI limit is used up. It resets once a day, so try again tomorrow. Questions already written still work.');
      if (attempt < 2) { Utilities.sleep(Math.min(info.delayMs || 15000, 40000)); continue; }
      throw fail('ai_busy', 'Too many AI requests this minute. Wait a minute and try again.');
    }
    if (code >= 500) {
      if (attempt < waits.length) { Utilities.sleep(waits[attempt]); continue; }
      throw fail('ai_busy', 'Google’s AI is overloaded right now. Try again in a few minutes.');
    }
    console.error('Gemini error ' + code + ': ' + text.slice(0, 600));
    if (code === 401 || code === 403) throw fail('ai', 'The Gemini API key was rejected. Check GEMINI_API_KEY.');
    if (code === 404) throw fail('ai', 'The AI model "' + model + '" wasn’t found. Set GEMINI_MODEL to a model listed in AI Studio.');
    throw fail('ai', 'The AI service returned an error (' + code + '). Try again.');
  }
  throw fail('ai_busy', 'Google’s AI is overloaded right now. Try again in a few minutes.');
}

/**
 * Keeps at least AI_MIN_GAP_MS (default 6 seconds) between calls to the same model, so its free per-minute limit
 * isn't hit. Limits are per model, so a check on a different model doesn't have to wait.
 */
function paceAi(model) {
  const gap = num('AI_MIN_GAP_MS', 6000);
  const cache = CacheService.getScriptCache();
  const key = 'ai_last_' + String(model || 'any').replace(/[^a-zA-Z0-9]/g, '_').slice(0, 200);
  const last = Number(cache.get(key)) || 0;
  const wait = last + gap - Date.now();
  if (wait > 0) Utilities.sleep(Math.min(wait, gap));
  cache.put(key, String(Date.now()), 120);
}

/** Reads Google's 429 reply: whether it's the daily quota, and how long Google asks us to wait. */
function rateLimitInfo(text) {
  let daily = false, delayMs = 0;
  try {
    const details = ((JSON.parse(text).error || {}).details) || [];
    details.forEach(function (d) {
      if (d.retryDelay) { const sec = parseFloat(String(d.retryDelay)); if (isFinite(sec)) delayMs = Math.round(sec * 1000) + 500; }
      (d.violations || []).forEach(function (v) { if (/PerDay/i.test(String(v.quotaId || ''))) daily = true; });
    });
  } catch (_) {
    daily = /per ?day|PerDay/i.test(text);
  }
  return { daily: daily, delayMs: delayMs };
}

/** If a reply was cut off mid-list, keep every complete item before the cut. */
function salvageJson(s) {
  const t = String(s).trim();
  for (let end = t.lastIndexOf('}'); end > 0; end = t.lastIndexOf('}', end - 1)) {
    const head = t.slice(0, end + 1);
    const tries = t.charAt(0) === '[' ? [head + ']'] : [head + ']}', head + '}]}', head + '}'];
    for (let i = 0; i < tries.length; i++) { try { return JSON.parse(tries[i]); } catch (_) { /* keep trimming */ } }
    if (t.length - end > 4000) break;
  }
  return null;
}

function parseJsonLoose(s) {
  try { return JSON.parse(s); } catch (_) { /* keep trying */ }
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch (_) { /* keep trying */ } }
  const a = s.indexOf('['), o = s.indexOf('{');
  const start = a < 0 ? o : o < 0 ? a : Math.min(a, o);
  const end = Math.max(s.lastIndexOf(']'), s.lastIndexOf('}'));
  if (start >= 0 && end > start) { try { return JSON.parse(s.slice(start, end + 1)); } catch (_) { /* fall through */ } }
  const saved = salvageJson(s);
  if (saved) return saved;
  throw fail('ai', 'The AI’s reply couldn’t be read. Try again.');
}

/** Has the AI write questions for one topic, checks them, and saves the good ones. Returns the saved rows. */
/** The meaningful words in a question, for spotting rewordings. */
function stemWords(stem) {
  const stop = { the: 1, a: 1, an: 1, of: 1, to: 1, in: 1, is: 1, which: 1, what: 1, for: 1, and: 1, or: 1, on: 1, by: 1, with: 1, that: 1, this: 1, be: 1, are: 1, best: 1, most: 1, following: 1, does: 1, do: 1, it: 1, its: 1, as: 1, at: 1, from: 1 };
  const out = {};
  norm(stem).split(' ').forEach(function (w) { if (w.length > 1 && !stop[w]) out[w] = true; });
  return out;
}
/** True when two questions share almost all their meaningful words. */
function nearSame(a, b) {
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length < 4 || kb.length < 4) return false;
  let both = 0;
  ka.forEach(function (w) { if (b[w]) both++; });
  return both / (ka.length + kb.length - both) >= 0.8;
}
function generateQuestions(ev, topicName, count, difficulty, label, mix) {
  const topic = ev.topics.filter(function (t) { return t.name === topicName; })[0] || { name: topicName, weight: 0, objectives: '' };
  const existing = readQuestions(ev.id).filter(function (q) { return q.topic === topicName; });
  // The newest 20 plus 20 older ones picked at random, so a big bank doesn't drift back to the same questions.
  const older = shuffled(existing.slice(0, -15)).slice(0, 15);
  const avoid = older.concat(existing.slice(-15)).map(function (q) { return '- ' + q.stem.slice(0, 70); }).join('\n');
  // mix asks for several difficulties in one call, like { easy: 8, medium: 8 }, which saves calls.
  const mixKeys = mix ? Object.keys(mix).filter(function (k) { return mix[k] > 0; }) : null;
  const n = mixKeys ? Math.min(24, mixKeys.reduce(function (t, k) { return t + mix[k]; }, 0)) : Math.max(1, Math.min(20, Math.round(count)));

  // Each question targets one official objective, starting with the ones that have the fewest questions.
  const objs = objectiveList(topic);
  const current = existing.filter(function (q) { return !olderStyle(q); }); // older-style questions are being replaced
  const targets = objs.length ? neediestObjectives(objs, current, mixKeys ? null : difficulty, n) : [];
  const prompt = [
    'You write practice questions for the FBLA (Future Business Leaders of America) high school competitive event "' + ev.name + '" for the 2026–27 school year.',
    'Write ' + n + ' multiple-choice questions for this topic on the event’s objective test: "' + topic.name + '".',
    targets.length
      ? 'The official 2026–27 objectives to test, numbered. Spread the questions across them as evenly as you can, test each one directly (not a loosely related idea), and set "objective" to the number it tests:\n' + targets.map(function (o, i) { return (i + 1) + '. ' + o; }).join('\n')
      : topic.objectives ? 'What this topic covers: ' + topic.objectives : '',
    'Stay inside what these objectives cover: no questions on other topics, even related ones.',
    'Match how real FBLA objective tests are written: professional and precise, most questions describing a specific business situation and asking which term, principle, or action applies, plus calculations where they fit. Wrong choices are related terms from the same topic, so the student has to know the difference.',
    'Be specific. Students who took the real test said practice questions were too general: the real test asks about exact definitions, named laws and standards, steps in a process, and formulas. Every question must hinge on one exact term, rule, law, formula, model, or procedure from the objectives, using the standard textbook wording for this subject. Never write a question that common sense alone answers, such as picking the most ethical or polite choice when the others are plainly wrong.',
    mixKeys ? 'Write exactly ' + mixKeys.map(function (k) { return mix[k] + ' ' + k; }).join(' and ') + ' questions, and label each one\'s "difficulty". ' + mixKeys.map(function (k) { return k + ' = ' + DIFFICULTY_GUIDE[k]; }).join(' ')
      : difficulty ? 'Difficulty for every question in this set: ' + DIFFICULTY_GUIDE[difficulty] : 'Mix easy, medium, and hard questions.',
    'Rules:',
    '- Exactly 4 answer choices. Exactly one is correct. The other three are believable but clearly wrong to someone who knows the material.',
    '- All four choices must be about the same length (within a few words of each other), the same grammatical form, and equally specific. The correct choice must never be the longest or the most detailed one. Write the wrong choices with as much care as the right one.',
    '- Don’t give the answer away: no "always", "never", or "only" that makes wrong choices easy to rule out, no choice that just repeats words from the question, and no joke choices.',
    '- Never use "all of the above", "none of the above", or "both A and B". Don’t put letters in front of the choices.',
    '- Work out each answer before writing it and double-check every fact and calculation. Leave out any question you aren’t certain about, and any that depends on facts that change from year to year, like tax limits, current rates, or recent news.',
    '- Every question is checked afterward by a separate reviewer who answers it without seeing your answer. Any question the reviewer answers differently, or finds a mistake in, is thrown away.',
    '- "answer" is the 0-based position of the correct choice. Vary where the correct choice appears.',
    '- "explanation" is one or two sentences on why the answer is right, plus why a tempting wrong choice is wrong when that helps.',
    avoid ? 'Don’t repeat or closely reword these questions that already exist:\n' + avoid : '',
  ].filter(String).join('\n');

  const schema = {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        stem: { type: 'STRING' },
        choices: { type: 'ARRAY', items: { type: 'STRING' } },
        answer: { type: 'INTEGER' },
        explanation: { type: 'STRING' },
        difficulty: { type: 'STRING', enum: ['easy', 'medium', 'hard'] },
        objective: { type: 'INTEGER' },
      },
      required: ['stem', 'choices', 'answer', 'explanation', 'difficulty', 'objective'],
    },
  };

  const job = label || 'Writing questions';
  const out = aiCall(prompt, schema, 0.8, { heavy: difficulty === 'hard', effort: buildOn() ? (difficulty === 'hard' ? 'high' : 'medium') : undefined, label: job, maxTokens: 6000 });
  const writer = AI_LAST.model;
  const items = Array.isArray(out) ? out : (out && Array.isArray(out.questions) ? out.questions : []);
  const seen = {};
  existing.forEach(function (q) { seen[norm(q.stem)] = true; });
  const known = existing.map(function (q) { return stemWords(q.stem); });
  let cand = [];
  items.forEach(function (it) {
    if (!it || typeof it.stem !== 'string' || !Array.isArray(it.choices)) return;
    const choices = it.choices.map(function (c) { return String(c).replace(/^\s*[A-Da-d][).:]\s+/, '').trim(); });
    const answer = Number(it.answer);
    if (!(answer >= 0 && answer <= 3) || Math.floor(answer) !== answer) return;
    if (!choicesOk(choices)) return;
    const stem = it.stem.trim();
    if (stem.length < 10 || stem.length > 700) return;
    if (hasForeign([stem, choices.join(' '), it.explanation].join(' '))) return;
    const k = norm(stem);
    if (seen[k]) return;
    const words = stemWords(stem);
    if (known.some(function (w) { return nearSame(w, words); })) return; // a light rewording of one we already have
    seen[k] = true;
    known.push(words);
    cand.push({
      objective: targets.length ? String(targets[Math.max(0, Math.min(targets.length - 1, (Number(it.objective) || 1) - 1))] || '').slice(0, 300) : '',
      stem: stem, choices: choices, answer: answer,
      difficulty: difficulty || (mixKeys ? (mixKeys.indexOf(it.difficulty) >= 0 ? it.difficulty : mixKeys[0]) : (['easy', 'medium', 'hard'].indexOf(it.difficulty) >= 0 ? it.difficulty : 'medium')),
      explanation: String(it.explanation || '').trim().slice(0, 900),
    });
  });
  const tally = { written: cand.length, kept: 0, giveaway: 0, failed: 0 };

  // 1. If the right answer is clearly the longest choice, rewrite the wrong choices to match it once.
  //    Anything that still gives the answer away is thrown out.
  const loud = cand.filter(function (c) { return answerStandsOut(c.choices, c.answer); });
  if (loud.length) {
    try { balanceChoices(ev, topic.name, loud, job); } catch (err) { console.warn('Couldn’t even out answer lengths: ' + err.message); }
  }
  const before = cand.length;
  cand = cand.filter(function (c) { return choicesOk(c.choices) && !answerStandsOut(c.choices, c.answer); });
  tally.giveaway = before - cand.length;

  // 2. Shuffle where the right answer sits, then have other models answer each question blind.
  cand.forEach(function (c) {
    const order = shuffled([0, 1, 2, 3]);
    c.choices = order.map(function (o) { return c.choices[o]; });
    c.answer = order.indexOf(c.answer);
  });
  const checks = checkCount();
  let res;
  try {
    res = runChecks(ev, topic.name, cand, writer ? [writer] : [], job, checks);
  } catch (err) {
    // The AI ran out partway: keep these as unchecked so the timer checks them later instead of writing them again.
    const waiting = cand.map(function (c) {
      return { id: 'q' + Utilities.getUuid().replace(/-/g, '').slice(0, 12), eventId: ev.id, topic: topic.name, difficulty: c.difficulty, stem: c.stem,
        choices: JSON.stringify(c.choices), answer: c.answer, explanation: c.explanation, objective: c.objective, flags: 0, status: 'legacy', created: nowIso(), source: 'unchecked: ' + (writer || '?') };
    });
    if (waiting.length) withLock(function () { questionsAdded(waiting, appendRows('Questions', waiting)); });
    console.warn('Saved ' + waiting.length + ' new questions to check later (' + err.message + ').');
    throw err;
  }
  tally.failed = res.failed.length;
  const checkers = res.checkers;
  cand = res.kept;

  const rows = cand.map(function (c) {
    return {
      id: 'q' + Utilities.getUuid().replace(/-/g, '').slice(0, 12),
      eventId: ev.id, topic: topic.name, difficulty: c.difficulty, stem: c.stem,
      choices: JSON.stringify(c.choices), answer: c.answer, explanation: c.explanation, objective: c.objective,
      flags: 0, status: 'active', created: nowIso(),
      source: checkedTag(checks) + [writer || '?'].concat(checkers).join(' / '),
    };
  });
  tally.kept = rows.length;
  recordChecks(tally);
  console.log(ev.name + ' / ' + topic.name + ': kept ' + tally.kept + ' of ' + tally.written + ' (' + tally.giveaway + ' gave the answer away, ' + tally.failed + ' failed a check).');
  if (rows.length) withLock(function () { questionsAdded(rows, appendRows('Questions', rows)); });
  return rows;
}

/* ---------- Checking questions before they go in the bank ---------- */

/** QUESTION_CHECKS (default 2; 0 turns checks off, 4 at most). */
function checkCount() {
  const raw = String(prop('QUESTION_CHECKS', '')).trim();
  const n = raw === '' || !isFinite(Number(raw)) ? 2 : Math.max(0, Math.min(4, Math.round(Number(raw))));
  return buildOn() ? Math.max(3, n) : n;
}
/** How hard the checker thinks: more in build mode, most for hard questions and re-checks. */
function checkEffort(items, deep) {
  if (deep) return 'high';
  const hard = items.some(function (it) { return it.difficulty === 'hard'; });
  return buildOn() ? (hard ? 'high' : 'medium') : (hard ? 'medium' : 'low');
}
function checkedTag(checks) { return 'checked ' + checks + 'x' + (buildOn() ? ' deep' : '') + ': '; }

/**
 * Runs the blind checks, each on a different model when there is one (skipping the models in usedModels first).
 * Returns the questions that passed all of them. Throws if the AI can't run a check, so nothing is half-decided.
 */
function runChecks(ev, topicName, cand, usedModels, label, checks) {
  const models = usedModels.slice();
  const checkers = [];
  let kept = cand.slice();
  const failed = [];
  for (let k = 0; k < checks && kept.length; k++) {
    const keep = [];
    let model = '';
    const prefer = k === 1 && checkOnGemini() ? 'gemini' : '';
    const strong = buildOn() && k === 0;
    checkChunks(kept).forEach(function (chunk) {
      const r = checkAnswers(ev, topicName, chunk, models, label, prefer, strong);
      model = model || r.model;
      chunk.forEach(function (c, i) { (r.pass[i] ? keep : failed).push(c); });
    });
    kept = keep;
    if (model) { checkers.push(model); if (models.indexOf(model) < 0) models.push(model); }
  }
  return { kept: kept, failed: failed, checkers: checkers };
}

/** Splits questions into check calls: up to CHECK_BATCH questions, and short enough for Groq's per-minute limit. */
function checkChunks(list) {
  const max = buildOn() ? Math.max(5, Math.min(40, num('BUILD_CHECK_BATCH', 12))) : Math.max(5, Math.min(40, num('CHECK_BATCH', 25)));
  const out = [];
  let cur = [], size = 0;
  list.forEach(function (c) {
    const len = c.stem.length + c.choices.join('').length + 30;
    if (cur.length && (cur.length >= max || size + len > 14000)) { out.push(cur); cur = []; size = 0; }
    cur.push(c);
    size += len;
  });
  if (cur.length) out.push(cur);
  return out;
}
/** The second check goes to Gemini when it's set up and has free requests left today. */
function checkOnGemini() {
  return String(prop('CHECK_ON_GEMINI', 'true')).toLowerCase() !== 'false' && aiProviders().indexOf('gemini') >= 0 && !geminiSpent();
}

/** A topic's official objectives as a list (they're stored joined by "; " or by lines). */
function objectiveList(topic) {
  return String((topic && topic.objectives) || '').split(/\s*;\s*|\n+/).map(function (o) { return o.replace(/^[\d.\-•▪●o)\s]+(?=\S)/, '').trim(); })
    .filter(function (o) { return o.length >= 8; }).slice(0, 60);
}
/** The objectives with the fewest questions at this difficulty, so every objective gets covered. */
function neediestObjectives(objs, existing, difficulty, n) {
  const count = {};
  objs.forEach(function (o) { count[o] = 0; });
  existing.forEach(function (q) {
    if (q.status !== 'active' && q.status !== 'legacy') return;
    if (difficulty && diffOf(q) !== difficulty) return;
    const o = String(q.objective || '');
    if (o && count[o] !== undefined) count[o]++;
  });
  return shuffled(objs).sort(function (a, b) { return count[a] - count[b]; }).slice(0, Math.min(n, objs.length));
}

/** Four distinct, non-empty choices with no "all/none of the above". */
function choicesOk(choices) {
  if (!Array.isArray(choices) || choices.length !== 4 || choices.some(function (c) { return !c || String(c).length > 300; })) return false;
  const distinct = {};
  choices.forEach(function (c) { distinct[String(c).toLowerCase()] = true; });
  if (Object.keys(distinct).length !== 4) return false;
  return !/(all|none) of the above|both [a-d] and [a-d]/i.test(choices.join(' | '));
}

/** True when the right answer gives itself away by being clearly the longest choice. */
function answerStandsOut(choices, answer) {
  const lens = choices.map(function (c) { return String(c).trim().length; });
  const mine = lens[answer];
  let other = 0;
  lens.forEach(function (l, i) { if (i !== answer) other = Math.max(other, l); });
  if (mine < 16) return false; // numbers, single terms, short phrases
  return mine > other * 1.15 && mine - other >= 6;
}

/** One AI call: rewrites the wrong choices of these questions to match the right answer's length and detail. */
function balanceChoices(ev, topicName, items, label) {
  const list = items.map(function (it, i) {
    return (i + 1) + '. ' + it.stem + '\n   Correct: ' + it.choices[it.answer] + '\n' +
      it.choices.filter(function (_, k) { return k !== it.answer; }).map(function (c) { return '   Wrong: ' + c; }).join('\n');
  }).join('\n\n');
  const prompt = [
    'These practice questions are for the FBLA (Future Business Leaders of America) event "' + ev.name + '", topic "' + topicName + '". In each one the correct choice is longer and more detailed than the wrong ones, so students can guess it without knowing the material.',
    'For each question, rewrite the three wrong choices so each one is about the same length, detail, and grammatical form as the correct choice. Each must stay believable but clearly wrong to someone who knows the material. Don’t change the question or the correct choice. Don’t use "all of the above" or "none of the above". Return them in "wrong", three per question, with "n" set to the question’s number.',
    list,
  ].join('\n\n');
  const schema = { type: 'ARRAY', items: { type: 'OBJECT', properties: { n: { type: 'INTEGER' }, wrong: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['n', 'wrong'] } };
  const out = aiCall(prompt, schema, 0.5, { label: label || 'Writing questions', maxTokens: 3000 });
  (Array.isArray(out) ? out : []).forEach(function (o) {
    const it = items[Number(o && o.n) - 1];
    if (!it || !Array.isArray(o.wrong) || o.wrong.length !== 3) return;
    const wrong = o.wrong.map(function (w) { return String(w).replace(/^\s*[A-Da-d][).:]\s+/, '').trim(); });
    let w = 0;
    const next = it.choices.map(function (c, k) { return k === it.answer ? c : wrong[w++]; });
    if (choicesOk(next)) it.choices = next;
  });
}

/**
 * One blind check: another model answers each question without the key. The reply is one letter per question
 * ("BDAX…", X for a flawed question), which costs a few tokens instead of a written verdict for each one.
 * A question passes only if the checker picks the keyed answer.
 */
function checkAnswers(ev, topicName, items, avoid, label, prefer, strong, deep) {
  const LET = 'ABCD';
  // State and national questions (medium, hard) must also need real subject knowledge: the checker marks them.
  const harder = function (it) { return it.difficulty === 'medium' || it.difficulty === 'hard'; };
  const anyHarder = items.some(harder);
  const list = items.map(function (it, i) {
    return (i + 1) + '. ' + (harder(it) ? '(harder) ' : '') + it.stem + '\n' + it.choices.map(function (c, k) { return LET[k] + ') ' + c; }).join('\n');
  }).join('\n\n');
  const topic = (ev.topics || []).filter(function (t) { return t.name === topicName; })[0];
  const scope = objectiveList(topic).join('; ').slice(0, 2500);
  const prompt = [
    'Check these practice questions for the FBLA event "' + ev.name + '" (topic: ' + topicName + '). Solve each one yourself.',
    scope ? 'The topic’s official 2026–27 objectives: ' + scope : '',
    'Reply with "answers": one letter per question, in order, and nothing else (for example "BDAC"). Write X instead of a letter when a question has a problem: no correct choice, two defensible choices, a wrong fact or calculation, unclear wording, a fact that changes from year to year' + (scope ? ', or it tests something outside the objectives above' : '') + '.' +
      (anyHarder ? ' For questions marked (harder), also write X when someone who never studied this subject could pick the right choice by common sense alone or by ruling out obviously silly choices.' : ''),
    list,
  ].filter(String).join('\n\n');
  const schema = { type: 'OBJECT', properties: { answers: { type: 'STRING' } }, required: ['answers'] };
  const effort = checkEffort(items, deep);
  const out = aiCall(prompt, schema, 0, { avoid: avoid, prefer: prefer, heavy: !!strong, effort: effort, label: label || 'Writing questions', maxTokens: effort === 'high' ? 5000 : effort === 'medium' ? 3500 : 2000 });
  const model = AI_LAST.model;
  const raw = String((out && out.answers) || '').toUpperCase().replace(/[\s\d.,;:()\-]/g, '');
  if (raw.length !== items.length || /[^ABCDX]/.test(raw)) {
    // The reply didn't line up one letter per question: try each half on its own rather than guess.
    if (items.length <= 3) throw fail('ai', 'The checker’s reply didn’t line up with the questions.');
    const half = Math.ceil(items.length / 2);
    const a = checkAnswers(ev, topicName, items.slice(0, half), avoid, label, prefer, strong, deep);
    const b = checkAnswers(ev, topicName, items.slice(half), avoid, label, prefer, strong, deep);
    return { model: a.model || b.model, pass: a.pass.concat(b.pass) };
  }
  return { model: model, pass: items.map(function (it, i) { return LET.indexOf(raw[i]) === it.answer; }) };
}

/** Today's totals for the Admin page: how many new questions were kept and why the rest were thrown out. */
function checksKey() { return 'qcheck:' + Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd'); }
function recordChecks(t) {
  try {
    const props = PropertiesService.getScriptProperties();
    let c = {};
    try { c = JSON.parse(props.getProperty(checksKey()) || '{}'); } catch (_) { c = {}; }
    ['written', 'kept', 'giveaway', 'failed'].forEach(function (k) { c[k] = (Number(c[k]) || 0) + (Number(t[k]) || 0); });
    props.setProperty(checksKey(), JSON.stringify(c));
    props.getKeys().forEach(function (k) { if (k.indexOf('qcheck:') === 0 && k !== checksKey()) props.deleteProperty(k); });
  } catch (_) { /* tracking never blocks the real work */ }
}
function checksToday() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(checksKey()) || '{}'); } catch (_) { return {}; }
}

/* ---------- Checking in the background ----------
 * Unchecked questions ("legacy": the old ones, plus new ones whose checks couldn't run) stay usable while they wait.
 * Each timer run checks a batch, starting with tests members practice and the RCE difficulties: passes become
 * checked, failures retire. Old questions pulled only because the right answer was the longest choice get their
 * wrong choices rewritten and are checked the same way. Topics that already have a full set of checked questions
 * are skipped; their unchecked ones retire instead, which saves AI credits. */

/** Sets columns on many question rows at once: changes[row] = { status, source, choices, answer }. */
function updateRows(changes, eventIds) {
  const rows = Object.keys(changes);
  if (!rows.length) return 0;
  withLock(function () {
    const sh = sheet('Questions');
    const last = sh.getLastRow();
    if (last < 2) return;
    ['status', 'source', 'choices', 'answer'].forEach(function (field) {
      if (!rows.some(function (r) { return changes[r][field] !== undefined; })) return;
      const range = sh.getRange(2, TABS.Questions.indexOf(field) + 1, last - 1, 1);
      const vals = range.getValues();
      rows.forEach(function (r) {
        const i = Number(r) - 2;
        if (i >= 0 && i < vals.length && changes[r][field] !== undefined) vals[i][0] = changes[r][field];
      });
      range.setValues(vals);
    });
  });
  questionsChanged(eventIds || allEventIds(), changes);
  return rows.length;
}

function allEventIds() { return readEvents(true).map(function (e) { return e.id; }); }

/**
 * Timer, one test per run: stores every official objective in full for each topic (earlier versions kept a short
 * summary, so some objectives never got questions). Topic names and weights stay the same, so no question loses
 * its topic.
 */
function refreshObjectives() {
  let done = [];
  try { done = JSON.parse(prop('objectives_full', '[]')) || []; } catch (_) { done = []; }
  const ev = readEvents().filter(function (e) { return e.guide && e.topics.length && done.indexOf(e.id) < 0; })[0];
  if (!ev) return null;
  const finish = function () { done.push(ev.id); PropertiesService.getScriptProperties().setProperty('objectives_full', JSON.stringify(done)); };
  let areas;
  try { areas = readGuideAreas(ev).raw; }
  catch (err) {
    if (err.appCode === 'ai_busy' || err.appCode === 'ai_limit' || err.appCode === 'busy') return null; // try again later
    finish();
    return { name: ev.name, updated: 0, error: err.message };
  }
  const words = function (x) { const o = {}; norm(x).split(' ').forEach(function (w) { if (w.length > 2) o[w] = 1; }); return o; };
  const match = function (name) {
    let best = null, score = 0;
    areas.forEach(function (a) {
      if (norm(a.name) === norm(name)) { best = a; score = 2; return; }
      const x = words(a.name), y = words(name);
      const both = Object.keys(x).filter(function (w) { return y[w]; }).length;
      const sc = both / Math.max(1, Object.keys(x).length + Object.keys(y).length - both);
      if (sc > score && sc >= 0.5) { best = a; score = sc; }
    });
    return best;
  };
  let updated = 0;
  const topics = ev.topics.map(function (t) {
    const a = match(t.name);
    if (a && String(a.summary || '').length > String(t.objectives || '').length) { updated++; return { name: t.name, weight: t.weight, objectives: String(a.summary).slice(0, 5000), items: t.items }; }
    return t;
  });
  if (updated) {
    withLock(function () {
      const fresh = readEvents(true).filter(function (e) { return e.id === ev.id; })[0];
      if (fresh) writeRow('Events', fresh._row, eventRow(fresh, { topics: JSON.stringify(cleanTopics(topics)) }));
    });
  }
  finish();
  return { name: ev.name, updated: updated };
}

/** Events a member tried to practice but found empty; the timer treats them like practiced events for two days. */
function markWanted(eventId) {
  try {
    const props = PropertiesService.getScriptProperties();
    let w = {};
    try { w = JSON.parse(props.getProperty('wanted_events') || '{}') || {}; } catch (_) { w = {}; }
    w[eventId] = Date.now();
    props.setProperty('wanted_events', JSON.stringify(w));
  } catch (_) { /* never blocks a member */ }
}
/** Events to work on first: ones members practiced, PRIORITY_EVENTS, and ones members found empty lately. */
function priorityEvents(events) {
  const first = {};
  readAll('Stats', 5).forEach(function (r) { if (Number(r.attempts) > 0) first[r.eventId] = true; });
  const prio = {};
  splitList(prop('PRIORITY_EVENTS', '')).forEach(function (n) { prio[norm(n)] = true; });
  let wanted = {};
  try { wanted = JSON.parse(prop('wanted_events', '{}')) || {}; } catch (_) { wanted = {}; }
  const out = {};
  events.forEach(function (e) {
    if (first[e.id] || prio[norm(e.name)] || (wanted[e.id] && Date.now() - wanted[e.id] < 2 * 86400000)) out[e.id] = true;
  });
  return out;
}
const CLOSED_SOURCES = ['checked', 'rejected', 'replaced', 'dropped'];
function closedSource(src) { src = String(src || ''); return CLOSED_SOURCES.some(function (p) { return src.indexOf(p) === 0; }); }

/** The next batch of unchecked questions to check, or null. */
function nextCheckJob() {
  const events = readEvents();
  const byId = {};
  events.forEach(function (e) { byId[e.id] = e; });
  const first = priorityEvents(events);
  const all = String(prop('TOPUP_ALL', 'true')).toLowerCase() !== 'false';
  const hardLast = String(prop('FILL_HARD_LAST', 'false')).toLowerCase() !== 'false';
  const rows = readAll('Questions');
  const deepPass = buildOn();
  const checked = {};
  rows.forEach(function (r) { if (r.status === 'active' && !olderStyle(r)) { const k = r.eventId + '|' + r.topic + '|' + diffOf(r); checked[k] = (checked[k] || 0) + 1; } });
  const groups = {};
  rows.forEach(function (r) {
    const e = byId[r.eventId];
    if (!r.id || !e || !e.topics.some(function (t) { return t.name === r.topic; })) return;
    if (olderStyle(r)) return; // being replaced by State-level questions: no credits spent on it
    let kind = '';
    if (r.status === 'legacy' && String(r.source || '').indexOf('rejected') !== 0) kind = 'check';
    else if (r.status === 'retired' && !closedSource(r.source)) {
      const q = qFromRow(r);
      if (q.choices.length === 4 && answerStandsOut(q.choices, q.answer)) kind = 'repair';
    }
    if (!kind && deepPass && r.status === 'active' && String(r.source || '').indexOf('checked') === 0 && String(r.source).indexOf('deep') < 0) kind = 'deep';
    if (!kind) return;
    const d = diffOf(r);
    const k = r.eventId + '|' + r.topic + '|' + d;
    if (kind !== 'deep' && (checked[k] || 0) >= perBucket(e, d)) return; // enough checked questions here already
    const gk = k + '|' + kind;
    if (!groups[gk]) groups[gk] = { e: e, topic: r.topic, d: d, kind: kind, rows: [], have: checked[k] || 0 };
    groups[gk].rows.push(r);
  });
  let best = null;
  Object.keys(groups).forEach(function (gk) {
    const g = groups[gk];
    g.rank = first[g.e.id] ? 0 : 1;
    if (g.rank === 1 && !all) return;
    g.tier = hardLast && g.d === 'hard' ? 1 : 0;
    g.kindRank = g.kind === 'check' ? 0 : g.kind === 'repair' ? 1 : 2;
    g.key = [g.tier, g.rank, g.kindRank, g.have]; // lower is sooner, compared in order
    if (!best || before(g.key, best.key)) best = g;
  });
  if (best) best.rows = shuffled(best.rows).slice(0, buildOn() ? Math.max(5, Math.min(40, num('BUILD_CHECK_BATCH', 12))) : Math.max(5, Math.min(40, num('CHECK_BATCH', 25))));
  return best;
}

function before(a, b) { for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) return a[i] < b[i]; } return false; }

/** Checks one batch from nextCheckJob and promotes or retires each question. */
function runCheckJob(job, label) {
  const ev = job.e;
  if (job.kind === 'deep') return runDeepCheck(job, label);
  let cand = job.rows.map(function (r) {
    const q = qFromRow(r);
    return { row: r._row, stem: q.stem, choices: q.choices.slice(), answer: q.answer, difficulty: diffOf(r), source: String(r.source || ''), rewritten: false };
  });
  const tally = { written: cand.length, kept: 0, giveaway: 0, failed: 0 };
  const changes = {};
  const loud = cand.filter(function (c) { return answerStandsOut(c.choices, c.answer); });
  if (loud.length) {
    const before = loud.map(function (c) { return JSON.stringify(c.choices); });
    balanceChoices(ev, job.topic, loud, label); // throws if the AI is out; nothing changes then
    loud.forEach(function (c, i) { if (JSON.stringify(c.choices) !== before[i]) c.rewritten = true; });
  }
  cand = cand.filter(function (c) {
    if (choicesOk(c.choices) && !answerStandsOut(c.choices, c.answer)) return true;
    changes[c.row] = { status: 'retired', source: ('rejected: answer was the longest | ' + c.source).slice(0, 200) };
    tally.giveaway++;
    return false;
  });
  cand.forEach(function (c) {
    if (!c.rewritten) return;
    const order = shuffled([0, 1, 2, 3]);
    c.choices = order.map(function (o) { return c.choices[o]; });
    c.answer = order.indexOf(c.answer);
  });
  const writer = cand[0] && cand[0].source.indexOf('unchecked: ') === 0 ? cand[0].source.slice(11) : '';
  const checks = checkCount();
  const res = runChecks(ev, job.topic, cand, writer && writer !== '?' ? [writer] : [], label, checks);
  res.kept.forEach(function (c) {
    const was = c.source.replace(/^unchecked: /, '');
    changes[c.row] = { status: 'active', source: (checkedTag(checks) + [was || 'old'].concat(res.checkers).join(' / ')).slice(0, 200) };
    if (c.rewritten) { changes[c.row].choices = JSON.stringify(c.choices); changes[c.row].answer = c.answer; }
  });
  res.failed.forEach(function (c) { changes[c.row] = { status: 'retired', source: ('rejected: failed a check | ' + c.source).slice(0, 200) }; });
  tally.kept = res.kept.length;
  tally.failed = res.failed.length;
  updateRows(changes, [ev.id]);
  recordChecks(tally);
  console.log('Checked ' + tally.written + (job.kind === 'repair' ? ' pulled' : ' unchecked') + ' questions for ' + ev.name + ' / ' + job.topic + ': ' + tally.kept + ' kept, ' + (tally.giveaway + tally.failed) + ' retired.');
  return tally;
}

/** "checked 2x: a / b" becomes "checked 2x deep: a / b + model". */
function deepSource(src, model) {
  let out = src.replace(/^checked (\d)x: /, 'checked $1x deep: ');
  if (out.indexOf('deep') < 0) out = 'checked deep: ' + out;
  return (out + ' + ' + (model || '?')).slice(0, 200);
}

/**
 * Build mode's re-check: questions already in use get one more check by the strongest model, thinking hard.
 * Passing ones are marked "deep"; any it disagrees with retire.
 */
function runDeepCheck(job, label) {
  const ev = job.e;
  const cand = job.rows.map(function (r) {
    const q = qFromRow(r);
    return { row: r._row, stem: q.stem, choices: q.choices, answer: q.answer, difficulty: diffOf(r), source: String(r.source || '') };
  });
  const changes = {};
  let kept = 0, failed = 0, model = '';
  checkChunks(cand).forEach(function (chunk) {
    const r = checkAnswers(ev, job.topic, chunk, [], label, '', true, true);
    model = model || r.model;
    chunk.forEach(function (c, i) {
      if (r.pass[i]) { changes[c.row] = { source: deepSource(c.source, r.model) }; kept++; }
      else { changes[c.row] = { status: 'retired', source: ('rejected: failed deep check | ' + c.source).slice(0, 200) }; failed++; }
    });
  });
  updateRows(changes, [ev.id]);
  recordChecks({ written: cand.length, kept: kept, giveaway: 0, failed: failed });
  console.log('Re-checked ' + cand.length + ' questions for ' + ev.name + ' / ' + job.topic + ' with ' + model + ': ' + kept + ' confirmed, ' + failed + ' retired.');
  return { written: cand.length, kept: kept, giveaway: 0, failed: failed };
}

/* ---------- Replacing the old, unchecked questions ----------
 * Questions written before v4.2 were never checked. Setup pulls the ones whose answer is clearly the longest choice
 * right away, and marks the rest "legacy": used only to fill a gap until checked questions replace them. The timer
 * retires a topic's legacy questions as soon as that topic has a full set of checked ones. */
function isChecked(r) { return String(r.source || '').indexOf('checked') === 0; }
function retireOldQuestions(all) {
  const changes = {};
  let pulled = 0, legacy = 0;
  readAll('Questions').forEach(function (r) {
    if (!r.id || isChecked(r)) return;
    if (r.status !== 'active' && !(all && r.status === 'legacy')) return;
    const q = qFromRow(r);
    if (all) { changes[r._row] = { status: 'retired', source: ('dropped by hand | ' + (r.source || '')).slice(0, 200) }; pulled++; }
    else if (q.choices.length !== 4 || answerStandsOut(q.choices, q.answer)) { changes[r._row] = { status: 'retired' }; pulled++; }
    else { changes[r._row] = { status: 'legacy' }; legacy++; }
  });
  updateRows(changes);
  return { pulled: pulled, legacy: legacy };
}
/** Editor function: retire every old, unchecked question now, instead of as checked ones replace them. */
function retireAllOldQuestions() {
  const r = retireOldQuestions(true);
  console.log('Retired ' + r.pulled + ' old questions. Only checked questions are used from now on; the timer writes more.');
}
/** Timer: once a topic and difficulty has a full set of checked questions, its legacy ones retire. */
function retireReplaced() {
  const qs = readAll('Questions');
  const events = {};
  readEvents().forEach(function (e) { events[e.id] = e; });
  const allProps = PropertiesService.getScriptProperties().getProperties();
  const grows = {};
  const have = {};
  qs.forEach(function (r) { if (r.status === 'active' && !olderStyle(r)) { const k = r.eventId + '|' + r.topic + '|' + diffOf(r); have[k] = (have[k] || 0) + 1; } });
  const changes = {};
  const touched = {};
  let older = 0;
  qs.forEach(function (r) {
    const e = events[r.eventId];
    const n = have[r.eventId + '|' + r.topic + '|' + diffOf(r)] || 0;
    if (r.status === 'legacy') {
      if (!e || n >= perBucket(e, diffOf(r))) { changes[r._row] = { status: 'retired', source: 'replaced' }; touched[r.eventId] = true; }
      return;
    }
    // An older-style question retires once its topic has as many State-level ones as the bank holds there.
    if (r.status === 'active' && olderStyle(r)) {
      if (!e) return;
      if (!grows[e.id]) grows[e.id] = readGrow(e.id, allProps);
      if (n >= bucketTarget(e, grows[e.id], r.topic, diffOf(r))) {
        changes[r._row] = { status: 'retired', source: ('replaced (older style) | ' + (r.source || '')).slice(0, 200) };
        touched[r.eventId] = true;
        older++;
      }
    }
  });
  const n = updateRows(changes, Object.keys(touched));
  if (n) console.log('Retired ' + n + ' old questions that newer ones have replaced' + (older ? ' (' + older + ' in the older style)' : '') + '.');
  return n;
}

/* ====================== Flashcards ======================
 * Made from checked questions, so they cost no AI credits: the question on the front (with its choices when the
 * question can't be answered without them), the answer and why on the back. One card per idea: questions with the
 * same answer, or mostly the same words, count once, so a deck isn't the same fact reworded. */
const CARD_NEEDS_CHOICES = /\b(which|what|who) of the following\b|\bof these\b|\bfollowing (is|are|would|best|statements?|examples?|describes?)\b|\bEXCEPT\b|\bNOT\b|\bwhich (statement|choice|option|one)\b|\ball of the\b|\bLEAST\b/;
function cardWordsAlike(a, b) {
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length < 3 || kb.length < 3) return false;
  let both = 0;
  ka.forEach(function (w) { if (b[w]) both++; });
  return both / (ka.length + kb.length - both) >= 0.6;
}
function flashcards(eventId, topicName) {
  const ev = readEvents().filter(function (e) { return e.id === eventId; })[0];
  if (!ev) throw fail('not_found', 'That event isn’t available.');
  if (topicName && !ev.topics.some(function (t) { return t.name === topicName; })) throw fail('not_found', 'That topic isn’t part of this event.');
  const max = topicName ? num('FLASHCARDS_PER_TOPIC', 60) : num('FLASHCARDS_PER_TEST', 120);
  const names = ev.topics.map(function (t) { return t.name; });
  const pool = shuffled(eventQuestions(ev.id).filter(function (q) {
    return q.status === 'active' && !q.flags && (topicName ? q.topic === topicName : names.indexOf(q.topic) >= 0) &&
      Array.isArray(q.choices) && q.choices.length === 4 && q.answer >= 0 && q.answer <= 3;
  })).sort(function (a, b) { return (olderStyle(a) ? 1 : 0) - (olderStyle(b) ? 1 : 0); }); // State-level questions first
  // Take turns between topics so a whole-test deck covers all of them.
  const byTopic = {};
  pool.forEach(function (q) { (byTopic[q.topic] = byTopic[q.topic] || []).push(q); });
  const order = [];
  const lists = names.map(function (n) { return byTopic[n] || []; });
  for (let i = 0; order.length < pool.length; i++) lists.forEach(function (l) { if (l[i]) order.push(l[i]); });
  const answers = [];
  const kept = [];
  const words = [];
  // Two short answers are the same idea when one contains the other ("Endorsement", "Celebrity endorsement").
  const sameAnswer = function (x, y) {
    if (x.topic !== y.topic) return false;
    if (x.a === y.a) return true;
    const short = x.a.split(' ').length <= 5 && y.a.split(' ').length <= 5;
    return short && (x.a.length > 3 && y.a.length > 3) && ((' ' + x.a + ' ').indexOf(' ' + y.a + ' ') >= 0 || (' ' + y.a + ' ').indexOf(' ' + x.a + ' ') >= 0);
  };
  for (let i = 0; i < order.length && kept.length < max; i++) {
    const q = order[i];
    const a = String(q.choices[q.answer]);
    const me = { topic: q.topic, a: norm(a) };
    const w = stemWords(q.stem);
    // Skipped questions still count as seen, so a rewording of one doesn't sneak in under a different answer.
    const dup = answers.some(function (x) { return sameAnswer(x, me); }) || words.some(function (x) { return cardWordsAlike(x, w); });
    answers.push(me);
    words.push(w);
    if (dup) continue;
    const card = { id: q.id, topic: q.topic, difficulty: diffOf(q), front: q.stem, answer: a, explanation: q.explanation || '' };
    if (CARD_NEEDS_CHOICES.test(q.stem) || /\b(both|neither)\b.*\band\b/i.test(a)) card.choices = q.choices;
    kept.push(card);
  }
  return { eventId: ev.id, eventName: ev.name, topic: topicName, cards: kept, total: kept.length };
}

/* ====================== Study guides ====================== */

/** A short study guide for one knowledge area, written by the AI once and shared by every member. */
function studyNotes(user, eventId, topicName, regenerate) {
  const ev = readEvents().filter(function (e) { return e.id === eventId; })[0];
  if (!ev) throw fail('not_found', 'That event isn’t available.');
  const topic = ev.topics.filter(function (t) { return t.name === topicName; })[0];
  if (!topic) throw fail('not_found', 'That topic isn’t part of this event.');
  const ex = readAll('Notes').filter(function (r) { return r.eventId === eventId && r.topic === topicName; })[0];
  if (ex && String(ex.content) && !(regenerate && user.admin)) return { content: String(ex.content), updated: String(ex.updated) };

  const prompt = [
    'Write a study guide for high school students preparing for the FBLA (Future Business Leaders of America) 2026–27 "' + ev.name + '" objective test.',
    'Cover this knowledge area from the test: "' + topic.name + '".',
    topic.objectives ? 'What the official guidelines say it covers: ' + topic.objectives : '',
    'Use exactly these sections, as "## " headings: "Key ideas" (6 to 10 bullets, one sentence each), "Terms to know" (bullets written as "**Term**: definition"),',
    '"Example" (one short worked example or business scenario with its answer, when one fits the topic), and "Test traps" (3 to 5 bullets on common mistakes and look-alike answer choices).',
    'Use only "## " headings, "- " bullets, and **bold**. Keep it under 500 words. Stick to well-established facts and skip anything that changes from year to year.',
    'Return JSON: {"content": "<the study guide>"}.',
  ].filter(String).join('\n');
  const out = aiCall(prompt, { type: 'OBJECT', properties: { content: { type: 'STRING' } }, required: ['content'] }, 0.4, { label: 'Study guides', maxTokens: 3000 });
  const content = String((out && out.content) || '').trim().slice(0, 12000);
  if (!content) throw fail('ai', 'The AI didn’t write the study guide. Try again.');
  const updated = nowIso();
  withLock(function () {
    const fresh = readAll('Notes').filter(function (r) { return r.eventId === eventId && r.topic === topicName; })[0];
    const obj = { eventId: eventId, topic: topicName, content: content, updated: updated, source: prop('GEMINI_MODEL', DEFAULT_MODEL) };
    if (fresh) writeRow('Notes', fresh._row, obj); else appendRows('Notes', [obj]);
  });
  return { content: content, updated: updated };
}

/* ====================== Chapter readiness (officers) ====================== */

/** Chapter-wide totals per event, with no member names: who's practicing, accuracy, and full-test scores by level. */
function adminReadiness() {
  const events = readEvents();
  const stats = readAll('Stats', 5);
  const sessions = readAll('Sessions', 11);
  const levels = readColumn('Sessions', 'level');
  sessions.forEach(function (r, i) { r.level = levelOf(levels[i]); });
  return events.map(function (e) {
    const st = stats.filter(function (r) { return r.eventId === e.id && Number(r.attempts) > 0; });
    const people = {};
    st.forEach(function (r) { people[r.email] = true; });
    const attempts = st.reduce(function (n, r) { return n + (Number(r.attempts) || 0); }, 0);
    const correct = st.reduce(function (n, r) { return n + (Number(r.correct) || 0); }, 0);
    const byLevel = {};
    Object.keys(LEVELS).forEach(function (l) {
      const full = sessions.filter(function (r) { return r.eventId === e.id && r.mode === 'full' && r.level === l; });
      byLevel[l] = full.length
        ? { tests: full.length, avg: Math.round(full.reduce(function (n, r) { return n + (Number(r.pct) || 0); }, 0) / full.length), best: Math.max.apply(null, full.map(function (r) { return Number(r.pct) || 0; })) }
        : { tests: 0, avg: null, best: null };
    });
    return { eventId: e.id, eventName: e.name, category: e.category, members: Object.keys(people).length, answered: attempts, accuracy: attempts ? Math.round((correct / attempts) * 100) : null, byLevel: byLevel };
  }).sort(function (a, b) { return b.members - a.members || b.answered - a.answered || a.eventName.localeCompare(b.eventName); });
}

/* ====================== Officer tools ====================== */

function adminOverview() {
  const events = readEvents();
  const names = {};
  readEvents(true).forEach(function (e) { names[e.id] = e.name; });
  const flags = readAll('Flags');
  // Narrow columns only; full rows just for reported questions.
  const narrow = questionIndex();
  const flaggedRows = narrow.filter(function (r) { return Number(r.flags) > 0 && r.status !== 'deleted'; }).map(function (r) { return r._row; });
  const flagged = readRows('Questions', flaggedRows).map(function (r) {
    const q = qFromRow(r);
    return {
      id: q.id, eventId: q.eventId, eventName: names[q.eventId] || q.eventId, topic: q.topic, stem: q.stem,
      choices: q.choices, answer: q.answer, explanation: q.explanation, flags: q.flags, status: q.status,
      reasons: flags.filter(function (f) { return f.questionId === q.id; }).map(function (f) { return String(f.reason); }),
    };
  });
  return {
    events: eventSummaries(events), flagged: flagged, target: num('BANK_TARGET', 24), usage: usageReport(), bank: bankProgress(narrow),
    build: buildOn(), checks: checksToday(), legacy: narrow.filter(function (r) { return r.status === 'legacy'; }).length,
    older: narrow.filter(function (r) { return r.status === 'active' && olderStyle(r); }).length,
    models: aiProviders().indexOf('groq') >= 0 ? groqModels().map(function (m) { return { model: m, strong: groqStrong(groqModels()).indexOf(m) >= 0, spent: spentToday().indexOf(m) >= 0 }; }) : [],
    providers: aiProviders().map(function (p, i) {
      return {
        name: p === 'groq' ? 'Groq' : p === 'xai' ? 'xAI Grok' : 'Gemini', main: i === 0,
        spent: p === 'gemini' ? geminiSpent() : p === 'groq' ? groqModels().every(function (m) { return spentToday().indexOf(m) >= 0; }) : false,
        studentText: p === 'gemini' ? studentTextToGemini() : true,
      };
    }),
    aiReady: !!aiProvider(), model: aiModelLabel(),
  };
}

function addEvents(names) {
  return withLock(function () {
    const all = readEvents(true);
    const taken = {}, ids = {};
    all.forEach(function (e) { taken[norm(e.name)] = e; ids[e.id] = true; });
    const rows = [];
    let revived = 0;
    names.map(function (n) { return String(n).trim(); }).filter(String).slice(0, 100).forEach(function (name) {
      const ex = taken[norm(name)];
      if (ex) {
        if (String(ex.active).toUpperCase() === 'FALSE') {
          writeRow('Events', ex._row, eventRow(ex, { active: true }));
          revived++;
        }
        return;
      }
      let id = slug(name), i = 2;
      while (ids[id]) id = slug(name) + '-' + i++;
      ids[id] = true;
      taken[norm(name)] = { id: id };
      rows.push({ id: id, name: name, category: '', topics: '[]', active: true, updated: nowIso(), guide: '', note: '' });
    });
    appendRows('Events', rows);
    return { added: rows.length + revived };
  });
}

function cleanTopics(topics) {
  const out = (Array.isArray(topics) ? topics : []).filter(function (t) { return t && String(t.name || '').trim(); }).slice(0, 30).map(function (t) {
    const o = { name: String(t.name).trim().slice(0, 120), weight: Math.max(0, Math.min(100, Math.round(Number(t.weight) || 0))), objectives: String(t.objectives || '').trim().slice(0, 5000) };
    if (Number(t.items) > 0) o.items = Math.round(Number(t.items));
    return o;
  });
  const seen = {};
  return out.filter(function (t) { const k = norm(t.name); if (seen[k]) return false; seen[k] = true; return true; });
}

function saveEvent(ev) {
  const name = String(ev.name || '').trim();
  if (!name) throw fail('bad_request', 'Events need a name.');
  return withLock(function () {
    const ex = readEvents(true).filter(function (e) { return e.id === ev.id; })[0];
    if (!ex) throw fail('not_found', 'That event no longer exists.');
    writeRow('Events', ex._row, eventRow(ex, {
      name: name, category: String(ev.category || '').trim(), topics: JSON.stringify(cleanTopics(ev.topics)),
      active: ev.active === false ? false : true, note: '',
    }));
    return { saved: true };
  });
}

function deleteEvent(id) {
  return withLock(function () {
    const ex = readEvents(true).filter(function (e) { return e.id === id; })[0];
    if (!ex) throw fail('not_found', 'That event no longer exists.');
    writeRow('Events', ex._row, eventRow(ex, { active: false }));
    return { deleted: true };
  });
}

function suggestTopics(name, guideText) {
  if (!name.trim()) throw fail('bad_request', 'Give the event a name first.');
  const text = guideText.trim().slice(0, 20000);
  const prompt = text
    ? [
        'Below is part of the official 2026–27 FBLA competitive event guidelines for "' + name + '".',
        'List the objective test’s topic areas exactly as the guidelines name them, with each one’s share of the test as a whole-number percent, and a short summary of its objectives (under 300 characters).',
        'If the guidelines give question counts instead of percents, convert them to percents. Percents must add up to 100.',
        'Guidelines:\n"""\n' + text + '\n"""',
      ].join('\n')
    : [
        'For the FBLA (Future Business Leaders of America) high school competitive event "' + name + '", list the topic areas its objective test usually covers.',
        'Give 5 to 10 topics, each with a whole-number percent of the test (adding up to 100) and a short summary of what it covers (under 300 characters).',
        'Use the topic names FBLA uses in its guidelines when you know them.',
      ].join('\n');
  const schema = {
    type: 'OBJECT',
    properties: {
      topics: {
        type: 'ARRAY',
        items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, weight: { type: 'INTEGER' }, objectives: { type: 'STRING' } }, required: ['name', 'weight', 'objectives'] },
      },
    },
    required: ['topics'],
  };
  const out = aiCall(prompt, schema, 0.2, { label: 'Reading guidelines', maxTokens: 3000 });
  const topics = cleanTopics(Array.isArray(out) ? out : out && out.topics);
  if (!topics.length) throw fail('ai', 'The AI didn’t find any topics. Paste more of the guidelines and try again.');
  // Make the weights add up to exactly 100.
  const sum = topics.reduce(function (a, t) { return a + t.weight; }, 0);
  if (sum > 0 && sum !== 100) {
    topics.forEach(function (t) { t.weight = Math.round((t.weight / sum) * 100); });
    topics[0].weight += 100 - topics.reduce(function (a, t) { return a + t.weight; }, 0);
  }
  return { topics: topics };
}

function adminGenerate(eventId, topic, count) {
  const ev = readEvents().filter(function (e) { return e.id === eventId; })[0];
  if (!ev) throw fail('not_found', 'That event isn’t available.');
  if (!ev.topics.some(function (t) { return t.name === topic; })) throw fail('not_found', 'Save the event’s topics first.');
  const bank = readQuestions(ev.id).filter(function (q) { return q.status === 'active'; });
  return { added: generateQuestions(ev, topic, count, neediestDifficulty(bank, topic, { easy: 1, medium: 1, hard: 1 })).length };
}

function setQuestionStatus(id, status) {
  if (['active', 'hidden', 'deleted'].indexOf(status) < 0) throw fail('bad_request', 'Unknown status.');
  return withLock(function () {
    const r = readRows('Questions', rowsWhere('Questions', 'id', id))[0];
    if (!r) throw fail('not_found', 'That question no longer exists.');
    r.status = status;
    if (status === 'active') r.flags = 0;
    writeRow('Questions', r._row, r);
    const ch = {};
    ch[r._row] = { status: status, flags: r.flags, eventId: String(r.eventId) };
    questionsChanged([String(r.eventId)], ch);
    return { saved: true };
  });
}

/* ====================== FBLA 2026–27 tests ====================== */

/*
 * Every 2026–27 high school event with an objective test: the 31 objective tests, the 12 role plays
 * (their test round), and the two presentation events that include a test. Guideline paths match the
 * chapter site's competitiveEvents.ts. To update for a new year, edit this list.
 */
const GUIDE_BASE = 'https://greektrack-fbla-public.s3.us-east-1.amazonaws.com/files/1/High%20School%20Competitive%20Events%20Resources/Individual%20Guidelines/';
const GUIDE_BASE_ALT = 'https://connect.fbla.org/headquarters/files/High%20School%20Competitive%20Events%20Resources/Individual%20Guidelines/';
const FBLA_TESTS = [
  ['Accounting', 'Objective tests', 'Objective%20Tests/Accounting.pdf'],
  ['Advanced Accounting', 'Objective tests', 'Objective%20Tests/Advanced-Accounting.pdf'],
  ['Advertising', 'Objective tests', 'Objective%20Tests/Advertising.pdf'],
  ['Agribusiness', 'Objective tests', 'Objective%20Tests/Agribusiness.pdf'],
  ['Business Communication', 'Objective tests', 'Objective%20Tests/Business-Communication.pdf'],
  ['Business Law', 'Objective tests', 'Objective%20Tests/Business-Law.pdf'],
  ['Computer Problem Solving', 'Objective tests', 'Objective%20Tests/Computer-Problem-Solving.pdf'],
  ['Cybersecurity', 'Objective tests', 'Objective%20Tests/Cybersecurity.pdf'],
  ['Data Science & AI', 'Objective tests', 'Objective%20Tests/Data-Science-and-AI.pdf'],
  ['Economics', 'Objective tests', 'Objective%20Tests/Economics.pdf'],
  ['Healthcare Administration', 'Objective tests', 'Objective%20Tests/Healthcare-Administration.pdf'],
  ['Human Resource Management', 'Objective tests', 'Objective%20Tests/Human-Resource-Management.pdf'],
  ['Insurance & Risk Management', 'Objective tests', 'Objective%20Tests/Insurance-and-Risk-Management.pdf'],
  ['Journalism', 'Objective tests', 'Objective%20Tests/Journalism.pdf'],
  ['Networking Infrastructures', 'Objective tests', 'Objective%20Tests/Networking-Infrastructures.pdf'],
  ['Organizational Leadership', 'Objective tests', 'Objective%20Tests/Organizational-Leadership.pdf'],
  ['Personal Finance', 'Objective tests', 'Objective%20Tests/Personal-Finance.pdf'],
  ['Project Management', 'Objective tests', 'Objective%20Tests/Project-Management.pdf'],
  ['Public Administration & Management', 'Objective tests', 'Objective%20Tests/Public-Administration-and-Management.pdf'],
  ['Real Estate', 'Objective tests', 'Objective%20Tests/Real-Estate.pdf'],
  ['Retail Management', 'Objective tests', 'Objective%20Tests/Retail-Management.pdf'],
  ['Securities & Investments', 'Objective tests', 'Objective%20Tests/Securities-and-Investments.pdf'],
  ['Introduction to Business Communication', '9th & 10th grade tests', 'Objective%20Tests/Introduction-to-Business-Communication.pdf'],
  ['Introduction to Business Concepts', '9th & 10th grade tests', 'Objective%20Tests/Introduction-to-Business-Concepts.pdf'],
  ['Introduction to Business Procedures', '9th & 10th grade tests', 'Objective%20Tests/Introduction-to-Business-Procedures.pdf'],
  ['Introduction to FBLA', '9th & 10th grade tests', 'Objective%20Tests/Introduction-to-FBLA.pdf'],
  ['Introduction to Information Technology', '9th & 10th grade tests', 'Objective%20Tests/Introduction-to-Information-Technology.pdf'],
  ['Introduction to Marketing Concepts', '9th & 10th grade tests', 'Objective%20Tests/Introduction-to-Marketing-Concepts.pdf'],
  ['Introduction to Parliamentary Procedure', '9th & 10th grade tests', 'Objective%20Tests/Introduction-to-Parliamentary-Procedure.pdf'],
  ['Introduction to Retail & Merchandising', '9th & 10th grade tests', 'Objective%20Tests/Introduction-to-Retail-and-Merchandising.pdf'],
  ['Introduction to Supply Chain Management', '9th & 10th grade tests', 'Objective%20Tests/Introduction-to-Supply-Chain-Management.pdf'],
  ['Banking & Financial Systems', 'Role play tests', 'Role%20Play%20Events/Banking-and-Financial-Systems.pdf'],
  ['Business Management', 'Role play tests', 'Role%20Play%20Events/Business-Management.pdf'],
  ['Customer Service', 'Role play tests', 'Role%20Play%20Events/Customer-Service.pdf'],
  ['Entrepreneurship', 'Role play tests', 'Role%20Play%20Events/Entrepreneurship.pdf'],
  ['Hospitality & Event Management', 'Role play tests', 'Role%20Play%20Events/Hospitality-and-Event-Management.pdf'],
  ['International Business', 'Role play tests', 'Role%20Play%20Events/International-Business.pdf'],
  ['Management Information Systems', 'Role play tests', 'Role%20Play%20Events/Management-Information-Systems.pdf'],
  ['Marketing', 'Role play tests', 'Role%20Play%20Events/Marketing.pdf'],
  ['Network Design', 'Role play tests', 'Role%20Play%20Events/Network-Design.pdf'],
  ['Parliamentary Procedure', 'Role play tests', 'Role%20Play%20Events/Parliamentary-Procedure.pdf'],
  ['Sports & Entertainment Management', 'Role play tests', 'Role%20Play%20Events/Sports-and-Entertainment-Management.pdf'],
  ['Technology Support & Services', 'Role play tests', 'Role%20Play%20Events/Technology-Support-and-Services.pdf'],
  ['Business Ethics', 'Presentation events with a test', 'Presentation%20Events/Business-Ethics.pdf'],
  ['Future Business Leader', 'Presentation events with a test', 'Presentation%20Events/Future-Business-Leader.pdf'],
];

/** Adds any FBLA test that isn't in the Events tab yet, and fills in missing guideline links. */
function seedFblaTests() {
  return withLock(function () {
    const all = readEvents(true);
    const byName = {}, ids = {};
    all.forEach(function (e) { byName[norm(e.name)] = e; ids[e.id] = true; });
    const rows = [];
    let linked = 0;
    FBLA_TESTS.forEach(function (t) {
      const guide = GUIDE_BASE + t[2];
      const ex = byName[norm(t[0])];
      if (ex) {
        if (!ex.guide || !ex.category) {
          writeRow('Events', ex._row, eventRow(ex, { guide: ex.guide || guide, category: ex.category || t[1] }));
          linked++;
        }
        return;
      }
      let id = slug(t[0]), i = 2;
      while (ids[id]) id = slug(t[0]) + '-' + i++;
      ids[id] = true;
      rows.push({ id: id, name: t[0], category: t[1], topics: '[]', active: true, updated: nowIso(), guide: guide, note: '' });
    });
    appendRows('Events', rows);
    return { added: rows.length, linked: linked };
  });
}

function fetchGuidePdf(guide) {
  const urls = [guide];
  if (guide.indexOf(GUIDE_BASE) === 0) urls.push(GUIDE_BASE_ALT + guide.slice(GUIDE_BASE.length));
  for (let i = 0; i < urls.length; i++) {
    try {
      const res = UrlFetchApp.fetch(urls[i], { muteHttpExceptions: true, followRedirects: true });
      if (res.getResponseCode() !== 200) continue;
      const blob = res.getBlob();
      const head = Utilities.newBlob(blob.getBytes().slice(0, 5)).getDataAsString();
      if (head === '%PDF-') return blob;
    } catch (_) { /* try the next address */ }
  }
  throw fail('guide', 'Couldn’t download the official guidelines for this event.');
}

/** Has the AI read an event's official guidelines PDF and saves its knowledge areas and test-item counts as topics. */
function loadGuideTopics(ev) {
  const read = readGuideAreas(ev);
  const raw = read.raw, expected = read.expected;
  if (!raw.length) {
    saveNote(ev, 'Couldn’t find test topics in the guidelines. Add them by hand.');
    throw fail('guide', 'No test topics were found in the guidelines for ' + ev.name + '.');
  }
  return saveGuideTopics(ev, raw, expected);
}
/** Reads the knowledge areas, item counts and full objectives from a test's official guidelines. */
function readGuideAreas(ev) {
  if (!ev.guide) throw fail('guide', 'This event has no guidelines link.');
  let blob;
  try { blob = fetchGuidePdf(ev.guide); }
  catch (err) { saveNote(ev, 'Couldn’t download the guidelines. Check the link, then try again.'); throw err; }

  // 1. Turn the PDF into text with Google Drive, then read the knowledge areas straight from it (no AI needed).
  let text = '';
  try { text = pdfToText(blob, ev.name); }
  catch (err) { if (err.appCode !== 'no_drive') throw err; }

  let raw = [], expected = 100;
  if (text) {
    const parsed = parseKnowledgeAreas(text);
    raw = parsed.topics;
    expected = parsed.questions || 100;
  }

  // 2. If that didn't work, ask the AI: with the text, or (Gemini only) with the PDF itself.
  if (raw.length < 2) {
    const prompt = [
      (text ? 'Below is the text of' : 'This PDF is') + ' the official FBLA (Future Business Leaders of America) 2026–27 competitive event guidelines for "' + ev.name + '".',
      'Find the objective test’s study guide (the section titled "Study Guide: Knowledge Areas and Objectives").',
      'Return every knowledge area exactly as the guidelines name it, the number of test items shown next to it in parentheses, and in "summary" every one of its objectives, word for word, separated by "; ". Don’t shorten or merge them: questions are written to cover each one.',
      'Also return the total number of test questions from "Event Elements". If the event has no objective test, return an empty topics list.',
    ].join('\n');
    const schema = {
      type: 'OBJECT',
      properties: {
        topics: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, items: { type: 'INTEGER' }, summary: { type: 'STRING' } }, required: ['name', 'items', 'summary'] } },
        questions: { type: 'INTEGER' },
      },
      required: ['topics', 'questions'],
    };
    let out;
    if (text) { const at2 = text.search(/Knowledge Areas and Objectives/i); out = aiCall(prompt + '\n\nGuidelines:\n"""\n' + text.slice(Math.max(0, at2), Math.max(0, at2) + 16000) + '\n"""', schema, 0, { heavy: true, label: 'Reading guidelines', maxTokens: 5000 }); }
    else if (prop('GEMINI_API_KEY', '')) out = gemini([{ inline_data: { mime_type: 'application/pdf', data: Utilities.base64Encode(blob.getBytes()) } }, { text: prompt }], schema, 0);
    else throw fail('setup', 'Turn on the Drive API service in Apps Script (Services + → Drive API → Add) so FBLA Prep can read the guidelines.');
    raw = (out && Array.isArray(out.topics) ? out.topics : []).filter(function (t) { return t && String(t.name || '').trim(); })
      .map(function (t) { return { name: String(t.name).trim(), items: Math.max(0, Math.round(Number(t.items) || 0)), summary: String(t.summary || '') }; });
    expected = Number(out && out.questions) || 100;
  }
  return { raw: raw, expected: expected };
}
function saveGuideTopics(ev, raw, expected) {
  const total = raw.reduce(function (n, t) { return n + t.items; }, 0);
  const topics = cleanTopics(raw.map(function (t) {
    return { name: t.name, items: t.items, weight: total ? (t.items / total) * 100 : 100 / raw.length, objectives: t.summary };
  }));
  const sum = topics.reduce(function (n, t) { return n + t.weight; }, 0);
  if (topics.length) topics[0].weight += 100 - sum;

  const note = total === expected ? 'Loaded from the 2026–27 guidelines.' : 'Check these: the test items add up to ' + total + ', but the guidelines say ' + expected + ' questions.';
  withLock(function () {
    const fresh = readEvents(true).filter(function (e) { return e.id === ev.id; })[0] || ev;
    writeRow('Events', fresh._row, eventRow(fresh, { topics: JSON.stringify(topics), note: note }));
  });
  return { topics: topics, note: note };
}

/** Converts a PDF to text by making a temporary Google Doc with the Drive API service, then deleting it. */
function pdfToText(blob, name) {
  if (typeof Drive === 'undefined' || !Drive.Files) throw fail('no_drive', 'Drive API service is off.');
  let id = '';
  try {
    blob.setName('FBLA Prep temp - ' + name + '.pdf');
    if (Drive.Files.create) id = Drive.Files.create({ name: 'FBLA Prep temp - ' + name, mimeType: 'application/vnd.google-apps.document' }, blob).id;
    else id = Drive.Files.insert({ title: 'FBLA Prep temp - ' + name, mimeType: 'application/vnd.google-apps.document' }, blob, { convert: true }).id;
    return DocumentApp.openById(id).getBody().getText();
  } finally {
    if (id) { try { DriveApp.getFileById(id).setTrashed(true); } catch (_) { /* leave it */ } }
  }
}

/**
 * Reads "Knowledge Area Name (30 test items)" lines from the guidelines text, with the objective lines under each.
 * Returns { topics: [{name, items, summary}], questions } or empty topics if the format isn't found.
 */
function parseKnowledgeAreas(text) {
  const all = String(text).replace(/\r/g, '');
  const startAt = Math.max(all.search(/Knowledge Areas and Objectives/i), 0);
  const lines = all.slice(startAt).split('\n').map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(String);
  const re = /^(.*?)\s*\(\s*(\d{1,3})\s*(?:test\s*)?(?:items?|questions?)\s*\)\s*$/i;
  const topics = [];
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (m) {
      let name = m[1].replace(/^[\d.\-•▪●\s]+/, '').trim();
      if (!name && i > 0) name = lines[i - 1];
      if (name.length >= 3 && name.length <= 120) {
        current = { name: name, items: Number(m[2]), obj: [] };
        topics.push(current);
        continue;
      }
    }
    if (current && current.obj.join(' ').length < 4800 && !/^page \d+|competitive events guidelines|^©/i.test(lines[i])) {
      current.obj.push(lines[i].replace(/^[\d.\-•▪●o\s]+(?=\S)/, ''));
    }
  }
  const total = topics.reduce(function (n, t) { return n + t.items; }, 0);
  if (topics.length < 2 || total < 20 || total > 200) return { topics: [], questions: 0 };
  const qm = all.match(/(\d{2,3})[\s-]*(?:multiple[\s-]*choice|question)/i);
  return {
    topics: topics.map(function (t) { return { name: t.name, items: t.items, summary: t.obj.join('; ').slice(0, 5000) }; }),
    questions: qm ? Number(qm[1]) : total,
  };
}

function saveNote(ev, note) {
  try {
    withLock(function () {
      const fresh = readEvents(true).filter(function (e) { return e.id === ev.id; })[0];
      if (fresh) writeRow('Events', fresh._row, eventRow(fresh, { note: note }));
    });
  } catch (_) { /* a missing note isn't worth failing over */ }
}

/** Admin: add every FBLA test, then read guidelines for the ones without topics, about 45 seconds per call. */
function adminLoadFbla(skip) {
  const seeded = seedFblaTests();
  CacheService.getScriptCache().put('admin_loading', '1', 180); // the timer waits while an officer is loading
  const started = Date.now();
  const loaded = [], failed = [];
  let busy = false, daily = false, message = '';
  const skipSet = {};
  skip.forEach(function (id) { skipSet[id] = true; });
  const todo = readEvents().filter(function (e) { return e.guide && !e.topics.length && !skipSet[e.id]; });
  for (let i = 0; i < todo.length && Date.now() - started < 40000; i++) {
    try { loadGuideTopics(todo[i]); loaded.push(todo[i].name); }
    catch (err) {
      // Busy or rate-limited: stop this round without marking the event as failed, so it's tried again.
      if (err.appCode === 'ai_busy') { busy = true; message = err.message; break; }
      if (err.appCode === 'ai_limit') { daily = true; message = err.message; break; }
      failed.push({ id: todo[i].id, name: todo[i].name, error: err.appCode ? err.message : 'Something went wrong.' });
    }
  }
  const remaining = readEvents().filter(function (e) {
    return e.guide && !e.topics.length && !skipSet[e.id] && !failed.some(function (f) { return f.id === e.id; });
  }).length;
  return { added: seeded.added, loaded: loaded, failed: failed, remaining: remaining, busy: busy, daily: daily, message: message };
}

function adminReloadTopics(eventId) {
  const ev = readEvents(true).filter(function (e) { return e.id === eventId; })[0];
  if (!ev) throw fail('not_found', 'That event no longer exists.');
  const r = loadGuideTopics(ev);
  return { topics: r.topics, note: r.note };
}

/* ====================== Presentation judge ====================== */

/* Every 2026–27 presentation event, plus the two chapter events that are presented to judges. */
const PRESENT_EVENTS = [
  ['Broadcast Journalism', 'Presentation events', 'Presentation%20Events/Broadcast-Journalism.pdf'],
  ['Business Ethics', 'Presentation events', 'Presentation%20Events/Business-Ethics.pdf'],
  ['Business Plan', 'Presentation events', 'Presentation%20Events/Business-Plan.pdf'],
  ['Career Portfolio', 'Presentation events', 'Presentation%20Events/Career-Portfolio.pdf'],
  ['Coding & Programming', 'Presentation events', 'Presentation%20Events/Coding-and-Programming.pdf'],
  ['Computer Game & Simulation Programming', 'Presentation events', 'Presentation%20Events/Computer-Game-Simulation-Programming.pdf'],
  ['Data Analysis', 'Presentation events', 'Presentation%20Events/Data-Analysis.pdf'],
  ['Digital Animation', 'Presentation events', 'Presentation%20Events/Digital-Animation.pdf'],
  ['Digital Video Production', 'Presentation events', 'Presentation%20Events/Digital-Video-Production.pdf'],
  ['Event Planning', 'Presentation events', 'Presentation%20Events/Event-Planning.pdf'],
  ['Financial Planning', 'Presentation events', 'Presentation%20Events/Financial-Planning.pdf'],
  ['Financial Statement Analysis', 'Presentation events', 'Presentation%20Events/Financial-Statement-Analysis.pdf'],
  ['Future Business Educator', 'Presentation events', 'Presentation%20Events/Future-Business-Educator.pdf'],
  ['Future Business Leader', 'Presentation events', 'Presentation%20Events/Future-Business-Leader.pdf'],
  ['Graphic Design', 'Presentation events', 'Presentation%20Events/Graphic-Design.pdf'],
  ['Impromptu Speaking', 'Speaking and interview events', 'Presentation%20Events/Impromptu-Speaking.pdf'],
  ['Job Interview', 'Speaking and interview events', 'Presentation%20Events/Job-Interview.pdf'],
  ['Mobile Application Development', 'Presentation events', 'Presentation%20Events/Mobile-Application-Development.pdf'],
  ['Public Service Announcement', 'Presentation events', 'Presentation%20Events/Public-Service-Announcement.pdf'],
  ['Public Speaking', 'Speaking and interview events', 'Presentation%20Events/Public-Speaking.pdf'],
  ['Sales Presentation', 'Presentation events', 'Presentation%20Events/Sales-Presentation.pdf'],
  ['Social Media Strategies', 'Presentation events', 'Presentation%20Events/Social-Media-Strategies.pdf'],
  ['Supply Chain Management', 'Presentation events', 'Presentation%20Events/Supply-Chain-Management.pdf'],
  ['Visual Design', 'Presentation events', 'Presentation%20Events/Visual-Design.pdf'],
  ['Website Coding & Development', 'Presentation events', 'Presentation%20Events/Website-Coding-and-Development.pdf'],
  ['Website Design', 'Presentation events', 'Presentation%20Events/Website-Design.pdf'],
  ['Introduction to Business Presentation', '9th & 10th grade presentations', 'Presentation%20Events/Introduction-to-Business-Presentation.pdf'],
  ['Introduction to Programming', '9th & 10th grade presentations', 'Presentation%20Events/Introduction-to-Programming.pdf'],
  ['Introduction to Public Speaking', '9th & 10th grade presentations', 'Presentation%20Events/Introduction-to-Public-Speaking.pdf'],
  ['Introduction to Social Media Strategy', '9th & 10th grade presentations', 'Presentation%20Events/Introduction-to-Social-Media-Strategy.pdf'],
  ['Community Service Project', 'Chapter events', 'Chapter%20Events/Community-Service-Project.pdf'],
  ['Local Chapter Annual Business Report', 'Chapter events', 'Chapter%20Events/Local-Chapter-Annual-Business-Report.pdf'],
];

/* The 12 role play events. Their test round is under Tests; this is the performance round. */
const ROLEPLAY_EVENTS = [
  ['Banking & Financial Systems', 'Role%20Play%20Events/Banking-and-Financial-Systems.pdf'],
  ['Business Management', 'Role%20Play%20Events/Business-Management.pdf'],
  ['Customer Service', 'Role%20Play%20Events/Customer-Service.pdf'],
  ['Entrepreneurship', 'Role%20Play%20Events/Entrepreneurship.pdf'],
  ['Hospitality & Event Management', 'Role%20Play%20Events/Hospitality-and-Event-Management.pdf'],
  ['International Business', 'Role%20Play%20Events/International-Business.pdf'],
  ['Management Information Systems', 'Role%20Play%20Events/Management-Information-Systems.pdf'],
  ['Marketing', 'Role%20Play%20Events/Marketing.pdf'],
  ['Network Design', 'Role%20Play%20Events/Network-Design.pdf'],
  ['Parliamentary Procedure', 'Role%20Play%20Events/Parliamentary-Procedure.pdf'],
  ['Sports & Entertainment Management', 'Role%20Play%20Events/Sports-and-Entertainment-Management.pdf'],
  ['Technology Support & Services', 'Role%20Play%20Events/Technology-Support-and-Services.pdf'],
];

/* Tryout categories from fall 2026 are retired: hidden everywhere, and setup switches them off. */
function judgingVisible(j) { return j.id.indexOf('tryout-') !== 0; }

function readJudging() {
  return readAll('Judging').filter(function (r) { return r.id && String(r.active).toUpperCase() !== 'FALSE'; }).map(function (r) {
    return {
      id: String(r.id), name: String(r.name), category: String(r.category || ''), guide: String(r.guide || ''),
      criteria: jsonArr(r.rubric).filter(function (c) { return c && c.name; }).map(function (c) { return { name: String(c.name), points: Number(c.points) || 0, description: String(c.description || '') }; }),
      presentMin: Number(r.presentMin) || 0, qaMin: Number(r.qaMin) || 0, prepMin: Number(r.prepMin) || 0,
      format: String(r.format || ''), note: String(r.note || ''), _row: r._row,
      kind: String(r.kind || '') === 'roleplay' ? 'roleplay' : 'presentation',
      indicators: jsonArr(r.indicators).map(String).filter(String),
    };
  });
}
function judgingRow(j, changes) {
  const o = { id: j.id, name: j.name, category: j.category, guide: j.guide, rubric: JSON.stringify(j.criteria || []), presentMin: j.presentMin || '', qaMin: j.qaMin || 0, prepMin: j.prepMin || 0, format: j.format || '', note: j.note || '', updated: nowIso(), active: true, kind: j.kind || 'presentation', indicators: JSON.stringify(j.indicators || []) };
  Object.keys(changes || {}).forEach(function (k) { o[k] = changes[k]; });
  return o;
}

function seedJudging() {
  return withLock(function () {
    const have = {};
    readAll('Judging').forEach(function (r) { have[norm(r.name)] = true; });
    const rows = [].concat(PRESENT_EVENTS.filter(function (p) { return !have[norm(p[0])]; }).map(function (p) {
      return { id: slug(p[0]), name: p[0], category: p[1], guide: GUIDE_BASE + p[2], rubric: '[]', presentMin: '', qaMin: 0, prepMin: 0, format: '', note: '', updated: nowIso(), active: true, kind: 'presentation', indicators: '[]' };
    }));
    // Role plays share names with nothing in PRESENT_EVENTS, but give their ids a suffix to keep them apart from tests.
    const haveRp = {};
    readAll('Judging').forEach(function (r) { if (String(r.kind) === 'roleplay') haveRp[norm(r.name)] = true; });
    ROLEPLAY_EVENTS.filter(function (p) { return !haveRp[norm(p[0])]; }).forEach(function (p) {
      rows.push({ id: slug(p[0]) + '-roleplay', name: p[0], category: 'Role plays', guide: GUIDE_BASE + p[1], rubric: '[]', presentMin: 7, qaMin: 0, prepMin: 20, format: '', note: '', updated: nowIso(), active: true, kind: 'roleplay', indicators: '[]' });
    });
    appendRows('Judging', rows);
    return { added: rows.length };
  });
}

/** Reads an event's guidelines and saves its presentation rating sheet, time limits, and format. */
function loadRubric(j) {
  let blob;
  try { blob = fetchGuidePdf(j.guide); }
  catch (err) { saveJudgingNote(j, 'Couldn’t download the guidelines. Check the link, then try again.'); throw err; }
  let text = '';
  try { text = pdfToText(blob, j.name); }
  catch (err) { if (err.appCode === 'no_drive') throw fail('setup', 'Turn on the Drive API service in Apps Script (Services + → Drive API → Add).'); throw err; }
  // Send the start (event format and times) plus the rating sheet. First try the best-looking rating sheet;
  // if the AI can't read one from it, try the end of the document, where FBLA puts its rating sheets.
  const head = text.slice(0, 2500);
  const tries = [];
  const sheetAt = findRatingSheet(text, j.kind);
  if (sheetAt >= 0) tries.push(head + '\n...\n' + text.slice(Math.max(0, sheetAt - 200), sheetAt + 7000));
  tries.push(text.length > 9500 ? head + '\n...\n' + text.slice(-7000) : text);
  let lastErr = null;
  for (let t = 0; t < tries.length; t++) {
    if (t > 0 && tries[t] === tries[t - 1]) continue;
    try { return saveRubric(j, readRubric(j, tries[t])); }
    catch (err) { if (err.appCode !== 'guide') throw err; lastErr = err; }
  }
  saveJudgingNote(j, 'Couldn’t find a rating sheet in the guidelines.');
  throw lastErr || fail('guide', 'No rating sheet was found in the guidelines for ' + j.name + '.');
}

/**
 * Where the live rating sheet starts. Every "Rating Sheet" mention is scored by the scoring words that follow it
 * (Expectations, Not Demonstrated, Points), plus a bonus for the right kind of sheet and a penalty for a
 * written-report sheet. Returns -1 when no mention looks like a real sheet.
 */
function findRatingSheet(text, kind) {
  const re = /rating\s*sheet/gi;
  let m, best = -1, bestScore = 0;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    const after = text.slice(m.index, m.index + 4000);
    let score = (after.match(/expectations|not demonstrated|points earned|total points|points possible/gi) || []).length;
    if (score === 0) continue;
    if (kind === 'roleplay' ? /role\s*play|performance/i.test(before) : /presentation|performance|interview|speech|production/i.test(before)) score += 6;
    if (/report|prejudged|written|submission/i.test(before)) score -= 8;
    if (score >= bestScore) { best = m.index; bestScore = score; } // ties go to the later one
  }
  return best;
}

function readRubric(j, part) {
  const roleplay = j.kind === 'roleplay';
  const prompt = roleplay ? [
    'Below is text from the official FBLA (Future Business Leaders of America) 2026–27 competitive event guidelines for the role play event "' + j.name + '".',
    'In the role play, competitors get a scenario, prepare, then perform it for judges who play a role and may ask questions. Return:',
    '- presentMinutes: how long the role play performance may run, in minutes.',
    '- prepMinutes: preparation time after receiving the scenario, in minutes.',
    '- qaMinutes: 0.',
    '- format: one sentence describing what competitors do in the role play and who the judges play.',
    '- indicators: the event’s performance indicators (or competencies) that role play scenarios test, as written, up to 20.',
    '- criteria: each line of the role play rating sheet, named as written, with its maximum points and a one-sentence description in your own words of what earns full points. Leave out penalty lines.',
    '\nGuidelines:\n"""\n' + part + '\n"""',
  ].join('\n') : [
    'Below is text from the official FBLA (Future Business Leaders of America) 2026–27 competitive event guidelines for "' + j.name + '".',
    'Find the part of the event that competitors perform live for judges (a presentation, speech, or interview) and its rating sheet. Return:',
    '- presentMinutes: the longest the presentation, speech, or interview may run, in minutes.',
    '- qaMinutes: minutes of judge questions after it (0 if there are none or they are included in presentMinutes).',
    '- prepMinutes: preparation time given at the event right before presenting (0 if none).',
    '- format: one sentence describing what competitors present and to whom.',
    '- indicators: an empty list.',
    '- criteria: each line of the live presentation’s rating sheet, named as written, with its maximum points and a one-sentence description in your own words of what earns full points. Leave out penalty lines and lines that score a written report or prejudged submission.',
    '\nGuidelines:\n"""\n' + part + '\n"""',
  ].join('\n');
  const schema = {
    type: 'OBJECT',
    properties: {
      presentMinutes: { type: 'NUMBER' }, qaMinutes: { type: 'NUMBER' }, prepMinutes: { type: 'NUMBER' }, format: { type: 'STRING' },
      indicators: { type: 'ARRAY', items: { type: 'STRING' } },
      criteria: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, points: { type: 'INTEGER' }, description: { type: 'STRING' } }, required: ['name', 'points', 'description'] } },
    },
    required: ['presentMinutes', 'qaMinutes', 'prepMinutes', 'format', 'indicators', 'criteria'],
  };
  const out = aiCall(prompt, schema, 0, { heavy: true, label: 'Reading guidelines', maxTokens: 3500 });
  const roleplayOut = roleplay;
  const seen = {};
  const criteria = (out && Array.isArray(out.criteria) ? out.criteria : []).map(function (c) {
    return { name: String(c.name || '').trim().slice(0, 140), points: Math.max(0, Math.min(100, Math.round(Number(c.points) || 0))), description: String(c.description || '').trim().slice(0, 400) };
  }).filter(function (c) { const k = norm(c.name); if (!c.name || !c.points || seen[k]) return false; seen[k] = true; return true; }).slice(0, 30);
  if (criteria.length < 2) throw fail('guide', 'No rating sheet was found in the guidelines for ' + j.name + '.');
  return { out: out, criteria: criteria, roleplay: roleplayOut };
}

function saveRubric(j, r) {
  const out = r.out, criteria = r.criteria, roleplay = r.roleplay;
  const clamp = function (v, lo, hi, d) { const n = Number(v); return isFinite(n) && n >= lo && n <= hi ? Math.round(n * 2) / 2 : d; };
  const total = criteria.reduce(function (n, c) { return n + c.points; }, 0);
  const indicators = (Array.isArray(out.indicators) ? out.indicators : []).map(function (x) { return String(x).trim().slice(0, 200); }).filter(String).slice(0, 20);
  const fresh = {
    criteria: criteria, presentMin: clamp(out.presentMinutes, 1, 30, 7), qaMin: roleplay ? 0 : clamp(out.qaMinutes, 0, 15, 0), prepMin: clamp(out.prepMinutes, 0, 60, roleplay ? 20 : 0),
    format: String(out.format || '').slice(0, 300), indicators: indicators,
    note: 'Loaded from the 2026–27 guidelines. The rating sheet is worth ' + total + ' points.',
  };
  withLock(function () {
    const row = readJudging().filter(function (x) { return x.id === j.id; })[0] || j;
    writeRow('Judging', row._row, judgingRow(row, { rubric: JSON.stringify(fresh.criteria), presentMin: fresh.presentMin, qaMin: fresh.qaMin, prepMin: fresh.prepMin, format: fresh.format, note: fresh.note, indicators: JSON.stringify(indicators) }));
  });
  return Object.assign({}, j, fresh);
}
function saveJudgingNote(j, note) {
  try { withLock(function () { const row = readJudging().filter(function (x) { return x.id === j.id; })[0]; if (row) writeRow('Judging', row._row, judgingRow(row, { note: note })); }); } catch (_) { /* fine */ }
}

function attemptsFor(email) {
  return readAll('Presentations', 14).filter(function (r) { return r.email === email; });
}
function judgeSummary(j, mine) {
  const rows = mine.filter(function (r) { return r.eventId === j.id; }).sort(function (a, b) { return String(b.submitted).localeCompare(String(a.submitted)); });
  return {
    id: j.id, name: j.name, category: j.category, guide: j.guide, ready: j.criteria.length > 0, kind: j.kind,
    presentMin: j.presentMin, qaMin: j.qaMin, prepMin: j.prepMin, format: j.format, note: j.note,
    attempts: rows.length, best: rows.length ? Math.max.apply(null, rows.map(function (r) { return Number(r.pct) || 0; })) : null,
    last: rows.length ? Number(rows[0].pct) || 0 : null,
  };
}

function presentEvents(user) {
  const mine = attemptsFor(user.email);
  return readJudging().filter(judgingVisible).map(function (j) { return judgeSummary(j, mine); });
}

function presentEvent(user, eventId) {
  let j = readJudging().filter(function (x) { return x.id === eventId; })[0];
  if (!j) throw fail('not_found', 'That event isn’t available.');
  if (!judgingVisible(j)) throw fail('not_found', 'That event isn’t available.');
  if (!j.criteria.length && j.guide && aiProvider()) {
    try { j = loadRubric(j); } catch (err) { if (err.appCode === 'setup') throw err; /* show the event anyway */ }
  }
  const mine = attemptsFor(user.email);
  const history = mine.filter(function (r) { return r.eventId === j.id; })
    .sort(function (a, b) { return String(b.submitted).localeCompare(String(a.submitted)); }).slice(0, 20)
    .map(function (r) { return { id: String(r.id), title: String(r.title || ''), submitted: String(r.submitted), pct: Number(r.pct) || 0, score: Number(r.score) || 0, max: Number(r.max) || 0, seconds: Number(r.seconds) || 0 }; });
  return Object.assign(judgeSummary(j, mine), { criteria: j.criteria, indicators: j.indicators, history: history });
}

/** A fresh speaking topic (Impromptu), job posting (Job Interview), or other prompt for events that hand one out. */
function practicePrompt(eventId) {
  const j = readJudging().filter(function (x) { return x.id === eventId; })[0];
  if (!j) throw fail('not_found', 'That event isn’t available.');
  // Keep a pool of prompts per event; once it has 20, hand out saved ones instead of writing new ones.
  const pool = readAll('Pool').filter(function (r) { return r.eventId === eventId && r.type === 'prompt'; });
  if (pool.length >= num('PROMPT_POOL', 20)) return { prompt: String((safeJson(shuffled(pool)[0].json) || {}).prompt || '') };
  const made = writePrompt(j);
  if (made.prompt) { try { withLock(function () { appendRows('Pool', [{ id: 'pr' + Utilities.getUuid().replace(/-/g, '').slice(0, 10), eventId: eventId, type: 'prompt', json: JSON.stringify(made), created: nowIso(), uses: 1 }]); }); } catch (_) { /* fine */ } }
  return made;
}
function writePrompt(j) {
  const kind = /interview/i.test(j.name) ? 'a short, realistic entry-level job posting a high school student could apply for (title, company, 3 to 4 duties, and 3 qualifications)'
    : /impromptu/i.test(j.name) ? 'one impromptu speaking topic on business, leadership, or current workplace issues, phrased the way FBLA phrases impromptu topics'
    : 'one realistic scenario or topic for this event that a competitor could present on';
  const out = aiCall('Write ' + kind + ' for practicing the FBLA event "' + j.name + '". ' + (j.format ? 'Event format: ' + j.format + ' ' : '') + 'Keep it under 120 words and keep it appropriate for high school students. Return JSON: {"prompt": "..."}',
    { type: 'OBJECT', properties: { prompt: { type: 'STRING' } }, required: ['prompt'] }, 0.9, { label: 'Practice prompts', maxTokens: 800 });
  return { prompt: String((out && out.prompt) || '').slice(0, 1200) };
}

/** Turns uploaded slides (a PDF, base64) into text for the judge. Nothing is kept. */
function slidesText(pdf) {
  if (!pdf) throw fail('bad_request', 'No slides were sent.');
  const bytes = Utilities.base64Decode(pdf);
  if (bytes.length > 20 * 1024 * 1024) throw fail('too_big', 'That PDF is over 20 MB. Export a smaller copy and try again.');
  const blob = Utilities.newBlob(bytes, 'application/pdf', 'slides.pdf');
  let text = '';
  try { text = pdfToText(blob, 'slides'); }
  catch (err) { if (err.appCode === 'no_drive') throw fail('setup', 'Reading slides needs the Drive API service turned on in Apps Script.'); throw err; }
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  return { text: text.slice(0, 15000), words: text ? text.split(/\s+/).length : 0 };
}

/** Speech to text with Groq's Whisper model. The audio is only passed through, never saved. */
function transcribe(audio, mime) {
  const key = prop('GROQ_API_KEY', '');
  if (!key) throw fail('setup', 'Voice practice needs GROQ_API_KEY in Script properties. Members can type their script instead for now.');
  if (!audio) throw fail('bad_request', 'No recording was sent.');
  const bytes = Utilities.base64Decode(audio);
  if (bytes.length < 2000) throw fail('too_short', 'The recording was empty. Check that your microphone is on and try again.');
  if (bytes.length > 24 * 1024 * 1024) throw fail('too_big', 'That recording is too long to transcribe.');
  const type = String(mime).split(';')[0] || 'audio/webm';
  const ext = /mp4|m4a|aac/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : /wav/.test(type) ? 'wav' : /mpeg|mp3/.test(type) ? 'mp3' : 'webm';
  const blob = Utilities.newBlob(bytes, type, 'presentation.' + ext);
  let res;
  for (let attempt = 0; attempt < 3; attempt++) {
    res = UrlFetchApp.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'post', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + key },
      payload: {
        file: blob, model: prop('GROQ_WHISPER_MODEL', 'whisper-large-v3-turbo'), response_format: 'verbose_json', language: 'en', temperature: '0',
        // A prompt with filler words nudges Whisper to keep them, so they can be counted.
        prompt: 'Um, so, uh, I think, like, you know, our plan is, um, pretty simple.',
      },
    });
    const code = res.getResponseCode();
    if (code === 200) break;
    const text = res.getContentText();
    if (code === 401 || code === 403) throw fail('ai', 'The Groq API key was rejected. Check GROQ_API_KEY.');
    if (code === 413) throw fail('too_big', 'That recording is too long to transcribe.');
    if (code === 429) {
      if (/per day|\(ASD\)|daily/i.test(text)) throw fail('ai_limit', 'Today’s free speech-to-text limit is used up. Type your script instead, or try again tomorrow.');
      if (attempt < 2) { Utilities.sleep(retryAfterMs(res, text)); continue; }
      throw fail('ai_busy', 'Speech-to-text is busy. Wait a minute and try again.');
    }
    if (code >= 500 && attempt < 2) { Utilities.sleep(4000 * (attempt + 1)); continue; }
    console.error('Whisper error ' + code + ': ' + text.slice(0, 500));
    throw fail('ai', 'Speech-to-text returned an error (' + code + '). Try again.');
  }
  if (res.getResponseCode() !== 200) throw fail('ai_busy', 'Speech-to-text is busy. Try again in a minute.');
  const j = JSON.parse(res.getContentText());
  recordUsage('Speech to text (seconds)', 0, Number(j.duration) || 0);
  const text = String(j.text || '').trim();
  const segs = Array.isArray(j.segments) ? j.segments : [];
  const duration = Number(j.duration) || (segs.length ? Number(segs[segs.length - 1].end) || 0 : 0);
  let pauses = 0;
  for (let i = 1; i < segs.length; i++) if (Number(segs[i].start) - Number(segs[i - 1].end) >= 3) pauses++;
  return Object.assign({ text: text, duration: Math.round(duration), pauses: pauses }, speechStats(text, duration));
}
function speechStats(text, seconds) {
  const words = text ? text.split(/\s+/).filter(String).length : 0;
  const fillers = (text.match(/\b(u+m+|u+h+|e+r+m+|hmm+|you know)\b/gi) || []).length;
  return { words: words, wpm: seconds > 5 ? Math.round(words / (seconds / 60)) : 0, fillers: fillers };
}

/** Questions a judge would ask about this specific presentation. */
function judgeQuestions(eventId, title, transcript, slides, promptText) {
  const j = readJudging().filter(function (x) { return x.id === eventId; })[0];
  if (!j) throw fail('not_found', 'That event isn’t available.');
  const interview = /interview/i.test(j.name);
  const n = interview ? 5 : Math.max(2, Math.min(4, Math.round(j.qaMin) || 3));
  const prompt = [
    'You are an experienced FBLA judge for the 2026–27 event "' + j.name + '". ' + (j.format ? 'Format: ' + j.format : ''),
    interview ? 'Ask ' + n + ' job interview questions, in order, that a real interviewer would ask this candidate for this job. Build on what they said.' : 'Write ' + n + ' questions you would ask in the judges’ Q&A after this presentation.',
    'Each question must be specific to what this competitor actually said or showed: probe weak spots, unsupported claims, numbers, and how they would handle a challenge. One sentence each, under 30 words, professional and friendly.',
    title ? 'Presentation title or topic: ' + title : '',
    promptText ? 'The prompt they were given: ' + promptText.slice(0, 1500) : '',
    slides ? 'Slide text:\n"""\n' + slides.slice(0, 5000) + '\n"""' : '',
    'Transcript:\n"""\n' + (transcript || '(no transcript)').slice(0, 10000) + '\n"""',
    'Return JSON: {"questions": ["...", "..."]}',
  ].filter(String).join('\n');
  const out = aiCall(prompt, { type: 'OBJECT', properties: { questions: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['questions'] }, 0.6, { label: 'Judge questions', maxTokens: 1200, student: true });
  const qs = (out && Array.isArray(out.questions) ? out.questions : []).map(function (q) { return String(q).trim(); }).filter(String).slice(0, n);
  if (!qs.length) throw fail('ai', 'The judge didn’t come up with questions. Try again.');
  return { questions: qs, secondsEach: interview ? 90 : Math.max(45, Math.round(((j.qaMin || 3) * 60) / qs.length)) };
}

/** Scores a practice presentation against the event's rating sheet and saves the attempt. */
function judgePresentation(user, b) {
  const j = readJudging().filter(function (x) { return x.id === String(b.eventId || ''); })[0];
  if (!j) throw fail('not_found', 'That event isn’t available.');
  if (!j.criteria.length) throw fail('not_ready', 'This event’s rating sheet hasn’t loaded yet. Try again in a minute.');
  const transcript = String(b.transcript || '').trim().slice(0, 9000);
  if (transcript.split(/\s+/).length < 25) throw fail('too_short', 'There isn’t enough of your presentation to score. Check your microphone, or type more of your script.');
  const slides = String(b.slides || '').slice(0, 3000);
  const qa = (Array.isArray(b.qa) ? b.qa : []).slice(0, 6).map(function (x) { return { q: String(x.q || '').slice(0, 300), a: String(x.a || '').slice(0, 1200) }; });
  const seconds = Math.max(0, Math.round(Number(b.seconds) || 0));
  const limit = Math.round((j.presentMin || 7) * 60);
  const stats = speechStats(transcript, seconds);
  const roleplay = j.kind === 'roleplay';
  const sc = b.scenario && typeof b.scenario === 'object' ? b.scenario : null;
  const interjections = (Array.isArray(b.interjections) ? b.interjections : []).slice(0, 3).map(function (x) { return { q: String(x.q || '').slice(0, 400), at: Math.round(Number(x.at) || 0) }; });
  const team = String(b.team || '').slice(0, 200);
  const scenarioText = sc ? scenarioToText(sc) : '';
  const prompt = [
    'You are an experienced, fair FBLA judge scoring a practice run of the 2026–27 event "' + j.name + '". ' + (j.format ? 'Format: ' + j.format : ''),
    'Score it on this rating sheet. For each line give points from 0 to the maximum, a short exact quote (under 25 words) from the transcript as evidence, and one or two sentences on how to earn more points.',
    'You only have a transcript' + (slides ? ' and slide text' : '') + ', so for lines that depend on what judges see (eye contact, posture, appearance, visuals not in the slide text), set judged to false, points to 0, and explain what to practice.',
    'Be honest and specific. Practice scores should match what a real judge would give, not be generous.',
    '\nRating sheet:\n' + j.criteria.map(function (c, i) { return (i + 1) + '. ' + c.name + ' (max ' + c.points + '): ' + c.description; }).join('\n'),
    '\nTime used: ' + Math.floor(seconds / 60) + ':' + ('0' + (seconds % 60)).slice(-2) + ' of a ' + (j.presentMin || 7) + '-minute limit. Speaking pace: about ' + (Number(b.wpm) || stats.wpm) + ' words per minute.',
    b.title ? 'Title or topic: ' + String(b.title).slice(0, 200) : '',
    b.prompt ? 'Prompt they were given: ' + String(b.prompt).slice(0, 1500) : '',
    slides ? 'Slide text:\n"""\n' + slides + '\n"""' : '',
    'Transcript:\n"""\n' + transcript + '\n"""',
    qa.length ? 'Judge questions and answers:\n' + qa.map(function (x, i) { return 'Q' + (i + 1) + ': ' + x.q + '\nA' + (i + 1) + ': ' + (x.a || '(no answer)'); }).join('\n') : '',
    roleplay && scenarioText ? 'The role play scenario they were given:\n"""\n' + scenarioText + '\n"""' : '',
    roleplay && interjections.length ? 'During the role play the judge interrupted with these questions (answered in the transcript around these times): ' + interjections.map(function (x) { return '"' + x.q + '" at ' + Math.floor(x.at / 60) + ':' + ('0' + (x.at % 60)).slice(-2); }).join('; ') + '. Judge how well they handled them.' : '',
    roleplay && sc && Array.isArray(sc.indicators) && sc.indicators.length ? 'For each performance indicator in the scenario, say whether they covered it (covered true or false) with a short note.' : 'Return an empty indicators list.',
    team ? 'This was a team of: ' + team + '. The transcript has no speaker labels, so only comment on teamwork if handoffs are clear from what was said.' : '',
    'Also give 2 or 3 strengths, the 3 most important improvements, and a two-sentence overall comment written to the competitor' + (team ? 's' : '') + '.',
  ].filter(String).join('\n');
  const schema = {
    type: 'OBJECT',
    properties: {
      criteria: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, points: { type: 'INTEGER' }, judged: { type: 'BOOLEAN' }, evidence: { type: 'STRING' }, feedback: { type: 'STRING' } }, required: ['name', 'points', 'judged', 'evidence', 'feedback'] } },
      strengths: { type: 'ARRAY', items: { type: 'STRING' } },
      improvements: { type: 'ARRAY', items: { type: 'STRING' } },
      summary: { type: 'STRING' },
      indicators: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, covered: { type: 'BOOLEAN' }, note: { type: 'STRING' } }, required: ['name', 'covered', 'note'] } },
    },
    required: ['criteria', 'strengths', 'improvements', 'summary', 'indicators'],
  };
  const out = aiCall(prompt, schema, 0.2, { heavy: true, label: 'Scoring presentations', maxTokens: 4500, student: true });
  const coverage = roleplay && sc && Array.isArray(sc.indicators) ? sc.indicators.map(function (name, i) {
    const g = (out.indicators || []).filter(function (x) { return norm(x.name) === norm(name); })[0] || (out.indicators || [])[i] || {};
    return { name: String(name), covered: !!g.covered, note: String(g.note || '').slice(0, 300) };
  }) : [];
  const given = out && Array.isArray(out.criteria) ? out.criteria : [];
  const scored = j.criteria.map(function (c, i) {
    const g = given.filter(function (x) { return norm(x.name) === norm(c.name); })[0] || given[i] || {};
    const judged = g.judged !== false && g.points !== undefined;
    return {
      name: c.name, max: c.points, judged: judged,
      points: judged ? Math.max(0, Math.min(c.points, Math.round(Number(g.points) || 0))) : null,
      evidence: String(g.evidence || '').slice(0, 300), feedback: String(g.feedback || '').slice(0, 500),
    };
  });
  const judgedRows = scored.filter(function (x) { return x.judged; });
  const score = judgedRows.reduce(function (n, x) { return n + x.points; }, 0);
  const max = judgedRows.reduce(function (n, x) { return n + x.max; }, 0);
  const result = {
    id: 'p' + Utilities.getUuid().replace(/-/g, '').slice(0, 14), eventId: j.id, eventName: j.name, title: String(b.title || (sc && sc.title) || '').slice(0, 200),
    submitted: nowIso(), seconds: seconds, limitSeconds: limit, words: stats.words, wpm: Number(b.wpm) || stats.wpm,
    fillers: typeof b.fillers === 'number' ? b.fillers : stats.fillers, pauses: typeof b.pauses === 'number' ? b.pauses : 0,
    score: score, max: max, pct: max ? Math.round((score / max) * 100) : 0, criteria: scored,
    strengths: (out.strengths || []).map(String).slice(0, 4), improvements: (out.improvements || []).map(String).slice(0, 4),
    summary: String(out.summary || '').slice(0, 800), qa: qa, mode: b.mode === 'typed' ? 'typed' : 'voice', prompt: String(b.prompt || '').slice(0, 1500),
    kind: j.kind, scenario: sc, coverage: coverage, interjections: interjections, team: team,
  };
  const detail = Object.assign({}, result);
  delete detail.transcript;
  withLock(function () {
    appendRows('Presentations', [{
      id: result.id, email: user.email, eventId: j.id, eventName: j.name, title: result.title, submitted: result.submitted,
      seconds: seconds, words: result.words, wpm: result.wpm, fillers: result.fillers, pauses: result.pauses,
      score: score, max: max, pct: result.pct, detail: JSON.stringify(detail), transcript: transcript,
    }]);
  });
  result.transcript = transcript;
  return result;
}


/** Writes a fresh FBLA-style role play scenario from the event's performance indicators. */
function roleplayScenario(eventId, user) {
  const j = readJudging().filter(function (x) { return x.id === eventId; })[0];
  if (!j) throw fail('not_found', 'That event isn’t available.');
  // Reuse a saved scenario this member hasn't done yet. Only write a new one when they've done them all.
  const pool = readAll('Pool').filter(function (r) { return r.eventId === eventId && r.type === 'scenario'; });
  const done = {};
  if (user) readAll('Presentations', 5).forEach(function (r) { if (r.email === user.email && r.eventId === eventId) done[norm(r.title)] = true; });
  const fresh = shuffled(pool).filter(function (r) { const sc = safeJson(r.json); return sc && !done[norm(sc.title)]; });
  if (fresh.length) {
    const pick = fresh[0];
    try { withLock(function () { pick.uses = (Number(pick.uses) || 0) + 1; writeRow('Pool', pick._row, pick); }); } catch (_) { /* fine */ }
    return safeJson(pick.json);
  }
  const made = writeScenario(j);
  try { withLock(function () { appendRows('Pool', [{ id: 'sc' + Utilities.getUuid().replace(/-/g, '').slice(0, 10), eventId: eventId, type: 'scenario', json: JSON.stringify(made), created: nowIso(), uses: 1 }]); }); } catch (_) { /* fine */ }
  return made;
}
function safeJson(v) { try { return JSON.parse(String(v || '')); } catch (_) { return null; } }

function writeScenario(j) {
  const picks = shuffled(j.indicators).slice(0, 5);
  const prompt = [
    'Write a new practice role play scenario for the FBLA (Future Business Leaders of America) 2026–27 high school event "' + j.name + '", in the style of FBLA role play cards.',
    j.format ? 'Event format: ' + j.format : '',
    picks.length ? 'Build the scenario so competitors must show these performance indicators: ' + picks.join('; ') + '.' : 'Choose 4 or 5 performance indicators that fit this event and list them.',
    'Use a realistic, fictional company or organization. Give enough detail (numbers, constraints, a clear problem) for a strong competitor to fill 7 minutes, but don’t give away the answer.',
    'Return: title (a few words), background (the situation, 80 to 150 words), yourRole (who the competitors are), judgeRole (who the judge plays), task (what the competitors must do or recommend), and indicators (the performance indicators the judges will look for).',
  ].filter(String).join('\n');
  const out = aiCall(prompt, {
    type: 'OBJECT',
    properties: { title: { type: 'STRING' }, background: { type: 'STRING' }, yourRole: { type: 'STRING' }, judgeRole: { type: 'STRING' }, task: { type: 'STRING' }, indicators: { type: 'ARRAY', items: { type: 'STRING' } } },
    required: ['title', 'background', 'yourRole', 'judgeRole', 'task', 'indicators'],
  }, 0.9, { label: 'Role play scenarios', maxTokens: 2000 });
  if (!out || !out.background || !out.task) throw fail('ai', 'The scenario didn’t come out right. Try again.');
  return {
    title: String(out.title || j.name).slice(0, 120), background: String(out.background).slice(0, 1500),
    yourRole: String(out.yourRole || '').slice(0, 300), judgeRole: String(out.judgeRole || '').slice(0, 300), task: String(out.task).slice(0, 800),
    indicators: (out.indicators || picks).map(String).filter(String).slice(0, 6),
  };
}
function scenarioToText(sc) {
  return [sc.title ? 'Title: ' + sc.title : '', 'Background: ' + (sc.background || ''), sc.yourRole ? 'Your role: ' + sc.yourRole : '', sc.judgeRole ? 'The judge plays: ' + sc.judgeRole : '', 'Task: ' + (sc.task || ''),
    Array.isArray(sc.indicators) && sc.indicators.length ? 'Performance indicators: ' + sc.indicators.join('; ') : ''].filter(String).join('\n').slice(0, 3500);
}

/** The question a judge, in character, asks partway through the role play. */
function roleplayInterject(eventId, sc, transcript, atSeconds) {
  const j = readJudging().filter(function (x) { return x.id === eventId; })[0];
  if (!j) throw fail('not_found', 'That event isn’t available.');
  const prompt = [
    'You are the judge in an FBLA "' + j.name + '" role play, playing this character: ' + String(sc.judgeRole || 'the business owner') + '.',
    'Scenario:\n"""\n' + scenarioToText(sc) + '\n"""',
    'The competitor has been speaking for about ' + Math.max(1, Math.round(atSeconds / 60)) + ' minutes. Here is what they have said so far:\n"""\n' + (transcript || '(nothing yet)').slice(-6000) + '\n"""',
    'Interrupt with one short question, in character, that a real judge would ask now: push on something they just said, a cost or risk they skipped, or a performance indicator they haven’t covered yet. Under 25 words.',
    'Return JSON: {"question": "..."}',
  ].join('\n');
  const out = aiCall(prompt, { type: 'OBJECT', properties: { question: { type: 'STRING' } }, required: ['question'] }, 0.7, { label: 'Role play interruptions', maxTokens: 500, student: true });
  const q = String((out && out.question) || '').trim();
  if (!q) throw fail('ai', 'No question.');
  return { question: q.slice(0, 300) };
}

function presentResult(user, id) {
  const r = readAll('Presentations').filter(function (x) { return x.id === id && (x.email === user.email || user.admin); })[0];
  if (!r) throw fail('not_found', 'Those results aren’t available.');
  let d = {};
  try { d = JSON.parse(String(r.detail || '{}')); } catch (_) { d = {}; }
  d.transcript = String(r.transcript || '');
  return d;
}

/** Admin: load every presentation event's rating sheet, about 40 seconds per call. */
function adminLoadJudging(skip) {
  const seeded = seedJudging();
  CacheService.getScriptCache().put('admin_loading', '1', 180);
  const started = Date.now();
  const loaded = [], failed = [];
  let busy = false, daily = false, message = '';
  const skipSet = {};
  skip.forEach(function (id) { skipSet[id] = true; });
  const todo = readJudging().filter(function (j) { return j.guide && !j.criteria.length && !skipSet[j.id]; });
  for (let i = 0; i < todo.length && Date.now() - started < 40000; i++) {
    try { loadRubric(todo[i]); loaded.push(todo[i].name); }
    catch (err) {
      if (err.appCode === 'ai_busy') { busy = true; message = err.message; break; }
      if (err.appCode === 'ai_limit') { daily = true; message = err.message; break; }
      if (err.appCode === 'setup') throw err;
      failed.push({ id: todo[i].id, name: todo[i].name, error: err.appCode ? err.message : 'Something went wrong.' });
    }
  }
  const all = readJudging();
  const remaining = all.filter(function (j) { return j.guide && !j.criteria.length && !skipSet[j.id] && !failed.some(function (f) { return f.id === j.id; }); }).length;
  return { added: seeded.added, loaded: loaded, failed: failed, remaining: remaining, busy: busy, daily: daily, message: message, ready: all.filter(function (j) { return j.criteria.length; }).length, total: all.length };
}
function adminReloadRubric(eventId) {
  const j = readJudging().filter(function (x) { return x.id === eventId; })[0];
  if (!j) throw fail('not_found', 'That event isn’t available.');
  const r = loadRubric(j);
  return { criteria: r.criteria, note: r.note };
}

/* ====================== Background top-up and setup ====================== */

/** Runs on a timer. Writes questions for whichever topic has the fewest, until every topic reaches BANK_TARGET. */
function topUpBanks() {
  if (!aiProvider()) return;
  if (CacheService.getScriptCache().get('admin_loading')) return; // an officer is loading tests right now
  const building = buildOn() && !membersActive();
  const batches = building ? num('BUILD_BATCHES_PER_RUN', 8) : num('TOPUP_BATCHES_PER_RUN', 4);
  const started = Date.now();
  try { retireReplaced(); } catch (err) { console.warn('Couldn’t retire replaced questions: ' + err.message); }
  try { const warmed = warmQuestionCache(); if (warmed) console.log('Cached questions for ' + warmed + ' tests.'); } catch (err) { console.warn('Couldn’t cache questions: ' + err.message); }
  try { const r = refreshObjectives(); if (r) console.log('Full objectives for ' + r.name + ': ' + r.updated + ' topics updated' + (r.error ? ' (' + r.error + ')' : '') + '.'); } catch (err) { console.warn('Couldn’t refresh objectives: ' + err.message); }
  // Setup work and question writing take turns: one test's topics and one rating sheet per run at most,
  // then questions every run. Nothing here waits for anything else to finish.
  const waiting = readEvents().filter(function (e) { return e.guide && !e.topics.length && e.note.indexOf('Couldn') !== 0; });
  if (waiting.length) autoLoad(waiting[0].id, waiting[0].name, function () { loadGuideTopics(waiting[0]); }, function (note) { saveNote(waiting[0], note); });
  const judgingWaiting = readJudging().filter(function (j) { return judgingVisible(j) && j.guide && !j.criteria.length && j.note.indexOf('Couldn') !== 0; });
  judgingWaiting.slice(0, num('RUBRICS_PER_RUN', 3)).forEach(function (j) {
    if (Date.now() - started < 2 * 60 * 1000) autoLoad(j.id, j.name, function () { loadRubric(j); }, function (note) { saveJudgingNote(j, note); });
  });

  // Then check and write questions, every event, without anyone clicking anything. A daily budget keeps
  // the timer from using up the AI allowance members need for presentations and role plays. In build mode
  // (members away) there's no budget beyond the providers' own daily limits, unless a member practiced lately.
  const budget = building ? num('BUILD_DAILY_TOKENS', Infinity) : num('TOPUP_DAILY_TOKENS', 400000);
  if (buildOn() && !building) console.log('Build mode is stepping aside: a member practiced in the last hour.');
  for (let i = 0; i < batches && Date.now() - started < 4 * 60 * 1000; i++) {
    if (tokensToday('Filling question banks') >= budget) { console.log('Daily budget for filling question banks reached.'); return; }
    const job = nextCheckJob();
    const best = nextBucket();
    if (!job && !best) return;
    // Checking what members already use comes before writing more, unless a topic has nothing at all.
    // In build mode the two take turns, so the bank grows while everything gets checked.
    const checkFirst = building
      ? !!job && (!best || i % 2 === 0)
      : job && (!best || (best.n > 0 && (job.tier < best.tier || (job.tier === best.tier && job.rank <= best.rank))) || job.rank < best.rank);
    if (checkFirst) {
      try { runCheckJob(job, 'Filling question banks'); } catch (err) { console.warn('Checking paused: ' + err.message); return; }
      continue;
    }
    try {
      // Hard (NLC) questions go to the strong model on their own; easy and medium share one call on a light model.
      const need = function (d) { return Math.min(12, Math.max(0, best.want[d] - best.have[d])); };
      const rows = best.d === 'hard'
        ? generateQuestions(best.e, best.t.name, Math.min(10, need('hard')), 'hard', 'Filling question banks')
        : generateQuestions(best.e, best.t.name, 0, null, 'Filling question banks', { easy: need('easy'), medium: need('medium') });
      console.log('Wrote ' + rows.length + (best.d === 'hard' ? ' hard' : ' easy/medium') + ' for ' + best.e.name + ' / ' + best.t.name + (best.grow ? ' (members used up the bank)' : best.coverage ? ' (objectives with no questions yet)' : ''));
    } catch (err) {
      console.warn('Filling paused: ' + err.message);
      return;
    }
  }
}

/**
 * Tries one setup step on the timer. Busy or rate-limited AI just waits for the next run. Anything else counts as a
 * failure; after three, the item gets a note and the timer stops retrying it (officers can retry from Admin).
 */
function autoLoad(id, name, run, note) {
  const cache = CacheService.getScriptCache();
  try { run(); console.log('Loaded ' + name); cache.remove('fail_' + id); }
  catch (err) {
    console.warn(name + ' didn’t load: ' + err.message);
    if (err.appCode === 'ai_busy' || err.appCode === 'ai_limit') return;
    const n = (Number(cache.get('fail_' + id)) || 0) + 1;
    cache.put('fail_' + id, String(n), 21600);
    if (n >= 3) note('Couldn’t load automatically. Try again from Admin, or check the guidelines link.');
  }
}

/**
 * How many questions each topic should hold at a difficulty: enough for a 100-question full test. With d, sized for
 * the biggest share a regional or State test takes of it (BANK_SHARE): an SLC test is over half medium questions.
 */
const BANK_SHARE = { easy: 0.35, medium: 0.55, hard: 0.35 };
function perBucket(e, d) {
  const t = Number(cfg('BANK_TARGET', 24)) > 0 ? Number(cfg('BANK_TARGET', 24)) : 24;
  const mult = buildOn() ? (Number(cfg('BUILD_MULTIPLIER', 2)) > 0 ? Number(cfg('BUILD_MULTIPLIER', 2)) : 2) : 1;
  const base = Math.ceil(Math.max(t, Math.ceil(110 / Math.max(1, e.topics.length))) * mult / 3);
  if (!d || !BANK_SHARE[d]) return base;
  return Math.max(base, Math.ceil(Math.ceil(110 / Math.max(1, e.topics.length)) * BANK_SHARE[d] * mult));
}

/**
 * The next (event, topic, difficulty) to write questions for. Events members practiced, PRIORITY_EVENTS, and
 * topics members have used up come first; then every other event. Within that, whichever bucket is emptiest
 * for its target, so every test becomes usable early and then fills out evenly. Easy and medium come before hard,
 * except where members have used up the hard questions. TOPUP_ALL = false limits it to practiced and priority events.
 */
function nextBucket() {
  const events = readEvents();
  // Unchecked questions count too: the timer checks them rather than writing replacements.
  // Older-style medium and hard questions don't count: the timer writes State-level ones to replace them.
  const allRows = readAll('Questions', 10);
  const objCol = readColumn('Questions', 'objective'), madeCol = readColumn('Questions', 'created');
  allRows.forEach(function (r, i) { r.objective = objCol[i] || ''; r.created = madeCol[i] || ''; });
  const qs = allRows.filter(function (r) { return (r.status === 'active' || r.status === 'legacy') && !olderStyle(r); });
  const counts = {};
  const covered = {};
  qs.forEach(function (q) {
    const k = q.eventId + '|' + q.topic + '|' + diffOf(q); counts[k] = (counts[k] || 0) + 1;
    if (q.objective) covered[q.eventId + '|' + q.topic + '|' + q.objective] = true;
  });
  const first = priorityEvents(events);
  const all = String(prop('TOPUP_ALL', 'true')).toLowerCase() !== 'false';
  // RCE is over, so hard questions (a third of an SLC test) fill alongside the rest unless FILL_HARD_LAST is "true".
  const hardLast = String(prop('FILL_HARD_LAST', 'false')).toLowerCase() !== 'false';
  const allProps = PropertiesService.getScriptProperties().getProperties();
  let best = null;
  events.forEach(function (e) {
    const grow = readGrow(e.id, allProps);
    const per = perBucket(e);
    const baseRank = first[e.id] ? 0 : 1;
    e.topics.forEach(function (t) {
      const want = {}, have = {};
      ['easy', 'medium', 'hard'].forEach(function (d) {
        want[d] = bucketTarget(e, grow, t.name, d);
        have[d] = counts[e.id + '|' + t.name + '|' + d] || 0;
      });
      ['easy', 'medium', 'hard'].forEach(function (d) {
        const n = have[d];
        if (n >= want[d]) return;
        const grown = n >= perBucket(e, d); // the base bank is full; members used it up
        const rank = grown ? 0 : baseRank;
        if (rank === 1 && !all) return;
        const tier = hardLast && d === 'hard' && !grown ? 1 : 0;
        const fill = n / want[d];
        if (!best || tier < best.tier || (tier === best.tier && (rank < best.rank || (rank === best.rank && fill < best.fill)))) {
          best = { e: e, t: t, d: d, n: n, per: per, rank: rank, tier: tier, fill: fill, grow: grown, want: want, have: have };
        }
      });
      // Every official objective needs questions, even in a topic that's already full: write a batch at the
      // State (medium) level aimed at the objectives that have none yet (the writer picks the least covered).
      const objs = objectiveList(t);
      const uncovered = objs.filter(function (o) { return !covered[e.id + '|' + t.name + '|' + o]; }).length;
      if (uncovered && have.medium >= want.medium && have.medium < growCap(e, 'medium')) {
        const rank = baseRank;
        if (rank === 1 && !all) return;
        const fill = (objs.length - uncovered) / objs.length;
        const w = Object.assign({}, want, { medium: have.medium + Math.min(12, uncovered) });
        if (!best || 0 < best.tier || (best.tier === 0 && (rank < best.rank || (rank === best.rank && fill < best.fill)))) {
          best = { e: e, t: t, d: 'medium', n: have.medium, per: per, rank: rank, tier: 0, fill: fill, grow: false, coverage: true, want: w, have: have };
        }
      }
    });
  });
  return best;
}

/** Tokens used today for one usage label (or all of them). */
function tokensToday(label) {
  let u = {};
  try { u = JSON.parse(PropertiesService.getScriptProperties().getProperty(usageKey()) || '{}'); } catch (_) { u = {}; }
  if (label) return (u[label] && u[label].tokens) || 0;
  return Object.keys(u).filter(function (k) { return k !== '__models'; }).reduce(function (n, k) { return n + ((u[k] && u[k].tokens) || 0); }, 0);
}

/** For the Admin page: how full the question banks are. */
/** Every question's event, topic, difficulty, flags and status, without the big text columns. */
function questionIndex() {
  const base = readAll('Questions', 4); // id, eventId, topic, difficulty
  const flags = readColumn('Questions', 'flags'), status = readColumn('Questions', 'status'), made = readColumn('Questions', 'created');
  base.forEach(function (r, i) { r.flags = flags[i]; r.status = status[i]; r.created = made[i]; });
  return base;
}
function bankProgress(index) {
  const events = readEvents().filter(function (e) { return e.topics.length; });
  const qs = (index || questionIndex()).filter(function (r) { return r.status === 'active' && !olderStyle(r); });
  const counts = {};
  qs.forEach(function (q) { const k = q.eventId + '|' + q.topic + '|' + diffOf(q); counts[k] = (counts[k] || 0) + 1; });
  let have = 0, want = 0, ready = 0;
  events.forEach(function (e) {
    let full = true;
    e.topics.forEach(function (t) {
      ['easy', 'medium', 'hard'].forEach(function (d) {
        const per = perBucket(e, d);
        const n = counts[e.id + '|' + t.name + '|' + d] || 0;
        have += Math.min(n, per); want += per;
        if (n < per) full = false;
      });
    });
    if (full) ready++;
  });
  return { have: have, want: want, eventsFull: ready, events: events.length, budget: num('TOPUP_DAILY_TOKENS', 400000), usedToday: tokensToday('Filling question banks'), focus: false };
}

/** Run once from the editor: creates the tabs and starts the 10-minute top-up timer. */
function setup() {
  Object.keys(TABS).forEach(function (name) {
    const sh = sheet(name);
    sh.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]).setFontWeight('bold');
  });
  const old = retireOldQuestions(false);
  cacheDrop([].concat.apply([], allEventIds().map(function (id) { return ['qs:' + id, 'qn:' + id]; }))); // setup can change many questions
  if (old.pulled || old.legacy) console.log('Pulled ' + old.pulled + ' old questions whose answer was the longest choice. ' + old.legacy + ' other old questions stay only until checked ones replace them (or run retireAllOldQuestions to drop them now).');
  styleSince();
  console.log('Questions are now written in the harder, more specific State-level style. Older medium and hard questions stay in use until each topic has a full set of new ones.');
  const cleaned = cleanForeignText();
  if (cleaned) console.log('Removed ' + cleaned + ' saved items that were in another language. They’ll be rewritten in English.');
  const judging = seedJudging();
  console.log('Added ' + judging.added + ' presentation and role play events to the Judging tab.');
  const reset = resetJudging();
  if (reset.retired) console.log('Switched off ' + reset.retired + ' tryout categories.');
  if (reset.retry) console.log(reset.retry + ' rating sheets will be tried again. Run loadRatingSheets to load them now.');
  const seeded = seedFblaTests();
  console.log('Added ' + seeded.added + ' FBLA tests to the Events tab. Their topics load from the official guidelines on the timer, or click "Load all tests" on the Admin page.');
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'topUpBanks') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('topUpBanks').timeBased().everyMinutes(10).create();
  if (buildOn()) console.log('Build mode is on (run stopBuildMode when members are back).');
  const missing = ['GOOGLE_CLIENT_ID', 'ADMIN_EMAILS'].filter(function (k) { return !prop(k, ''); });
  if (!aiProviders().length) missing.push('GROQ_API_KEY (or GEMINI_API_KEY)');
  console.log('Tabs ready and the top-up timer is on.' + (missing.length ? ' Still missing script properties: ' + missing.join(', ') : ' All required script properties are set.'));
}

/** Turns off the retired tryout categories and clears old failures so missing rating sheets are tried again. */
function resetJudging() {
  let retired = 0, retry = 0;
  withLock(function () {
    readAll('Judging').forEach(function (r) {
      if (String(r.id).indexOf('tryout-') === 0) {
        if (String(r.active).toUpperCase() !== 'FALSE') { r.active = false; writeRow('Judging', r._row, r); retired++; }
        return;
      }
      if (!jsonArr(r.rubric).length && String(r.note || '').indexOf('Couldn') === 0) { r.note = ''; writeRow('Judging', r._row, r); retry++; }
    });
  });
  const cache = CacheService.getScriptCache();
  readJudging().forEach(function (j) { cache.remove('fail_' + j.id); });
  return { retired: retired, retry: retry };
}

/** Run from the editor: loads every missing rating sheet now (about 15 seconds each) and logs how each went. */
function loadRatingSheets() {
  const started = Date.now();
  const todo = readJudging().filter(function (j) { return judgingVisible(j) && j.guide && !j.criteria.length; });
  if (!todo.length) { console.log('Every rating sheet is already loaded.'); return; }
  let done = 0;
  for (let i = 0; i < todo.length; i++) {
    if (Date.now() - started > 5 * 60 * 1000) { console.log('Out of time. Run loadRatingSheets again for the other ' + (todo.length - i) + '.'); return; }
    try { const r = loadRubric(todo[i]); done++; console.log('OK    ' + todo[i].name + ': ' + r.criteria.length + ' lines, ' + r.presentMin + ' min'); }
    catch (err) { console.log('FAIL  ' + todo[i].name + ': ' + err.message); if (err.appCode === 'ai_limit') return; }
  }
  const left = readJudging().filter(function (j) { return judgingVisible(j) && !j.criteria.length; }).length;
  console.log('Loaded ' + done + '. ' + (left ? left + ' still missing.' : 'All rating sheets are loaded.'));
}

/** Run from the editor to check every model in GROQ_MODELS. Writes nothing except the usage tally. */
function testModels() {
  groqModels().forEach(function (m) {
    try {
      const out = openAiCompatOnce({ url: 'https://api.groq.com/openai/v1/chat/completions', key: prop('GROQ_API_KEY', ''), name: 'Groq', opts: { label: 'Tests', maxTokens: 300 } }, m,
        'Reply with JSON: {"ok": true}', { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }, 0, false);
      console.log((out && out.ok ? 'OK    ' : 'ODD   ') + m);
    } catch (err) { console.log('FAIL  ' + m + ': ' + err.message); }
  });
}

/** Run from the editor to check the AI connection. Writes nothing. */
function testAi() {
  const out = aiCall('Reply with JSON: {"ok": true, "model": "<your model name>"}', null, 0, { label: 'Tests', maxTokens: 300 });
  console.log('Using ' + aiModelLabel() + ': ' + JSON.stringify(out));
}
