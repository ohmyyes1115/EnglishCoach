// Layer 0: Constants, Shared Global State, SafeStorage, IndexedDB & Common Utilities

export const APP_VERSION = 'v2.2.1';
export const DB_NAME = 'CarShadowingPlayerDB_v2';
export const DB_VERSION = 3;
export const STORE_PACKS = 'course_packs';
export const STORE_ZH_TTS_CACHE = 'zh_tts_cache';
export const PREFS_LS_KEY = 'car_shadow_prefs_v2';
export const AI_CONFIG_LS_KEY = 'car_shadow_ai_config_v2';
export const KEYMAP_LS_KEY = 'car_shadow_keymap_v2';

// In the order the speed key cycles through them: normal, slower step by step, then the faster ones
export const SPEED_STEPS = [1.0, 0.85, 0.75, 0.5, 0.3, 1.15, 1.3];
// Preferences saved before the speed itself was stored hold only a position in this earlier table
const LEGACY_SPEED_STEPS = [1.0, 0.85, 0.75, 1.15];

// The position in SPEED_STEPS for saved preferences: by the saved speed, or for older preferences by
// what their position meant in the earlier table. Unknown values fall back to normal speed.
export function speedIndexFromPrefs(prefs) {
  const savedSpeed = Number(prefs?.speed);
  const speed = Number.isFinite(savedSpeed) && savedSpeed > 0
    ? savedSpeed
    : LEGACY_SPEED_STEPS[Number(prefs?.speedIndex) || 0];
  const index = SPEED_STEPS.indexOf(speed);
  return index >= 0 ? index : 0;
}

// Earlier versions shipped a built-in sample pack under this id. It is gone; a copy that such a version
// saved on the device (it was saved whenever a note or a mark was added to it) is dropped at startup.
export const LEGACY_SAMPLE_PACK_ID = 'default_pack';

// What the app opens with once the saved packs have been read:
//   packs             the usable ones (with sentences), the retired sample left out
//   current           the pack that was open last time, else the first one, else null (no pack yet)
//   hasLegacySample   a saved copy of the retired sample was found
export function choosePacksAtStartup(savedPacks, lastPackId) {
  const all = Array.isArray(savedPacks) ? savedPacks : [];
  const packs = all.filter((p) => p && p.id && p.id !== LEGACY_SAMPLE_PACK_ID && Array.isArray(p.items) && p.items.length > 0);
  return {
    packs,
    current: packs.find((p) => p.id === lastPackId) || packs[0] || null,
    hasLegacySample: all.some((p) => p && p.id === LEGACY_SAMPLE_PACK_ID)
  };
}

export const DEFAULT_KEYMAP = {
  prev:    { label: '重聽這句（馬上再按一次：上一句）', codes: ['ArrowLeft', 'PageUp', 'MediaTrackPrevious'] },
  restart: { label: '回到這句開頭（逐字練習：回到起點）', codes: ['ArrowUp', 'KeyR', 'Backspace'] },
  play:    { label: '播放 / 暫停', codes: ['Space', 'Enter', 'MediaPlayPause'] },
  next:    { label: '下一句',       codes: ['ArrowRight', 'PageDown', 'MediaTrackNext'] },
  speed:   { label: '切換語速',     codes: ['ArrowDown', 'KeyS'] },
  loop:    { label: '無限單句循環 (再按恢復原次數)', codes: ['KeyL'] },
  copy:    { label: '複製本句英文並暫停', codes: ['KeyC'] },
  ai:      { label: 'AI 簡答翻譯與解析', codes: ['KeyE', 'KeyA'] },
  hard:    { label: '標記 / 取消難句', codes: ['KeyH'] },
  // "待辦": a sentence set aside to look into later (see item.todo)
  todo:    { label: '標記 / 取消待辦（之後要查、要做的句子）', codes: ['KeyT'] },
  hardOnly: { label: '只練難句 開 / 關', codes: ['KeyF'] },
  reviewOnly: { label: '總複習 開 / 關（只播練好的句子）', codes: ['KeyV'] },
  // Word-by-word practice. While it runs, 上一句 / 下一句 move one word, 切換語速 speeds up and
  // 回到這句開頭 returns to the practice range.
  wordMode: { label: '逐字練習 開 / 關', codes: ['KeyW'] },
  wordStart: { label: '逐字練習：設為起點', codes: ['BracketLeft'] },
  wordEnd: { label: '逐字練習：設為終點', codes: ['BracketRight'] },
  wordDone: { label: '逐字練習：這句練好了', codes: ['KeyD'] },
  // Feedback for "逐句自動調整" (see SENTENCE_LEVELS): one level up / down for the current sentence
  easier: { label: '這句輕鬆（升一級：更快、少念幾遍）', codes: ['KeyU'] },
  harder: { label: '這句吃力（降一級：更慢、多念幾遍）', codes: ['KeyJ'] },
  // One-press GPT-Live shortcut (explain current sentence while playing, previous sentence within first 4s, report directly while paused, hang up while active)
  liveExplain: { label: 'Live 問這句（播放中講解本句，開頭 4 秒內改問上一句 / 暫停時直接回報；通話中再按掛斷）', codes: ['KeyQ'] },
  // Silent one-tap bug snapshot: freezes current screen state, settings and recent events without pausing
  bugSnap: { label: '🐞 抓現場（凍結當下狀態供查 bug，不暫停）', codes: ['KeyB'] },
  // The only way the keys change the volume (see js/volume.js): volMode opens the volume mode;
  // while it is open volDown / volUp step the volume (when left empty, prev / next serve as defaults).
  // volDown and volUp live in their own scope so they can reuse normal playback keys without stealing them.
  volMode: { label: '音量模式：進入', codes: ['KeyM'] },
  volDown: { label: '音量模式：小聲一格', codes: [] },
  volUp:   { label: '音量模式：大聲一格', codes: [] }
};

export const VOLUME_MODE_INNER_ACTIONS = ['volDown', 'volUp'];

export function isVolumeModeInnerAction(action) {
  return VOLUME_MODE_INNER_ACTIONS.includes(action);
}

// ==========================================
// APP VOLUME
// ==========================================
// The app's own volume is a step down from the phone's system volume and never above it: at
// VOLUME_LEVEL_MAX the audio plays exactly as it did before there was a volume setting, and every
// level below takes VOLUME_STEP_DB off. The app cannot change the system volume and never amplifies,
// so nothing done inside the app (a remote pressed by accident included) can get louder than what
// the user set on the phone by hand.
export const VOLUME_LEVEL_MAX = 10;
export const VOLUME_LEVEL_MIN = 1;
export const VOLUME_STEP_DB = 3;

// A stored or typed level as a valid one; anything unusable is the maximum (= no change to the audio)
export function sanitizeVolumeLevel(raw) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || raw === null || raw === undefined || raw === '') return VOLUME_LEVEL_MAX;
  return Math.max(VOLUME_LEVEL_MIN, Math.min(VOLUME_LEVEL_MAX, n));
}

// What every sample is multiplied by at this level: 1 at the maximum, never more
export function volumeGainForLevel(level) {
  const steps = VOLUME_LEVEL_MAX - sanitizeVolumeLevel(level);
  return steps <= 0 ? 1 : Math.pow(10, -(steps * VOLUME_STEP_DB) / 20);
}

export function appVolumeGain() {
  return volumeGainForLevel(state.volumeLevel);
}

// A binding is a key code, optionally followed by "@2" / "@3" for a double / triple click of that key.
// Cheap remotes send key-down and key-up together the moment a button is pressed, so a long press is
// invisible to the page; counting quick repeated presses is the only way to get more actions per button.
export const MAX_KEY_CLICKS = 3;

export function makeKeyBinding(code, clicks) {
  return clicks > 1 ? `${code}@${clicks}` : code;
}

export function parseKeyBinding(binding) {
  const text = String(binding || '');
  const m = /^(.+)@([23])$/.exec(text);
  return m ? { code: m[1], clicks: Number(m[2]) } : { code: text, clicks: 1 };
}

// A sequence binding is two of the bindings above arriving one after the other, as one gesture:
// "KeyY > KeyX ~750" = KeyY, then KeyX within 750 ms.
// A remote that tells single click, double click and long press apart by itself sends one key code for
// each. Three quick presses of such a button reach the page as its double-click code followed by its
// single-click code, so the page cannot count them as a triple click; it can only learn that pair.
// Which codes those are is whatever the remote is set to: nothing here knows them in advance.
// The wait is learned too (see keySequenceWaitForGap) and is part of the binding, so it travels with
// the keymap in storage and in backups.
export const KEY_SEQUENCE_LEARN_GAP_MS = 1200; // while learning: how long after the first signal a second one still counts
export const KEY_SEQUENCE_WAIT_MIN_MS = 300;
export const KEY_SEQUENCE_WAIT_MAX_MS = 1500;

function clampKeySequenceWait(ms) {
  const n = Math.round(Number(ms));
  if (!Number.isFinite(n)) return KEY_SEQUENCE_WAIT_MAX_MS;
  return Math.max(KEY_SEQUENCE_WAIT_MIN_MS, Math.min(KEY_SEQUENCE_WAIT_MAX_MS, n));
}

// How long to wait for the second signal, from the gap measured while learning: the gap plus room
// for a slower finger (30 %, at least 200 ms), rounded up to 50 ms
export function keySequenceWaitForGap(gapMs) {
  const gap = Math.max(0, Number(gapMs) || 0);
  const wait = gap + Math.max(200, gap * 0.3);
  return clampKeySequenceWait(Math.ceil(wait / 50) * 50);
}

// '' when the two steps cannot form a sequence (a key code never contains a blank; the format relies on it)
export function makeKeySequence(first, second, waitMs) {
  const a = String(first || '');
  const b = String(second || '');
  if (!a || !b || /\s/.test(a) || /\s/.test(b)) return '';
  return `${a} > ${b} ~${clampKeySequenceWait(waitMs)}`;
}

// null for a binding that is not a sequence
export function parseKeySequence(binding) {
  const m = /^(\S+) > (\S+) ~(\d+)$/.exec(String(binding || ''));
  return m ? { first: m[1], second: m[2], waitMs: clampKeySequenceWait(m[3]) } : null;
}

// What makes two bindings the same gesture: for a sequence its two steps, not the learned wait
export function keyBindingIdentity(binding) {
  const seq = parseKeySequence(binding);
  return seq ? `${seq.first} > ${seq.second}` : String(binding || '');
}

export function cloneDefaultKeymap() {
  return JSON.parse(JSON.stringify(DEFAULT_KEYMAP));
}

// Configurable bounds and defaults for "逐句自動調整" (see SENTENCE LEVELS section below)
export const SENTENCE_LEVELS_MIN = 2;
export const SENTENCE_LEVELS_MAX = 6;
export const SENTENCE_LEVEL_SPEED_MIN = 0.3;
export const SENTENCE_LEVEL_SPEED_MAX = 1.5;
export const SENTENCE_LEVEL_REPEAT_MIN = 1;
export const SENTENCE_LEVEL_REPEAT_MAX = 10;
export const SENTENCE_LEVEL_ZH_MODES = ['off', 'first', 'every'];
export const SENTENCE_LEVEL_SPEED_OPTIONS = [
  0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95,
  1.0, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5
];
export const DEFAULT_SENTENCE_LEVELS = [
  { speed: 0.5, repeat: 5, zh: 'every' },
  { speed: 0.75, repeat: 5, zh: 'first' },
  { speed: 0.85, repeat: 3, zh: 'off' },
  { speed: 1.0, repeat: 2, zh: 'off' }
];
export const SENTENCE_LEVELS = DEFAULT_SENTENCE_LEVELS;
export const DEFAULT_SENTENCE_LEVEL = 2;

export function cloneDefaultSentenceLevels() {
  return DEFAULT_SENTENCE_LEVELS.map((cfg) => ({ ...cfg }));
}

export const state = {
  packs: [],
  currentPack: null,
  currentIndex: 0,
  repeatCountCurrent: 1,
  repeatTarget: 2,
  previousFiniteRepeatTarget: 2,
  gapMode: '1',
  // Chinese translation read aloud by the phone's built-in voice after the shadowing gap:
  // 'off' | 'first' (first repetition of each sentence) | 'every'
  zhSpeakMode: 'off',
  // "逐句自動調整": speed, repeats and the Chinese reading come from each sentence's own level
  // (item.level, see SENTENCE LEVELS) instead of the settings chosen on screen
  adaptiveLevels: false,
  // User-customizable level ladder (2..6 levels, slow to fast) and starting level for unrated sentences
  sentenceLevels: cloneDefaultSentenceLevels(),
  defaultSentenceLevel: DEFAULT_SENTENCE_LEVEL,
  // Practise only the sentences marked as hard (item.hard). Takes effect while the pack has at least one.
  hardOnly: false,
  // Review: play only the sentences marked as mastered (item.mastered), with the same condition.
  // The two modes exclude each other: switching one on switches the other off.
  reviewOnly: false,
  speedIndex: 0,
  // The app's own volume, VOLUME_LEVEL_MIN..VOLUME_LEVEL_MAX (see APP VOLUME above). Kept between starts.
  volumeLevel: VOLUME_LEVEL_MAX,
  subMode: 'both', // 'both' | 'en' | 'hide'
  isPlaying: false,
  isInGap: false,
  pausedOffsetSec: 0,
  // When paused after the English clip already ended (during shadowing gap, Chinese reading,
  // or post-Chinese pause): '' | 'gap' | 'zh' | 'postZh'
  pausedPhase: '',
  packProgressMap: {},
  keymap: cloneDefaultKeymap(),
  listeningKeyAction: null,
  // lookupKeyless: sentence analysis and word lookup use the free translation + dictionary although keys are filled
  // zhTtsEngine: 'gemini' (use Gemini 3.8 TTS when geminiKey is set, fallback to built-in) | 'builtin'
  aiConfig: {
    geminiKey: '',
    groqKey: '',
    openaiKey: '',
    lookupKeyless: false,
    zhTtsEngine: 'gemini',
    zhTtsModel: 'gemini-3.8-flash-lite-tts',
    zhTtsVoice: 'Kore'
  },
  activeLookupWord: '',
  // VAD Workbench state
  vadAudioBuffer: null,
  vadEnvelopeDb: null,
  vadSampleRate: 16000,
  vadHopSamples: 160,
  vadSegments: [],
  // Chinese lines the translation pass wrote into the subtitle box after transcription:
  // { zhSource, pairs: Set("<english>\n<chinese>") }. Lets the pack builder mark exactly those lines.
  vadTranslatedZh: null,
  // Chinese lines the transcription engine itself wrote into the subtitle box (Gemini returns a rough
  // translation with its transcript): Set("<english>\n<chinese>"). Those are machine text, not the
  // user's own, so the pack builder leaves them unmarked.
  vadTranscribedZhPairs: null,
  // Reading the saved packs at startup: 'loading' until loadAllPacksFromDB() has answered, then 'ready'
  packsLoadState: 'loading',
  // Why that read gave nothing usable: '' (it worked), 'unavailable' (this browser session has no
  // storage: packs live in memory only), 'read-failed' (the storage is there but the read failed)
  packsLoadProblem: '',
  memoryPacksFallback: new Map()
};

// Removes a leading line number such as "12. " / "12) " / "12、". A sentence that merely starts with
// a number ("20 years ago…", "3.5 million…") is left alone.
export function stripLineNumber(text) {
  return String(text || '').replace(/^\s*\d+[\.\)、](?!\d)\s*/, '').trim();
}

// ==========================================
// SAFE STORAGE (localStorage + Memory Fallback)
// ==========================================
const memoryStorageFallback = new Map();

export const safeStorage = {
  getItem(key) {
    try {
      const val = window.localStorage.getItem(key);
      if (val !== null) return val;
    } catch (e) {}
    return memoryStorageFallback.has(key) ? memoryStorageFallback.get(key) : null;
  },
  setItem(key, value) {
    const strVal = String(value);
    memoryStorageFallback.set(key, strVal);
    try {
      window.localStorage.setItem(key, strVal);
    } catch (e) {}
  },
  removeItem(key) {
    memoryStorageFallback.delete(key);
    try {
      window.localStorage.removeItem(key);
    } catch (e) {}
  }
};

// ==========================================
// COMMON DOM & FORMATTING UTILITIES
// ==========================================
let hudTimeoutId = null;

export function safeOn(id, event, handler) {
  const el = document.getElementById(id);
  if (el) el.addEventListener(event, handler);
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatIdx(n) {
  return String(n).padStart(2, '0');
}

export function formatTimeSec(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${rem}`;
}

export function showGiantHud(icon, title, sub, borderClass = 'border-sky-400/90', durationMs = 1150) {
  const hud = document.getElementById('giantHud');
  const box = document.getElementById('giantHudBox');
  if (!hud || !box) return;
  document.getElementById('giantHudIcon').textContent = icon;
  document.getElementById('giantHudTitle').textContent = title;
  document.getElementById('giantHudSub').textContent = sub || '';
  box.className = `bg-slate-900/95 border-2 ${borderClass} rounded-3xl px-7 py-5 shadow-2xl text-center max-w-xs sm:max-w-md mx-4 transform scale-100 transition-transform duration-150`;
  hud.classList.remove('opacity-0');
  hud.classList.add('opacity-100');
  if (hudTimeoutId) clearTimeout(hudTimeoutId);
  hudTimeoutId = setTimeout(() => {
    hud.classList.remove('opacity-100');
    hud.classList.add('opacity-0');
  }, durationMs);
}

// ==========================================
// INPUT EVENT TRACE (WHAT A REMOTE / KEYBOARD ACTUALLY SENDS)
// ==========================================
// Kept apart from window.__diagLogs so a burst of key presses cannot push real errors out of that list.
// The latest entries are also persisted to localStorage (debounced, plus flushed on pause/background)
// so an unexpected pause can still be traced even after iOS kills and restarts the PWA.
const KEY_EVENTS_LS_KEY = 'car_shadow_key_events_v1';
const KEY_EVENTS_MAX = 80;
const KEY_EVENTS_PERSIST_MAX = 30;
const KEY_EVENTS_PERSIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const KEY_EVENTS_PERSIST_DELAY_MS = 800;

export const keyEventLogs = [];
const keyEventLogTimes = [];
const keyEventLogLaunchIds = [];
let keyEventLogListener = null;
let keyEventPersistTimerId = null;

function restorePersistedKeyEventLogs() {
  try {
    const raw = safeStorage.getItem(KEY_EVENTS_LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const cutoff = Date.now() - KEY_EVENTS_PERSIST_MAX_AGE_MS;
    for (let i = 0; i < parsed.length && keyEventLogs.length < KEY_EVENTS_PERSIST_MAX; i += 1) {
      const rec = parsed[i];
      if (!rec || typeof rec.t !== 'string' || !rec.t) continue;
      const ms = Number(rec.ms);
      if (!Number.isFinite(ms) || ms < cutoff) continue;
      keyEventLogs.push(rec.t);
      keyEventLogTimes.push(ms);
      keyEventLogLaunchIds.push(typeof rec.sid === 'string' && rec.sid ? rec.sid : null);
    }
  } catch (e) {}
}
restorePersistedKeyEventLogs();

export function flushKeyEventLogs() {
  if (keyEventPersistTimerId) {
    clearTimeout(keyEventPersistTimerId);
    keyEventPersistTimerId = null;
  }
  try {
    const cutoff = Date.now() - KEY_EVENTS_PERSIST_MAX_AGE_MS;
    const payload = [];
    for (let i = 0; i < keyEventLogs.length && payload.length < KEY_EVENTS_PERSIST_MAX; i += 1) {
      const ms = keyEventLogTimes[i];
      if (!Number.isFinite(ms) || ms < cutoff) continue;
      const rec = { t: keyEventLogs[i], ms };
      if (keyEventLogLaunchIds[i]) rec.sid = keyEventLogLaunchIds[i];
      payload.push(rec);
    }
    if (payload.length === 0) {
      safeStorage.removeItem(KEY_EVENTS_LS_KEY);
    } else {
      safeStorage.setItem(KEY_EVENTS_LS_KEY, JSON.stringify(payload));
    }
  } catch (e) {}
}

function schedulePersistKeyEventLogs() {
  if (keyEventPersistTimerId) return;
  keyEventPersistTimerId = setTimeout(flushKeyEventLogs, KEY_EVENTS_PERSIST_DELAY_MS);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushKeyEventLogs();
  });
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushKeyEventLogs);
}

export function setKeyEventLogListener(fn) {
  keyEventLogListener = fn;
}

export function logKeyEvent(msg) {
  const nowMs = Date.now();
  const d = new Date(nowMs);
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
  const sid = (typeof window !== 'undefined' && window.__diagLaunchId) ? window.__diagLaunchId : null;
  keyEventLogs.unshift(`[${stamp}] ${msg}`);
  keyEventLogTimes.unshift(nowMs);
  keyEventLogLaunchIds.unshift(sid);
  if (keyEventLogs.length > KEY_EVENTS_MAX) {
    keyEventLogs.pop();
    keyEventLogTimes.pop();
    keyEventLogLaunchIds.pop();
  }
  schedulePersistKeyEventLogs();
  if (keyEventLogListener) {
    try { keyEventLogListener(); } catch (e) {}
  }
}

export function clearKeyEventLogs() {
  keyEventLogs.length = 0;
  keyEventLogTimes.length = 0;
  keyEventLogLaunchIds.length = 0;
  flushKeyEventLogs();
}

export function getKeyEventLogsSince(sinceMs) {
  if (!(sinceMs > 0)) return keyEventLogs.slice();
  const out = [];
  for (let i = 0; i < keyEventLogs.length; i += 1) {
    const t = keyEventLogTimes[i];
    if (t === undefined || t >= sinceMs) out.push(keyEventLogs[i]);
  }
  return out;
}

export function getKeyEventLogsForLaunch(launchId, launchAtMs = 0) {
  const out = [];
  for (let i = 0; i < keyEventLogs.length; i += 1) {
    const sid = keyEventLogLaunchIds[i];
    if (launchId && sid) {
      if (sid === launchId) out.push(keyEventLogs[i]);
    } else if (launchAtMs > 0) {
      const t = keyEventLogTimes[i];
      if (Number.isFinite(t) && t >= launchAtMs) out.push(keyEventLogs[i]);
    }
  }
  return out;
}

export function copyTextSynchronously(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  } catch (e) {}
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
  } catch (e) {}
}

// ==========================================
// INDEXEDDB PERSISTENCE
// ==========================================
export function openDatabase() {
  return new Promise((resolve) => {
    try {
      if (!window.indexedDB) return resolve(null);
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_PACKS)) {
          db.createObjectStore(STORE_PACKS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_ZH_TTS_CACHE)) {
          db.createObjectStore(STORE_ZH_TTS_CACHE, { keyPath: 'key' });
        }
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch (err) {
      resolve(null);
    }
  });
}

// item.zhSource records where a sentence's Chinese came from:
//   "pack-translate:<model id>"  whole-pack translation (strongest model, whole lesson as context)
//   "manual"                     supplied by the user: typed or pasted into the subtitle box, or in an
//                                imported subtitle file
//   ""                           anything else: a quick single-sentence AI reply, the key-less
//                                translation, the transcription engine's own rough translation, or a
//                                pack saved before these marks existed
// The first two are protected: the quick single-sentence lookups must not overwrite them.
export const PACK_TRANSLATE_ZH_SOURCE_PREFIX = 'pack-translate:';
export const MANUAL_ZH_SOURCE = 'manual';

export function isPackTranslatedZh(item) {
  return Boolean(item && typeof item.zh === 'string' && item.zh.trim()
    && typeof item.zhSource === 'string' && item.zhSource.startsWith(PACK_TRANSLATE_ZH_SOURCE_PREFIX));
}

export function isManualZh(item) {
  return Boolean(item && typeof item.zh === 'string' && item.zh.trim() && item.zhSource === MANUAL_ZH_SOURCE);
}

// Chinese that the single-sentence lookups ("AI 簡答", key-less translation) must leave as it is
export function isProtectedZh(item) {
  return isPackTranslatedZh(item) || isManualZh(item);
}

// item.wordTimes: where each word of the sentence begins and ends inside the sentence's own clip
// (seconds), recognised once by Whisper for the word-by-word practice:
// { v: 1, words: [{ w, s, e }], model }. Accepts that shape, a bare list, or Whisper's own
// { word, start, end } entries. Returns a clean copy, or null when nothing usable is there.
export function sanitizeWordTimes(raw) {
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.words) ? raw.words : null);
  if (!list) return null;
  const words = [];
  list.forEach((entry) => {
    const w = String(entry?.w ?? entry?.word ?? '').trim();
    const s = Number(entry?.s ?? entry?.start);
    const e = Number(entry?.e ?? entry?.end);
    if (!w || !Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e < s) return;
    words.push({ w, s, e });
  });
  if (!words.length) return null;
  words.sort((a, b) => a.s - b.s);
  const out = { v: 1, words };
  if (!Array.isArray(raw) && typeof raw.model === 'string' && raw.model) out.model = raw.model;
  return out;
}

// item.todo "待辦": the sentence was set aside while listening, to look into later (a follow-up
// question, something to read up on). It says nothing about how well the sentence is practised and
// changes nothing in playback. item.todoNote is what the listener wants to do with it, written
// afterwards in the list; item.todoAt is when it was marked (ms). The list runs across all packs.
export function todoFieldsOf(item) {
  return {
    todo: item?.todo === true,
    todoNote: typeof item?.todoNote === 'string' ? item.todoNote.slice(0, 2000) : '',
    todoAt: Number(item?.todoAt) > 0 ? Number(item.todoAt) : 0
  };
}

// Every pack a mark can sit in: the stored packs, and the open one when it is not stored
export function allPacksForMarks() {
  const packs = [...state.packs];
  if (state.currentPack && !packs.includes(state.currentPack)) packs.push(state.currentPack);
  return packs;
}

export function countAllTodoSentences() {
  return allPacksForMarks().reduce((sum, pack) => sum + (pack?.items || []).filter((it) => it && it.todo).length, 0);
}

export function sanitizePackForIndexedDB(pack) {
  return {
    id: pack.id,
    name: pack.name,
    createdAt: pack.createdAt || Date.now(),
    audioModeLabel: pack.audioModeLabel || 'WAV 獨立音檔',
    items: (pack.items || []).map((it, idx) => ({
      index: idx,
      en: it.en || '',
      zh: it.zh || '',
      zhSource: typeof it.zhSource === 'string' ? it.zhSource : '',
      aiNotes: it.aiNotes || '',
      aiGrammarNote: it.aiGrammarNote || '',
      wordNotes: (it.wordNotes && typeof it.wordNotes === 'object') ? it.wordNotes : {},
      hard: Boolean(it.hard),
      mastered: Boolean(it.mastered),
      ...todoFieldsOf(it),
      level: storedSentenceLevel(it.level),
      wordTimes: sanitizeWordTimes(it.wordTimes),
      audioDataUri: it.audioDataUri || null,
      durationSec: Number(it.durationSec) || 2.8
    }))
  };
}

// ==========================================
// SENTENCE LEVELS ("逐句自動調整")
// ==========================================
// Every sentence has its own level, 1 (hardest for the listener) to N (easiest, 2..6), kept in item.level.
// While state.adaptiveLevels is on, the level decides how the sentence is played: speed, number of
// repeats, and whether the Chinese is read aloud after the gap. The listener moves a sentence one level
// up ("這句輕鬆") or down ("這句吃力") while it plays; a sentence nobody has rated is at the default level.
// The level table itself (count, speed, repeat, Chinese reading, default level) is user-configurable.
export function sanitizeSentenceLevelItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sp = Number(raw.speed);
  if (!Number.isFinite(sp) || sp <= 0) return null;
  const speed = Math.round(Math.max(SENTENCE_LEVEL_SPEED_MIN, Math.min(SENTENCE_LEVEL_SPEED_MAX, sp)) * 100) / 100;
  const rp = Math.round(Number(raw.repeat));
  if (!Number.isFinite(rp)) return null;
  const repeat = Math.max(SENTENCE_LEVEL_REPEAT_MIN, Math.min(SENTENCE_LEVEL_REPEAT_MAX, rp));
  const zh = SENTENCE_LEVEL_ZH_MODES.includes(raw.zh) ? raw.zh : 'off';
  return { speed, repeat, zh };
}

// Non-decreasing speed invariant: equal speeds are allowed (e.g. differing in repeats/Chinese),
// strictly slower speed at an easier level is flagged so swipe/speed-ladder direction stays intuitive.
export function findSentenceLevelSpeedOrderIssue(levels) {
  if (!Array.isArray(levels)) return null;
  for (let i = 0; i < levels.length - 1; i++) {
    if (levels[i].speed > levels[i + 1].speed) {
      return { index: i, nextIndex: i + 1, speed: levels[i].speed, nextSpeed: levels[i + 1].speed };
    }
  }
  return null;
}

export function sortSentenceLevelsBySpeed(levels, defaultLevel = DEFAULT_SENTENCE_LEVEL) {
  const safeList = Array.isArray(levels) ? levels : [];
  const defIdx = Math.max(0, Math.min(safeList.length - 1, (Math.round(Number(defaultLevel)) || DEFAULT_SENTENCE_LEVEL) - 1));
  const tagged = safeList.map((cfg, origIdx) => ({ item: { ...cfg }, origIdx }));
  tagged.sort((a, b) => (a.item.speed - b.item.speed) || (a.origIdx - b.origIdx));
  const newDefIdx = tagged.findIndex((entry) => entry.origIdx === defIdx);
  return {
    levels: tagged.map((entry) => entry.item),
    defaultLevel: newDefIdx >= 0 ? newDefIdx + 1 : 1
  };
}

export function sanitizeSentenceLevelsConfig(rawLevels, rawDefaultLevel = DEFAULT_SENTENCE_LEVEL) {
  const cleaned = Array.isArray(rawLevels)
    ? rawLevels.map(sanitizeSentenceLevelItem).filter(Boolean).slice(0, SENTENCE_LEVELS_MAX)
    : [];
  if (cleaned.length < SENTENCE_LEVELS_MIN) {
    return { levels: cloneDefaultSentenceLevels(), defaultLevel: DEFAULT_SENTENCE_LEVEL };
  }
  const rawDef = Math.round(Number(rawDefaultLevel));
  const def = Number.isFinite(rawDef) && rawDef >= 1
    ? Math.min(rawDef, cleaned.length)
    : Math.min(DEFAULT_SENTENCE_LEVEL, cleaned.length);
  if (findSentenceLevelSpeedOrderIssue(cleaned)) {
    return sortSentenceLevelsBySpeed(cleaned, def);
  }
  return { levels: cleaned, defaultLevel: def };
}

export function getSentenceLevels() {
  return Array.isArray(state.sentenceLevels) && state.sentenceLevels.length >= SENTENCE_LEVELS_MIN
    ? state.sentenceLevels
    : DEFAULT_SENTENCE_LEVELS;
}

export function getDefaultSentenceLevel() {
  const levels = getSentenceLevels();
  const n = Math.round(Number(state.defaultSentenceLevel));
  return Number.isFinite(n) && n >= 1
    ? Math.min(n, levels.length)
    : Math.min(DEFAULT_SENTENCE_LEVEL, levels.length);
}

export function setSentenceLevelsConfig(rawLevels, rawDefaultLevel = DEFAULT_SENTENCE_LEVEL, { persist = true } = {}) {
  const cfg = sanitizeSentenceLevelsConfig(rawLevels, rawDefaultLevel);
  state.sentenceLevels = cfg.levels;
  state.defaultSentenceLevel = cfg.defaultLevel;
  if (persist) savePrefsSync();
  return cfg;
}

// The level as it is stored in IndexedDB and backups: 1..SENTENCE_LEVELS_MAX, or 0 for unrated.
// Keeping up to SENTENCE_LEVELS_MAX (instead of truncating to the current active count) ensures that
// shrinking the level table never wipes higher ratings; runtime reads clamp cleanly to the top active level.
export function storedSentenceLevel(raw) {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= 1 && n <= SENTENCE_LEVELS_MAX ? n : 0;
}

export function sentenceLevelOf(item) {
  const levels = getSentenceLevels();
  const stored = storedSentenceLevel(item?.level);
  if (stored > 0) return Math.min(stored, levels.length);
  return getDefaultSentenceLevel();
}

export function countSentencesAboveLevel(maxLevel) {
  const cap = Math.max(0, Math.round(Number(maxLevel)) || 0);
  return allPacksForMarks().reduce(
    (sum, pack) => sum + (pack?.items || []).filter((it) => storedSentenceLevel(it?.level) > cap).length,
    0
  );
}

export function adaptiveLevelsNeedZhSpeech() {
  return Boolean(state.adaptiveLevels && getSentenceLevels().some((cfg) => cfg.zh !== 'off'));
}

// "0.85x・3 次・不唸中文"
export function describeSentenceLevel(level) {
  const cfg = getSentenceLevels()[level - 1];
  if (!cfg) return '';
  const zh = cfg.zh === 'every' ? '每遍唸中文' : (cfg.zh === 'first' ? '第一遍唸中文' : '不唸中文');
  return `${cfg.speed.toFixed(2)}x・${cfg.repeat} 次・${zh}`;
}

// The level settings in force for the current sentence, or null while "逐句自動調整" is off
function currentLevelSettings() {
  if (!state.adaptiveLevels) return null;
  const item = state.currentPack?.items?.[state.currentIndex];
  return item ? (getSentenceLevels()[sentenceLevelOf(item) - 1] || null) : null;
}

// What the player uses for the current sentence: the sentence's level while "逐句自動調整" is on,
// otherwise the settings chosen on screen. The infinite loop of one sentence wins over a level's repeats.
export function effectiveSpeed() {
  return currentLevelSettings()?.speed || SPEED_STEPS[state.speedIndex] || 1.0;
}

export function effectiveRepeatTarget() {
  if (state.repeatTarget >= 999) return 999;
  return currentLevelSettings()?.repeat || state.repeatTarget;
}

export function effectiveZhSpeakMode() {
  return currentLevelSettings()?.zh || state.zhSpeakMode;
}

// ==========================================
// SENTENCE MARKS & THE MODES THAT PLAY ONLY THE MARKED SENTENCES
//   item.hard     "難句"  -> "只練難句" (state.hardOnly)
//   item.mastered "練好了" -> "總複習"   (state.reviewOnly)
// ==========================================
export function countHardSentences(pack) {
  return (pack?.items || []).filter((it) => it && it.hard).length;
}

export function countMasteredSentences(pack) {
  return (pack?.items || []).filter((it) => it && it.mastered).length;
}

// The mark the running mode plays: 'hard', 'mastered', or null when everything plays.
// A mode only has an effect while the current pack has a sentence with its mark.
export function activeSentenceFilter() {
  if (state.reviewOnly && countMasteredSentences(state.currentPack) > 0) return 'mastered';
  if (state.hardOnly && countHardSentences(state.currentPack) > 0) return 'hard';
  return null;
}

export function isHardOnlyActive() {
  return activeSentenceFilter() === 'hard';
}

export function isReviewActive() {
  return activeSentenceFilter() === 'mastered';
}

// The sentence that follows `fromIndex` in direction +1 / -1, wrapping around the pack.
// While a mode runs, the sentences without its mark are skipped.
export function stepSentenceIndex(fromIndex, direction) {
  const items = state.currentPack?.items || [];
  const total = items.length;
  if (total === 0) return 0;
  const mark = activeSentenceFilter();
  for (let n = 1; n <= total; n++) {
    const idx = (((fromIndex + direction * n) % total) + total) % total;
    if (!mark || items[idx]?.[mark]) return idx;
  }
  return fromIndex;
}

// Where "back to the first sentence" goes: the first marked sentence while a mode runs
export function firstSentenceIndex() {
  const mark = activeSentenceFilter();
  if (!mark) return 0;
  return Math.max(0, (state.currentPack?.items || []).findIndex((it) => it && it[mark]));
}

// 1-based position of sentence `index` among the ones with `mark` (0 when it does not have it)
function markedSentencePosition(index, mark) {
  const items = state.currentPack?.items || [];
  if (!items[index]?.[mark]) return 0;
  return items.slice(0, index + 1).filter((it) => it && it[mark]).length;
}

export function hardSentencePosition(index) {
  return markedSentencePosition(index, 'hard');
}

export function masteredSentencePosition(index) {
  return markedSentencePosition(index, 'mastered');
}

let lastPackSaveErrorName = '';

// Resolves true only when the pack is durably written. Resolves false (never hangs) when IndexedDB is
// unavailable or the transaction fails/aborts, e.g. QuotaExceededError, which fires 'abort' without 'error'.
export async function savePackToDB(pack) {
  const clean = sanitizePackForIndexedDB(pack);
  state.memoryPacksFallback.set(clean.id, clean);

  const fail = (errName) => {
    lastPackSaveErrorName = errName || 'UnknownError';
    if (typeof window.logDiag === 'function') {
      window.logDiag('WARN', `教材寫入 IndexedDB 失敗 (${lastPackSaveErrorName})：${clean.name}`);
    }
    return false;
  };

  const db = await openDatabase();
  if (!db) return fail('IndexedDBUnavailable');
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok, errName) => {
      if (settled) return;
      settled = true;
      resolve(ok ? true : fail(errName));
    };
    try {
      const tx = db.transaction([STORE_PACKS], 'readwrite');
      tx.objectStore(STORE_PACKS).put(clean);
      tx.oncomplete = () => finish(true);
      tx.onerror = (e) => finish(false, e?.target?.error?.name || tx.error?.name);
      tx.onabort = (e) => finish(false, tx.error?.name || e?.target?.error?.name);
    } catch (e) {
      finish(false, e?.name);
    }
  });
}

// For user-initiated saves (import, merge, normalize): tell the user the pack only lives in memory
export function showPackSaveFailedHud() {
  const reason = lastPackSaveErrorName === 'QuotaExceededError'
    ? '裝置儲存空間不足'
    : '瀏覽器無法寫入儲存區';
  showGiantHud(
    '⚠️',
    '教材未能寫入裝置',
    `${reason}；目前內容只在本次開啟有效，重新整理後會遺失`,
    'border-rose-400/90',
    4500
  );
}

// Always answers with a list. state.packsLoadProblem tells an empty library apart from one that could
// not be read, so that the screen does not say "no packs yet" over packs that are merely unreadable.
export async function loadAllPacksFromDB() {
  state.packsLoadProblem = '';
  const db = await openDatabase();
  if (!db) {
    state.packsLoadProblem = 'unavailable';
    return Array.from(state.memoryPacksFallback.values());
  }
  const failed = (resolve) => {
    state.packsLoadProblem = 'read-failed';
    resolve([]);
  };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_PACKS], 'readonly');
      const req = tx.objectStore(STORE_PACKS).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => failed(resolve);
    } catch (e) {
      failed(resolve);
    }
  });
}

export async function deletePackFromDB(packId) {
  state.memoryPacksFallback.delete(packId);
  const db = await openDatabase();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_PACKS], 'readwrite');
      tx.objectStore(STORE_PACKS).delete(packId);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
}

// ==========================================
// STORAGE PROTECTION (PERSISTENT STORAGE)
// ==========================================
// By default a browser may wipe a site's IndexedDB when the device runs low on space.
// Persistent storage asks it to keep the course packs until the user removes them.
// 'granted' | 'denied' | 'unsupported' | 'unknown' (not asked yet)
export const storageProtection = { status: 'unknown', usageBytes: null, quotaBytes: null };

export async function requestPersistentStorage() {
  try {
    const sm = navigator.storage;
    if (!sm || typeof sm.persist !== 'function') {
      storageProtection.status = 'unsupported';
    } else if (typeof sm.persisted === 'function' && await sm.persisted()) {
      storageProtection.status = 'granted';
    } else {
      storageProtection.status = (await sm.persist()) ? 'granted' : 'denied';
    }
  } catch (e) {
    storageProtection.status = 'unsupported';
  }
  await refreshStorageUsage();
  return storageProtection.status;
}

export async function refreshStorageUsage() {
  try {
    if (typeof navigator.storage?.estimate !== 'function') return;
    const est = await navigator.storage.estimate();
    storageProtection.usageBytes = Number.isFinite(est?.usage) ? est.usage : null;
    storageProtection.quotaBytes = Number.isFinite(est?.quota) ? est.quota : null;
  } catch (e) {}
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '未知';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function describeStorageProtection() {
  const { status, usageBytes, quotaBytes } = storageProtection;
  const usage = usageBytes === null
    ? ''
    : `，已用 ${formatBytes(usageBytes)}${quotaBytes ? ` / 可用上限約 ${formatBytes(quotaBytes)}` : ''}`;
  if (status === 'granted') return `✅ 教材已受保護：瀏覽器不會自動清除${usage}`;
  if (status === 'denied') return `⚠️ 教材未受保護：裝置空間不足時瀏覽器可能自動清除，建議把 App 加到主畫面並定期匯出備份${usage}`;
  if (status === 'unsupported') return `⚠️ 這個瀏覽器不支援儲存保護，建議定期匯出備份${usage}`;
  return `儲存保護狀態確認中…${usage}`;
}

// ==========================================
// PREFS, AI CONFIG & KEYMAP PERSISTENCE
// ==========================================
export function savePrefsSync() {
  try {
    if (state.currentPack) {
      state.packProgressMap[state.currentPack.id] = state.currentIndex;
    }
    // No pack is open while the saved ones are still loading, or when they could not be read: the pack
    // that was open last time stays remembered instead of being forgotten by this save
    let lastPackId = state.currentPack ? state.currentPack.id : '';
    if (!state.currentPack && (state.packsLoadState !== 'ready' || state.packsLoadProblem)) {
      lastPackId = loadPrefsSync()?.lastPackId || '';
    }
    const payload = {
      lastPackId,
      packProgressMap: state.packProgressMap,
      repeatTarget: state.repeatTarget,
      previousFiniteRepeatTarget: state.previousFiniteRepeatTarget,
      gapMode: state.gapMode,
      zhSpeakMode: state.zhSpeakMode,
      adaptiveLevels: Boolean(state.adaptiveLevels),
      sentenceLevels: getSentenceLevels().map((cfg) => ({ speed: cfg.speed, repeat: cfg.repeat, zh: cfg.zh })),
      defaultSentenceLevel: getDefaultSentenceLevel(),
      hardOnly: Boolean(state.hardOnly),
      reviewOnly: Boolean(state.reviewOnly),
      speedIndex: state.speedIndex,
      speed: SPEED_STEPS[state.speedIndex] || 1.0,
      volumeLevel: sanitizeVolumeLevel(state.volumeLevel),
      subMode: state.subMode
    };
    safeStorage.setItem(PREFS_LS_KEY, JSON.stringify(payload));
  } catch (e) {}
}

export function loadPrefsSync() {
  try {
    const raw = safeStorage.getItem(PREFS_LS_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

export const ZH_TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];
export const ZH_TTS_DEFAULT_MODEL = 'gemini-3.8-flash-lite-tts';
export const ZH_TTS_DEFAULT_VOICE = 'Kore';

function normalizeZhTtsEngine(v) {
  return v === 'builtin' ? 'builtin' : 'gemini';
}

function normalizeZhTtsModel(v) {
  return ZH_TTS_MODELS.includes(v) ? v : ZH_TTS_DEFAULT_MODEL;
}

function normalizeZhTtsVoice(v) {
  const s = String(v || '').trim();
  return /^[A-Za-z0-9_-]{2,64}$/.test(s) ? s : ZH_TTS_DEFAULT_VOICE;
}

export function loadAiConfigSync() {
  try {
    const raw = safeStorage.getItem(AI_CONFIG_LS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const cfg = {
        geminiKey: (p.geminiKey || '').trim(),
        groqKey: (p.groqKey || '').trim(),
        openaiKey: (p.openaiKey || '').trim(),
        zhTtsEngine: normalizeZhTtsEngine(p.zhTtsEngine),
        zhTtsModel: normalizeZhTtsModel(p.zhTtsModel),
        zhTtsVoice: normalizeZhTtsVoice(p.zhTtsVoice)
      };
      // Settings saved before the provider choice was removed: "free built-in engine" chosen while keys were
      // filled meant "do not use my keys for lookups". With no key filled it says nothing, so it is dropped.
      const hasKey = Boolean(cfg.geminiKey || cfg.groqKey || cfg.openaiKey);
      cfg.lookupKeyless = typeof p.lookupKeyless === 'boolean'
        ? p.lookupKeyless
        : (p.provider === 'free_builtin' && hasKey);
      return cfg;
    }
  } catch (e) {}
  return {
    geminiKey: '',
    groqKey: '',
    openaiKey: '',
    lookupKeyless: false,
    zhTtsEngine: 'gemini',
    zhTtsModel: ZH_TTS_DEFAULT_MODEL,
    zhTtsVoice: ZH_TTS_DEFAULT_VOICE
  };
}

export function saveAiConfigSync(cfg) {
  const prev = state.aiConfig || {};
  state.aiConfig = {
    geminiKey: (cfg.geminiKey || '').trim(),
    groqKey: (cfg.groqKey || '').trim(),
    openaiKey: (cfg.openaiKey || '').trim(),
    lookupKeyless: Boolean(cfg.lookupKeyless),
    zhTtsEngine: normalizeZhTtsEngine(cfg.zhTtsEngine ?? prev.zhTtsEngine),
    zhTtsModel: normalizeZhTtsModel(cfg.zhTtsModel ?? prev.zhTtsModel),
    zhTtsVoice: normalizeZhTtsVoice(cfg.zhTtsVoice ?? prev.zhTtsVoice)
  };
  try {
    safeStorage.setItem(AI_CONFIG_LS_KEY, JSON.stringify(state.aiConfig));
  } catch (e) {}
}

export function sanitizeKeymap(parsed) {
  const base = cloneDefaultKeymap();
  if (!parsed || typeof parsed !== 'object') return base;
  // Only the bound keys are user data; labels and the set of actions always come from the current defaults.
  // Normal actions share one scope (one key drives one action). Volume-mode inner actions (volDown / volUp)
  // live in their own scope so they can reuse normal playback keys without stealing them, and volUp may
  // never share the same gesture as volMode (hearing safety: mashing the entry key can only turn down).
  // A sequence learned twice with a different wait is the same gesture (see keyBindingIdentity).
  const actions = Object.keys(base);
  const hasSaved = (action) => Array.isArray(parsed?.[action]?.codes);

  const loadScope = (scopeActions, forbiddenFor = null) => {
    const taken = new Set();
    scopeActions.filter(hasSaved).forEach((action) => {
      const forbidden = forbiddenFor ? forbiddenFor(action) : null;
      base[action].codes = parsed[action].codes.filter((c) => {
        if (typeof c !== 'string' || !c) return false;
        const id = keyBindingIdentity(c);
        if (taken.has(id) || (forbidden && forbidden.has(id))) return false;
        taken.add(id);
        return true;
      });
    });
    // Actions added in a later version keep their default keys, minus any already assigned in this scope
    scopeActions.filter((action) => !hasSaved(action)).forEach((action) => {
      const forbidden = forbiddenFor ? forbiddenFor(action) : null;
      base[action].codes = base[action].codes.filter((c) => {
        const id = keyBindingIdentity(c);
        if (taken.has(id) || (forbidden && forbidden.has(id))) return false;
        taken.add(id);
        return true;
      });
    });
  };

  loadScope(actions.filter((a) => !isVolumeModeInnerAction(a)));
  const volModeIds = new Set((base.volMode?.codes || []).map(keyBindingIdentity));
  loadScope(
    actions.filter((a) => isVolumeModeInnerAction(a)),
    (action) => (action === 'volUp' ? volModeIds : null)
  );
  return base;
}

export function loadKeymapSync() {
  try {
    const raw = safeStorage.getItem(KEYMAP_LS_KEY);
    if (raw) return sanitizeKeymap(JSON.parse(raw));
  } catch (e) {
    return cloneDefaultKeymap();
  }
  return cloneDefaultKeymap();
}

export function saveKeymapSync(keymapObj) {
  state.keymap = keymapObj;
  try {
    safeStorage.setItem(KEYMAP_LS_KEY, JSON.stringify(state.keymap));
  } catch (e) {}
}