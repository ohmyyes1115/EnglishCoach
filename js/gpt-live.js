// Layer 2: OpenAI GPT-Live Full-Duplex Voice Session (WebRTC + oai-events DataChannel)
// Includes real-time Active/Standby cost tracking, call settlement summary, local balance ledger
// & one-click sentence explanation auto-start

import {
  APP_VERSION,
  state,
  safeStorage,
  safeOn,
  formatIdx,
  showGiantHud,
  keyEventLogs
} from './state-storage.js';
import {
  pausePlaybackInPlace,
  resumePlaybackInPlace,
  setScreenWakeLockHold,
  describePlaybackSnapshot,
  resolveLiveExplainTarget
} from './player-engine.js';
import {
  isWordPracticeActive,
  pauseWordPractice,
  resumeWordPractice
} from './word-practice.js';
import { recordSpend, usdToTwd } from './cost.js';
import { stopZhAudioPlayback } from './zh-tts.js';

const GPT_LIVE_CONFIG_LS_KEY = 'car_shadow_gpt_live_config_v1';
const GPT_LIVE_LEDGER_LS_KEY = 'car_shadow_gpt_live_ledger_v1';
const GPT_LIVE_MIC_GRANTED_LS_KEY = 'car_shadow_gpt_live_mic_granted_v1';
const DEFAULT_LIVE_ENDPOINT = 'https://api.openai.com/v1/live/sessions';
// WARP pre-negotiated oai-events data channel ID (skips the DCEP open/ack RTT; supported in Safari/Chrome/Firefox)
const PRE_NEGOTIATED_DC_ID = 4;
// OpenAI runs ice-lite on public IPs so an early offer connects via peer-reflexive checks instead of stalling 2s on mDNS/VPN interfaces
const ICE_GATHER_HARD_CAP_MS = 150;
const ICE_GATHER_POST_CANDIDATE_MS = 25;

const ACTIVE_RATE_PER_MIN = 0.05;
const STANDBY_RATE_PER_MIN = 0.02;
const MIN_INITIAL_ACTIVE_SEC = 15;

// Cached mic permission & protocol capability flags (kept synchronous at tap time to preserve iOS Safari user gesture)
let cachedMicPermissionState = null; // 'granted' | 'prompt' | 'denied' | null
let micGrantedThisPage = false;
let preNegotiatedDcRejected = false;
const preconnectedOrigins = new Set(['https://api.openai.com']);

const DEFAULT_LIVE_INSTRUCTIONS = [
  'You are a friendly, concise English speaking coach for a B2-level learner.',
  'Speak natural, clear English at a moderate pace, keeping each turn short (1-3 sentences) so the user gets plenty of speaking practice.',
  'Gently correct major grammar or pronunciation-related phrasing issues only when helpful, and switch to Traditional Chinese briefly only if the user asks for an explanation in Chinese.'
].join(' ');

const liveState = {
  status: 'idle', // 'idle' | 'connecting' | 'active' | 'standby' | 'closing'
  pc: null,
  dc: null,
  localStream: null,
  audioSender: null,
  micTrackCleanup: null,
  isMuted: false,
  micTrackMuted: false,
  micTrackEnded: false,
  micRecovering: false,
  muteOpSeq: 0,
  pendingMuteEventId: '',
  handledDelegationIds: new Set(),
  sessionId: '',
  startedAtMs: 0,
  timerId: null,
  // Auto-prompt & wake policy state
  usesSpeechWakePolicy: false,
  reportMode: false, // opened while paused: go straight into issue reporting without a sentence topic
  topicSentence: null, // resolved target sentence snapshot for this call (may be previous sentence within first 4s)
  pendingAutoPromptText: '',
  pendingAutoCommentary: '',
  pendingAutoPromptSent: false,
  // Playback paused when entering GPT-Live ('main' | 'word' | null), restored after the call ends
  resumePlaybackMode: null,
  // Guards against overlapping connect/stop/close flows
  sessionSeq: 0,
  connectAbortCtrl: null,
  connectingStageText: '',
  connectMetrics: null,
  stopPromise: null,
  closeModalPromise: null,
  // Real-time billing trackers
  hasEstablishedWebRtc: false,
  sessionSettled: false,
  activeMs: 0,
  standbyMs: 0,
  currentPhase: null, // 'active' | 'standby' | null
  phaseStartedAtMs: 0,
  reportedSeconds: null,
  serverActiveSec: null,
  serverStandbySec: null,
  contextRatio: null,
  // During a call the panel shows the large-text call view; true while the user has switched to the full panel
  callDetailsOpen: false,
  // Transcript DOM state
  lastSpeaker: '',
  lastBubbleEl: null,
  closeResolve: null,
  initialized: false
};

let liveCallbacks = {
  onOpenAiSettings: () => {},
  onBlurBtCatcher: () => {},
  onFocusBtCatcher: () => {},
  onCaptureSnapshot: null
};

// ==========================================
// VOICE ISSUE REPORTS
// ==========================================
// The user can enter report mode directly by opening GPT-Live while paused (no sentence topic), or
// say during any call that they want to report a bug or an idea about the app. The Live model cannot
// call a function in the browser, so the instructions make it end such a report with a fixed spoken
// phrase, and the app picks that phrase out of the model's transcript and stores the report on this
// device together with what the app was doing at that moment.
const ISSUE_REPORTS_LS_KEY = 'car_shadow_issue_reports_v1';
const ISSUE_REPORTS_MAX = 40;
// Spoken by the model once it has understood the report (also matched in simplified characters)
const REPORT_CONFIRM_RE = /回[報报]已[記紀记][錄录]/;
// The user's own words (speech recognition, so loose): marks where a report starts
const REPORT_INTENT_RE = /[回匯汇][報报]|反[應映].{0,4}(?:問題|bug|建議)|report\s+(?:an?\s+|this\s+|the\s+)?(?:bug|problem|issue)/i;
// No transcript event marks the end of a turn: the confirming sentence counts as finished after this pause
const REPORT_SETTLE_MS = 2500;
const AUTO_EXPLAIN_PROMPT = '什麼意思';
const AUTO_EXPLAIN_TURN_TEXT = `[文字] ${AUTO_EXPLAIN_PROMPT}`;
const REPORT_BUTTON_PROMPT = '我要回報問題';
const REPORT_BUTTON_TURN_TEXT = `[文字] ${REPORT_BUTTON_PROMPT}`;
const REPORT_BUTTON_COMMENTARY = 'The user opened GPT-Live while paused to report a problem or suggestion about this app (no sentence topic). Say only this, in Traditional Chinese (Taiwan): 「請說，你想回報什麼問題或建議？」 Then listen and follow the app feedback rule.';
const REPORT_MODE_INSTRUCTIONS = [
  'You are a concise, friendly Traditional Chinese (Taiwan) note taker for an English learning app.',
  'This call was opened directly in issue-reporting mode with no practice sentence topic: the user wants to report a bug, a problem, or a feature suggestion about this app, not to practice English.',
  'Speak only Traditional Chinese (Taiwan) unless the user asks otherwise. Do not bring up any lesson sentence, do not coach English, and do not troubleshoot, explain, or defend the app.',
  'Listen carefully, ask at most one short clarifying question if needed, confirm each report using the required "回報已記錄：..." phrase, and briefly ask if there is anything else to report (unless the user already asked to end the call).'
].join(' ');
const REPORT_RULE = [
  'App feedback rule: at any time — even right after you begin explaining a sentence — if the user says they want to report a bug, a problem or an improvement idea about this app',
  '(for example "回報 bug", "我要回報問題", "我要回報", "幫我回報一個建議", "反應一個問題", "report a bug"), immediately stop explaining or coaching and act as a note taker.',
  'Do not troubleshoot, explain or defend the app, and do not return to explaining the sentence unless they ask.',
  'Let them describe it; if it is unclear what happened, ask one short question in Traditional Chinese.',
  'Then say exactly one sentence that starts with "回報已記錄：" followed by a one-sentence Traditional Chinese summary of what they reported, and briefly ask if there is anything else (unless they already asked to end the call).',
  'The app saves the report when it hears that phrase, so say it only for such a report and never for anything else.'
].join(' ');

const reportState = {
  turns: [], // { speaker, text, savedLen } of this call, in order
  intentIdx: -1, // turn where the user asked to report and no report has been stored since
  confirmIdx: -1, // assistant turn holding a confirmation that is not stored yet
  settleTimerId: null,
  // Snapshot captured the instant GPT-Live opens (before pausing or opening the modal alters the screen)
  frozenAtOpen: null
};

export function loadIssueReports() {
  try {
    const parsed = JSON.parse(safeStorage.getItem(ISSUE_REPORTS_LS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((r) => r && typeof r === 'object') : [];
  } catch (e) {
    return [];
  }
}

// True only when the list really reached the device's storage (not just this session's memory)
function persistIssueReports(list) {
  const json = JSON.stringify(list);
  safeStorage.setItem(ISSUE_REPORTS_LS_KEY, json);
  try {
    return window.localStorage.getItem(ISSUE_REPORTS_LS_KEY) === json;
  } catch (e) {
    return false;
  }
}

export function deleteIssueReport(id) {
  persistIssueReports(loadIssueReports().filter((r) => String(r.id) !== String(id)));
}

function describeReportContext() {
  const pack = state.currentPack;
  const total = pack?.items?.length || 0;
  const snap = getCurrentSentenceSnapshot();
  const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true;
  return [
    APP_VERSION,
    pack ? `教材「${pack.name || '未命名'}」第 ${state.currentIndex + 1}/${total} 句` : '沒有教材',
    snap?.en ? `句子：${snap.en.slice(0, 80)}` : '',
    `播放：${describePlaybackSnapshot()}`,
    `視窗 ${window.innerWidth}×${window.innerHeight}${standalone ? '（主畫面 App）' : ''}`
  ].filter(Boolean).join('｜');
}

function captureFrozenSnapshot() {
  if (typeof liveCallbacks.onCaptureSnapshot === 'function') {
    try {
      const snap = liveCallbacks.onCaptureSnapshot();
      if (snap && typeof snap === 'object') return snap;
    } catch (e) {}
  }
  return {
    atMs: Date.now(),
    context: describeReportContext(),
    lines: [],
    keys: keyEventLogs.slice(0, 15),
    diag: (Array.isArray(window.__diagLogs) ? window.__diagLogs : []).slice(0, 20)
  };
}

export function storeQuickBugSnapshot(captured, note = '') {
  const snap = captured && typeof captured === 'object' ? captured : captureFrozenSnapshot();
  const atMs = Number(snap.atMs) || Date.now();
  const statusShort = snap.statusText ? `｜${snap.statusText}` : '';
  const idxText = state.currentPack?.items?.length ? `#${state.currentIndex + 1}` : '無教材';
  const noteText = String(note || '').trim();
  const summary = `現場快照（${idxText}${statusShort}）`.slice(0, 200);
  const snapshotLines = Array.isArray(snap.lines) ? snap.lines.slice() : [];
  if (noteText) snapshotLines.unshift(`觸發方式：${noteText}`);

  const report = {
    id: String(atMs),
    atMs,
    launchId: window.__diagLaunchId || null,
    kind: 'snapshot',
    confirmed: true,
    summary,
    transcript: [],
    context: snap.context || describeReportContext(),
    snapshot: snapshotLines,
    diag: Array.isArray(snap.diag) ? snap.diag.slice(0, 20) : (Array.isArray(window.__diagLogs) ? window.__diagLogs : []).slice(0, 20),
    keys: Array.isArray(snap.keys) ? snap.keys.slice(0, 15) : keyEventLogs.slice(0, 15)
  };
  const list = loadIssueReports();
  list.unshift(report);
  if (list.length > ISSUE_REPORTS_MAX) list.length = ISSUE_REPORTS_MAX;
  const saved = persistIssueReports(list);
  return { ok: saved, report };
}

function storeIssueReport({ confirmed, summary, fromIdx, toIdx }) {
  const transcript = reportState.turns
    .slice(Math.max(0, fromIdx), toIdx + 1)
    .slice(-14)
    .map((t) => ({
      who: t.speaker === 'user' ? '你' : 'GPT',
      text: String(t.text || '').trim().slice(0, 600),
      atMs: Number(t.startedAtMs) || 0,
      waitMs: Number.isFinite(t.waitMs) ? t.waitMs : null
    }))
    .filter((t) => t.text);
  const userWords = transcript
    .filter((t) => t.who === '你' && t.text !== AUTO_EXPLAIN_TURN_TEXT && t.text !== REPORT_BUTTON_TURN_TEXT)
    .map((t) => t.text)
    .join(' ')
    .trim();
  // Without the model's confirmation there has to be something the user actually said
  if (!confirmed && !userWords) return;

  const frozen = reportState.frozenAtOpen || captureFrozenSnapshot();
  const report = {
    id: String(Date.now()),
    atMs: Date.now(),
    frozenAtMs: Number(frozen?.atMs) || Date.now(),
    launchId: window.__diagLaunchId || null,
    kind: 'voice',
    confirmed: Boolean(confirmed),
    summary: (summary || userWords || '（沒有聽到內容）').slice(0, 200),
    transcript,
    context: frozen?.context || describeReportContext(),
    snapshot: Array.isArray(frozen?.lines) ? frozen.lines.slice() : [],
    diag: (Array.isArray(window.__diagLogs) ? window.__diagLogs : []).slice(0, 20),
    keys: Array.isArray(frozen?.keys) && frozen.keys.length ? frozen.keys.slice(0, 15) : keyEventLogs.slice(0, 15)
  };
  const list = loadIssueReports();
  list.unshift(report);
  if (list.length > ISSUE_REPORTS_MAX) list.length = ISSUE_REPORTS_MAX;
  const saved = persistIssueReports(list);

  if (saved) {
    appendSystemTranscriptNote(`🐞 已記錄回報${confirmed ? '' : '（未確認，保留你說的原話）'}：${report.summary}`, 'emerald');
    showGiantHud('🐞', '已記錄回報', report.summary, 'border-emerald-400/90');
    if (typeof window.logDiag === 'function') window.logDiag('INFO', `語音回報已記錄：${report.summary}`);
    return;
  }
  appendSystemTranscriptNote('⚠️ 回報沒能存進這台裝置（儲存空間可能已滿），關掉 App 後會消失', 'rose');
  if (typeof window.logDiag === 'function') window.logDiag('WARN', `語音回報無法寫入儲存空間：${report.summary}`);
  // The model has just said it was recorded: have it take that back
  sendDataChannelEvent({
    type: 'session.commentary.append',
    delegation_id: null,
    content: 'The app could not save that report on this device. Tell the user so in one short Traditional Chinese sentence.'
  });
}

function clearReportSettleTimer() {
  if (reportState.settleTimerId) {
    clearTimeout(reportState.settleTimerId);
    reportState.settleTimerId = null;
  }
}

function saveConfirmedReport() {
  clearReportSettleTimer();
  const idx = reportState.confirmIdx;
  reportState.confirmIdx = -1;
  const turn = reportState.turns[idx];
  if (!turn) return;
  const fresh = turn.text.slice(turn.savedLen || 0);
  const match = REPORT_CONFIRM_RE.exec(fresh);
  if (!match) return;
  turn.savedLen = turn.text.length;
  const summary = fresh
    .slice(match.index + match[0].length)
    .replace(/^[\s:：,，、。.\-—]+/, '')
    .split(/[。\n！？!?]/)[0]
    .trim();
  const fromIdx = reportState.intentIdx >= 0 ? reportState.intentIdx : idx - 6;
  reportState.intentIdx = -1;
  storeIssueReport({ confirmed: true, summary, fromIdx, toIdx: idx });
}

// ==========================================
// HANG UP BY VOICE (SEMANTIC + CLIENT FALLBACK)
// ==========================================
// 1) Semantic path (primary): GPT-Live hears the full audio and context (so it understands
//    "先這樣", "我們就結束通話", "沒問題了謝謝", or clipped ASR like "掰。") and ends its farewell
//    with the fixed phrase "通話結束。". Watching the assistant transcript lets the model finish
//    speaking (and finish any "回報已記錄：..." confirmation) before hanging up.
const END_CALL_RULE = [
  'Call hangup rule: if the user clearly wants to end this call (for example saying goodbye, "掰掰", "先這樣", "不聊了", "掛電話", "結束通話", "沒問題了謝謝", "I\'m good, bye" — NOT when merely asking how to say or use a farewell phrase in English),',
  'first finish any pending "回報已記錄：..." sentence (ending with "。") if needed, then say a brief farewell and end your turn with the exact phrase "通話結束。"',
  'The app hangs up automatically when it hears "通話結束", so say that exact phrase ONLY when ending the call and never quote or use it in any other situation.'
].join(' ');
// Matched at the end of the assistant's turn (tolerates simplified chars and a short trailing bye)
const ASSISTANT_FAREWELL_RE = /通[話话][結结]束(?:[了囉啦喔嘍哦吧]|(?:[掰拜]{1,3}|再[見见]|byebye|bye)[了囉啦喔嘍哦吧]?)?$/;
// Wait long enough for the spoken "通話結束" WebRTC audio to finish playing cleanly
const ASSISTANT_FAREWELL_GRACE_MS = 2200;

// 2) Client fallback: catches direct farewells even if the model forgets to say "通話結束".
//    Checked on the user's words with spaces and punctuation removed:
//    - Multi-syllable farewells ("掰掰", "拜拜", "bye bye") may end a short turn.
//    - Single-word farewells ("掰", "bye", "goodbye") must be the entire turn (optional short
//      lead-in) so sentences like "She waved goodbye." or "把這個掰開" do not hang up.
const FAREWELL_RE = /(?:[掰拜]{2,3}[了囉啦喔嘍哦]?|byebye)$/;
const FAREWELL_STANDALONE_RE = /^(?:好[的了啦囉喔]?|那|先|嗯|哦|喔|謝[謝啦]?|ok(?:ay)?|thanks?|thankyou|alright){0,2}(?:掰[了囉啦喔嘍哦]?|(?:good)?bye)$/;
const FAREWELL_MAX_TURN_CHARS = 30;
// Merge consecutive user fragments split by a brief full-duplex assistant interjection (e.g. "!")
const FAREWELL_MERGE_WINDOW_MS = 3000;
const FAREWELL_BRIDGE_MAX_CHARS = 4;
// Wait this long for more words before hanging up on the client fallback
const FAREWELL_GRACE_MS = 1200;
let farewellTimerId = null;
let farewellSource = null; // 'user' | 'assistant' | null

function normalizeFarewellText(text) {
  return String(text || '').toLowerCase().replace(/[\s。，、！？!?,.~～…\-—'"’‘“”「」]/g, '');
}

function clearFarewellTimer() {
  if (farewellTimerId) {
    clearTimeout(farewellTimerId);
    farewellTimerId = null;
  }
  farewellSource = null;
}

function scheduleFarewell(source, delayMs) {
  clearFarewellTimer();
  farewellSource = source;
  farewellTimerId = setTimeout(() => endCallByVoice(source), delayMs);
}

async function endCallByVoice(source = 'user') {
  farewellTimerId = null;
  farewellSource = null;
  if (liveState.status !== 'active' && liveState.status !== 'standby') return;
  // Save any pending confirmed voice report before closing so logs/transcript stay in order
  if (reportState.confirmIdx >= 0) saveConfirmedReport();
  const isSemantic = source === 'assistant';
  appendSystemTranscriptNote(isSemantic ? '👋 聽到「通話結束」，結束通話' : '👋 聽到「掰掰」，結束通話', 'emerald');
  if (typeof window.logDiag === 'function') {
    window.logDiag('INFO', isSemantic ? 'GPT-Live：語意判斷結束通話（聽到「通話結束」）' : 'GPT-Live：聽到「掰掰」，結束通話');
  }
  // Ends the call, settles the cost, closes the panel and resumes playback if it was running
  await closeGptLiveModal();
}

function matchesUserFarewell(text) {
  const norm = normalizeFarewellText(text);
  if (!norm || norm.length > FAREWELL_MAX_TURN_CHARS) return false;
  return FAREWELL_RE.test(norm) || FAREWELL_STANDALONE_RE.test(norm);
}

function getRecentUserFarewellText(turns, nowMs) {
  const last = turns[turns.length - 1];
  if (!last || last.speaker !== 'user') return '';
  if (last.text.startsWith('[文字]')) return last.text;
  let combined = last.text;
  let anchorMs = last.updatedAtMs || nowMs;
  let mergedUsers = 0;
  for (let i = turns.length - 2; i >= 0 && mergedUsers < 2; i--) {
    const t = turns[i];
    if (t.speaker === 'assistant') {
      if (normalizeFarewellText(t.text).length > FAREWELL_BRIDGE_MAX_CHARS) break;
      continue;
    }
    if (t.text.startsWith('[文字]')) break;
    if (anchorMs - (t.updatedAtMs || 0) > FAREWELL_MERGE_WINDOW_MS) break;
    combined = `${t.text} ${combined}`;
    anchorMs = t.updatedAtMs || anchorMs;
    mergedUsers += 1;
  }
  return combined;
}

function checkFarewell(userTurnText, recentUserText = '') {
  // User talking again always cancels any pending hangup (including an assistant closing timer)
  clearFarewellTimer();
  if (liveState.status !== 'active' && liveState.status !== 'standby') return;
  if (!matchesUserFarewell(userTurnText) && (!recentUserText || !matchesUserFarewell(recentUserText))) return;
  scheduleFarewell('user', FAREWELL_GRACE_MS);
}

function extractAssistantFarewellTail(text) {
  const s = String(text || '');
  // Ignore the "回報已記錄：...。" summary sentence so reporting a bug about "通話結束" does not hang up
  const re = new RegExp(REPORT_CONFIRM_RE.source, 'g');
  let lastMatch = null;
  let m;
  while ((m = re.exec(s)) !== null) lastMatch = m;
  if (!lastMatch) return s;
  const afterConfirm = s.slice(lastMatch.index + lastMatch[0].length);
  const breakIdx = afterConfirm.search(/[。\n！？!?]/);
  return breakIdx >= 0 ? afterConfirm.slice(breakIdx + 1) : '';
}

function checkAssistantFarewell(assistantTurnText) {
  // Never cancel an already-armed user farewell fallback when the assistant speaks back
  if (farewellSource === 'user') return;
  if (farewellSource === 'assistant') clearFarewellTimer();
  if (liveState.status !== 'active' && liveState.status !== 'standby') return;
  const norm = normalizeFarewellText(extractAssistantFarewellTail(assistantTurnText));
  if (!norm || !ASSISTANT_FAREWELL_RE.test(norm)) return;
  scheduleFarewell('assistant', ASSISTANT_FAREWELL_GRACE_MS);
}

// Called for every piece of transcript. sameBubble: it continues the bubble shown last.
// waitMs: for GPT's first piece after the user's words, how long that took (see REPLY TIMING).
function trackReportTurn(speaker, chunk, sameBubble, nowMs = Date.now(), waitMs = null) {
  const turns = reportState.turns;
  let idx = turns.length - 1;
  if (!sameBubble || idx < 0 || turns[idx].speaker !== speaker) {
    turns.push({ speaker, text: '', savedLen: 0, startedAtMs: nowMs, updatedAtMs: nowMs, waitMs: null });
    idx = turns.length - 1;
  }
  const turn = turns[idx];
  turn.text += chunk;
  turn.updatedAtMs = nowMs;
  if (waitMs !== null && turn.waitMs === null) turn.waitMs = Math.round(waitMs);

  if (speaker === 'user') {
    // The user talking again means the confirming sentence is over
    if (reportState.confirmIdx >= 0) saveConfirmedReport();
    if (reportState.intentIdx < 0 && REPORT_INTENT_RE.test(turn.text)) reportState.intentIdx = idx;
    checkFarewell(turn.text, getRecentUserFarewellText(turns, nowMs));
    return;
  }
  if (reportState.confirmIdx < 0 && REPORT_CONFIRM_RE.test(turn.text.slice(turn.savedLen || 0))) {
    reportState.confirmIdx = idx;
  }
  if (reportState.confirmIdx === idx) {
    clearReportSettleTimer();
    reportState.settleTimerId = setTimeout(saveConfirmedReport, REPORT_SETTLE_MS);
  }
  checkAssistantFarewell(turn.text);
}

// The call is ending: store what is still waiting. A report the user started but the model never
// confirmed (call dropped, phrase not said) is kept with the user's own words.
function flushReportsAtCallEnd() {
  if (reportState.confirmIdx >= 0) saveConfirmedReport();
  clearReportSettleTimer();
  if (reportState.intentIdx >= 0) {
    const fromIdx = reportState.intentIdx;
    reportState.intentIdx = -1;
    storeIssueReport({ confirmed: false, summary: '', fromIdx, toIdx: reportState.turns.length - 1 });
  }
  reportState.turns = [];
  reportState.confirmIdx = -1;
}

// One line of a stored report's conversation: "[14:03:25 等2.8秒] GPT：…". Reports stored before the
// times were kept have none and print as "GPT：…".
export function formatReportTranscriptLine(t) {
  const atMs = Number(t?.atMs) || 0;
  const wait = Number.isFinite(t?.waitMs) ? ` 等${formatWaitSec(t.waitMs)}秒` : '';
  const stamp = atMs > 0 ? `[${formatClock(atMs)}${wait}] ` : '';
  return `${stamp}${t?.who || ''}：${t?.text || ''}`;
}

// Text for the diagnostic report, newest first
export function formatIssueReportsLines(reports = loadIssueReports()) {
  if (!Array.isArray(reports) || reports.length === 0) return ['（無）'];
  const lines = [];
  reports.forEach((r, i) => {
    const isSnap = r.kind === 'snapshot';
    const tag = isSnap ? '[現場快照]' : '[語音回報]';
    const unconfirmed = !isSnap && !r.confirmed ? '｜未確認（通話結束前沒有聽到確認句）' : '';
    const frozenNote = !isSnap && Number(r.frozenAtMs) > 0 && Math.abs(Number(r.frozenAtMs) - Number(r.atMs || 0)) > 1500
      ? `（現場凍結於 ${new Date(Number(r.frozenAtMs)).toLocaleTimeString()}）`
      : '';
    lines.push(`#${i + 1} ${tag} ${new Date(Number(r.atMs) || 0).toLocaleString()}${frozenNote}${unconfirmed}`);
    lines.push(`摘要：${r.summary || ''}`);
    lines.push(`情境：${r.context || ''}`);
    if (Array.isArray(r.snapshot) && r.snapshot.length) {
      lines.push('當時凍結的畫面與設定快照：');
      r.snapshot.forEach((s) => lines.push(`  ${s}`));
    }
    if (Array.isArray(r.transcript) && r.transcript.length) {
      lines.push('對話：');
      r.transcript.forEach((t) => lines.push(`  ${formatReportTranscriptLine(t)}`));
    }
    if (Array.isArray(r.keys) && r.keys.length) {
      lines.push('當時最近的按鍵事件（新到舊）：');
      r.keys.forEach((k) => lines.push(`  ${k}`));
    }
    if (Array.isArray(r.diag) && r.diag.length) {
      lines.push('當時最近的診斷紀錄（新到舊）：');
      r.diag.forEach((d) => lines.push(`  ${d}`));
    }
    lines.push('');
  });
  return lines;
}

// ==========================================
// PERSISTED CONFIG & LOCAL BALANCE LEDGER
// ==========================================
function loadGptLiveConfig() {
  const defaults = {
    model: 'gpt-live-1.1',
    voice: 'marin',
    standbySec: 20,
    useCurrentSentence: true,
    instructions: DEFAULT_LIVE_INSTRUCTIONS,
    endpoint: DEFAULT_LIVE_ENDPOINT
  };
  try {
    const raw = safeStorage.getItem(GPT_LIVE_CONFIG_LS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      model: parsed.model === 'gpt-live-1' ? 'gpt-live-1' : 'gpt-live-1.1',
      voice: typeof parsed.voice === 'string' && parsed.voice ? parsed.voice : 'marin',
      standbySec: Number.isFinite(Number(parsed.standbySec)) ? Number(parsed.standbySec) : 20,
      useCurrentSentence: parsed.useCurrentSentence !== false,
      instructions: typeof parsed.instructions === 'string' && parsed.instructions.trim()
        ? parsed.instructions.trim()
        : DEFAULT_LIVE_INSTRUCTIONS,
      endpoint: typeof parsed.endpoint === 'string' && parsed.endpoint.trim()
        ? parsed.endpoint.trim()
        : DEFAULT_LIVE_ENDPOINT
    };
  } catch (e) {
    return defaults;
  }
}

function readConfigFromUI() {
  const model = document.getElementById('selectGptLiveModel')?.value || 'gpt-live-1.1';
  const voice = document.getElementById('selectGptLiveVoice')?.value || 'marin';
  const standbySec = Number(document.getElementById('selectGptLiveStandby')?.value || 0);
  const useCurrentSentence = Boolean(document.getElementById('chkGptLiveUseCurrentSentence')?.checked);
  const instructions = (document.getElementById('textareaGptLiveInstructions')?.value || '').trim() || DEFAULT_LIVE_INSTRUCTIONS;
  const endpoint = (document.getElementById('inputGptLiveEndpoint')?.value || '').trim() || DEFAULT_LIVE_ENDPOINT;
  return { model, voice, standbySec, useCurrentSentence, instructions, endpoint };
}

function saveGptLiveConfigFromUI({ preserveUseCurrentSentence = false } = {}) {
  const cfg = readConfigFromUI();
  if (preserveUseCurrentSentence) {
    const saved = loadGptLiveConfig();
    safeStorage.setItem(GPT_LIVE_CONFIG_LS_KEY, JSON.stringify({ ...cfg, useCurrentSentence: saved.useCurrentSentence }));
  } else {
    safeStorage.setItem(GPT_LIVE_CONFIG_LS_KEY, JSON.stringify(cfg));
  }
  return cfg;
}

function applyConfigToUI(cfg) {
  const modelEl = document.getElementById('selectGptLiveModel');
  const voiceEl = document.getElementById('selectGptLiveVoice');
  const standbyEl = document.getElementById('selectGptLiveStandby');
  const chkEl = document.getElementById('chkGptLiveUseCurrentSentence');
  const instEl = document.getElementById('textareaGptLiveInstructions');
  const endEl = document.getElementById('inputGptLiveEndpoint');

  if (modelEl) modelEl.value = cfg.model;
  if (voiceEl) voiceEl.value = cfg.voice;
  if (standbyEl) standbyEl.value = String(cfg.standbySec);
  if (chkEl) chkEl.checked = Boolean(cfg.useCurrentSentence);
  if (instEl) instEl.value = cfg.instructions;
  if (endEl) endEl.value = cfg.endpoint;
}

function loadBillingLedger() {
  const defaults = {
    balanceUsd: null,
    totalSpentUsd: 0,
    sessionCount: 0,
    lastCallCostUsd: null,
    lastCallSummary: null,
    updatedAt: 0
  };
  try {
    const raw = safeStorage.getItem(GPT_LIVE_LEDGER_LS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    let lastCallSummary = null;
    if (p.lastCallSummary && typeof p.lastCallSummary === 'object') {
      const s = p.lastCallSummary;
      lastCallSummary = {
        elapsedSec: Number.isFinite(Number(s.elapsedSec)) ? Math.max(0, Number(s.elapsedSec)) : 0,
        activeSec: Number.isFinite(Number(s.activeSec)) ? Math.max(0, Number(s.activeSec)) : 0,
        standbySec: Number.isFinite(Number(s.standbySec)) ? Math.max(0, Number(s.standbySec)) : 0,
        billableActiveSec: Number.isFinite(Number(s.billableActiveSec)) ? Math.max(0, Number(s.billableActiveSec)) : 0,
        reportedSeconds: (s.reportedSeconds !== null && s.reportedSeconds !== undefined && Number.isFinite(Number(s.reportedSeconds)))
          ? Math.max(0, Number(s.reportedSeconds))
          : null,
        savedUsd: Number.isFinite(Number(s.savedUsd)) ? Math.max(0, Number(s.savedUsd)) : 0
      };
    }
    return {
      balanceUsd: (p.balanceUsd === null || p.balanceUsd === undefined || !Number.isFinite(Number(p.balanceUsd)))
        ? null
        : Math.max(0, Number(p.balanceUsd)),
      totalSpentUsd: Number.isFinite(Number(p.totalSpentUsd)) ? Math.max(0, Number(p.totalSpentUsd)) : 0,
      sessionCount: Number.isFinite(Number(p.sessionCount)) ? Math.max(0, Math.floor(Number(p.sessionCount))) : 0,
      lastCallCostUsd: (p.lastCallCostUsd === null || p.lastCallCostUsd === undefined || !Number.isFinite(Number(p.lastCallCostUsd)))
        ? null
        : Math.max(0, Number(p.lastCallCostUsd)),
      lastCallSummary,
      updatedAt: Number(p.updatedAt) || 0
    };
  } catch (e) {
    return defaults;
  }
}

function saveBillingLedger(ledger) {
  ledger.updatedAt = Date.now();
  safeStorage.setItem(GPT_LIVE_LEDGER_LS_KEY, JSON.stringify(ledger));
}

// ==========================================
// REAL-TIME BILLING CALCULATOR
// ==========================================
function resetBillingTrackers() {
  liveState.hasEstablishedWebRtc = false;
  liveState.sessionSettled = false;
  liveState.activeMs = 0;
  liveState.standbyMs = 0;
  liveState.currentPhase = null;
  liveState.phaseStartedAtMs = 0;
  liveState.reportedSeconds = null;
  liveState.serverActiveSec = null;
  liveState.serverStandbySec = null;
  liveState.contextRatio = null;
}

function flushCurrentBillingPhase(nowMs = Date.now()) {
  if (!liveState.currentPhase || liveState.phaseStartedAtMs <= 0) return;
  const delta = Math.max(0, nowMs - liveState.phaseStartedAtMs);
  if (liveState.currentPhase === 'active') liveState.activeMs += delta;
  else if (liveState.currentPhase === 'standby') liveState.standbyMs += delta;
  liveState.phaseStartedAtMs = nowMs;
}

function switchBillingPhase(nextPhase, nowMs = Date.now()) {
  if (liveState.currentPhase === nextPhase) return;
  flushCurrentBillingPhase(nowMs);
  liveState.currentPhase = nextPhase;
  liveState.phaseStartedAtMs = nowMs;
}

function applyServerUsagePayload(usage) {
  if (!usage || typeof usage !== 'object') return;
  const totalSecs = Number(usage.seconds);
  if (Number.isFinite(totalSecs) && totalSecs >= 0) {
    liveState.reportedSeconds = totalSecs;
  }
  const activeSecs = Number(usage.active_seconds);
  if (Number.isFinite(activeSecs) && activeSecs >= 0) {
    liveState.serverActiveSec = activeSecs;
  }
  const standbySecs = Number(usage.standby_seconds);
  if (Number.isFinite(standbySecs) && standbySecs >= 0) {
    liveState.serverStandbySec = standbySecs;
  }
}

function computeLiveBillingSnapshot(nowMs = Date.now()) {
  let actMs = liveState.activeMs;
  let stbyMs = liveState.standbyMs;
  if (liveState.currentPhase && liveState.phaseStartedAtMs > 0) {
    const delta = Math.max(0, nowMs - liveState.phaseStartedAtMs);
    if (liveState.currentPhase === 'active') actMs += delta;
    else if (liveState.currentPhase === 'standby') stbyMs += delta;
  }

  const localActiveSec = actMs / 1000;
  const localStandbySec = stbyMs / 1000;
  let activeSec = Number.isFinite(liveState.serverActiveSec) ? liveState.serverActiveSec : localActiveSec;
  const standbySec = Number.isFinite(liveState.serverStandbySec) ? liveState.serverStandbySec : localStandbySec;

  if (
    Number.isFinite(liveState.reportedSeconds) &&
    !Number.isFinite(liveState.serverActiveSec) &&
    standbySec < 0.5
  ) {
    activeSec = Math.max(activeSec, liveState.reportedSeconds);
  }

  const billableActiveSec = liveState.hasEstablishedWebRtc
    ? Math.max(MIN_INITIAL_ACTIVE_SEC, activeSec)
    : activeSec;

  const costUsd = (billableActiveSec / 60) * ACTIVE_RATE_PER_MIN + (standbySec / 60) * STANDBY_RATE_PER_MIN;
  const withoutStandbyUsd = (Math.max(liveState.hasEstablishedWebRtc ? MIN_INITIAL_ACTIVE_SEC : 0, activeSec + standbySec) / 60) * ACTIVE_RATE_PER_MIN;
  const savedUsd = Math.max(0, withoutStandbyUsd - costUsd);
  const elapsedSec = liveState.startedAtMs > 0 ? Math.max(0, (nowMs - liveState.startedAtMs) / 1000) : 0;

  return {
    elapsedSec,
    activeSec,
    standbySec,
    billableActiveSec,
    reportedSeconds: liveState.reportedSeconds,
    costUsd,
    costTwd: costUsd * usdToTwd(),
    savedUsd
  };
}

function finalizeLiveSessionBilling(reason = 'closed') {
  if (liveState.sessionSettled || !liveState.hasEstablishedWebRtc) return;
  liveState.sessionSettled = true;
  flushCurrentBillingPhase();
  liveState.currentPhase = null;

  const snap = computeLiveBillingSnapshot();
  const ledger = loadBillingLedger();
  ledger.totalSpentUsd = Number((ledger.totalSpentUsd + snap.costUsd).toFixed(6));
  ledger.sessionCount += 1;
  ledger.lastCallCostUsd = snap.costUsd;
  ledger.lastCallSummary = {
    elapsedSec: snap.elapsedSec,
    activeSec: snap.activeSec,
    standbySec: snap.standbySec,
    billableActiveSec: snap.billableActiveSec,
    reportedSeconds: Number.isFinite(snap.reportedSeconds) ? snap.reportedSeconds : null,
    savedUsd: snap.savedUsd
  };
  if (ledger.balanceUsd !== null) {
    ledger.balanceUsd = Math.max(0, Number((ledger.balanceUsd - snap.costUsd).toFixed(6)));
  }
  saveBillingLedger(ledger);
  renderBalanceLedgerUI();
  // Also counted in the monthly total shown in AI settings
  recordSpend('gptLive', { usd: snap.costUsd });

  appendSettlementCard(snap, ledger, reason);
  if (typeof window.logDiag === 'function') {
    window.logDiag(
      'INFO',
      `GPT-Live 結算 (${reason})：Active ${Math.round(snap.activeSec)}s / Standby ${Math.round(snap.standbySec)}s，預估 $${snap.costUsd.toFixed(4)}`
    );
  }
}

// ==========================================
// CURRENT SENTENCE CONTEXT & UI HELPERS
// ==========================================
function buildSentenceSnapshotAt(index, isPrevious = false) {
  const item = state.currentPack?.items?.[index];
  if (!item) return null;
  const cleanEn = String(item.en || '').replace(/^\d+[\.\)、\-\s]+/, '').trim();
  const cleanZh = String(item.zh || '').trim();
  return {
    index,
    idxLabel: `#${formatIdx(index + 1)}`,
    en: cleanEn,
    zh: cleanZh,
    isPrevious: Boolean(isPrevious)
  };
}

function getCurrentSentenceSnapshot() {
  return buildSentenceSnapshotAt(state.currentIndex, false);
}

function getTopicSentenceSnapshot() {
  if (liveState.topicSentence && liveState.topicSentence.en) {
    return liveState.topicSentence;
  }
  return getCurrentSentenceSnapshot();
}

function buildExplainCommentary(snap, userPrompt = '什麼意思') {
  if (snap && snap.en) {
    return `The user asks "${userPrompt}" about this English sentence (${snap.idxLabel}): "${snap.en}". Please immediately explain aloud in concise, natural Traditional Chinese (Taiwan): what the sentence means, 1-2 key words/phrases, and its tone or workplace nuance. Then briefly ask if they have any follow-up questions.`;
  }
  return `User asks: "${userPrompt}". Please respond aloud concisely in Traditional Chinese (Taiwan).`;
}

// GPT-Live defaults to client delegation when `delegation` is omitted: without an explicit policy
// telling the model no backend exists, it may emit `session.delegation.created` and stall with
// fillers like "稍等一下我幫你查" / "我在整理一下" waiting forever for a backend result.
function buildNoDelegationRule(model = 'gpt-live-1.1') {
  const neverDirective = model === 'gpt-live-1'
    ? 'Do not generate <|SpawnThinking|> for any request.'
    : 'Do not delegate to the backend for any request.';
  return [
    'Delegation policy:',
    'Backend tools: None. This session runs standalone with no backend agent, database, note-taking tool, or web search connected.',
    neverDirective,
    'Always answer every question or confirm every app feedback report directly and immediately yourself.',
    'Never ask the user to wait or say you are checking, looking up, organizing, or saving something in the background (such as "稍等一下我幫你查", "還沒好再一下", "我在整理一下", or "快好了再等一下").',
    'If a question truly requires live internet data you cannot access, say so briefly right away instead of delegating or pretending to search.'
  ].join(' ');
}

function buildEffectiveInstructions(cfg, opts = {}) {
  const noDelegationRule = buildNoDelegationRule(cfg?.model);
  if (opts.reportMode) {
    return `${REPORT_MODE_INSTRUCTIONS}\n${REPORT_RULE}\n${END_CALL_RULE}\n${noDelegationRule}`;
  }
  let text = cfg.instructions || DEFAULT_LIVE_INSTRUCTIONS;
  const includeSentence = Boolean(opts.forceIncludeSentence || cfg.useCurrentSentence);
  const snap = includeSentence ? (opts.topicSentence || getTopicSentenceSnapshot()) : null;

  if (snap && snap.en) {
    if (opts.autoPrompt) {
      text += `\nThe learner just tapped a quick-explain button asking "${opts.autoPrompt}" for sentence (${snap.idxLabel}): "${snap.en}"${snap.zh ? ` (Reference translation: ${snap.zh})` : ''}. Speak immediately in natural, concise Traditional Chinese (Taiwan) to explain its meaning, 1-2 key phrases, and usage tone, then invite follow-up questions.`;
    } else {
      text += `\nCurrent practice sentence (${snap.idxLabel}): "${snap.en}"${snap.zh ? ` (Meaning: ${snap.zh})` : ''}. Start by greeting briefly and inviting the learner to practice or discuss this sentence.`;
    }
  }
  // Always added, also behind instructions the user has rewritten
  return `${text}\n${REPORT_RULE}\n${END_CALL_RULE}\n${noDelegationRule}`;
}

function renderCurrentSentencePreview() {
  const el = document.getElementById('gptLiveCurrentSentencePreview');
  if (!el) return;
  const isReport = Boolean(liveState.reportMode);
  const inCall = liveState.status !== 'idle';
  const box = document.getElementById('gptLiveCurrentSentenceBox');
  if (box) {
    ['bg-sky-950/30', 'border-sky-500/30'].forEach((c) => box.classList.toggle(c, !isReport));
    ['bg-amber-950/30', 'border-amber-500/40'].forEach((c) => box.classList.toggle(c, isReport));
  }
  document.getElementById('gptLiveSentenceOptRow')?.classList.toggle('hidden', isReport && inCall);
  if (isReport) {
    el.textContent = inCall
      ? '🐞 回報問題'
      : '🐞 回報流程（不帶主題；勾選上方可改練本句）';
    return;
  }
  const snap = getTopicSentenceSnapshot();
  if (!snap || !snap.en) {
    el.textContent = '目前教材尚無句子';
    return;
  }
  el.textContent = snap.isPrevious
    ? `⏮️ 上一句 ${snap.idxLabel} ${snap.en}`
    : `${snap.idxLabel} ${snap.en}`;
}

function showLiveAlert(msg = '') {
  const box = document.getElementById('gptLiveAlertBox');
  if (!box) return;
  if (!msg) {
    box.classList.add('hidden');
    box.textContent = '';
    return;
  }
  box.classList.remove('hidden');
  box.textContent = msg;
}

function formatDurationMMSS(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function renderBalanceLedgerUI() {
  const balEl = document.getElementById('gptLiveBalanceText');
  const cumEl = document.getElementById('gptLiveCumulativeText');
  const ledger = loadBillingLedger();

  if (balEl) {
    if (ledger.balanceUsd === null) {
      balEl.textContent = '未設定（可點設餘額）';
      balEl.className = 'font-mono text-xs font-bold text-slate-400';
    } else {
      const liveDelta = (liveState.hasEstablishedWebRtc && !liveState.sessionSettled)
        ? computeLiveBillingSnapshot().costUsd
        : 0;
      const previewBal = Math.max(0, ledger.balanceUsd - liveDelta);
      balEl.textContent = `$${previewBal.toFixed(4)}`;
      if (previewBal < 0.5) {
        balEl.className = 'font-mono text-xs font-black text-rose-400';
      } else if (previewBal < 2.0) {
        balEl.className = 'font-mono text-xs font-black text-amber-300';
      } else {
        balEl.className = 'font-mono text-xs font-black text-emerald-300';
      }
    }
  }

  if (cumEl) {
    cumEl.textContent = `累計 ${ledger.sessionCount} 通・$${ledger.totalSpentUsd.toFixed(3)}`;
  }
}

function updateLiveTimerAndCostUI() {
  const timerEl = document.getElementById('gptLiveTimerText');
  const costEl = document.getElementById('gptLiveCostText');
  const liveUsdEl = document.getElementById('gptLiveLiveCostUsd');
  const liveTwdEl = document.getElementById('gptLiveLiveCostTwd');
  const breakdownEl = document.getElementById('gptLivePhaseBreakdown');

  if (liveState.status === 'idle') {
    const ledger = loadBillingLedger();
    const last = ledger.lastCallSummary;
    if (timerEl) {
      timerEl.textContent = last ? formatDurationMMSS(last.elapsedSec) : '00:00';
    }
    if (costEl) {
      if (last && Number.isFinite(last.reportedSeconds)) {
        costEl.textContent = `上通計費 ${last.reportedSeconds}s｜Active $0.05/分`;
      } else {
        costEl.textContent = 'Active $0.05/分｜Standby $0.02/分';
      }
    }
    if (liveUsdEl) {
      liveUsdEl.textContent = ledger.lastCallCostUsd !== null
        ? `$${ledger.lastCallCostUsd.toFixed(4)}`
        : '$0.0000';
    }
    if (liveTwdEl) {
      liveTwdEl.textContent = ledger.lastCallCostUsd !== null
        ? `上通約 NT$${(ledger.lastCallCostUsd * usdToTwd()).toFixed(1)}`
        : '約 NT$0.0';
    }
    if (breakdownEl) {
      if (last) {
        const billNote = Number.isFinite(last.reportedSeconds)
          ? `（官方 ${last.reportedSeconds}s）`
          : `（計費 ${Math.round(last.billableActiveSec)}s）`;
        breakdownEl.textContent = `上通 Active ${formatDurationMMSS(last.activeSec)}｜Standby ${formatDurationMMSS(last.standbySec)}${billNote}`;
      } else {
        breakdownEl.textContent = 'Active 00:00｜Standby 00:00（建立最低計 15s）';
      }
    }
    renderBalanceLedgerUI();
    return;
  }

  const snap = computeLiveBillingSnapshot();
  if (timerEl) timerEl.textContent = formatDurationMMSS(snap.elapsedSec);
  if (costEl) {
    const ratioText = Number.isFinite(liveState.contextRatio)
      ? `上下文 ${Math.round(liveState.contextRatio * 100)}%`
      : (liveState.status === 'standby' ? 'Standby $0.02/分' : 'Active $0.05/分');
    const serverNote = Number.isFinite(snap.reportedSeconds) ? `｜官方 ${snap.reportedSeconds}s` : '';
    costEl.textContent = `${ratioText}${serverNote}`;
  }
  if (liveUsdEl) liveUsdEl.textContent = `$${snap.costUsd.toFixed(4)}`;
  if (liveTwdEl) liveTwdEl.textContent = `約 NT$${snap.costTwd.toFixed(1)}`;
  if (breakdownEl) {
    const savedPart = snap.savedUsd >= 0.0005 ? `｜已省 $${snap.savedUsd.toFixed(4)}` : '';
    breakdownEl.textContent = `Active ${formatDurationMMSS(snap.activeSec)}｜Standby ${formatDurationMMSS(snap.standbySec)}${savedPart}`;
  }
  renderBalanceLedgerUI();
}

// CALL VIEW: from dialing until the call has ended the panel fills the screen and shows only the
// topic sentence, the transcript in large text and the two call buttons (rules in styles.css), so it
// can be read at a glance while driving. The "☰ 設定" button brings the full panel back for this call.
function applyCallView() {
  const modal = document.getElementById('modalGptLive');
  if (!modal) return;
  const inCall = liveState.status !== 'idle';
  if (!inCall) liveState.callDetailsOpen = false;
  const largeView = inCall && !liveState.callDetailsOpen;
  const changed = modal.classList.contains('live-call-view') !== largeView;
  modal.classList.toggle('live-in-call', inCall);
  modal.classList.toggle('live-call-view', largeView);
  const btn = document.getElementById('btnGptLiveCallDetails');
  if (btn) btn.textContent = largeView ? '☰ 設定' : '🔠 大字';
  if (changed) {
    // The transcript box has a new height: stay on the newest words
    const list = document.getElementById('gptLiveTranscriptList');
    if (list) list.scrollTop = list.scrollHeight;
  }
}

function updateLiveStatusUI() {
  // Every status change passes through here: keep the screen on from dialing until the call has ended
  setScreenWakeLockHold('gpt-live', liveState.status !== 'idle');
  applyCallView();
  const dot = document.getElementById('gptLiveStatusDot');
  const text = document.getElementById('gptLiveStatusText');
  const sidBadge = document.getElementById('gptLiveSessionIdBadge');
  const btnCall = document.getElementById('btnGptLiveToggleCall');
  const iconCall = document.getElementById('iconGptLiveCall');
  const labelCall = document.getElementById('labelGptLiveCall');
  const btnMute = document.getElementById('btnGptLiveMute');
  const iconMute = document.getElementById('iconGptLiveMute');
  const labelMute = document.getElementById('labelGptLiveMute');
  const inputText = document.getElementById('inputGptLiveTextPrompt');
  const btnSendText = document.getElementById('btnGptLiveSendText');
  const btnInject = document.getElementById('btnGptLiveInjectSentence');

  const isConnected = liveState.status === 'active' || liveState.status === 'standby';
  const isClosing = liveState.status === 'closing';
  const mutedBanner = document.getElementById('btnGptLiveMutedBanner');
  const mutedBannerText = document.getElementById('gptLiveMutedBannerText');
  const mutedBannerAction = document.getElementById('gptLiveMutedBannerAction');

  const statusMap = {
    idle: { dot: 'bg-slate-500', label: '待命就緒', cls: 'text-slate-300' },
    connecting: {
      dot: 'bg-sky-400 animate-ping',
      label: liveState.connectingStageText || '建立 WebRTC 語音連線中...',
      cls: 'text-sky-300'
    },
    active: { dot: 'bg-emerald-400 animate-pulse', label: '通話中 (Active・全雙工可隨時插話)', cls: 'text-emerald-300' },
    standby: { dot: 'bg-amber-400 animate-pulse', label: '省費待命中 (Standby・開口即喚醒)', cls: 'text-amber-300' },
    closing: { dot: 'bg-rose-400', label: '正在結束並結算連線...', cls: 'text-rose-300' }
  };
  let info = statusMap[liveState.status] || statusMap.idle;
  if (isConnected && liveState.isMuted) {
    info = { dot: 'bg-amber-400 animate-pulse', label: '🔇 麥克風已靜音（對方聽不到你說話）', cls: 'text-amber-300' };
  } else if (isConnected && liveState.micTrackEnded) {
    info = { dot: 'bg-rose-500 animate-pulse', label: '⚠️ 麥克風音軌已中斷（點橫幅重連）', cls: 'text-rose-300' };
  } else if (isConnected && liveState.micTrackMuted) {
    info = { dot: 'bg-amber-400 animate-pulse', label: '⚠️ 系統暫停麥克風收音', cls: 'text-amber-300' };
  }
  if (dot) dot.className = `w-2.5 h-2.5 rounded-full shrink-0 ${info.dot}`;
  if (text) {
    text.textContent = info.label;
    text.className = `font-extrabold truncate ${info.cls}`;
  }
  if (sidBadge) {
    if (liveState.sessionId) {
      sidBadge.textContent = liveState.sessionId.slice(0, 14);
      sidBadge.classList.remove('hidden');
    } else {
      sidBadge.textContent = '';
      sidBadge.classList.add('hidden');
    }
  }

  ['selectGptLiveModel', 'selectGptLiveVoice', 'selectGptLiveStandby', 'inputGptLiveEndpoint'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.disabled = liveState.status !== 'idle';
  });

  if (btnCall && iconCall && labelCall) {
    btnCall.disabled = isClosing;
    if (isConnected) {
      btnCall.className = 'flex-1 sm:flex-none px-6 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs sm:text-sm font-black shadow-lg shadow-rose-500/25 transition flex items-center justify-center gap-2 disabled:opacity-50';
      iconCall.className = 'fa-solid fa-phone-slash';
      labelCall.textContent = '結束通話';
    } else if (liveState.status === 'connecting') {
      btnCall.className = 'flex-1 sm:flex-none px-6 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs sm:text-sm font-black shadow-lg shadow-sky-500/25 transition flex items-center justify-center gap-2';
      iconCall.className = 'fa-solid fa-spinner animate-spin';
      labelCall.textContent = '取消連線';
    } else if (isClosing) {
      btnCall.className = 'flex-1 sm:flex-none px-6 py-2.5 rounded-xl bg-rose-500/70 text-white text-xs sm:text-sm font-black transition flex items-center justify-center gap-2 opacity-75';
      iconCall.className = 'fa-solid fa-spinner animate-spin';
      labelCall.textContent = '結算中...';
    } else if (liveState.reportMode) {
      btnCall.className = 'flex-1 sm:flex-none px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs sm:text-sm font-black shadow-lg shadow-amber-400/25 transition flex items-center justify-center gap-2 disabled:opacity-50';
      iconCall.className = 'fa-solid fa-bug';
      labelCall.textContent = '開始語音回報';
    } else {
      btnCall.className = 'flex-1 sm:flex-none px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-black shadow-lg shadow-emerald-500/25 transition flex items-center justify-center gap-2 disabled:opacity-50';
      iconCall.className = 'fa-solid fa-phone';
      labelCall.textContent = '🎙️ 開始即時對話';
    }
  }

  if (btnMute && iconMute && labelMute) {
    btnMute.disabled = !isConnected;
    if (liveState.isMuted) {
      btnMute.className = 'px-3.5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 border-2 border-amber-200 text-slate-950 text-xs font-black shadow-lg shadow-amber-400/25 transition disabled:opacity-40 flex items-center gap-1.5';
      iconMute.className = 'fa-solid fa-microphone-slash';
      labelMute.textContent = '已靜音';
    } else {
      btnMute.className = 'px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-extrabold transition disabled:opacity-40 flex items-center gap-1.5';
      iconMute.className = 'fa-solid fa-microphone';
      labelMute.textContent = '麥克風開啟';
    }
  }

  if (mutedBanner) {
    const showMutedBanner = isConnected && (liveState.isMuted || liveState.micTrackEnded || liveState.micTrackMuted);
    mutedBanner.classList.toggle('hidden', !showMutedBanner);
    mutedBanner.classList.toggle('flex', showMutedBanner);
    mutedBanner.disabled = liveState.micRecovering;
    if (showMutedBanner) {
      if (liveState.isMuted) {
        if (mutedBannerText) mutedBannerText.textContent = '🔇 麥克風已靜音（對方聽不到你說話）';
        if (mutedBannerAction) mutedBannerAction.textContent = '點此恢復';
      } else if (liveState.micTrackEnded) {
        if (mutedBannerText) mutedBannerText.textContent = '⚠️ 麥克風音軌已中斷（對方聽不到你說話）';
        if (mutedBannerAction) mutedBannerAction.textContent = liveState.micRecovering ? '重連中...' : '點此重連';
      } else {
        if (mutedBannerText) mutedBannerText.textContent = '⚠️ 系統暫停了麥克風收音（可能被來電、導航或藍牙切換中斷）';
        if (mutedBannerAction) mutedBannerAction.textContent = liveState.micRecovering ? '重連中...' : '嘗試重連';
      }
    }
  }

  if (inputText) inputText.disabled = !isConnected;
  if (btnSendText) btnSendText.disabled = !isConnected;
  if (btnInject) btnInject.classList.toggle('hidden', !isConnected || liveState.reportMode);

  updateLiveTimerAndCostUI();
  updateReplyWaitUI();
}

// ==========================================
// REPLY TIMING (WHEN EACH PIECE ARRIVED, HOW LONG GPT HAS NOT REPLIED)
// ==========================================
// Every bubble and note carries the clock time it started at, a reply carries how long it took after
// the user's last words, and during a call one line under the transcript counts the seconds since
// the last words. All of these are the moments a piece of transcript reached this device, not the
// moments the words were spoken: the user's own words arrive only once speech recognition is done.
const REPLY_WAIT_SHOW_MS = 2000; // the waiting line starts counting in amber
const REPLY_STALL_MS = 8000; // the waiting line turns red and the diagnostics log gets one line
const REPLY_SLOW_LOG_MS = 4000; // a reply slower than this is logged on its own
const BUBBLE_GAP_MARK_MS = 5000; // a pause this long inside one bubble is marked where it happened

const replyTiming = {
  lastUserAtMs: 0,
  lastAssistantAtMs: 0,
  lastBubbleAtMs: 0,
  lastServerEventAtMs: 0,
  lastServerEventType: '',
  stallLoggedForMs: 0, // lastUserAtMs of the wait that has already been logged as stalled
  waitCount: 0,
  waitSumMs: 0,
  waitMaxMs: 0
};

function resetReplyTiming() {
  replyTiming.lastUserAtMs = 0;
  replyTiming.lastAssistantAtMs = 0;
  replyTiming.lastBubbleAtMs = 0;
  replyTiming.lastServerEventAtMs = 0;
  replyTiming.lastServerEventType = '';
  replyTiming.stallLoggedForMs = 0;
  replyTiming.waitCount = 0;
  replyTiming.waitSumMs = 0;
  replyTiming.waitMaxMs = 0;
}

// 24-hour HH:MM:SS (toLocaleTimeString on iOS adds 上午/下午 and takes twice the room)
function formatClock(ms) {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

function formatWaitSec(ms) {
  const sec = Math.max(0, Number(ms) || 0) / 1000;
  return sec < 10 ? sec.toFixed(1) : String(Math.round(sec));
}

function isWaitingForReply() {
  return replyTiming.lastUserAtMs > 0 && replyTiming.lastUserAtMs >= replyTiming.lastAssistantAtMs;
}

// Called for every piece of transcript. For GPT's first piece after the user's words it returns how
// long that took (ms), otherwise null.
function noteTranscriptActivity(speaker, nowMs) {
  if (speaker === 'user') {
    replyTiming.lastUserAtMs = nowMs;
    return null;
  }
  let waitMs = null;
  if (isWaitingForReply()) {
    waitMs = Math.max(0, nowMs - replyTiming.lastUserAtMs);
    replyTiming.waitCount += 1;
    replyTiming.waitSumMs += waitMs;
    replyTiming.waitMaxMs = Math.max(replyTiming.waitMaxMs, waitMs);
    if (waitMs >= REPLY_SLOW_LOG_MS && typeof window.logDiag === 'function') {
      window.logDiag('INFO', `GPT-Live：這次回覆等了 ${formatWaitSec(waitMs)} 秒`);
    }
  }
  replyTiming.lastAssistantAtMs = nowMs;
  return waitMs;
}

function describeLinkStateForDiag(nowMs) {
  const age = (atMs) => (atMs > 0 ? `${formatWaitSec(nowMs - atMs)} 秒前` : '無');
  const mic = liveState.isMuted
    ? '靜音'
    : liveState.micTrackEnded
      ? '音軌中斷'
      : liveState.micTrackMuted ? '系統暫停' : '正常';
  return [
    `狀態 ${liveState.status}`,
    `GPT 上一段文字 ${age(replyTiming.lastAssistantAtMs)}`,
    `伺服器最後事件 ${replyTiming.lastServerEventType || '—'} ${age(replyTiming.lastServerEventAtMs)}`,
    `pc ${liveState.pc?.connectionState || '—'}`,
    `ice ${liveState.pc?.iceConnectionState || '—'}`,
    `dc ${liveState.dc?.readyState || '—'}`,
    `麥克風 ${mic}`
  ].join('｜');
}

// Once per wait: the user's words arrived and nothing came back for REPLY_STALL_MS
function checkReplyStall(nowMs = Date.now()) {
  if (liveState.status !== 'active' && liveState.status !== 'standby') return;
  if (!isWaitingForReply() || replyTiming.stallLoggedForMs === replyTiming.lastUserAtMs) return;
  const waitedMs = nowMs - replyTiming.lastUserAtMs;
  if (waitedMs < REPLY_STALL_MS) return;
  replyTiming.stallLoggedForMs = replyTiming.lastUserAtMs;
  if (typeof window.logDiag === 'function') {
    window.logDiag('WARN', `GPT-Live：你說完 ${Math.round(waitedMs / 1000)} 秒仍沒有回覆（${describeLinkStateForDiag(nowMs)}）`);
  }
}

function logReplyWaitSummary() {
  if (replyTiming.waitCount <= 0 || typeof window.logDiag !== 'function') return;
  const avgMs = replyTiming.waitSumMs / replyTiming.waitCount;
  window.logDiag(
    'INFO',
    `GPT-Live 回覆等待：${replyTiming.waitCount} 次，平均 ${formatWaitSec(avgMs)} 秒，最長 ${formatWaitSec(replyTiming.waitMaxMs)} 秒`
  );
}

// The line under the transcript, shown from the moment the call is connected until it ends
function updateReplyWaitUI(nowMs = Date.now()) {
  const el = document.getElementById('gptLiveReplyWaitLine');
  if (!el) return;
  const isConnected = liveState.status === 'active' || liveState.status === 'standby';
  el.classList.toggle('hidden', !isConnected);
  if (!isConnected) return;

  const wholeSec = (ms) => Math.max(0, Math.floor(ms / 1000));
  let text = '';
  let tone = 'text-slate-500';
  if (isWaitingForReply()) {
    const waitedMs = nowMs - replyTiming.lastUserAtMs;
    if (waitedMs >= REPLY_STALL_MS) {
      text = `⚠️ GPT 已 ${wholeSec(waitedMs)} 秒沒回覆`;
      tone = 'text-rose-300';
    } else if (waitedMs >= REPLY_WAIT_SHOW_MS) {
      text = `⏳ 等 GPT 回覆 ${wholeSec(waitedMs)} 秒`;
      tone = 'text-amber-300';
    } else {
      text = '⏳ 等 GPT 回覆…';
    }
  } else if (replyTiming.lastAssistantAtMs > 0) {
    const quietMs = nowMs - replyTiming.lastAssistantAtMs;
    text = quietMs < REPLY_WAIT_SHOW_MS ? '💬 GPT 回覆中' : `💬 GPT 上一段文字 ${wholeSec(quietMs)} 秒前`;
  } else {
    const sinceStartMs = liveState.startedAtMs > 0 ? nowMs - liveState.startedAtMs : 0;
    text = `接通 ${wholeSec(sinceStartMs)} 秒，還沒有對話`;
  }
  if (el.textContent !== text) el.textContent = text;
  const cls = `text-[11px] font-bold tabular-nums ${tone}`;
  if (el.className !== cls) el.className = cls;
}

// Once a second during a call
function tickLiveCall() {
  updateLiveTimerAndCostUI();
  updateReplyWaitUI();
  checkReplyStall();
}

// ==========================================
// TRANSCRIPT & SETTLEMENT CARD RENDERING
// ==========================================
function ensureTranscriptReady() {
  const list = document.getElementById('gptLiveTranscriptList');
  if (!list) return null;
  if (list.dataset.empty !== '0') {
    list.innerHTML = '';
    list.dataset.empty = '0';
  }
  return list;
}

function appendSystemTranscriptNote(text, tone = 'slate') {
  const list = ensureTranscriptReady();
  if (!list) return;
  liveState.lastSpeaker = '';
  liveState.lastBubbleEl = null;

  const toneCls = tone === 'rose'
    ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
    : tone === 'emerald'
      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
      : 'bg-slate-900 border-slate-800 text-slate-400';

  const row = document.createElement('div');
  row.className = `live-note text-center text-[11px] font-bold px-2.5 py-1 rounded-xl border ${toneCls}`;
  const stamp = document.createElement('span');
  stamp.className = 'live-stamp mr-1.5 font-mono font-semibold opacity-60';
  stamp.textContent = formatClock(Date.now());
  row.append(stamp, text);
  list.appendChild(row);
  list.scrollTop = list.scrollHeight;
}

function appendSettlementCard(snap, ledger, reason) {
  const list = ensureTranscriptReady();
  if (!list) return;
  liveState.lastSpeaker = '';
  liveState.lastBubbleEl = null;

  const card = document.createElement('div');
  card.className = 'p-3 rounded-2xl bg-amber-950/30 border border-amber-500/40 text-[11px] space-y-1.5 select-text';

  const header = document.createElement('div');
  header.className = 'flex items-center justify-between gap-2 font-black text-amber-300';
  header.innerHTML = `<span>🧾 本通通話費用結算<span class="live-stamp ml-1.5 font-mono font-semibold opacity-75">${formatClock(Date.now())}</span></span><span class="font-mono">$${snap.costUsd.toFixed(4)}（約 NT$${snap.costTwd.toFixed(1)}）</span>`;

  const lines = [
    `總時長 ${formatDurationMMSS(snap.elapsedSec)} ｜ Active ${formatDurationMMSS(snap.activeSec)}（計費 ${Math.round(snap.billableActiveSec)}s）｜ Standby ${formatDurationMMSS(snap.standbySec)}`
  ];
  if (Number.isFinite(snap.reportedSeconds)) {
    lines.push(`OpenAI 回報計費秒數：${snap.reportedSeconds} 秒（結束原因：${reason}）`);
  } else {
    lines.push(`結束原因：${reason}（依本機 Active/Standby 秒數估算）`);
  }
  if (snap.savedUsd >= 0.0005) {
    lines.push(`Standby 省費模式本次約省下 $${snap.savedUsd.toFixed(4)}`);
  }
  if (ledger.balanceUsd !== null) {
    lines.push(`已自動從預估餘額扣款，剩餘約 $${ledger.balanceUsd.toFixed(4)}`);
  }

  const body = document.createElement('div');
  body.className = 'text-slate-300 font-mono text-[10px] space-y-0.5 leading-relaxed';
  lines.forEach((line) => {
    const p = document.createElement('div');
    p.textContent = line;
    body.appendChild(p);
  });

  card.append(header, body);
  list.appendChild(card);
  list.scrollTop = list.scrollHeight;
}

function appendTranscriptDelta(speaker, deltaText) {
  const chunk = String(deltaText || '');
  if (!chunk) return;
  const list = ensureTranscriptReady();
  if (!list) return;
  const nowMs = Date.now();
  // Asked again after trackReportTurn: storing a report adds a note, which closes the bubble
  const continuesBubble = () => liveState.lastSpeaker === speaker && Boolean(liveState.lastBubbleEl);
  const gapMs = continuesBubble() && replyTiming.lastBubbleAtMs > 0 ? nowMs - replyTiming.lastBubbleAtMs : 0;
  const waitMs = noteTranscriptActivity(speaker, nowMs);
  replyTiming.lastBubbleAtMs = nowMs;
  trackReportTurn(speaker, chunk, continuesBubble(), nowMs, waitMs);
  updateReplyWaitUI(nowMs);

  if (continuesBubble()) {
    const bubbleEl = liveState.lastBubbleEl;
    if (gapMs >= BUBBLE_GAP_MARK_MS) {
      // Same speaker went on after a long pause: mark where the words stopped and for how long
      const mark = document.createElement('span');
      mark.className = 'live-gap-mark inline-block whitespace-nowrap mx-1 px-1 rounded bg-slate-800 text-slate-400 text-[10px] font-bold tabular-nums align-middle';
      mark.textContent = `⏸ ${formatWaitSec(gapMs)} 秒`;
      bubbleEl.appendChild(mark);
    }
    const tail = bubbleEl.lastChild;
    if (tail && tail.nodeType === Node.TEXT_NODE) tail.appendData(chunk);
    else bubbleEl.appendChild(document.createTextNode(chunk));
    list.scrollTop = list.scrollHeight;
    return;
  }

  const isUser = speaker === 'user';
  const wrapper = document.createElement('div');
  wrapper.className = `flex flex-col ${isUser ? 'items-end' : 'items-start'}`;

  const label = document.createElement('span');
  label.className = `live-speaker text-[10px] font-bold mb-0.5 ${isUser ? 'text-sky-400' : 'text-emerald-400'}`;
  label.textContent = isUser ? '你 (You)' : 'GPT-Live';
  const stamp = document.createElement('span');
  stamp.className = 'live-stamp ml-1.5 font-mono font-semibold opacity-70';
  stamp.textContent = formatClock(nowMs);
  label.appendChild(stamp);
  if (waitMs !== null) {
    const waitEl = document.createElement('span');
    waitEl.className = `live-stamp ml-1.5 font-semibold tabular-nums ${waitMs >= REPLY_SLOW_LOG_MS ? 'text-amber-300' : 'opacity-70'}`;
    waitEl.textContent = `等 ${formatWaitSec(waitMs)} 秒`;
    label.appendChild(waitEl);
  }

  // live-bubble*: sized by the call view rules in styles.css
  const bubble = document.createElement('div');
  bubble.className = isUser
    ? 'live-bubble live-bubble-user max-w-[85%] px-3 py-2 rounded-2xl rounded-tr-sm bg-sky-500/20 border border-sky-400/40 text-white leading-relaxed select-text'
    : 'live-bubble live-bubble-gpt max-w-[85%] px-3 py-2 rounded-2xl rounded-tl-sm bg-slate-900 border border-emerald-500/30 text-slate-100 leading-relaxed select-text';
  bubble.textContent = chunk.trimStart();

  wrapper.append(label, bubble);
  list.appendChild(wrapper);
  list.scrollTop = list.scrollHeight;

  liveState.lastSpeaker = speaker;
  liveState.lastBubbleEl = bubble;
}

function clearTranscriptUI() {
  const list = document.getElementById('gptLiveTranscriptList');
  if (!list) return;
  list.dataset.empty = '1';
  liveState.lastSpeaker = '';
  liveState.lastBubbleEl = null;
  list.innerHTML = '<div class="text-center py-8 text-slate-500">點擊下方「🎙️ 開始即時對話」建立 WebRTC 語音連線（需授權麥克風與 OpenAI Paid Tier 金鑰）</div>';
}

// ==========================================
// WEBRTC & OAI-EVENTS DATA CHANNEL CORE
// ==========================================
function stopMediaStream(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  stream.getTracks().forEach((track) => {
    try { track.stop(); } catch (e) {}
  });
}

function warmEndpointOrigin(endpoint) {
  try {
    const u = new URL(String(endpoint || DEFAULT_LIVE_ENDPOINT));
    if (u.protocol !== 'https:') return;
    const origin = u.origin;
    if (preconnectedOrigins.has(origin)) return;
    preconnectedOrigins.add(origin);
    if (typeof document === 'undefined' || !document.head) return;
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = origin;
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
  } catch (e) {}
}

function initMicPermissionWatcher() {
  if (!navigator.permissions || typeof navigator.permissions.query !== 'function') return;
  try {
    navigator.permissions.query({ name: 'microphone' }).then((status) => {
      if (!status) return;
      cachedMicPermissionState = status.state || null;
      if (status.state === 'granted') {
        safeStorage.setItem(GPT_LIVE_MIC_GRANTED_LS_KEY, '1');
      } else if (status.state === 'denied') {
        safeStorage.removeItem(GPT_LIVE_MIC_GRANTED_LS_KEY);
      }
      try {
        status.onchange = () => {
          cachedMicPermissionState = status.state || null;
          if (status.state === 'granted') {
            safeStorage.setItem(GPT_LIVE_MIC_GRANTED_LS_KEY, '1');
          } else if (status.state === 'denied') {
            micGrantedThisPage = false;
            safeStorage.removeItem(GPT_LIVE_MIC_GRANTED_LS_KEY);
          }
        };
      } catch (e) {}
    }).catch(() => {});
  } catch (e) {}
}

// Synchronous check so getUserMedia stays inside the tap gesture without losing iOS Safari activation.
// Avoids creating a billable OpenAI session on first-ever prompt or when mic is denied/prompting.
function canStartSignalingInParallelWithMic() {
  if (cachedMicPermissionState === 'denied') return false;
  if (micGrantedThisPage) return true;
  if (cachedMicPermissionState === 'granted') return true;
  if (cachedMicPermissionState === 'prompt') return false;
  return safeStorage.getItem(GPT_LIVE_MIC_GRANTED_LS_KEY) === '1';
}

function markMicPermissionGranted() {
  micGrantedThisPage = true;
  safeStorage.setItem(GPT_LIVE_MIC_GRANTED_LS_KEY, '1');
}

function clearMicPermissionGranted() {
  micGrantedThisPage = false;
  safeStorage.removeItem(GPT_LIVE_MIC_GRANTED_LS_KEY);
}

function isMicPermissionError(err) {
  const name = String(err?.name || '');
  const msg = String(err?.message || err || '');
  return name === 'NotAllowedError' || name === 'PermissionDeniedError' || /NotAllowedError|Permission denied/i.test(msg);
}

function formatLiveStartError(err, rawMsg) {
  if (err instanceof TypeError || /failed to fetch|load failed|networkerror/i.test(rawMsg)) {
    return '❌ 連線遭瀏覽器阻擋（CORS 或網路失敗）。OpenAI /v1/live/sessions 若不允許網頁直連，請展開上方「⚙️ 進階設定」填入 Cloudflare Worker / Proxy 中繼網址後再試。';
  }
  if (isMicPermissionError(err)) {
    return '❌ 麥克風權限被拒絕，請在瀏覽器網址列或 iOS 設定中允許麥克風權限。';
  }
  return `❌ 無法建立 GPT-Live 連線：${rawMsg}`;
}

function waitForInitialIceCandidates(
  pc,
  maxWaitMs = ICE_GATHER_HARD_CAP_MS,
  postCandidateMs = ICE_GATHER_POST_CANDIDATE_MS
) {
  if (pc.iceGatheringState === 'complete') {
    return Promise.resolve({ candidates: 0, completed: true });
  }
  return new Promise((resolve) => {
    let done = false;
    let candidateCount = 0;
    let postTimer = null;
    const finish = (completed) => {
      if (done) return;
      done = true;
      pc.removeEventListener?.('icegatheringstatechange', onStateChange);
      pc.removeEventListener?.('icecandidate', onCandidate);
      clearTimeout(hardTimer);
      if (postTimer) clearTimeout(postTimer);
      resolve({ candidates: candidateCount, completed });
    };
    const onStateChange = () => {
      if (pc.iceGatheringState === 'complete') finish(true);
    };
    const onCandidate = (event) => {
      if (!event?.candidate) {
        finish(true);
        return;
      }
      candidateCount += 1;
      // Pause briefly after the first local host candidate to collect immediate siblings,
      // then proceed instead of stalling up to 2s waiting for mDNS/IPv6/VPN interfaces.
      if (!postTimer) {
        postTimer = setTimeout(() => finish(false), postCandidateMs);
      }
    };
    const hardTimer = setTimeout(() => finish(false), maxWaitMs);
    pc.addEventListener?.('icegatheringstatechange', onStateChange);
    pc.addEventListener?.('icecandidate', onCandidate);
  });
}

function markConnectTiming(key) {
  const m = liveState.connectMetrics;
  if (!m || m[key] !== null) return;
  m[key] = Math.max(0, Math.round(performance.now() - m.startedAtPerf));
}

function formatMsAsSec(ms) {
  if (!Number.isFinite(ms)) return '—';
  return `${(ms / 1000).toFixed(2)}s`;
}

function logConnectReadyTiming() {
  const m = liveState.connectMetrics;
  if (!m || m.loggedReady || typeof window.logDiag !== 'function') return;
  m.loggedReady = true;
  const totalMs = m.sessionStartedMs ?? m.dcOpenMs ?? m.remoteDescMs;
  const flags = [
    m.parallelMic ? '並行麥克風' : '循序麥克風',
    m.preNegotiatedDc ? '預協商DC' : '標準DC'
  ].join('｜');
  const micPart = m.micReadyMs !== null ? `麥克風 ${formatMsAsSec(m.micReadyMs)}` : '麥克風切換中';
  const icePart = m.iceDurationMs !== null ? `ICE ${formatMsAsSec(m.iceDurationMs)}` : '';
  const srvPart = m.signalingDurationMs !== null ? `伺服器 ${formatMsAsSec(m.signalingDurationMs)}` : '';
  const dtlsPart = (m.sessionStartedMs !== null && m.remoteDescMs !== null)
    ? `通道 ${formatMsAsSec(Math.max(0, m.sessionStartedMs - m.remoteDescMs))}`
    : '';
  const parts = [flags, micPart, icePart, srvPart, dtlsPart].filter(Boolean).join('｜');
  window.logDiag('INFO', `GPT-Live 接通 ${formatMsAsSec(totalMs)}（${parts}）`);
}

function logFirstReplyTiming() {
  const m = liveState.connectMetrics;
  if (!m || m.loggedFirstReply || typeof window.logDiag !== 'function') return;
  m.loggedFirstReply = true;
  markConnectTiming('firstReplyMs');
  const afterReadyMs = (m.firstReplyMs !== null && m.sessionStartedMs !== null)
    ? Math.max(0, m.firstReplyMs - m.sessionStartedMs)
    : null;
  const extras = [];
  if (afterReadyMs !== null) extras.push(`接通後 +${formatMsAsSec(afterReadyMs)}`);
  if (m.micReadyMs !== null) extras.push(`麥克風 ${formatMsAsSec(m.micReadyMs)}`);
  const detail = extras.length ? `（${extras.join('｜')}）` : '';
  window.logDiag('INFO', `GPT-Live 首字回應 ${formatMsAsSec(m.firstReplyMs)}${detail}`);
}

function setConnectingStage(label) {
  liveState.connectingStageText = label || '';
  if (liveState.status === 'connecting') {
    const textEl = document.getElementById('gptLiveStatusText');
    if (textEl) textEl.textContent = liveState.connectingStageText || '建立 WebRTC 語音連線中...';
  }
}

function sendDataChannelEvent(payload) {
  if (!liveState.dc || liveState.dc.readyState !== 'open') return false;
  try {
    liveState.dc.send(JSON.stringify(payload));
    return true;
  } catch (e) {
    return false;
  }
}

function setAudioSessionTypeSafe(type) {
  try {
    if (navigator.audioSession && navigator.audioSession.type !== type) {
      navigator.audioSession.type = type;
    }
  } catch (e) {}
}

// Wait briefly after releasing WebRTC mic & switching iOS AVAudioSession back to 'playback'
// so Bluetooth HFP -> A2DP route transitions settle before resuming main/word audio
const RESUME_AFTER_CALL_DELAY_MS = 350;
let resumePlaybackTimerId = null;
let pendingResumeMode = null;

function clearResumePlaybackTimer() {
  if (resumePlaybackTimerId) {
    clearTimeout(resumePlaybackTimerId);
    resumePlaybackTimerId = null;
  }
  pendingResumeMode = null;
}

function pausePlaybackForLive(reasonLabel, trigger = '') {
  stopZhAudioPlayback(null);
  const carryOverMode = resumePlaybackTimerId ? pendingResumeMode : null;
  clearResumePlaybackTimer();
  if (pauseWordPractice()) {
    liveState.resumePlaybackMode = 'word';
    return true;
  }
  if (state.isPlaying) {
    pausePlaybackInPlace(reasonLabel, { trigger: (typeof trigger === 'string' && trigger) ? trigger : reasonLabel });
    liveState.resumePlaybackMode = 'main';
    return true;
  }
  if (carryOverMode && !liveState.resumePlaybackMode) {
    liveState.resumePlaybackMode = carryOverMode;
  }
  return Boolean(liveState.resumePlaybackMode);
}

function scheduleResumePlaybackAfterCall() {
  const mode = liveState.resumePlaybackMode;
  liveState.resumePlaybackMode = null;
  if (!mode) return false;
  clearResumePlaybackTimer();
  const canResume = mode === 'word'
    ? isWordPracticeActive()
    : Boolean(state.currentPack?.items?.length);
  if (!canResume) return false;

  pendingResumeMode = mode;
  resumePlaybackTimerId = setTimeout(() => {
    resumePlaybackTimerId = null;
    pendingResumeMode = null;
    if (liveState.status !== 'idle') return;
    const modal = document.getElementById('modalGptLive');
    if (modal && !modal.classList.contains('hidden')) return;
    setAudioSessionTypeSafe('playback');
    const resumed = mode === 'word'
      ? resumeWordPractice()
      : resumePlaybackInPlace();
    if (resumed && typeof window.logDiag === 'function') {
      window.logDiag('INFO', `GPT-Live 通話結束：自動恢復${mode === 'word' ? '逐字練習' : '繼續播放'}`);
    }
  }, RESUME_AFTER_CALL_DELAY_MS);
  return true;
}

function hideGptLiveModalSurface() {
  closeBalanceEditor();
  reportState.frozenAtOpen = null;
  const resetPreview = Boolean(liveState.reportMode || liveState.topicSentence);
  liveState.reportMode = false;
  liveState.topicSentence = null;
  if (resetPreview) {
    renderCurrentSentencePreview();
  }
  document.getElementById('modalGptLive')?.classList.add('hidden');
  liveCallbacks.onFocusBtCatcher();
}

function finishEndedCallUI({
  hadCall = false,
  wasEstablished = false,
  hudIcon = '👋',
  hudTitle = '通話已結束',
  hudTone = 'border-emerald-400/90'
} = {}) {
  const wasReportMode = Boolean(liveState.reportMode);
  hideGptLiveModalSurface();
  // Report mode is entered while paused (that is how Live 問這句 switches from explain to report),
  // so after an established report call ends, resume playback automatically when a pack is loaded.
  if (hadCall && wasEstablished && wasReportMode && !liveState.resumePlaybackMode) {
    liveState.resumePlaybackMode = isWordPracticeActive() ? 'word' : 'main';
  }
  const willResume = hadCall ? scheduleResumePlaybackAfterCall() : false;
  if (!hadCall) {
    liveState.resumePlaybackMode = null;
    clearResumePlaybackTimer();
  }
  if (wasEstablished) {
    const cost = loadBillingLedger().lastCallCostUsd;
    const costPart = cost !== null ? `本通約 $${cost.toFixed(4)}（NT$${(cost * usdToTwd()).toFixed(1)}）` : '';
    const sub = [costPart, willResume ? '自動恢復繼續播放' : ''].filter(Boolean).join('｜');
    showGiantHud(hudIcon, hudTitle, sub, hudTone, 2000);
  } else if (willResume) {
    showGiantHud('▶️', '自動恢復繼續播放', '', 'border-sky-400/90', 1500);
  }
}

function handleUnexpectedCallEnd(settleReason, hudOptions = {}) {
  const wasEstablished = liveState.hasEstablishedWebRtc;
  cleanupLiveResources(settleReason);
  if (wasEstablished) {
    finishEndedCallUI({
      hadCall: true,
      wasEstablished: true,
      ...hudOptions
    });
  }
}

function flushPendingAutoPrompt() {
  if (!liveState.pendingAutoPromptText || liveState.pendingAutoPromptSent) return;
  if (!liveState.dc || liveState.dc.readyState !== 'open') return;
  if (liveState.status === 'idle' || liveState.status === 'closing') return;

  liveState.pendingAutoPromptSent = true;
  const displayText = liveState.pendingAutoPromptText;
  const commentary = liveState.pendingAutoCommentary;
  liveState.pendingAutoPromptText = '';
  liveState.pendingAutoCommentary = '';
  sendMidCallTextPrompt(displayText, commentary);
}

function detachLocalMicTrackListeners() {
  if (typeof liveState.micTrackCleanup === 'function') {
    try { liveState.micTrackCleanup(); } catch (e) {}
    liveState.micTrackCleanup = null;
  }
}

function applyLocalAudioTrackEnabled(enabled) {
  if (!liveState.localStream || typeof liveState.localStream.getAudioTracks !== 'function') return;
  liveState.localStream.getAudioTracks().forEach((track) => {
    try { track.enabled = Boolean(enabled); } catch (e) {}
  });
}

function attachLocalMicTrackListeners(stream, seq) {
  detachLocalMicTrackListeners();
  const track = stream?.getAudioTracks?.()[0] || null;
  liveState.micTrackMuted = Boolean(track?.muted);
  liveState.micTrackEnded = track?.readyState === 'ended';
  if (!track || typeof track.addEventListener !== 'function') return;

  const isCurrent = () => seq === liveState.sessionSeq && liveState.localStream === stream;

  const onMute = () => {
    if (!isCurrent()) return;
    liveState.micTrackMuted = true;
    updateLiveStatusUI();
    if (liveState.status === 'active' || liveState.status === 'standby') {
      appendSystemTranscriptNote('⚠️ 系統暫停了麥克風收音（可能被來電、導航或藍牙切換中斷）', 'rose');
      if (typeof window.logDiag === 'function') {
        window.logDiag('WARN', 'GPT-Live：系統暫停了麥克風收音 (track muted)');
      }
    }
  };

  const onUnmute = () => {
    if (!isCurrent()) return;
    const wasMuted = liveState.micTrackMuted;
    liveState.micTrackMuted = false;
    updateLiveStatusUI();
    if (wasMuted && (liveState.status === 'active' || liveState.status === 'standby')) {
      appendSystemTranscriptNote('🎙️ 麥克風收音已恢復', 'emerald');
      if (typeof window.logDiag === 'function') {
        window.logDiag('INFO', 'GPT-Live：麥克風收音已恢復 (track unmuted)');
      }
    }
  };

  const onEnded = () => {
    if (!isCurrent()) return;
    liveState.micTrackEnded = true;
    updateLiveStatusUI();
    if (liveState.status === 'active' || liveState.status === 'standby') {
      appendSystemTranscriptNote('⚠️ 麥克風音軌已中斷，請點上方黃色橫幅重新連接麥克風', 'rose');
      if (typeof window.logDiag === 'function') {
        window.logDiag('WARN', 'GPT-Live：麥克風音軌已中斷 (track ended)');
      }
    }
  };

  track.addEventListener('mute', onMute);
  track.addEventListener('unmute', onUnmute);
  track.addEventListener('ended', onEnded);
  liveState.micTrackCleanup = () => {
    try { track.removeEventListener('mute', onMute); } catch (e) {}
    try { track.removeEventListener('unmute', onUnmute); } catch (e) {}
    try { track.removeEventListener('ended', onEnded); } catch (e) {}
  };
}

function handleUnexpectedDelegation(ev) {
  if (liveState.status !== 'active' && liveState.status !== 'standby') return;
  const rawId = typeof ev?.delegation?.id === 'string' ? ev.delegation.id.trim() : '';
  const target = String(ev?.delegation?.target || 'client');
  if (rawId) {
    if (liveState.handledDelegationIds.has(rawId)) return;
    liveState.handledDelegationIds.add(rawId);
  }
  const delegationId = target === 'client' && rawId ? rawId : null;
  if (typeof window.logDiag === 'function') {
    const tag = rawId ? `${target}/${rawId.slice(0, 14)}` : target;
    window.logDiag('WARN', `GPT-Live 觸發未預期的背景委派 (${tag})，已立即通知模型直接作答`);
  }
  // Appending thinking cancels OpenAI's pending automatic spoken filler ("稍等一下我幫你查")
  sendDataChannelEvent({
    type: 'session.thinking.append',
    delegation_id: delegationId,
    content: 'Delegation cancelled immediately: no backend agent, database, note-taking tool, or web search is connected in this app. Do not wait for any backend result.'
  });
  const isReporting = Boolean(liveState.reportMode) || reportState.intentIdx >= 0;
  sendDataChannelEvent({
    type: 'session.instructions.append',
    delegation_id: delegationId,
    content: isReporting
      ? 'No backend is connected to organize or save reports. Do not delegate or ask the user to wait. Immediately respond aloud now in Traditional Chinese: if their app report is clear, speak one sentence starting with "回報已記錄：" summarizing it; otherwise ask one short clarifying question.'
      : 'No backend or external search tool is connected. Do not delegate, stall, or say you are checking or waiting. Immediately answer the user\'s latest question directly aloud using your own knowledge (or briefly state if it needs live internet data you cannot access).'
  });
}

function cleanupLiveResources(settleReason = '') {
  liveState.sessionSeq += 1;
  if (liveState.connectAbortCtrl) {
    try { liveState.connectAbortCtrl.abort(); } catch (e) {}
    liveState.connectAbortCtrl = null;
  }
  liveState.connectingStageText = '';
  liveState.connectMetrics = null;
  clearFarewellTimer();
  flushReportsAtCallEnd();
  logReplyWaitSummary();
  resetReplyTiming();
  if (settleReason && liveState.hasEstablishedWebRtc && !liveState.sessionSettled) {
    finalizeLiveSessionBilling(settleReason);
  }
  if (liveState.timerId) {
    clearInterval(liveState.timerId);
    liveState.timerId = null;
  }
  if (liveState.dc) {
    try { liveState.dc.onopen = null; } catch (e) {}
    try { liveState.dc.onmessage = null; } catch (e) {}
    try { liveState.dc.onerror = null; } catch (e) {}
    try { liveState.dc.onclose = null; } catch (e) {}
    try { liveState.dc.close(); } catch (e) {}
    liveState.dc = null;
  }
  if (liveState.pc) {
    try { liveState.pc.ontrack = null; } catch (e) {}
    try { liveState.pc.onconnectionstatechange = null; } catch (e) {}
    try { liveState.pc.oniceconnectionstatechange = null; } catch (e) {}
    try { liveState.pc.close(); } catch (e) {}
    liveState.pc = null;
  }
  detachLocalMicTrackListeners();
  liveState.audioSender = null;
  if (liveState.localStream) {
    stopMediaStream(liveState.localStream);
    liveState.localStream = null;
  }
  const remoteAudio = document.getElementById('gptLiveRemoteAudio');
  if (remoteAudio) {
    try { remoteAudio.pause(); } catch (e) {}
    remoteAudio.srcObject = null;
  }
  setAudioSessionTypeSafe('playback');
  liveState.isMuted = false;
  liveState.micTrackMuted = false;
  liveState.micTrackEnded = false;
  liveState.micRecovering = false;
  liveState.pendingMuteEventId = '';
  liveState.handledDelegationIds.clear();
  liveState.sessionId = '';
  liveState.startedAtMs = 0;
  liveState.usesSpeechWakePolicy = false;
  liveState.topicSentence = null;
  liveState.pendingAutoPromptText = '';
  liveState.pendingAutoCommentary = '';
  liveState.pendingAutoPromptSent = false;
  liveState.lastSpeaker = '';
  liveState.lastBubbleEl = null;
  resetBillingTrackers();
  liveState.status = 'idle';
  liveState.closeResolve = null;
  renderCurrentSentencePreview();
  updateLiveStatusUI();
}

function handleServerEvent(ev) {
  if (!ev || typeof ev !== 'object') return;
  const type = String(ev.type || '');
  // Kept for the "no reply" diagnostics line: tells a silent model from a dead event channel
  replyTiming.lastServerEventAtMs = Date.now();
  replyTiming.lastServerEventType = type;

  if (type === 'session.started') {
    markConnectTiming('sessionStartedMs');
    if (ev.session?.id) liveState.sessionId = ev.session.id;
    const cfg = readConfigFromUI();
    if (!liveState.startedAtMs) liveState.startedAtMs = Date.now();
    if (!liveState.currentPhase) {
      const initialPhase = liveState.usesSpeechWakePolicy ? 'standby' : 'active';
      liveState.status = initialPhase;
      switchBillingPhase(initialPhase);
    }
    liveState.connectingStageText = '';
    updateLiveStatusUI();
    const remoteAudio = document.getElementById('gptLiveRemoteAudio');
    if (remoteAudio && remoteAudio.srcObject) {
      remoteAudio.play().catch(() => {});
    }
    logConnectReadyTiming();
    const modelLabel = ev.session?.model || cfg.model;
    const voiceLabel = ev.session?.audio?.output?.voice || cfg.voice;
    appendSystemTranscriptNote(
      `✅ 已連上 ${modelLabel}（語音：${voiceLabel}）${liveState.usesSpeechWakePolicy ? `｜已開啟 ${cfg.standbySec} 秒靜音 Standby` : ''}，直接開口說話即可`,
      'emerald'
    );
    flushPendingAutoPrompt();
    return;
  }

  if (type === 'session.resumed') {
    const wasStandby = liveState.status === 'standby';
    liveState.status = 'active';
    switchBillingPhase('active');
    updateLiveStatusUI();
    if (wasStandby && typeof window.logDiag === 'function') {
      window.logDiag('INFO', 'GPT-Live：自 Standby 喚醒恢復通話');
    }
    return;
  }

  if (type === 'session.paused') {
    const wasStandby = liveState.status === 'standby';
    liveState.status = 'standby';
    switchBillingPhase('standby');
    updateLiveStatusUI();
    if (!wasStandby && typeof window.logDiag === 'function') {
      window.logDiag('INFO', 'GPT-Live：進入 Standby 省費待命');
    }
    return;
  }

  if (type === 'session.delegation.created') {
    handleUnexpectedDelegation(ev);
    return;
  }

  if (type === 'session.input_transcript.delta') {
    appendTranscriptDelta('user', ev.delta);
    return;
  }

  if (type === 'session.output_transcript.delta') {
    if (ev.delta) logFirstReplyTiming();
    appendTranscriptDelta('assistant', ev.delta);
    return;
  }

  if (type === 'session.input_audio.muted' || type === 'session.input_audio.unmuted') {
    const serverMuted = type === 'session.input_audio.muted';
    const ackId = typeof ev.client_event_id === 'string' ? ev.client_event_id : '';
    if (liveState.pendingMuteEventId && ackId && ackId !== liveState.pendingMuteEventId) {
      return;
    }
    if (ackId && ackId === liveState.pendingMuteEventId) {
      liveState.pendingMuteEventId = '';
    }
    const changed = liveState.isMuted !== serverMuted;
    liveState.isMuted = serverMuted;
    applyLocalAudioTrackEnabled(!serverMuted);
    updateLiveStatusUI();
    if (changed && typeof window.logDiag === 'function') {
      window.logDiag('WARN', `GPT-Live：伺服器同步麥克風狀態為${serverMuted ? '已靜音' : '開啟'}`);
    }
    return;
  }

  if (type === 'session.usage.updated') {
    applyServerUsagePayload(ev.usage);
    const ratio = Number(ev.context_window?.usage_ratio);
    if (Number.isFinite(ratio)) liveState.contextRatio = ratio;
    updateLiveTimerAndCostUI();
    return;
  }

  if (type === 'session.closed') {
    applyServerUsagePayload(ev.usage);
    const reason = ev.reason || 'closed';
    const wasEstablished = liveState.hasEstablishedWebRtc;
    finalizeLiveSessionBilling(reason);
    if (liveState.closeResolve) {
      const resolve = liveState.closeResolve;
      liveState.closeResolve = null;
      resolve();
    } else if (liveState.status !== 'closing') {
      cleanupLiveResources('');
      if (wasEstablished) {
        finishEndedCallUI({ hadCall: true, wasEstablished: true });
      }
    }
    return;
  }

  if (type === 'error') {
    const errMsg = ev.error?.message || ev.error?.code || 'GPT-Live 伺服器回傳錯誤';
    showLiveAlert(`⚠️ GPT-Live 錯誤：${errMsg}`);
    appendSystemTranscriptNote(`❌ ${errMsg}`, 'rose');
    if (typeof window.logDiag === 'function') {
      window.logDiag('WARN', `GPT-Live event error: ${errMsg}`);
    }
  }
}

export async function startGptLiveSession(options = {}) {
  if (liveState.status !== 'idle') return;
  showLiveAlert('');

  const reportMode = Boolean(options.reportMode);
  const autoPrompt = String(options.autoPrompt || '').trim();
  const forceIncludeSentence = !reportMode && Boolean(options.forceIncludeSentence);
  const immediateStart = Boolean(options.immediateStart);

  const cfg = saveGptLiveConfigFromUI({ preserveUseCurrentSentence: reportMode });
  warmEndpointOrigin(cfg.endpoint);
  const apiKey = String(state.aiConfig?.openaiKey || '').trim();
  const isDefaultOpenAi = /^https:\/\/api\.openai\.com\//i.test(cfg.endpoint);

  if (isDefaultOpenAi && !apiKey) {
    showLiveAlert('🔑 尚未設定 OpenAI API Key。請先點右上角「🔑 金鑰」填入 OpenAI Paid Tier 的 sk-... 金鑰（GPT-Live 需付費等級帳號）。');
    return;
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    showLiveAlert('❌ 此瀏覽器不支援麥克風存取，請確認使用 HTTPS 網址並以 Safari / Chrome 開啟。');
    return;
  }

  if (!reportState.frozenAtOpen) {
    reportState.frozenAtOpen = captureFrozenSnapshot();
  }
  pausePlaybackForLive('GPT-Live 對話中', options.trigger || '');

  const seq = ++liveState.sessionSeq;
  resetBillingTrackers();
  liveState.reportMode = reportMode;
  if (reportMode) {
    liveState.topicSentence = null;
  } else if (options.topicSentence) {
    liveState.topicSentence = options.topicSentence;
  }
  const activeTopicSnap = reportMode ? null : getTopicSentenceSnapshot();
  if (activeTopicSnap?.isPrevious && typeof window.logDiag === 'function') {
    window.logDiag('INFO', `GPT-Live 問這句（前 4 秒改問上一句）：${activeTopicSnap.idxLabel}（目前播放 #${formatIdx(state.currentIndex + 1)}）`);
  }
  liveState.usesSpeechWakePolicy = !immediateStart && cfg.standbySec >= 5 && cfg.standbySec <= 60;
  liveState.pendingAutoPromptText = autoPrompt;
  liveState.pendingAutoCommentary = String(options.autoCommentary || '')
    || (autoPrompt ? buildExplainCommentary(activeTopicSnap, autoPrompt) : '');
  liveState.pendingAutoPromptSent = false;
  reportState.turns = [];
  reportState.intentIdx = -1;
  reportState.confirmIdx = -1;
  clearReportSettleTimer();
  clearFarewellTimer();
  resetReplyTiming();

  const startedAtPerf = performance.now();
  const connectMetrics = {
    startedAtPerf,
    parallelMic: false,
    preNegotiatedDc: false,
    micReadyMs: null,
    iceDurationMs: null,
    signalingDurationMs: null,
    remoteDescMs: null,
    dcOpenMs: null,
    sessionStartedMs: null,
    firstAudioTrackMs: null,
    firstReplyMs: null,
    loggedReady: false,
    loggedFirstReply: false
  };
  liveState.connectMetrics = connectMetrics;

  liveState.status = 'connecting';
  liveState.isMuted = false;
  liveState.micTrackMuted = false;
  liveState.micTrackEnded = false;
  liveState.micRecovering = false;
  liveState.pendingMuteEventId = '';
  liveState.handledDelegationIds.clear();
  liveState.audioSender = null;
  liveState.connectingStageText = '正在開啟麥克風與建立連線...';
  renderCurrentSentencePreview();
  updateLiveStatusUI();

  let parallelMicError = null;

  try {
    // 1. Start microphone capture synchronously inside the user gesture for iOS Safari compatibility
    setAudioSessionTypeSafe('play-and-record');
    const micPromise = navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });

    // 2. Setup RTCPeerConnection + remote audio playback + oai-events data channel
    const pc = new RTCPeerConnection();
    liveState.pc = pc;
    const abortCtrl = typeof AbortController === 'function' ? new AbortController() : null;
    liveState.connectAbortCtrl = abortCtrl;

    const remoteAudio = document.getElementById('gptLiveRemoteAudio');
    pc.ontrack = (event) => {
      markConnectTiming('firstAudioTrackMs');
      const remoteStream = (event.streams && event.streams[0])
        || (event.track && typeof MediaStream === 'function' ? new MediaStream([event.track]) : null);
      if (remoteAudio && remoteStream) {
        remoteAudio.srcObject = remoteStream;
        remoteAudio.play().catch(() => {});
      }
    };

    pc.onconnectionstatechange = () => {
      if (!liveState.pc || seq !== liveState.sessionSeq) return;
      const st = pc.connectionState;
      if (st === 'failed' || st === 'disconnected' || st === 'closed') {
        if (liveState.status !== 'idle' && liveState.status !== 'closing') {
          if (typeof window.logDiag === 'function') {
            window.logDiag('WARN', `GPT-Live WebRTC 連線中斷 (${st})`);
          }
          appendSystemTranscriptNote(`⚠️ WebRTC 連線中斷 (${st})`, 'rose');
          handleUnexpectedCallEnd(`webrtc_${st}`, {
            hudIcon: '⚠️',
            hudTitle: 'GPT-Live 連線已結束',
            hudTone: 'border-amber-400/90'
          });
        }
      }
    };

    let lastIceIssue = '';
    pc.oniceconnectionstatechange = () => {
      if (!liveState.pc || seq !== liveState.sessionSeq) return;
      const iceSt = pc.iceConnectionState;
      if (iceSt === 'disconnected' || iceSt === 'failed') {
        if (lastIceIssue !== iceSt && typeof window.logDiag === 'function') {
          window.logDiag('WARN', `GPT-Live ICE 狀態異常 (${iceSt})`);
        }
        lastIceIssue = iceSt;
      } else if (lastIceIssue && (iceSt === 'connected' || iceSt === 'completed')) {
        if (typeof window.logDiag === 'function') {
          window.logDiag('INFO', `GPT-Live ICE 連線已恢復 (${iceSt})`);
        }
        lastIceIssue = '';
      }
    };

    // When mic permission is already granted, overlap iOS Car Bluetooth HFP switch (getUserMedia)
    // with SDP offer + POST /v1/live/sessions via addTransceiver + replaceTrack.
    const canParallelMic =
      canStartSignalingInParallelWithMic() &&
      typeof pc.addTransceiver === 'function';
    connectMetrics.parallelMic = canParallelMic;

    if (canParallelMic) {
      setConnectingStage('同步開啟麥克風與連線伺服器...');
      const audioTransceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
      liveState.audioSender = audioTransceiver?.sender || null;
      const micAttachPromise = micPromise.then(async (localStream) => {
        markConnectTiming('micReadyMs');
        markMicPermissionGranted();
        if (seq !== liveState.sessionSeq) {
          stopMediaStream(localStream);
          return null;
        }
        liveState.localStream = localStream;
        const audioTrack = localStream.getAudioTracks()[0] || localStream.getTracks()[0] || null;
        if (audioTrack && audioTransceiver?.sender && typeof audioTransceiver.sender.replaceTrack === 'function') {
          await audioTransceiver.sender.replaceTrack(audioTrack);
        }
        attachLocalMicTrackListeners(localStream, seq);
        if (liveState.isMuted && audioTrack) {
          audioTrack.enabled = false;
        }
        if (remoteAudio && remoteAudio.srcObject) {
          remoteAudio.play().catch(() => {});
        }
        updateLiveStatusUI();
        return localStream;
      }).catch((err) => {
        parallelMicError = err;
        if (isMicPermissionError(err)) clearMicPermissionGranted();
        if (seq === liveState.sessionSeq && !liveState.hasEstablishedWebRtc && abortCtrl) {
          try { abortCtrl.abort(); } catch (e) {}
        }
        return null;
      });
      // Handle a rare late mic failure (after SDP answer already established) cleanly
      micAttachPromise.then(() => {
        if (seq !== liveState.sessionSeq || !parallelMicError || !liveState.hasEstablishedWebRtc) return;
        const rawMsg = String(parallelMicError?.message || parallelMicError || '麥克風啟動失敗');
        showLiveAlert(formatLiveStartError(parallelMicError, rawMsg));
        if (typeof window.logDiag === 'function') {
          window.logDiag('WARN', `GPT-Live 麥克風啟動失敗：${rawMsg}`);
        }
        if (liveState.dc && liveState.dc.readyState === 'open') {
          sendDataChannelEvent({ type: 'session.close' });
        }
        cleanupLiveResources('mic_error');
      });
    } else {
      setConnectingStage('正在開啟麥克風...');
      let localStream;
      try {
        localStream = await micPromise;
      } catch (err) {
        if (isMicPermissionError(err)) clearMicPermissionGranted();
        throw err;
      }
      markConnectTiming('micReadyMs');
      markMicPermissionGranted();
      if (seq !== liveState.sessionSeq) {
        stopMediaStream(localStream);
        return;
      }
      liveState.localStream = localStream;
      localStream.getTracks().forEach((track) => {
        const sender = pc.addTrack(track, localStream);
        if (track.kind === 'audio' && sender) liveState.audioSender = sender;
      });
      attachLocalMicTrackListeners(localStream, seq);
    }

    const bindDataChannel = (channel) => {
      liveState.dc = channel;
      channel.onopen = () => {
        if (seq !== liveState.sessionSeq || liveState.dc !== channel) return;
        markConnectTiming('dcOpenMs');
        if (liveState.pendingAutoPromptText && !liveState.pendingAutoPromptSent) {
          // Give session.started a brief window to arrive first; send right after if WebRTC skips it
          setTimeout(() => {
            if (seq !== liveState.sessionSeq || liveState.dc !== channel) return;
            flushPendingAutoPrompt();
          }, 250);
        }
      };
      channel.onmessage = (event) => {
        if (seq !== liveState.sessionSeq || liveState.dc !== channel) return;
        try {
          const parsed = JSON.parse(event.data);
          handleServerEvent(parsed);
        } catch (e) {}
      };
      channel.onerror = (event) => {
        if (seq !== liveState.sessionSeq || liveState.dc !== channel) return;
        if (typeof window.logDiag === 'function') {
          const msg = event?.error?.message || event?.message || 'unknown';
          window.logDiag('WARN', `GPT-Live DataChannel 錯誤：${msg}`);
        }
      };
      channel.onclose = () => {
        if (seq !== liveState.sessionSeq || liveState.dc !== channel) return;
        if (liveState.closeResolve) {
          const resolve = liveState.closeResolve;
          liveState.closeResolve = null;
          resolve();
          return;
        }
        if (liveState.status !== 'idle' && liveState.status !== 'closing') {
          if (typeof window.logDiag === 'function') {
            window.logDiag('WARN', 'GPT-Live DataChannel 意外關閉');
          }
          handleUnexpectedCallEnd('datachannel_closed');
        }
      };
    };

    const createEventChannel = (preNegotiated) => {
      if (preNegotiated) {
        try {
          return pc.createDataChannel('oai-events', { negotiated: true, id: PRE_NEGOTIATED_DC_ID });
        } catch (e) {}
      }
      return pc.createDataChannel('oai-events');
    };

    let dc = createEventChannel(!preNegotiatedDcRejected);
    let usingPreNegotiatedDc = !preNegotiatedDcRejected && dc.negotiated !== false;
    connectMetrics.preNegotiatedDc = usingPreNegotiatedDc;
    bindDataChannel(dc);

    // 3. Create SDP offer and wait briefly for initial host ICE candidates (max 150ms vs legacy 2000ms)
    const offer = await pc.createOffer();
    if (seq !== liveState.sessionSeq) return;
    await pc.setLocalDescription(offer);
    if (seq !== liveState.sessionSeq) return;
    const iceStartPerf = performance.now();
    await waitForInitialIceCandidates(pc);
    connectMetrics.iceDurationMs = Math.max(0, Math.round(performance.now() - iceStartPerf));
    if (seq !== liveState.sessionSeq) return;
    if (parallelMicError) throw parallelMicError;

    const buildSessionConfig = () => {
      const sc = {
        model: cfg.model,
        instructions: buildEffectiveInstructions(cfg, {
          forceIncludeSentence,
          autoPrompt,
          reportMode,
          topicSentence: activeTopicSnap
        }),
        audio: {
          output: {
            voice: cfg.voice
          }
        }
      };
      // OpenAI Live API requires wake_policy when idle_timeout_s is set; omitting both on immediateStart
      // avoids a wasted HTTP 400 retry round-trip on every one-click explain / report call.
      if (liveState.usesSpeechWakePolicy) {
        sc.wake_policy = { type: 'speech', vad_threshold: 0.5 };
        sc.idle_timeout_s = cfg.standbySec;
      }
      return sc;
    };

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const postOffer = async (includeDcid) => {
      const transport = {
        type: 'webrtc',
        sdp: pc.localDescription.sdp
      };
      if (includeDcid) {
        transport.dcid = PRE_NEGOTIATED_DC_ID;
      }
      const fetchOpts = {
        method: 'POST',
        headers,
        body: JSON.stringify({
          session: buildSessionConfig(),
          transport
        })
      };
      if (abortCtrl) fetchOpts.signal = abortCtrl.signal;
      const res = await fetch(cfg.endpoint, fetchOpts);
      const data = await res.json().catch(() => ({}));
      return { res, data };
    };

    // 4. Exchange SDP offer for SDP answer via POST /v1/live/sessions (or custom proxy URL)
    if (!canParallelMic) setConnectingStage('正在連接 OpenAI 語音伺服器...');
    const signalingStartPerf = performance.now();
    let { res, data } = await postOffer(usingPreNegotiatedDc);
    if (seq !== liveState.sessionSeq) return;

    // Fallback gracefully if a custom proxy or endpoint rejects WARP pre-negotiated transport.dcid
    if (
      !res.ok &&
      res.status === 400 &&
      usingPreNegotiatedDc &&
      /dcid/i.test(String(data?.error?.message || data?.message || ''))
    ) {
      preNegotiatedDcRejected = true;
      usingPreNegotiatedDc = false;
      connectMetrics.preNegotiatedDc = false;
      try { dc.onopen = null; dc.onmessage = null; dc.onclose = null; dc.close(); } catch (e) {}
      dc = createEventChannel(false);
      bindDataChannel(dc);
      const retryOffer = await pc.createOffer();
      if (seq !== liveState.sessionSeq) return;
      await pc.setLocalDescription(retryOffer);
      if (seq !== liveState.sessionSeq) return;
      ({ res, data } = await postOffer(false));
      if (seq !== liveState.sessionSeq) return;
    }
    connectMetrics.signalingDurationMs = Math.max(0, Math.round(performance.now() - signalingStartPerf));

    if (parallelMicError) throw parallelMicError;

    if (!res.ok) {
      const apiMsg = data?.error?.message || data?.message || `HTTP ${res.status}`;
      throw new Error(apiMsg);
    }

    const answerSdp = data?.transport?.sdp;
    if (!answerSdp) {
      throw new Error('伺服器回應缺少 WebRTC SDP answer（transport.sdp）');
    }

    liveState.sessionId = data?.session?.id || '';
    setConnectingStage('正在建立語音通道...');
    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    markConnectTiming('remoteDescMs');
    if (seq !== liveState.sessionSeq) return;
    if (parallelMicError) throw parallelMicError;

    const nowMs = Date.now();
    const initialPhase = liveState.usesSpeechWakePolicy ? 'standby' : 'active';
    liveState.hasEstablishedWebRtc = true;
    liveState.connectAbortCtrl = null;
    liveState.connectingStageText = '';
    liveState.startedAtMs = nowMs;
    liveState.status = initialPhase;
    switchBillingPhase(initialPhase, nowMs);

    if (liveState.timerId) clearInterval(liveState.timerId);
    liveState.timerId = setInterval(tickLiveCall, 1000);
    updateLiveStatusUI();
  } catch (err) {
    if (seq !== liveState.sessionSeq) return;
    const effectiveErr = parallelMicError || err;
    const rawMsg = String(effectiveErr?.message || effectiveErr || '未知錯誤');
    showLiveAlert(formatLiveStartError(effectiveErr, rawMsg));
    if (typeof window.logDiag === 'function') {
      window.logDiag('WARN', `GPT-Live 啟動失敗：${rawMsg}`);
    }
    cleanupLiveResources('');
  }
}

export async function stopGptLiveSession() {
  if (liveState.stopPromise) return liveState.stopPromise;
  if (liveState.status === 'idle') return { hadCall: false, wasEstablished: false };

  const wasEstablished = liveState.hasEstablishedWebRtc;
  clearFarewellTimer();
  liveState.status = 'closing';
  updateLiveStatusUI();

  let settled = false;
  const run = (async () => {
    try {
      if (wasEstablished && liveState.dc && liveState.dc.readyState === 'open') {
        await new Promise((resolve) => {
          let finished = false;
          let timeoutId = null;
          const finish = () => {
            if (finished) return;
            finished = true;
            if (timeoutId) {
              clearTimeout(timeoutId);
              timeoutId = null;
            }
            if (liveState.closeResolve === finish) {
              liveState.closeResolve = null;
            }
            resolve();
          };
          liveState.closeResolve = finish;
          sendDataChannelEvent({ type: 'session.close' });
          timeoutId = setTimeout(finish, 1500);
        });
      }
      cleanupLiveResources('user_hangup');
      return { hadCall: true, wasEstablished };
    } finally {
      settled = true;
      liveState.stopPromise = null;
    }
  })();

  if (!settled) liveState.stopPromise = run;
  return run;
}

function setGptLiveMuted(nextMuted, source = 'button') {
  if (liveState.status !== 'active' && liveState.status !== 'standby') return;
  const muted = Boolean(nextMuted);
  if (liveState.isMuted === muted) {
    applyLocalAudioTrackEnabled(!muted);
    updateLiveStatusUI();
    return;
  }
  liveState.isMuted = muted;
  applyLocalAudioTrackEnabled(!muted);

  const eventId = `mute_${++liveState.muteOpSeq}`;
  liveState.pendingMuteEventId = eventId;
  sendDataChannelEvent({
    type: muted ? 'session.input_audio.mute' : 'session.input_audio.unmute',
    event_id: eventId
  });
  updateLiveStatusUI();

  if (muted) {
    appendSystemTranscriptNote('🔇 麥克風已靜音（對方聽不到你說話，點上方黃色橫幅或下方按鈕可恢復）', 'rose');
    showGiantHud('🔇', '麥克風已靜音', '對方聽不到你說話・再點一次可恢復', 'border-amber-400/90', 1800);
  } else {
    appendSystemTranscriptNote('🎙️ 麥克風已恢復收音', 'emerald');
    showGiantHud('🎙️', '麥克風已恢復', '現在可以直接開口說話', 'border-emerald-400/90', 1400);
  }
  if (typeof window.logDiag === 'function') {
    const label = source === 'banner' ? '點擊橫幅' : '點擊靜音鈕';
    window.logDiag('INFO', `GPT-Live：麥克風${muted ? '已靜音' : '已恢復收音'}（${label}）`);
  }
}

function toggleGptLiveMute() {
  setGptLiveMuted(!liveState.isMuted, 'button');
}

async function recoverGptLiveMic() {
  if (liveState.micRecovering) return false;
  if (liveState.status !== 'active' && liveState.status !== 'standby') return false;
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') return false;
  const sender = liveState.audioSender
    || liveState.pc?.getSenders?.().find((s) => s?.track?.kind === 'audio')
    || null;
  if (!sender || typeof sender.replaceTrack !== 'function') return false;

  const seq = liveState.sessionSeq;
  liveState.micRecovering = true;
  updateLiveStatusUI();
  try {
    setAudioSessionTypeSafe('play-and-record');
    const newStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    if (seq !== liveState.sessionSeq || (liveState.status !== 'active' && liveState.status !== 'standby')) {
      stopMediaStream(newStream);
      return false;
    }
    const newTrack = newStream.getAudioTracks()[0] || newStream.getTracks()[0] || null;
    if (!newTrack) {
      stopMediaStream(newStream);
      throw new Error('沒有取得麥克風音軌');
    }
    newTrack.enabled = !liveState.isMuted;
    await sender.replaceTrack(newTrack);
    const oldStream = liveState.localStream;
    detachLocalMicTrackListeners();
    liveState.localStream = newStream;
    liveState.audioSender = sender;
    if (oldStream && oldStream !== newStream) stopMediaStream(oldStream);
    attachLocalMicTrackListeners(newStream, seq);
    if (!liveState.isMuted) {
      const eventId = `mute_${++liveState.muteOpSeq}`;
      liveState.pendingMuteEventId = eventId;
      sendDataChannelEvent({ type: 'session.input_audio.unmute', event_id: eventId });
    }
    appendSystemTranscriptNote('🎙️ 已重新連接麥克風，現在可以直接開口說話', 'emerald');
    showGiantHud('🎙️', '已重新連接麥克風', '現在可以直接開口說話', 'border-emerald-400/90', 1600);
    if (typeof window.logDiag === 'function') {
      window.logDiag('INFO', 'GPT-Live：已重新連接麥克風音軌');
    }
    return true;
  } catch (err) {
    const rawMsg = String(err?.message || err || '未知錯誤');
    showLiveAlert(`⚠️ 無法重新連接麥克風：${rawMsg}`);
    if (typeof window.logDiag === 'function') {
      window.logDiag('WARN', `GPT-Live 重新連接麥克風失敗：${rawMsg}`);
    }
    return false;
  } finally {
    if (seq === liveState.sessionSeq) {
      liveState.micRecovering = false;
      updateLiveStatusUI();
    }
  }
}

function sendMidCallTextPrompt(rawText, customCommentary = '') {
  const text = String(rawText || '').trim();
  if (!text) return false;
  if (liveState.status === 'idle' || liveState.status === 'closing') return false;

  const content = customCommentary || `User text input during conversation: ${text}. Please respond naturally in voice.`;
  const ok = sendDataChannelEvent({
    type: 'session.commentary.append',
    delegation_id: null,
    content
  });
  if (ok) {
    appendTranscriptDelta('user', `[文字] ${text}`);
    liveState.lastSpeaker = '';
    liveState.lastBubbleEl = null;
    return true;
  }
  showLiveAlert('⚠️ 事件通道尚未就緒，請稍候再送出文字。');
  return false;
}

// ==========================================
// BALANCE EDITOR CONTROLS
// ==========================================
function openBalanceEditor() {
  const editor = document.getElementById('gptLiveBalanceEditor');
  const input = document.getElementById('inputGptLiveBalanceUsd');
  if (!editor || !input) return;
  const ledger = loadBillingLedger();
  input.value = ledger.balanceUsd !== null ? ledger.balanceUsd.toFixed(2) : '';
  editor.classList.remove('hidden');
  try { input.focus(); input.select(); } catch (e) {}
}

function closeBalanceEditor() {
  document.getElementById('gptLiveBalanceEditor')?.classList.add('hidden');
}

function saveBalanceFromEditor() {
  const input = document.getElementById('inputGptLiveBalanceUsd');
  if (!input) return;
  const raw = String(input.value || '').trim();
  const ledger = loadBillingLedger();
  if (raw === '') {
    ledger.balanceUsd = null;
  } else {
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0) {
      showLiveAlert('⚠️ 請輸入有效的非負美金金額（例如 10.00）。');
      return;
    }
    ledger.balanceUsd = Number(val.toFixed(4));
  }
  saveBillingLedger(ledger);
  closeBalanceEditor();
  renderBalanceLedgerUI();
  showGiantHud(
    '🏦',
    ledger.balanceUsd !== null ? `預估餘額已設為 $${ledger.balanceUsd.toFixed(2)}` : '已清除預估餘額',
    '往後每次 GPT-Live 通話結束將自動扣款記帳',
    'border-emerald-400/90'
  );
}

// ==========================================
// PUBLIC MODAL CONTROLS & INITIALIZATION
// ==========================================
export function openGptLiveModal(options = {}) {
  const modal = document.getElementById('modalGptLive');
  if (!modal) return { wasPlaying: false, reportMode: false };
  if (liveState.status !== 'idle') {
    modal.classList.remove('hidden');
    return { wasPlaying: Boolean(liveState.resumePlaybackMode), reportMode: Boolean(liveState.reportMode) };
  }
  // Freeze the screen & playback state BEFORE pausing or opening the modal overwrites status text
  reportState.frozenAtOpen = captureFrozenSnapshot();
  const wasPlaying = pausePlaybackForLive('開啟 GPT-Live', options.trigger || '');
  const forceExplain = Boolean(options.forceExplain);
  const reportMode = typeof options.reportMode === 'boolean'
    ? options.reportMode
    : (!wasPlaying && !forceExplain);
  liveState.reportMode = reportMode;
  liveState.topicSentence = (!reportMode && options.topicSentence) ? options.topicSentence : null;
  const cfg = loadGptLiveConfig();
  warmEndpointOrigin(cfg.endpoint);
  applyConfigToUI(cfg);
  const chkEl = document.getElementById('chkGptLiveUseCurrentSentence');
  if (chkEl) chkEl.checked = !reportMode;
  renderCurrentSentencePreview();
  closeBalanceEditor();
  showLiveAlert('');
  updateLiveStatusUI();
  modal.classList.remove('hidden');
  return { wasPlaying, reportMode };
}

export function openGptLiveAndExplainCurrentSentence(options = {}) {
  if (liveState.status !== 'idle' || liveState.stopPromise || liveState.closeModalPromise) {
    return closeGptLiveModal();
  }
  const forceExplain = Boolean(options.forceExplain);
  // Resolve BEFORE openGptLiveModal -> pausePlaybackForLive() clears state.isPlaying / state.isInGap
  let topicSentence = null;
  if (!forceExplain && !isWordPracticeActive() && state.isPlaying) {
    const target = resolveLiveExplainTarget();
    if (target) {
      topicSentence = buildSentenceSnapshotAt(target.index, target.isPrevious);
    }
  }
  const { reportMode } = openGptLiveModal({
    forceExplain,
    topicSentence,
    trigger: options.trigger || ''
  });
  if (reportMode) {
    startGptLiveSession({
      autoPrompt: REPORT_BUTTON_PROMPT,
      autoCommentary: REPORT_BUTTON_COMMENTARY,
      reportMode: true,
      immediateStart: true
    });
    return;
  }
  const snap = getTopicSentenceSnapshot();
  if (!snap || !snap.en) {
    showLiveAlert('⚠️ 目前沒有可解說的句子，請先載入教材（若要直接語音對話或回報問題，可點下方「🎙️ 開始即時對話」）。');
    return;
  }
  startGptLiveSession({
    autoPrompt: AUTO_EXPLAIN_PROMPT,
    forceIncludeSentence: true,
    topicSentence: snap,
    immediateStart: true
  });
}

export async function closeGptLiveModal(hudOptions = {}) {
  if (liveState.closeModalPromise) return liveState.closeModalPromise;
  let settled = false;
  const run = (async () => {
    try {
      const hadLiveCall = liveState.status !== 'idle' || Boolean(liveState.stopPromise);
      let wasEstablished = liveState.hasEstablishedWebRtc;
      if (hadLiveCall) {
        const res = await stopGptLiveSession();
        wasEstablished = wasEstablished || Boolean(res?.wasEstablished);
      }
      finishEndedCallUI({
        hadCall: hadLiveCall,
        wasEstablished,
        ...hudOptions
      });
    } finally {
      settled = true;
      liveState.closeModalPromise = null;
    }
  })();
  if (!settled) liveState.closeModalPromise = run;
  return run;
}

export function initGptLiveModule(cbs = {}) {
  if (typeof cbs.onOpenAiSettings === 'function') liveCallbacks.onOpenAiSettings = cbs.onOpenAiSettings;
  if (typeof cbs.onBlurBtCatcher === 'function') liveCallbacks.onBlurBtCatcher = cbs.onBlurBtCatcher;
  if (typeof cbs.onFocusBtCatcher === 'function') liveCallbacks.onFocusBtCatcher = cbs.onFocusBtCatcher;
  if (typeof cbs.onCaptureSnapshot === 'function') liveCallbacks.onCaptureSnapshot = cbs.onCaptureSnapshot;

  if (liveState.initialized) return;
  liveState.initialized = true;
  initMicPermissionWatcher();
  warmEndpointOrigin(loadGptLiveConfig().endpoint);

  safeOn('btnCloseGptLiveModal', 'click', () => {
    closeGptLiveModal();
  });

  safeOn('btnGptLiveOpenKey', 'click', () => {
    liveCallbacks.onBlurBtCatcher();
    liveCallbacks.onOpenAiSettings();
  });

  safeOn('btnGptLiveToggleCall', 'click', () => {
    if (liveState.status === 'idle') {
      liveCallbacks.onFocusBtCatcher();
      if (liveState.reportMode) {
        startGptLiveSession({
          autoPrompt: REPORT_BUTTON_PROMPT,
          autoCommentary: REPORT_BUTTON_COMMENTARY,
          reportMode: true,
          immediateStart: true
        });
      } else {
        startGptLiveSession();
      }
    } else {
      closeGptLiveModal();
    }
  });

  safeOn('btnGptLiveMute', 'click', toggleGptLiveMute);
  safeOn('btnGptLiveMutedBanner', 'click', () => {
    if (liveState.isMuted) {
      setGptLiveMuted(false, 'banner');
      if (liveState.micTrackEnded) recoverGptLiveMic();
      return;
    }
    if (liveState.micTrackEnded || liveState.micTrackMuted) {
      recoverGptLiveMic();
    }
  });
  safeOn('btnGptLiveClearTranscript', 'click', clearTranscriptUI);
  safeOn('btnGptLiveCallDetails', 'click', () => {
    liveState.callDetailsOpen = !liveState.callDetailsOpen;
    applyCallView();
  });

  safeOn('btnGptLiveToggleBalanceEditor', 'click', () => {
    const editor = document.getElementById('gptLiveBalanceEditor');
    if (editor && !editor.classList.contains('hidden')) closeBalanceEditor();
    else openBalanceEditor();
  });
  safeOn('btnGptLiveSaveBalance', 'click', saveBalanceFromEditor);
  safeOn('btnGptLiveCancelBalance', 'click', closeBalanceEditor);
  safeOn('inputGptLiveBalanceUsd', 'keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      saveBalanceFromEditor();
    }
  });
  safeOn('btnGptLiveResetSpent', 'click', () => {
    const ledger = loadBillingLedger();
    ledger.totalSpentUsd = 0;
    ledger.sessionCount = 0;
    ledger.lastCallCostUsd = null;
    ledger.lastCallSummary = null;
    saveBillingLedger(ledger);
    updateLiveTimerAndCostUI();
    showGiantHud('🔄', '已歸零累計花費', '僅重置本機統計，不影響餘額設定', 'border-sky-400/90');
  });

  safeOn('btnGptLiveInjectSentence', 'click', () => {
    const snap = getCurrentSentenceSnapshot();
    if (!snap || !snap.en) return;
    const ok = sendDataChannelEvent({
      type: 'session.commentary.append',
      delegation_id: null,
      content: `Let's switch to practicing this sentence (${snap.idxLabel}): "${snap.en}". Please read or discuss it briefly and ask me to practice.`
    });
    if (ok) {
      liveState.topicSentence = snap;
      renderCurrentSentencePreview();
      appendSystemTranscriptNote(`📌 已送入練習句子：${snap.idxLabel} ${snap.en}`, 'emerald');
      showGiantHud('📌', '已帶入本句', snap.en, 'border-emerald-400/90');
    }
  });

  const handleSendText = () => {
    const input = document.getElementById('inputGptLiveTextPrompt');
    if (!input) return;
    const val = input.value.trim();
    if (!val) return;
    input.value = '';
    sendMidCallTextPrompt(val);
  };
  safeOn('btnGptLiveSendText', 'click', handleSendText);
  safeOn('inputGptLiveTextPrompt', 'keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      handleSendText();
    }
  });

  safeOn('chkGptLiveUseCurrentSentence', 'change', () => {
    const chkEl = document.getElementById('chkGptLiveUseCurrentSentence');
    if (chkEl?.checked && liveState.reportMode && liveState.status === 'idle') {
      liveState.reportMode = false;
      renderCurrentSentencePreview();
      updateLiveStatusUI();
    }
    saveGptLiveConfigFromUI();
  });

  [
    'selectGptLiveModel',
    'selectGptLiveVoice',
    'selectGptLiveStandby',
    'textareaGptLiveInstructions',
    'inputGptLiveEndpoint'
  ].forEach((id) => {
    safeOn(id, 'change', () => saveGptLiveConfigFromUI({ preserveUseCurrentSentence: liveState.reportMode }));
  });

  window.addEventListener('beforeunload', () => {
    flushReportsAtCallEnd();
    if (liveState.hasEstablishedWebRtc && !liveState.sessionSettled) {
      finalizeLiveSessionBilling('page_unload');
    }
    if (liveState.dc && liveState.dc.readyState === 'open') {
      try { liveState.dc.send(JSON.stringify({ type: 'session.close' })); } catch (e) {}
    }
    if (liveState.pc) {
      try { liveState.pc.close(); } catch (e) {}
    }
  });
}

// EOF: js/gpt-live.js