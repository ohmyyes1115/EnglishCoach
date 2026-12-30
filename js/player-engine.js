// Layer 2: Playback Engine, In-Place Pause/Resume, Watchdog + WebAudio Fallback,
// iOS Control Center / MediaSession Sync, Blind-Operation Controls, Dynamic Merge & Normalization

import {
  SPEED_STEPS,
  getSentenceLevels,
  setSentenceLevelsConfig,
  storedSentenceLevel,
  sentenceLevelOf,
  describeSentenceLevel,
  adaptiveLevelsNeedZhSpeech,
  effectiveSpeed,
  effectiveRepeatTarget,
  effectiveZhSpeakMode,
  state,
  formatIdx,
  formatTimeSec,
  showGiantHud,
  copyTextSynchronously,
  logKeyEvent,
  getKeyEventLogsSince,
  flushKeyEventLogs,
  savePrefsSync,
  savePackToDB,
  countHardSentences,
  countAllTodoSentences,
  countMasteredSentences,
  isHardOnlyActive,
  isReviewActive,
  stepSentenceIndex,
  firstSentenceIndex,
  sanitizeWordTimes,
  stripLineNumber,
  MANUAL_ZH_SOURCE,
  appVolumeGain
} from './state-storage.js';

import {
  getAudioContext,
  getAudioContextState,
  createToneWavDataUri,
  createSilentWavDataUri,
  dataUriToBlobUrlAtVolume,
  decodeWavDataUriToPCM,
  timeStretchSpeechPCM,
  unlockiOSAudioAndSpeechSynchronously,
  playCueTone,
  flushPendingCueTone,
  setCueToneObserver,
  joinSentenceClips,
} from './audio-processor.js';

import {
  isGeminiZhTtsConfigured,
  isGeminiZhTtsCoolingDown,
  peekCachedZhTtsSync,
  getOrSynthesizeZhTts,
  prefetchZhTtsTexts,
  playZhAudioClip,
  stopZhAudioPlayback,
  getActiveZhAudioOwner,
  describeZhTtsAudioStatus,
  noteGeminiZhTtsFallback,
  isBuiltInVoiceFallbackNeeded
} from './zh-tts.js';

// ==========================================
// INTERNAL PLAYBACK TIMERS & CALLBACK BRIDGE
// ==========================================
let gapTimerId = null;
let progressRafId = null;
let watchdogIntervalId = null;
let lastProgressAdvanceMs = 0;
let lastObservedAudioTime = 0;
let hasEverAdvancedPlayback = false;
let watchdogRetryCount = 0;
let playbackAttemptId = 0;
let recoveryInProgress = false;
let systemHooksBound = false;

// Ignore windows so our own programmatic pause()/play() calls are never mistaken for iOS Control Center actions
let ignoreMasterPauseUntil = 0;
let ignoreMasterPlayUntil = 0;
let ignoreKeepAlivePauseUntil = 0;
let ignoreKeepAlivePlayUntil = 0;

let activeBlobUrl = null;
let loadedAudioDataUri = null;
// The app volume the loaded clip was made at (see ensureMasterAudioSource)
let loadedAudioGain = 1;
let unscaledClipLogged = false;

let activeWebAudioSource = null;
let activeWebAudioCtx = null;
let activeWebAudioGain = null;
let webAudioStartTimestamp = 0;
let webAudioStartOffset = 0;
let webAudioDuration = 0;
let webAudioSpeed = 1;

let playerCallbacks = {
  onRenderMainStage: () => {},
  onUpdatePlayPauseUI: () => {}
};

// Another practice mode (the word-by-word practice) can take over the transport actions while it
// runs: previous, next, play / pause, speed, back to the start, and the system's media play / pause.
// The interceptor gets the action's name and returns true when it handled it. Because the takeover
// sits in the actions themselves, it covers every way in: on-screen buttons, keys, remote, car.
let actionInterceptor = null;

export function setPlayerActionInterceptor(fn) {
  actionInterceptor = typeof fn === 'function' ? fn : null;
}

function interceptedByOtherMode(action, arg) {
  if (!actionInterceptor) return false;
  try {
    return actionInterceptor(action, arg) === true;
  } catch (e) {
    return false;
  }
}

export function registerPlayerCallbacks(cbs = {}) {
  if (typeof cbs.onRenderMainStage === 'function') {
    playerCallbacks.onRenderMainStage = cbs.onRenderMainStage;
  }
  if (typeof cbs.onUpdatePlayPauseUI === 'function') {
    playerCallbacks.onUpdatePlayPauseUI = cbs.onUpdatePlayPauseUI;
  }
}

// ==========================================
// MEDIA SESSION (iOS CONTROL CENTER / CAR BLUETOOTH)
// ==========================================
function setMediaSessionPlaybackState(playbackState) {
  try {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = playbackState;
    }
  } catch (e) {}
}

function updateMediaSessionMetadata() {
  try {
    if (!('mediaSession' in navigator) || typeof window.MediaMetadata === 'undefined') return;
    const pack = state.currentPack;
    const item = pack?.items?.[state.currentIndex];
    if (!pack || !item) return;
    const cleanEn = String(item.en || '').replace(/^\d+[\.\)、\-\s]+/, '').trim();
    navigator.mediaSession.metadata = new window.MediaMetadata({
      title: `#${formatIdx(state.currentIndex + 1)}/${formatIdx(pack.items.length)} ${cleanEn}`,
      artist: pack.name || '英文跟讀播放器',
      album: `語速 ${effectiveSpeed().toFixed(2)}x`
    });
  } catch (e) {}
}

function registerMediaSessionHandlers() {
  try {
    if (!('mediaSession' in navigator)) return;
    const safeSet = (action, handler) => {
      try {
        navigator.mediaSession.setActionHandler(action, (details) => {
          // Remotes that send media keys arrive here, never as keydown; trace them so that shows up
          logKeyEvent(`媒體鍵 ${action}（來自系統：控制中心、耳機或遙控器的媒體按鍵）`);
          // Also in the kept log: a playback that starts or stops by itself (Bluetooth connecting,
          // screen off) can then be traced afterwards
          if (typeof window.logDiag === 'function') {
            window.logDiag('INFO', `收到媒體鍵 ${action}｜${state.isPlaying ? '播放中' : '未播放'}｜畫面 ${document.visibilityState}`);
          }
          handler(details);
        });
      } catch (e) {}
    };
    safeSet('play', () => {
      if (interceptedByOtherMode('mediaPlay')) return;
      if (!state.isPlaying) {
        resumePlaybackInPlace();
      }
    });
    safeSet('pause', () => {
      if (interceptedByOtherMode('mediaPause')) return;
      if (state.isPlaying && !absorbSystemPause('pause')) {
        logExternalPause('媒體鍵 pause（控制中心、耳機按鍵，或系統自己送的）');
        pausePlaybackInPlace('控制中心暫停', { alreadyLogged: true });
      }
    });
    safeSet('stop', () => {
      if (state.isPlaying && !absorbSystemPause('stop')) {
        logExternalPause('媒體鍵 stop');
        pausePlaybackInPlace('系統停止', { alreadyLogged: true });
      }
    });
    safeSet('previoustrack', () => {
      actionPrevSentence();
    });
    safeSet('nexttrack', () => {
      actionNextSentence();
    });
  } catch (e) {}
}

// ==========================================
// SCREEN WAKE LOCK (KEEP THE DISPLAY ON WHILE PRACTISING)
// ==========================================
// Held while playing (gaps included). After a pause it is kept for a few more minutes, because a locked
// phone cannot receive the Bluetooth remote's keys, so resuming would mean unlocking the phone by hand.
// The browser drops the lock by itself whenever the page is hidden (app switch, power button); it is
// taken again when the page comes back. Audio keeps playing with the screen off exactly as before.
const WAKE_LOCK_PAUSE_GRACE_MS = 5 * 60 * 1000;
let wakeLockSentinel = null;
let wakeLockWanted = false;
let wakeLockRequestPending = false;
let wakeLockReleaseTimerId = null;
let wakeLockLastErrorName = '';

async function acquireScreenWakeLock() {
  if (!wakeLockWanted || wakeLockSentinel || wakeLockRequestPending) return;
  if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
  // A request made while the page is hidden is always refused
  if (document.visibilityState !== 'visible') return;
  wakeLockRequestPending = true;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    if (!wakeLockWanted) {
      // Playback ended and the grace period ran out while the request was in flight
      sentinel.release().catch(() => {});
      return;
    }
    wakeLockSentinel = sentinel;
    wakeLockLastErrorName = '';
    sentinel.addEventListener('release', () => {
      if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
    });
  } catch (e) {
    // Typically NotAllowedError: Low Power Mode / battery saver, or the page lost visibility meanwhile
    const errName = e?.name || 'Error';
    if (errName !== wakeLockLastErrorName && typeof window.logDiag === 'function') {
      window.logDiag('WARN', `螢幕恆亮未能啟用 (${errName})：可能是省電模式，或系統版本不支援`);
    }
    wakeLockLastErrorName = errName;
  } finally {
    wakeLockRequestPending = false;
  }
}

function releaseScreenWakeLock() {
  wakeLockWanted = false;
  const sentinel = wakeLockSentinel;
  wakeLockSentinel = null;
  if (sentinel) sentinel.release().catch(() => {});
}

// Other features that need the screen on while they run (e.g. a GPT-Live voice call)
const wakeLockHolds = new Set();

function isScreenNeeded() {
  return state.isPlaying || wakeLockHolds.size > 0;
}

export function setScreenWakeLockHold(reason, isActive) {
  const had = wakeLockHolds.has(reason);
  if (Boolean(isActive) === had) return;
  if (isActive) wakeLockHolds.add(reason);
  else wakeLockHolds.delete(reason);
  syncScreenWakeLock();
}

// Call after every change of state.isPlaying or of the holds above
function syncScreenWakeLock() {
  if (isScreenNeeded()) {
    if (wakeLockReleaseTimerId) {
      clearTimeout(wakeLockReleaseTimerId);
      wakeLockReleaseTimerId = null;
    }
    wakeLockWanted = true;
    acquireScreenWakeLock();
    return;
  }
  // Paused / call ended: the grace period counts from that moment, repeated pause calls do not extend it
  if (wakeLockWanted && !wakeLockReleaseTimerId) {
    wakeLockReleaseTimerId = setTimeout(() => {
      wakeLockReleaseTimerId = null;
      if (!isScreenNeeded()) releaseScreenWakeLock();
    }, WAKE_LOCK_PAUSE_GRACE_MS);
  }
}

export function describeScreenWakeLock() {
  if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
    return '這個瀏覽器不支援（iPhone 需 iOS 16.4 以上；主畫面 App 需 iOS 18.4 以上）';
  }
  if (wakeLockSentinel) {
    if (state.isPlaying) return '已啟用（播放中）';
    if (wakeLockHolds.has('gpt-live')) return '已啟用（GPT-Live 通話中）';
    return '已啟用（暫停或通話結束後保留 5 分鐘）';
  }
  if (wakeLockLastErrorName) return `未能啟用 (${wakeLockLastErrorName})，可能是省電模式`;
  return wakeLockWanted ? '等待頁面回到前景後重新啟用' : '未啟用（開始播放時才會啟用）';
}

// ==========================================
// BLOB URL & GAP KEEP-ALIVE HELPERS
// ==========================================
// The clip is handed to the element at the app volume in force (see APP VOLUME in state-storage.js):
// the samples themselves are made quieter, because the iPhone ignores the element's own volume. A
// change of the volume therefore counts as a new source.
function ensureMasterAudioSource(audio, targetDataUri, { forceNewBlob = false } = {}) {
  const gain = appVolumeGain();
  if (!forceNewBlob && loadedAudioDataUri === targetDataUri && loadedAudioGain === gain && activeBlobUrl && audio.src === activeBlobUrl) {
    return false; // Already loaded
  }
  ignoreMasterPauseUntil = Date.now() + 500;
  if (activeBlobUrl && activeBlobUrl.startsWith('blob:')) {
    try { URL.revokeObjectURL(activeBlobUrl); } catch (e) {}
  }
  const made = dataUriToBlobUrlAtVolume(targetDataUri, gain);
  activeBlobUrl = made.url;
  loadedAudioDataUri = targetDataUri;
  loadedAudioGain = gain;
  // A clip that is not the app's own WAV (an original file kept as it was) cannot be rewritten: the
  // element's volume is all there is for it. That works on a computer; the iPhone plays it unreduced.
  const elementVolume = gain < 1 && !made.scaled ? gain : 1;
  try { if (audio.volume !== elementVolume) audio.volume = elementVolume; } catch (e) {}
  if (gain < 1 && !made.scaled && !unscaledClipLogged && typeof window.logDiag === 'function') {
    unscaledClipLogged = true;
    window.logDiag('WARN', `音量：第 ${state.currentIndex + 1} 句的音檔不是 App 自己的 WAV，無法把音量寫進音檔，改用播放器音量（iPhone 會照系統音量播出）`);
  }
  audio.src = activeBlobUrl;
  return true; // Newly assigned
}

// The app volume was changed: what is sounding now follows it, instead of only the next clip.
// A clip of the main player that is playing starts again where it is, as the quieter / louder copy;
// in the gap, during the Chinese reading and while paused there is nothing to redo, the next clip and
// the next reading are made at the new volume. Returns true when a clip was started again.
export function applyAppVolumeToPlayback() {
  const gain = appVolumeGain();
  if (activeWebAudioGain) {
    try { activeWebAudioGain.gain.value = gain; } catch (e) {}
  }
  // primeQuietStart: the muted start is about to start the clip again by itself
  if (!state.isPlaying || state.isInGap || activeWebAudioSource || primeQuietStart) return false;
  if (loadedAudioGain === gain) return false;
  const item = state.currentPack?.items?.[state.currentIndex];
  const audio = document.getElementById('masterAudio');
  if (!item || !audio || audio.ended) return false;
  const at = Math.max(0, getLivePlaybackTimeSec());
  // In its last moments: let it end, the next clip is already made at the new volume
  const dur = Number(audio.duration) || Number(item.durationSec) || 0;
  if (dur > 0 && at > dur - 0.25) return false;
  playCurrentSentenceClip(at > 0.08, at);
  return true;
}

function startGapKeepAlive() {
  try {
    const ka = document.getElementById('keepAliveAudio');
    if (!ka) return;
    if (!ka.src) ka.src = createSilentWavDataUri(1.0);
    if (ka.paused) {
      ignoreKeepAlivePlayUntil = Date.now() + 350;
      ka.play().catch((err) => {
        // Nothing holds the audio session during the gap then, and iOS may refuse the next clip
        if (err?.name === 'AbortError' || typeof window.logDiag !== 'function') return;
        window.logDiag('WARN', `留白靜音音軌無法播放 (${err?.name || 'error'})｜${describePlaybackSnapshot()}`);
      });
    }
  } catch (e) {}
}

function stopGapKeepAlive() {
  try {
    const ka = document.getElementById('keepAliveAudio');
    if (ka && !ka.paused) {
      ignoreKeepAlivePauseUntil = Date.now() + 350;
      ka.pause();
    }
  } catch (e) {}
}

// ==========================================
// CHINESE TRANSLATION READ ALOUD AFTER THE SHADOWING GAP (PHONE'S BUILT-IN VOICE)
// ==========================================
// Order within one repetition: English clip -> silent gap for shadowing -> Chinese -> next clip.
// The whole stretch after the clip counts as "in gap" (state.isInGap), so pause, next/previous and
// the watchdog treat it exactly like the silent gap.
const ZH_SPEAK_POLL_MS = 200;
const ZH_SPEAK_START_TIMEOUT_MS = 2500;
// The first reading after opening the app also loads the voice (the priming no longer warms it up)
const ZH_SPEAK_FIRST_START_TIMEOUT_MS = 6000;
let gapSpeechEverStarted = false;
let gapSpeechOnStartSupported = false;
let avoidExplicitChineseVoice = false;
const ZH_SPEAK_PAUSE_AFTER_MS = 250;
// A cue tone asked for during the reading (level feedback, a mark...): on the iPhone the built-in voice
// holds the audio output and the AudioContext is not running, so the two cannot sound together. Playing
// the tone took the output away, the voice faded out and stayed silent until the reading's time limit
// (reported 2026-12-16). Now the reading is cancelled for the tone and read again from its start when
// the tone is done. Where the context keeps running during the reading (desktop), both simply sound.
const ZH_SPEAK_AFTER_CUE_MS = 150;
// When the tone never reports its end (dropped, context would not resume)
const ZH_SPEAK_CUE_HOLD_MAX_MS = 2500;
let gapSpeechCueHoldLogged = false;
let gapSpeech = null; // { pollId, utter, finish, logStopDiag, holdForCue, cueDone, cueTimerId, getResumeInfo } while the built-in voice is reading a translation
// Sub-phase while state.isInGap is true: '' | 'gap' (shadowing silence) | 'zh' (reading Chinese) | 'postZh' (brief pause after Chinese)
let activeGapSubPhase = '';
// Saved when paused during the post-clip phase so Play resumes Chinese or advances to the next repetition
// instead of replaying the finished English clip from 00:00.
// { phase: 'gap' | 'zh' | 'postZh', pack, index, repeatCount, zhText, rawZh, fromMiddle }
let pausedGapResume = null;
let gapSpeechPrimed = false;
let gapSpeechDiagCount = 0;
let gapSpeechFailureLogCount = 0;

function clearPausedGapState() {
  pausedGapResume = null;
  state.pausedPhase = '';
}

function getActivePausedGapResume() {
  if (!pausedGapResume) {
    if (state.pausedPhase) state.pausedPhase = '';
    return null;
  }
  const curItem = state.currentPack?.items?.[state.currentIndex] || null;
  if (
    pausedGapResume.pack !== state.currentPack
    || pausedGapResume.index !== state.currentIndex
    || pausedGapResume.item !== curItem
    || pausedGapResume.repeatCount !== state.repeatCountCurrent
  ) {
    clearPausedGapState();
    return null;
  }
  if (state.pausedPhase !== pausedGapResume.phase) {
    state.pausedPhase = pausedGapResume.phase;
  }
  return pausedGapResume;
}

export function getPausedGapPhase() {
  return getActivePausedGapResume()?.phase || '';
}

// Slices remaining Chinese text from the last onboundary charIndex; returns empty text if only
// trailing punctuation remains, or the full text when charIndex is 0 (voice did not fire onboundary).
export function extractRemainingChinese(spokenText, charIndex) {
  const full = String(spokenText || '').trim();
  if (!full) return { text: '', fromMiddle: false };
  const idx = Math.max(0, Math.min(full.length, Math.floor(Number(charIndex) || 0)));
  if (idx <= 0) return { text: full, fromMiddle: false };
  const trimmed = full.slice(idx).replace(/^[\s，,、。；;：:！？!?—\-…．.·]+/, '').trim();
  const hasSpeakable = /[^\s，,、。；;：:！？!?—\-…．.·（）()「」『』《》""''【】\[\]]/.test(trimmed);
  if (!trimmed || !hasSpeakable) return { text: '', fromMiddle: true };
  return { text: trimmed, fromMiddle: true };
}

function getSpeechSynth() {
  try {
    if ('speechSynthesis' in window && window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined') {
      return window.speechSynthesis;
    }
  } catch (e) {}
  return null;
}

// iOS Safari ignores speak() calls made from a timer until the page has spoken once inside a user
// gesture, so a silent utterance is handed to speak() on the first tap or key press after the feature
// is on, and cancelled straight away: the permission stays, the voice never starts.
// Keep this exact form: one space, lang zh-TW, speak() then cancel(). It is the form in use while the
// Chinese was read aloud on the iPhone (2026-12-11 to 12-15). Both versions that primed with an empty
// string '' instead (2026-12-15, with and without the cancel) were followed by a report that the
// iPhone no longer read the Chinese; the cause inside iOS was not confirmed.
// Should the system still interrupt the first clip, absorbSystemPauseFromSpeechPrime resumes it.
const SPEECH_PRIME_PAUSE_WINDOW_MS = 4000;
// On the iPhone the priming call, although cancelled at once, still makes the built-in voice take the
// audio output for a moment: a clip started by the same tap stalled briefly within its first second
// (reported 2026-12-15 and 12-16; with the Chinese reading off, so no priming, there was no stall).
// The priming cannot move (it must run inside the tap) and its form cannot change (see above), so a
// clip that starts within this time after the priming plays muted, and starts again audibly from where
// it was asked to start once the time is over: the first sentence is heard about a second late, once
// per start of the app, instead of stalling.
const SPEECH_PRIME_QUIET_START_MS = 1200;
let primeQuietStart = null; // { offsetSec, timerId } while a clip plays muted after the priming
let primeQuietStartLogged = false;
let gapSpeechPrime = null; // { atMs, absorbedCount, quietStart } for the priming call
let gapSpeechPrimeInfo = null; // { atMs, events } for diagnostic log
let speechPrimePauseLogged = false;
let gapSpeechGeminiFallbackLogCount = 0;

function zhModeForSentenceItem(item) {
  if (!item) return 'off';
  if (state.adaptiveLevels) {
    return getSentenceLevels()[sentenceLevelOf(item) - 1]?.zh || 'off';
  }
  return state.zhSpeakMode;
}

// Pre-synthesizes Chinese translations for the current sentence and next 2 sentences in the background
// while English clips play, so by the time the gap finishes the WAV is already cached locally (0ms latency).
export function prefetchUpcomingChineseTts() {
  if (!isGeminiZhTtsConfigured()) return;
  const pack = state.currentPack;
  const items = pack?.items || [];
  if (!items.length) return;
  const seen = new Set();
  const texts = [];
  let idx = state.currentIndex;
  for (let step = 0; step < 3 && idx >= 0 && idx < items.length; step++) {
    if (seen.has(idx)) break;
    seen.add(idx);
    const it = items[idx];
    const mode = zhModeForSentenceItem(it);
    if ((mode === 'first' || mode === 'every') && it?.zh && String(it.zh).trim()) {
      texts.push(String(it.zh).trim());
    }
    idx = stepSentenceIndex(idx, 1);
  }
  if (texts.length) prefetchZhTtsTexts(texts);
}

// When Gemini 3.8 TTS is configured, online (or already cached), and not cooling down, Chinese plays via
// <audio id="zhTtsAudio"> rather than speechSynthesis, so iOS does not need the 1.2s silent-utterance
// priming workaround. Only prime built-in voice when built-in voice is expected to speak.
function shouldPrimeBuiltInGapVoice() {
  if (state.zhSpeakMode === 'off' && !adaptiveLevelsNeedZhSpeech()) return false;
  if (!isGeminiZhTtsConfigured()) return true;
  if (isBuiltInVoiceFallbackNeeded() || isGeminiZhTtsCoolingDown().coolingDown) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const curZh = String(state.currentPack?.items?.[state.currentIndex]?.zh || '').trim();
    if (curZh && !peekCachedZhTtsSync(curZh)) return true;
  }
  return false;
}

export function primeGapSpeech() {
  // With "逐句自動調整" on, prime only if at least one active level reads the Chinese aloud
  if (gapSpeechPrimed || !shouldPrimeBuiltInGapVoice()) return;
  const synth = getSpeechSynth();
  if (!synth) return;
  try {
    if (synth.speaking || synth.pending) return;
    const utter = new SpeechSynthesisUtterance(' ');
    utter.volume = 0;
    utter.lang = 'zh-TW';
    const info = { atMs: Date.now(), events: [] };
    utter.onstart = () => info.events.push(`start@${Date.now() - info.atMs}ms`);
    utter.onend = () => info.events.push(`end@${Date.now() - info.atMs}ms`);
    utter.onerror = (ev) => info.events.push(`err(${ev?.error || '?'})@${Date.now() - info.atMs}ms`);
    gapSpeechPrimeInfo = info;
    gapSpeechPrime = { atMs: info.atMs, absorbedCount: 0, quietStart: isAppleTouchDevice() };
    synth.speak(utter);
    synth.cancel();
    gapSpeechPrimed = true;
  } catch (e) {}
}

// Any tap on a button or key press before playback hands over the priming as well (bound for the whole
// page in app.js), not only the playback actions: when that happens more than
// SPEECH_PRIME_QUIET_START_MS before Play, the first clip starts audibly at once. It cannot run by
// itself when the app opens: outside a user action iOS ignores speak() and nothing is unlocked.
// Not during playback: the priming would stall the clip that is playing.
export function primeGapSpeechOnGesture() {
  if (state.isPlaying || (state.zhSpeakMode === 'off' && !adaptiveLevelsNeedZhSpeech())) return;
  // A speak() that iOS ignored would still be remembered as done, and the Chinese would stay silent
  try {
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
  } catch (e) {}
  // Always unlock <audio> elements (including zhTtsAudio) on first user gesture
  unlockiOSAudioAndSpeechSynchronously();
  if (!gapSpeechPrimed && shouldPrimeBuiltInGapVoice()) {
    primeGapSpeech();
  }
}

function isAppleTouchDevice() {
  try {
    return /iPad|iPhone|iPod/.test(navigator.userAgent || '')
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  } catch (e) {
    return false;
  }
}

function setMasterAudioMuted(muted) {
  try {
    const audio = document.getElementById('masterAudio');
    if (audio && audio.muted !== muted) audio.muted = muted;
  } catch (e) {}
}

// Called for every clip start: within SPEECH_PRIME_QUIET_START_MS of the priming the clip plays muted
// (playMasterAudioAtOffset mutes while primeQuietStart is set) until the timer starts it again.
function armSpeechPrimeQuietStart(offsetSec) {
  if (primeQuietStart) clearTimeout(primeQuietStart.timerId);
  primeQuietStart = null;
  const prime = gapSpeechPrime;
  const leftMs = prime && prime.quietStart ? prime.atMs + SPEECH_PRIME_QUIET_START_MS - Date.now() : 0;
  if (leftMs < 80) return;
  primeQuietStart = { offsetSec, timerId: setTimeout(finishSpeechPrimeQuietStart, leftMs) };
}

// Ends the muted start without starting the clip again (pause). Returns what was pending, or null.
function cancelSpeechPrimeQuietStart() {
  const pending = primeQuietStart;
  primeQuietStart = null;
  if (pending) clearTimeout(pending.timerId);
  // Unmuted in every case: a clip left muted would make the whole app silent
  setMasterAudioMuted(false);
  return pending;
}

function finishSpeechPrimeQuietStart() {
  const pending = cancelSpeechPrimeQuietStart();
  if (!pending || !state.isPlaying || state.isInGap || activeWebAudioSource) return;
  if (!primeQuietStartLogged && typeof window.logDiag === 'function') {
    primeQuietStartLogged = true;
    window.logDiag('INFO', `第一次播放：啟用內建中文語音的 ${SPEECH_PRIME_QUIET_START_MS}ms 內先靜音，現在從 ${formatTimeSec(pending.offsetSec)} 出聲｜${describePlaybackSnapshot()}`);
  }
  playCurrentSentenceClip(pending.offsetSec > 0.08, pending.offsetSec);
}

function sanitizeTextForSpeech(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  // iOS 26/27 AVSpeechSynthesizer can silently hang and wedge subsequent speech on CJK text
  // containing XML-like angle brackets (<...>), ampersands, emoji, or control characters.
  let cleaned = raw
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/</g, '＜')
    .replace(/>/g, '＞')
    .replace(/&/g, ' 和 ');
  try {
    cleaned = cleaned.replace(/\p{Extended_Pictographic}/gu, ' ');
  } catch (e) {}
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return cleaned || raw;
}

function listTaiwanVoices(synth) {
  let voices = [];
  try { voices = synth.getVoices() || []; } catch (e) {}
  const taiwan = voices.filter((v) => String(v?.lang || '').replace('_', '-').toLowerCase() === 'zh-tw');
  return { allCount: voices.length, taiwan };
}

function pickChineseVoice(synth, { allowExplicit = true } = {}) {
  const { allCount, taiwan } = listTaiwanVoices(synth);
  if (!allowExplicit) {
    return { voice: null, allCount, taiwanCount: taiwan.length };
  }
  // Higher-quality voices downloaded in the phone's settings carry a quality word in their name
  const voice = taiwan.find((v) => /premium|enhanced|優化|高音質/i.test(v.name || '')) || taiwan[0] || null;
  return { voice, allCount, taiwanCount: taiwan.length };
}

function describeSpeechAudioEnv() {
  const parts = [];
  try {
    if (navigator.audioSession) {
      parts.push(`as=${navigator.audioSession.type || '?'}/${navigator.audioSession.state || '?'}`);
    }
  } catch (e) {}
  try {
    parts.push(`ctx=${getAudioContextState()}`);
  } catch (e) {}
  return parts.join(' ');
}

export function describeAudioEngineStatus() {
  const parts = [];
  const env = describeSpeechAudioEnv();
  if (env) parts.push(env);
  try {
    const zhStatus = describeZhTtsAudioStatus();
    if (zhStatus) parts.push(zhStatus);
  } catch (e) {}
  try {
    const synth = getSpeechSynth();
    if (synth) {
      parts.push(`tts=spk:${synth.speaking ? 1 : 0}/pnd:${synth.pending ? 1 : 0}/pau:${synth.paused ? 1 : 0}`);
    }
  } catch (e) {}
  return parts.join('｜');
}

function chineseToSpeakAfterGap(item) {
  const mode = effectiveZhSpeakMode();
  if (mode !== 'first' && mode !== 'every') return '';
  if (mode === 'first' && state.repeatCountCurrent !== 1) return '';
  // Built-in speechSynthesis cannot be relied on while the page is hidden (screen off),
  // whereas Gemini TTS plays through <audio id="zhTtsAudio"> and keeps working with the screen locked.
  if (document.visibilityState !== 'visible' && !isGeminiZhTtsConfigured()) return '';
  return String(item?.zh || '').trim();
}

setCueToneObserver({
  onRequest: () => {
    if (gapSpeech && !gapSpeech.isGeminiAudio && getAudioContextState() !== 'running') gapSpeech.holdForCue?.();
  },
  onDone: () => gapSpeech?.cueDone?.()
});

function stopGapSpeech() {
  const session = gapSpeech;
  if (!session) return false;
  gapSpeech = null;
  session.cancelled = true;
  clearInterval(session.pollId);
  clearTimeout(session.cueTimerId);
  clearTimeout(session.waitStatusTimerId);
  try { session.logStopDiag?.(); } catch (e) {}
  if (session.isGeminiAudio || session.awaitingGemini) {
    stopZhAudioPlayback('gap');
  } else {
    try { getSpeechSynth()?.cancel(); } catch (e) {}
  }
  flushPendingCueTone({ retryOnBlocked: true });
  return true;
}

// Calls onDone exactly once: when the voice finishes, fails, or never starts. Not called when the
// speech is stopped from outside through stopGapSpeech() (pause, next sentence...).
// Uses Gemini 3.8 TTS (<audio id="zhTtsAudio"> + IndexedDB cache) when configured, automatically
// falling back to the phone's built-in speechSynthesis if offline, rate-limited, or failed.
function speakChineseThen(text, onDone, opts = {}) {
  const spokenText = sanitizeTextForSpeech(text);
  if (!spokenText) {
    onDone();
    return;
  }
  stopGapSpeech();
  // Stop any lingering AI-drawer / settings-test Chinese audio before gap speech takes over
  stopZhAudioPlayback(null);

  const resumeOffsetSec = Math.max(0, Number(opts?.offsetSec) || 0);
  const session = {
    pollId: null,
    utter: null,
    finish: null,
    logStopDiag: null,
    holdForCue: null,
    cueDone: null,
    cueTimerId: null,
    waitStatusTimerId: null,
    heldForCue: false,
    getResumeInfo: null,
    isGeminiAudio: false,
    awaitingGemini: false,
    audioHandle: null,
    cancelled: false
  };
  const logThisSession = gapSpeechDiagCount < 3;
  gapSpeechDiagCount++;

  // Default resume info before audio or built-in utterance starts
  session.getResumeInfo = () => ({
    text: spokenText,
    fromMiddle: resumeOffsetSec > 0.25,
    audioOffsetSec: resumeOffsetSec
  });

  const finish = (failureNote = '', outcomeLabel = '', formatDiagFn = null) => {
    if (gapSpeech !== session) return;
    gapSpeech = null;
    session.cancelled = true;
    clearInterval(session.pollId);
    clearTimeout(session.cueTimerId);
    clearTimeout(session.waitStatusTimerId);
    if (session.isGeminiAudio) {
      stopZhAudioPlayback('gap');
    }
    if (failureNote) {
      if (!session.isGeminiAudio) {
        try { getSpeechSynth()?.cancel(); } catch (e) {}
      }
      if (gapSpeechFailureLogCount < 5 && typeof window.logDiag === 'function') {
        gapSpeechFailureLogCount++;
        const detail = formatDiagFn ? `｜${formatDiagFn()}` : '';
        window.logDiag('WARN', `留白後唸中文：${failureNote}${detail}`);
      }
    } else if (logThisSession && typeof window.logDiag === 'function') {
      const detail = formatDiagFn ? `｜${formatDiagFn()}` : '';
      window.logDiag('INFO', `留白後唸中文：${outcomeLabel || '完成'}${detail}`);
    }
    flushPendingCueTone({ retryOnBlocked: true });
    onDone();
  };
  session.finish = finish;

  const startBuiltInVoice = (fallbackReason = '') => {
    if (gapSpeech !== session || session.cancelled) return;
    session.isGeminiAudio = false;
    session.awaitingGemini = false;
    clearTimeout(session.waitStatusTimerId);

    if (fallbackReason) {
      noteGeminiZhTtsFallback();
      if (gapSpeechGeminiFallbackLogCount < 8 && typeof window.logDiag === 'function') {
        gapSpeechGeminiFallbackLogCount++;
        window.logDiag('WARN', `留白後唸中文：Gemini 語音無法使用（${fallbackReason}），改用手機內建語音｜#${state.currentIndex + 1}`);
      }
    }

    // Built-in speechSynthesis cannot be relied on while the screen is off
    if (document.visibilityState !== 'visible') {
      finish('', '背景略過內建語音');
      return;
    }

    const synth = getSpeechSynth();
    if (!synth) {
      finish(fallbackReason ? `Gemini 語音失敗（${fallbackReason}），且此瀏覽器無內建語音` : '');
      return;
    }

    // Built-in voice takes over the phone's audio output; stop keep-alive first so iOS does not pause it
    stopGapKeepAlive();
    playerCallbacks.onUpdatePlayPauseUI('唸中文翻譯...');

    // Generous ceiling for a voice that reports neither an end nor an error
    const maxMs = Math.min(30000, 4000 + spokenText.length * 450);
    const sanitized = spokenText !== String(text || '').trim();

    let attemptIndex = 0;
    let startedAtMs = Date.now();
    let onStartAtMs = -1;
    let onEndFired = false;
    let seenBusy = false;
    let lastError = '';
    let lastBoundaryCharIdx = 0;
    let currentVoiceLabel = '系統預設(zh-TW)';
    let usedExplicitVoice = false;

    session.getResumeInfo = () => {
      const info = extractRemainingChinese(spokenText, lastBoundaryCharIdx);
      return { ...info, audioOffsetSec: 0 };
    };

    const formatAttemptDiag = () => {
      const elapsedMs = Date.now() - startedAtMs;
      let sFlags = '?';
      try {
        sFlags = `spk=${synth.speaking ? 1 : 0} pnd=${synth.pending ? 1 : 0} pau=${synth.paused ? 1 : 0}`;
      } catch (e) {}
      const primeDesc = gapSpeechPrimeInfo
        ? (gapSpeechPrimeInfo.events.length ? gapSpeechPrimeInfo.events.join(',') : '無事件')
        : '未預熱';
      return `${elapsedMs}ms｜#` + (state.currentIndex + 1)
        + `｜字數=${spokenText.length}${sanitized ? '(已清符號)' : ''}`
        + `｜語音=${currentVoiceLabel}`
        + `｜onstart=${onStartAtMs >= 0 ? `${onStartAtMs}ms` : '無'}`
        + `｜onend=${onEndFired ? '有' : '無'}`
        + `${lastError ? `｜err=${lastError}` : ''}`
        + `｜${sFlags}｜prime=${primeDesc}｜${describeSpeechAudioEnv()}`;
    };

    session.logStopDiag = () => {
      if (!logThisSession || typeof window.logDiag !== 'function') return;
      window.logDiag('INFO', `留白後唸中文：提前停止｜${formatAttemptDiag()}`);
    };

    const finishBuiltIn = (failureNote = '', outcomeLabel = '') => {
      if (failureNote && !seenBusy && onStartAtMs < 0) gapSpeechPrimed = false;
      finish(failureNote, outcomeLabel, formatAttemptDiag);
    };

    const retryWithoutVoice = (reason) => {
      if (gapSpeech !== session || attemptIndex > 0) return;
      clearInterval(session.pollId);
      session.pollId = null;
      if (gapSpeechFailureLogCount < 5 && typeof window.logDiag === 'function') {
        gapSpeechFailureLogCount++;
        window.logDiag('WARN', `留白後唸中文：指定語音無回應（${reason}），改用系統預設 zh-TW 重試｜${formatAttemptDiag()}`);
      }
      attemptIndex = 1;
      startAttempt(false);
    };

    const startAttempt = (allowExplicitVoice) => {
      if (gapSpeech !== session) return;
      clearInterval(session.pollId);
      session.pollId = null;
      // Detach any previous attempt's utterance before synth.cancel(), because WebKit's
      // SpeechSynthesis::cancel() synchronously dispatches onerror('canceled') on it.
      session.utter = null;
      startedAtMs = Date.now();
      onStartAtMs = -1;
      onEndFired = false;
      seenBusy = false;
      lastError = '';
      lastBoundaryCharIdx = 0;
      session.systemPauseAbsorbed = false;

      let voiceInfo;
      try {
        voiceInfo = pickChineseVoice(synth, { allowExplicit: allowExplicitVoice });
      } catch (e) {
        voiceInfo = { voice: null, allCount: 0, taiwanCount: 0 };
      }
      const { voice, allCount, taiwanCount } = voiceInfo;
      usedExplicitVoice = Boolean(voice);
      currentVoiceLabel = voice ? `${voice.name}(${voice.lang})` : '系統預設(zh-TW)';

      let utter;
      try {
        // Flush any paused or lingering utterance before speaking the translation
        if (synth.paused) {
          try { synth.resume(); } catch (e) {}
        }
        synth.cancel();
        utter = new SpeechSynthesisUtterance(spokenText);
        if (voice) utter.voice = voice;
        utter.lang = 'zh-TW';
        utter.rate = 1.0;
        utter.pitch = 1.0;
        // 1.0 at the highest app volume, as before there was a volume setting
        utter.volume = appVolumeGain();
        utter.onstart = () => {
          if (gapSpeech !== session || session.utter !== utter) return;
          onStartAtMs = Date.now() - startedAtMs;
          gapSpeechEverStarted = true;
          gapSpeechOnStartSupported = true;
          if (attemptIndex > 0 && !usedExplicitVoice) {
            avoidExplicitChineseVoice = true;
          }
        };
        utter.onboundary = (ev) => {
          if (gapSpeech !== session || session.utter !== utter) return;
          const ci = Number(ev?.charIndex);
          if (Number.isFinite(ci) && ci >= 0 && ci <= spokenText.length) {
            lastBoundaryCharIdx = Math.max(lastBoundaryCharIdx, ci);
          }
        };
        utter.onend = () => {
          if (gapSpeech !== session || session.utter !== utter) return;
          onEndFired = true;
          if (attemptIndex > 0 && !usedExplicitVoice) {
            avoidExplicitChineseVoice = true;
          }
          finishBuiltIn('', 'onend完成');
        };
        utter.onerror = (ev) => {
          if (gapSpeech !== session || session.utter !== utter) return;
          const reason = String(ev?.error || '');
          lastError = reason || '未知';
          // Cut short by another speech request (word pronunciation, read-aloud button): not a failure
          if (reason === 'interrupted' || reason === 'canceled') {
            finishBuiltIn('', `中斷(${reason})`);
            return;
          }
          if (usedExplicitVoice && attemptIndex === 0) {
            retryWithoutVoice(`語音錯誤(${lastError})`);
            return;
          }
          finishBuiltIn(`內建語音回報錯誤（${lastError}），已略過這一句的中文`);
        };
        session.utter = utter; // Safari can drop the end event of an utterance nothing else refers to
        if ((logThisSession || attemptIndex > 0) && typeof window.logDiag === 'function') {
          window.logDiag('INFO', `留白後唸中文：送出${attemptIndex > 0 ? '(預設語音重試)' : ''}｜zh-TW=${taiwanCount}/${allCount}｜${formatAttemptDiag()}`);
        }
        synth.speak(utter);
      } catch (e) {
        finishBuiltIn(`內建語音無法啟動（${e?.name || 'error'}），已略過這一句的中文`);
        return;
      }

      if (gapSpeech !== session || session.utter !== utter) return;

      // The end event is not always delivered on iOS, so the voice's own state is watched as well.
      // On WebKit, synth.speaking turns true synchronously inside speak() even if AVSpeechSynthesizer
      // silently hangs without firing onstart, so we watch onstart separately from speaking/pending.
      session.pollId = setInterval(() => {
        if (gapSpeech !== session || session.utter !== utter) {
          clearInterval(session.pollId);
          return;
        }
        const elapsedMs = Date.now() - startedAtMs;
        let busy = false;
        try { busy = Boolean(synth.speaking || synth.pending); } catch (e) {}
        if (busy) seenBusy = true;
        const started = onStartAtMs >= 0 || seenBusy;
        if (started) gapSpeechEverStarted = true;
        const startTimeoutMs = gapSpeechEverStarted ? ZH_SPEAK_START_TIMEOUT_MS : ZH_SPEAK_FIRST_START_TIMEOUT_MS;
        const noOnStartLimitMs = gapSpeechOnStartSupported ? ZH_SPEAK_START_TIMEOUT_MS : ZH_SPEAK_FIRST_START_TIMEOUT_MS;
        if (started && !busy) {
          if (attemptIndex > 0 && !usedExplicitVoice) {
            avoidExplicitChineseVoice = true;
          }
          finishBuiltIn('', '狀態結束');
        } else if (!started && elapsedMs > startTimeoutMs) {
          if (usedExplicitVoice && attemptIndex === 0) {
            retryWithoutVoice('未進入播放狀態');
          } else {
            finishBuiltIn('內建語音沒有開始發聲，已略過這一句的中文（系統可能沒有中文語音，或需要先點一下畫面）');
          }
        } else if (onStartAtMs < 0 && elapsedMs > noOnStartLimitMs) {
          if (usedExplicitVoice && attemptIndex === 0) {
            retryWithoutVoice('未觸發 onstart');
          } else {
            finishBuiltIn('內建語音沒有實際開口，已中止這一句的中文');
          }
        } else if (elapsedMs > maxMs) {
          if (usedExplicitVoice && attemptIndex === 0) {
            retryWithoutVoice('逾時未結束');
          } else {
            finishBuiltIn('內建語音唸太久沒有結束，已中止這一句的中文');
          }
        }
      }, ZH_SPEAK_POLL_MS);
    };

    // See ZH_SPEAK_AFTER_CUE_MS: the reading makes way for a cue tone and starts again after it
    const readAgainAfterCue = () => {
      session.cueTimerId = null;
      session.heldForCue = false;
      if (gapSpeech !== session) return;
      startAttempt(!avoidExplicitChineseVoice);
    };
    session.holdForCue = () => {
      if (gapSpeech !== session) return;
      clearInterval(session.pollId);
      session.pollId = null;
      // Detached first: cancel() reports an error on the utterance, which must not end the reading
      session.utter = null;
      session.heldForCue = true;
      // The voice starting again makes iOS send its own media "pause" once more
      session.systemPauseAbsorbed = false;
      if (!gapSpeechCueHoldLogged && typeof window.logDiag === 'function') {
        gapSpeechCueHoldLogged = true;
        window.logDiag('INFO', `留白後唸中文：唸到一半要播提示音，先停下中文，提示音後從頭再唸｜${formatAttemptDiag()}`);
      }
      try { synth.cancel(); } catch (e) {}
      clearTimeout(session.cueTimerId);
      session.cueTimerId = setTimeout(readAgainAfterCue, ZH_SPEAK_CUE_HOLD_MAX_MS);
    };
    session.cueDone = () => {
      if (gapSpeech !== session || !session.heldForCue) return;
      clearTimeout(session.cueTimerId);
      session.cueTimerId = setTimeout(readAgainAfterCue, ZH_SPEAK_AFTER_CUE_MS);
    };

    startAttempt(!avoidExplicitChineseVoice);
  };

  const playGeminiWav = (wavBytes, durationSec, fromCache, elapsedMs, modelUsed, voiceUsed) => {
    if (gapSpeech !== session || session.cancelled) return;
    session.awaitingGemini = false;
    session.isGeminiAudio = true;
    clearTimeout(session.waitStatusTimerId);
    stopGapKeepAlive();
    playerCallbacks.onUpdatePlayPauseUI('唸中文翻譯...');
    setMediaSessionPlaybackState('playing');

    const startedMs = Date.now();
    const diagSummary = () => `${Date.now() - startedMs}ms｜#${state.currentIndex + 1}｜Gemini(${modelUsed || '?'}/${voiceUsed || '?'})｜${fromCache ? '快取命中' : `合成 ${elapsedMs}ms`}｜片長 ${(Number(durationSec) || 0).toFixed(1)}s`;

    session.getResumeInfo = () => {
      const at = Number(session.audioHandle?.getCurrentTimeSec?.()) || 0;
      const dur = Number(durationSec) || 0;
      if (dur > 0 && dur - at <= 0.2) {
        return { text: '', fromMiddle: true, audioOffsetSec: 0 };
      }
      return { text: spokenText, fromMiddle: at > 0.25, audioOffsetSec: at };
    };
    session.logStopDiag = () => {
      if (!logThisSession || typeof window.logDiag !== 'function') return;
      window.logDiag('INFO', `留白後唸中文：提前停止｜${diagSummary()}`);
    };

    if (logThisSession && typeof window.logDiag === 'function') {
      window.logDiag('INFO', `留白後唸中文：開始播放｜${diagSummary()}`);
    }

    session.audioHandle = playZhAudioClip(wavBytes, {
      owner: 'gap',
      offsetSec: resumeOffsetSec,
      durationSec,
      onEnded: () => {
        if (gapSpeech !== session || session.cancelled) return;
        finish('', 'Gemini完成', diagSummary);
      },
      onError: (errMsg) => {
        if (gapSpeech !== session || session.cancelled) return;
        session.isGeminiAudio = false;
        session.audioHandle = null;
        startBuiltInVoice(errMsg || '音檔播放失敗');
      },
      onExternalPause: () => {
        if (gapSpeech !== session || session.cancelled || !state.isPlaying) return;
        logExternalPause('中文語音音軌被系統暫停（控制中心、藍牙切換、來電或其他 App 搶走音訊）');
        pausePlaybackInPlace('系統面板暫停', { alreadyLogged: true });
      }
    });
  };

  gapSpeech = session;

  if (!isGeminiZhTtsConfigured()) {
    startBuiltInVoice('');
    return;
  }

  // Fast 0ms path: already in memory cache from prefetch or previous repeat
  const memHit = peekCachedZhTtsSync(spokenText);
  if (memHit && memHit.wavBytes) {
    playGeminiWav(memHit.wavBytes, memHit.durationSec, true, 0, memHit.model, memHit.voice);
    return;
  }

  // Async path: keep silent keep-alive running while checking IndexedDB / awaiting Gemini synthesis
  // so iOS never drops the background audio session during the brief wait.
  session.awaitingGemini = true;
  startGapKeepAlive();
  session.waitStatusTimerId = setTimeout(() => {
    if (gapSpeech === session && session.awaitingGemini && state.isPlaying) {
      playerCallbacks.onUpdatePlayPauseUI('合成中文語音...');
    }
  }, 250);

  getOrSynthesizeZhTts(spokenText, { waitTimeoutMs: 5000 }).then((res) => {
    clearTimeout(session.waitStatusTimerId);
    if (gapSpeech !== session || session.cancelled) return;
    if (res && res.ok && res.wavBytes) {
      playGeminiWav(res.wavBytes, res.durationSec, res.fromCache, res.elapsedMs, res.model, res.voice);
    } else {
      startBuiltInVoice(res?.reason || '合成失敗');
    }
  });
}

// iOS sends the page a media "pause" command the moment the built-in voice starts speaking (seen on an
// iPhone: status "控制中心暫停" one syllable into the reading, with no audio element playing). It arrives
// exactly like the pause button of the Control Center, so it cannot be told apart by itself: the first
// pause / stop command during each reading is taken as the system's own and ignored, a second one is
// the user's and pauses as usual. Returns true when the command was ignored.
let systemPauseDuringSpeechLogged = false;
function absorbSystemPauseDuringGapSpeech(action) {
  const session = gapSpeech;
  // Gemini TTS plays on <audio> and never causes iOS to emit a fake media pause, so let the first pause work
  if (!session || session.isGeminiAudio || session.awaitingGemini || session.systemPauseAbsorbed) return false;
  session.systemPauseAbsorbed = true;
  // The system now believes the page is paused; say again that it is playing
  setMediaSessionPlaybackState('playing');
  if (!systemPauseDuringSpeechLogged && typeof window.logDiag === 'function') {
    systemPauseDuringSpeechLogged = true;
    window.logDiag('INFO', `留白後唸中文：內建語音開口時系統送來媒體鍵 ${action}，已忽略（唸中文期間要暫停請再按一次）`);
  }
  return true;
}

// The pause caused by the silent priming utterance (see primeGapSpeech): within a few seconds of the
// priming, during a clip, with the clip ALREADY stopped by the system when the command arrives. A pause
// pressed by the user in the Control Center or on a headset arrives while the clip is still playing
// (the page itself stops it), so it never matches. The clip is started again in place once the silent
// voice is done. Returns true when the pause was taken as the system's own and ignored.
function absorbSystemPauseFromSpeechPrime(action) {
  const prime = gapSpeechPrime;
  if (!prime || Date.now() - prime.atMs > SPEECH_PRIME_PAUSE_WINDOW_MS) return false;
  if (prime.absorbedCount >= 3) return false;
  if (!state.isPlaying || state.isInGap || activeWebAudioSource) return false;
  const audio = document.getElementById('masterAudio');
  if (!audio || audio.ended) return false;
  // During the muted start (primeQuietStart) the command is the system's own even when the clip was
  // not stopped: nothing audible is playing yet for the user to pause
  if (!audio.paused && !primeQuietStart) return false;
  prime.absorbedCount++;
  // The element's own 'pause' event may still be queued behind this command
  ignoreMasterPauseUntil = Date.now() + 1200;
  lastProgressAdvanceMs = Date.now();
  setMediaSessionPlaybackState('playing');
  if (!speechPrimePauseLogged && typeof window.logDiag === 'function') {
    speechPrimePauseLogged = true;
    window.logDiag('INFO', `第一次播放：啟用內建中文語音時系統送來 ${action}（${audio.paused ? '音軌已被系統停下' : '音軌仍在播放'}），已忽略${audio.paused ? '並原地續播' : ''}｜${describePlaybackSnapshot()}`);
  }
  if (audio.paused) resumeClipAfterSpeechPrime(playbackAttemptId);
  return true;
}

function resumeClipAfterSpeechPrime(attemptId) {
  const audio = document.getElementById('masterAudio');
  const synth = getSpeechSynth();
  const startedMs = Date.now();
  const tick = () => {
    if (attemptId !== playbackAttemptId || !state.isPlaying || state.isInGap || activeWebAudioSource) return;
    if (!audio || !audio.paused || audio.ended) return;
    // Keep the watchdog from starting its own recovery while waiting
    lastProgressAdvanceMs = Date.now();
    let busy = false;
    try { busy = Boolean(synth && (synth.speaking || synth.pending)); } catch (e) {}
    // Starting the clip while the silent voice still holds the output would only be stopped again
    if (busy && Date.now() - startedMs < 1500) {
      setTimeout(tick, 100);
      return;
    }
    ignoreMasterPauseUntil = Date.now() + 500;
    const resumeAt = Number(audio.currentTime) || lastObservedAudioTime || 0;
    playMasterAudioAtOffset(audio, resumeAt, attemptId, false);
    startProgressLoop();
  };
  setTimeout(tick, 120);
}

function absorbSystemPause(action) {
  return absorbSystemPauseDuringGapSpeech(action) || absorbSystemPauseFromSpeechPrime(action);
}

// The page went to the background while the translation was being read. For Gemini audio (<audio>)
// playback continues cleanly with the screen off; only built-in speechSynthesis needs to bail out.
function leaveGapSpeechForBackground() {
  const session = gapSpeech;
  if (!session || session.isGeminiAudio || session.awaitingGemini) return;
  startGapKeepAlive();
  try { getSpeechSynth()?.cancel(); } catch (e) {}
  session.finish?.();
}

// ==========================================
// CORE PLAYBACK ENGINE & WATCHDOG
// ==========================================
export function stopAllAudioTimers() {
  const stoppedGap = stopGapSpeech();
  activeGapSubPhase = '';
  if (gapTimerId) {
    clearTimeout(gapTimerId);
    gapTimerId = null;
  }
  if (progressRafId) {
    cancelAnimationFrame(progressRafId);
    progressRafId = null;
  }
  if (activeWebAudioSource) {
    try { activeWebAudioSource.onended = null; } catch (e) {}
    try { activeWebAudioSource.stop(); } catch (e) {}
    activeWebAudioSource = null;
    activeWebAudioCtx = null;
    activeWebAudioGain = null;
    webAudioSpeed = 1;
  }
  return stoppedGap;
}

// A snapshot of the audio state for the diagnostic log, so a pause that came from outside can be
// traced afterwards (screen off, Bluetooth, another app)
export function describePlaybackSnapshot() {
  const audio = document.getElementById('masterAudio');
  const ka = document.getElementById('keepAliveAudio');
  const t = (n) => (Number.isFinite(Number(n)) ? Number(n).toFixed(2) : '?');
  const pausedGap = !state.isPlaying ? getPausedGapPhase() : '';
  const phaseLabel = state.isInGap
    ? (gapSpeech ? '唸中文中' : (activeGapSubPhase === 'postZh' ? '唸完中文中' : '留白中'))
    : (pausedGap === 'zh'
      ? '暫停於唸中文'
      : (pausedGap === 'gap'
        ? '暫停於留白'
        : (pausedGap === 'postZh' ? '暫停於句尾' : '念句中')));
  const parts = [
    `#${state.currentIndex + 1} 第${state.repeatCountCurrent}遍`,
    phaseLabel,
    primeQuietStart ? '靜音起播中' : '',
    audio ? `主音軌 ${audio.paused ? '暫停' : '播放'} ${t(audio.currentTime)}/${t(audio.duration)}s ready${audio.readyState}${audio.ended ? ' ended' : ''}${audio.error ? ` err${audio.error.code}` : ''}` : '無主音軌',
    ka ? `靜音軌 ${ka.paused ? '暫停' : '播放'}` : '',
    activeWebAudioSource ? `WebAudio備援中 (${activeWebAudioCtx?.state || '?'})` : '',
    `畫面 ${document.visibilityState}`
  ];
  return parts.filter(Boolean).join('｜');
}

// Pauses that the user did not ask for on this screen are logged with the state at that moment
function logExternalPause(source) {
  if (typeof window.logDiag !== 'function') return;
  window.logDiag('WARN', `播放被外部暫停：${source}｜${describePlaybackSnapshot()}`);
}

// App-internal pauses (on-screen tap, Bluetooth HID key, word lookup...) are also kept in the
// persistent diagnostic log with the trigger event and the latest input trace, so an unexpected
// pause can still be traced even after iOS restarts the app and clears the in-memory key trace.
const INTERNAL_PAUSE_RECENT_INPUT_MS = 5000;
function logInternalPause(reasonLabel, trigger, snapshot) {
  if (typeof window.logDiag !== 'function') return;
  const sourceText = (typeof trigger === 'string' ? trigger.trim() : '') || '未附觸發來源';
  const recent = getKeyEventLogsSince(Date.now() - INTERNAL_PAUSE_RECENT_INPUT_MS).slice(0, 3);
  const recentText = recent.length ? recent.join(' ; ') : '無';
  window.logDiag('INFO', `播放暫停（${reasonLabel}）：${sourceText}｜${snapshot}｜近期輸入：${recentText}`);
}

export function pausePlaybackInPlace(reasonLabel = '原地暫停', opts = {}) {
  const wasPlaying = Boolean(state.isPlaying);
  const shouldLogInternal = wasPlaying && !opts?.alreadyLogged;
  const snapshotBeforePause = shouldLogInternal ? describePlaybackSnapshot() : '';

  playbackAttemptId++;
  recoveryInProgress = false;
  const wasInGap = state.isInGap;
  const gapSubPhaseBeforeStop = activeGapSubPhase;
  const speechResumeBeforeStop = gapSpeech?.getResumeInfo ? gapSpeech.getResumeInfo() : null;
  const audio = document.getElementById('masterAudio');
  const quietStart = cancelSpeechPrimeQuietStart();

  if (wasPlaying) {
    if (quietStart) {
      // Paused during the muted start: nothing of the clip was heard yet
      clearPausedGapState();
      state.pausedOffsetSec = quietStart.offsetSec;
    } else if (wasInGap) {
      state.pausedOffsetSec = 0;
      const item = state.currentPack?.items?.[state.currentIndex] || null;
      const rawZh = String(item?.zh || '').trim();
      if (speechResumeBeforeStop) {
        pausedGapResume = speechResumeBeforeStop.text
          ? {
            phase: 'zh',
            pack: state.currentPack,
            index: state.currentIndex,
            item,
            repeatCount: state.repeatCountCurrent,
            zhText: speechResumeBeforeStop.text,
            rawZh,
            fromMiddle: Boolean(speechResumeBeforeStop.fromMiddle),
            zhAudioOffsetSec: Math.max(0, Number(speechResumeBeforeStop.audioOffsetSec) || 0)
          }
          : {
            phase: 'postZh',
            pack: state.currentPack,
            index: state.currentIndex,
            item,
            repeatCount: state.repeatCountCurrent,
            zhText: '',
            rawZh,
            fromMiddle: false,
            zhAudioOffsetSec: 0
          };
      } else if (gapSubPhaseBeforeStop === 'postZh') {
        pausedGapResume = {
          phase: 'postZh',
          pack: state.currentPack,
          index: state.currentIndex,
          item,
          repeatCount: state.repeatCountCurrent,
          zhText: '',
          rawZh,
          fromMiddle: false
        };
      } else {
        pausedGapResume = {
          phase: 'gap',
          pack: state.currentPack,
          index: state.currentIndex,
          item,
          repeatCount: state.repeatCountCurrent,
          zhText: '',
          rawZh,
          fromMiddle: false
        };
      }
      state.pausedPhase = pausedGapResume.phase;
    } else {
      clearPausedGapState();
      if (activeWebAudioSource && activeWebAudioCtx && activeWebAudioCtx.state === 'running') {
        const elapsed = (activeWebAudioCtx.currentTime - webAudioStartTimestamp) * (webAudioSpeed || effectiveSpeed());
        state.pausedOffsetSec = Math.min(webAudioDuration, webAudioStartOffset + elapsed);
      } else if (audio && !audio.paused && audio.currentTime > 0) {
        state.pausedOffsetSec = audio.currentTime;
      } else if (audio && audio.currentTime > 0 && !audio.ended) {
        state.pausedOffsetSec = audio.currentTime;
      } else if (lastObservedAudioTime > 0) {
        state.pausedOffsetSec = lastObservedAudioTime;
      }
    }
  } else {
    // Already paused: keep any valid paused Chinese/gap state intact instead of overwriting it
    getActivePausedGapResume();
  }

  stopAllAudioTimers();
  stopGapKeepAlive();
  state.isPlaying = false;
  state.isInGap = false;
  syncScreenWakeLock();

  if (audio) {
    ignoreMasterPauseUntil = Date.now() + 500;
    try { audio.pause(); } catch (e) {}
  }
  try {
    if ('speechSynthesis' in window && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  } catch (e) {}

  setMediaSessionPlaybackState('paused');
  if (wasPlaying) {
    flushKeyEventLogs();
  }
  if (shouldLogInternal) {
    logInternalPause(reasonLabel, opts?.trigger, snapshotBeforePause);
  }
  const pausedGapPhase = getPausedGapPhase();
  const pausedWhere = pausedGapPhase === 'zh'
    ? '唸中文'
    : (pausedGapPhase === 'gap'
      ? '留白中'
      : (pausedGapPhase === 'postZh' ? '將進下遍' : formatTimeSec(state.pausedOffsetSec)));
  playerCallbacks.onUpdatePlayPauseUI(`${reasonLabel} (${pausedWhere})`);
}

export function resumePlaybackInPlace() {
  if (state.isPlaying || !state.currentPack || !state.currentPack.items.length) return false;
  const savedGap = getActivePausedGapResume();
  if (savedGap) {
    resumePausedGapPlayback(savedGap);
    return true;
  }
  const resumeFrom = state.pausedOffsetSec || 0;
  playCurrentSentenceClip(resumeFrom > 0.08, resumeFrom);
  return true;
}

function getLivePlaybackTimeSec() {
  const speed = effectiveSpeed();
  if (activeWebAudioSource && activeWebAudioCtx) {
    if (activeWebAudioCtx.state !== 'running') {
      return webAudioStartOffset;
    }
    return Math.max(0, webAudioStartOffset + (activeWebAudioCtx.currentTime - webAudioStartTimestamp) * (webAudioSpeed || speed));
  }
  const audio = document.getElementById('masterAudio');
  return audio ? (Number(audio.currentTime) || 0) : 0;
}

function renderProgressBarAt(curSec, totalDur) {
  if (primeQuietStart) curSec = primeQuietStart.offsetSec;
  const pct = Math.min(100, Math.max(0, (curSec / Math.max(0.2, totalDur)) * 100));
  const timeCurEl = document.getElementById('timeCurrent');
  const fillEl = document.getElementById('progressBarFill');
  if (timeCurEl) timeCurEl.textContent = formatTimeSec(curSec);
  if (fillEl) fillEl.style.width = `${pct}%`;
}

export function startProgressLoop() {
  if (progressRafId) cancelAnimationFrame(progressRafId);
  const item = state.currentPack?.items?.[state.currentIndex];
  const totalDur = Number(item?.durationSec) || 2.8;

  const step = () => {
    if (!state.isPlaying || state.isInGap) return;
    const cur = getLivePlaybackTimeSec();
    if (Math.abs(cur - lastObservedAudioTime) > 0.02) {
      lastObservedAudioTime = cur;
      lastProgressAdvanceMs = Date.now();
      hasEverAdvancedPlayback = true;
      watchdogRetryCount = 0;
    }
    renderProgressBarAt(cur, totalDur);
    progressRafId = requestAnimationFrame(step);
  };
  progressRafId = requestAnimationFrame(step);
}

export async function startWebAudioMainPlaybackFallback(item, offsetSec = 0, attemptId = playbackAttemptId) {
  const audio = document.getElementById('masterAudio');
  if (audio) {
    ignoreMasterPauseUntil = Date.now() + 500;
    try { audio.pause(); } catch (e) {}
  }
  stopGapKeepAlive();

  const pcm = decodeWavDataUriToPCM(item.audioDataUri);
  const ctx = getAudioContext();
  if (!pcm || !ctx) {
    return false;
  }

  // Ensure AudioContext is genuinely running before starting (prevents frozen 00:00.0 state on iOS)
  if (ctx.state !== 'running') {
    try {
      await Promise.race([
        ctx.resume(),
        new Promise((resolve) => setTimeout(resolve, 450))
      ]);
    } catch (e) {}
  }

  if (attemptId !== playbackAttemptId || !state.isPlaying || state.isInGap) {
    return false;
  }
  if (ctx.state !== 'running') {
    return false;
  }

  if (activeWebAudioSource) {
    try { activeWebAudioSource.onended = null; } catch (e) {}
    try { activeWebAudioSource.stop(); } catch (e) {}
  }

  const speed = effectiveSpeed();
  const originalDuration = pcm.samples.length / pcm.sampleRate;
  // Time-stretch PCM with WSOLA so playbackRate stays 1.0 and voice pitch does not drop at slow speeds
  const playbackSamples = timeStretchSpeechPCM(pcm.samples, pcm.sampleRate, speed);
  const buf = ctx.createBuffer(1, playbackSamples.length, pcm.sampleRate);
  buf.getChannelData(0).set(playbackSamples);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = 1.0;
  // Through a gain node, so this channel follows the app volume too (applyAppVolumeToPlayback)
  const volumeNode = ctx.createGain();
  volumeNode.gain.value = appVolumeGain();
  src.connect(volumeNode);
  volumeNode.connect(ctx.destination);
  activeWebAudioGain = volumeNode;

  activeWebAudioCtx = ctx;
  webAudioSpeed = speed;
  webAudioStartTimestamp = ctx.currentTime;
  webAudioStartOffset = Math.min(Math.max(0, originalDuration - 0.05), Math.max(0, offsetSec));
  webAudioDuration = originalDuration;
  activeWebAudioSource = src;
  lastObservedAudioTime = webAudioStartOffset;
  lastProgressAdvanceMs = Date.now();

  const stretchedStartSec = Math.min(Math.max(0, buf.duration - 0.05), webAudioStartOffset / speed);
  src.onended = () => {
    if (activeWebAudioSource === src && attemptId === playbackAttemptId && state.isPlaying && !state.isInGap) {
      activeWebAudioSource = null;
      activeWebAudioCtx = null;
      activeWebAudioGain = null;
      webAudioSpeed = 1;
      handleClipEnded();
    }
  };
  src.start(0, stretchedStartSec);
  setMediaSessionPlaybackState('playing');
  startProgressLoop();
  return true;
}

// load(), a new src and (on Safari) replaying after 'ended' put playbackRate back to defaultPlaybackRate,
// so both are set, and set again right before and after every play() so each repeat keeps the chosen speed
function applySpeedToMasterAudio(audio) {
  if (!audio) return;
  const speed = effectiveSpeed();
  try { if (audio.preservesPitch === false) audio.preservesPitch = true; } catch (e) {}
  try { if (audio.webkitPreservesPitch === false) audio.webkitPreservesPitch = true; } catch (e) {}
  try { if (audio.defaultPlaybackRate !== speed) audio.defaultPlaybackRate = speed; } catch (e) {}
  try { if (audio.playbackRate !== speed) audio.playbackRate = speed; } catch (e) {}
}

function playMasterAudioAtOffset(audio, targetOffset, attemptId, forceReload = false, { kickAfterSpeechCancel = false } = {}) {
  const applySeekAndPlay = () => {
    if (attemptId !== playbackAttemptId || !state.isPlaying || state.isInGap || activeWebAudioSource) return;
    if (audio.ended) {
      ignoreMasterPauseUntil = Date.now() + 500;
    }
    try {
      if (targetOffset > 0.02 || (audio.readyState >= 1 && audio.currentTime > 0.02)) {
        audio.currentTime = targetOffset;
      }
    } catch (e) {}
    applySpeedToMasterAudio(audio);
    // Muted only during the start after the speech priming (see SPEECH_PRIME_QUIET_START_MS)
    setMasterAudioMuted(Boolean(primeQuietStart));
    ignoreMasterPlayUntil = Date.now() + 350;
    lastProgressAdvanceMs = Date.now();
    const playPromise = audio.play();
    if (playPromise && playPromise.then) {
      playPromise.then(() => {
        if (attemptId !== playbackAttemptId) return;
        applySpeedToMasterAudio(audio);
        lastProgressAdvanceMs = Date.now();
        flushPendingCueTone();
      }, () => {});
    }
    if (playPromise && playPromise.catch) {
      playPromise.catch((err) => {
        if (attemptId !== playbackAttemptId || !state.isPlaying || state.isInGap) return;
        if (err && err.name === 'AbortError') return;
        recoverStalledPlayback(attemptId, `play() 被拒絕: ${err?.name || 'error'}，畫面 ${document.visibilityState}`);
      });
    }
  };

  if (forceReload) {
    ignoreMasterPauseUntil = Date.now() + 500;
    try { audio.load(); } catch (e) {}
  }

  // Starting from 0 needs no seek, so play() can run synchronously inside the user gesture
  // without waiting for loadedmetadata / a 120ms timer. Only defer when we actually need to
  // seek into a clip whose metadata is not loaded yet.
  const needsMetadataForSeek = targetOffset > 0.02 && (forceReload || audio.readyState < 1);
  if (!needsMetadataForSeek) {
    const wasNotReady = forceReload || audio.readyState < 2;
    applySeekAndPlay();
    // On iOS Safari (especially right after speechSynthesis ends/cancels), calling play() while
    // readyState is still 0 can leave CoreMedia idle at 0.00s even after the blob reaches ready4.
    // Re-kick play() once canplay arrives (and briefly after speechSynthesis.cancel) if still at 0.
    if (wasNotReady) {
      const onCanPlayKick = () => {
        if (attemptId !== playbackAttemptId || !state.isPlaying || state.isInGap || activeWebAudioSource) return;
        if (audio.currentTime <= 0.02) applySeekAndPlay();
      };
      audio.addEventListener('canplay', onCanPlayKick, { once: true });
    }
    if (kickAfterSpeechCancel) {
      setTimeout(() => {
        if (attemptId !== playbackAttemptId || !state.isPlaying || state.isInGap || activeWebAudioSource) return;
        if (audio.currentTime <= 0.02) applySeekAndPlay();
      }, 220);
    }
  } else {
    let fired = false;
    const onReady = () => {
      if (fired) return;
      fired = true;
      audio.removeEventListener('loadedmetadata', onReady);
      audio.removeEventListener('canplay', onReady);
      applySeekAndPlay();
    };
    audio.addEventListener('loadedmetadata', onReady, { once: true });
    audio.addEventListener('canplay', onReady, { once: true });
    setTimeout(() => {
      if (!fired && attemptId === playbackAttemptId && state.isPlaying && !state.isInGap) {
        onReady();
      }
    }, 120);
  }
}

async function recoverStalledPlayback(attemptId, reason = 'stalled') {
  if (recoveryInProgress) return;
  if (attemptId !== playbackAttemptId || !state.isPlaying || state.isInGap) return;

  const item = state.currentPack?.items?.[state.currentIndex];
  const audio = document.getElementById('masterAudio');
  if (!item || !audio) return;

  recoveryInProgress = true;
  const resumeAt = Math.max(0, lastObservedAudioTime || state.pausedOffsetSec || 0);

  try {
    if (watchdogRetryCount === 0) {
      // Stage 1: Clean reload on masterAudio (keeps iOS background / lock-screen audio alive)
      watchdogRetryCount = 1;
      lastProgressAdvanceMs = Date.now();
      if (typeof window.logDiag === 'function') {
        window.logDiag('WARN', `播放自癒 #1 (${reason})：重新載入主音軌自 ${resumeAt.toFixed(1)}s 續播｜${describePlaybackSnapshot()}`);
      }
      stopAllAudioTimers();
      stopGapKeepAlive();
      ignoreMasterPauseUntil = Date.now() + 500;
      try { audio.pause(); } catch (e) {}

      const targetUri = item.audioDataUri || createToneWavDataUri(item.durationSec || 2.8);
      applySpeedToMasterAudio(audio);
      ensureMasterAudioSource(audio, targetUri, { forceNewBlob: true });
      applySpeedToMasterAudio(audio);
      playMasterAudioAtOffset(audio, resumeAt, attemptId, false);
      startProgressLoop();
    } else if (watchdogRetryCount === 1) {
      // Stage 2: Verified WebAudio fallback (only if AudioContext can actually run)
      watchdogRetryCount = 2;
      lastProgressAdvanceMs = Date.now();
      if (typeof window.logDiag === 'function') {
        window.logDiag('WARN', `播放自癒 #2 (${reason})：嘗試切換 WebAudio 備援通道`);
      }
      const ok = await startWebAudioMainPlaybackFallback(item, resumeAt, attemptId);
      if (!ok && attemptId === playbackAttemptId && state.isPlaying && !state.isInGap) {
        logExternalPause('播放自癒 #2 失敗，WebAudio 備援也無法發聲，自動轉為暫停');
        pausePlaybackInPlace('系統暫停，點播放續播', { alreadyLogged: true });
        showGiantHud('⏸️', '系統暫停了音訊', '點擊播放鍵即可原地繼續', 'border-amber-400/90');
      }
    } else {
      // Stage 3: Both channels blocked by OS
      logExternalPause(`播放自癒終止 (${reason})：音訊通道遭系統中斷，自動轉為原地暫停`);
      pausePlaybackInPlace('系統暫停，點播放續播', { alreadyLogged: true });
      showGiantHud('⏸️', '系統中斷音訊', '點擊播放鍵即可原地繼續', 'border-amber-400/90');
    }
  } finally {
    recoveryInProgress = false;
  }
}

export function playCurrentSentenceClip(isFastSameSentenceRepeat = false, resumeOffsetSec = 0) {
  if (!state.currentPack || !state.currentPack.items.length) return;
  const attemptId = ++playbackAttemptId;
  recoveryInProgress = false;
  watchdogRetryCount = 0;

  clearPausedGapState();
  const stoppedGapSpeech = stopAllAudioTimers();
  // Also stop any AI-drawer or settings-test Chinese audio before starting main English playback
  stopZhAudioPlayback(null);
  stopGapKeepAlive();

  state.isPlaying = true;
  state.isInGap = false;
  syncScreenWakeLock();
  const item = state.currentPack.items[state.currentIndex];
  const audio = document.getElementById('masterAudio');

  playerCallbacks.onRenderMainStage();
  updateMediaSessionMetadata();
  setMediaSessionPlaybackState('playing');
  // Warm Gemini Chinese TTS cache in the background while English plays so gap Chinese starts with 0ms delay
  prefetchUpcomingChineseTts();

  const targetOffset = Math.max(0, Number(resumeOffsetSec) || 0);
  state.pausedOffsetSec = 0;
  lastProgressAdvanceMs = Date.now();
  lastObservedAudioTime = targetOffset;
  armSpeechPrimeQuietStart(targetOffset);
  renderProgressBarAt(targetOffset, Number(item.durationSec) || 2.8);

  if (!audio) return;

  const targetUri = item.audioDataUri || createToneWavDataUri(item.durationSec || 2.8);
  applySpeedToMasterAudio(audio);
  // Replaying an ended clip on iOS 18 Safari via audio.load() on the same blob URL frequently stalls
  // CoreMedia at readyState=0 (especially right after Chinese speechSynthesis); assigning a fresh
  // blob URL reloads cleanly to ready4 without calling audio.load().
  const needsFreshBlobForSameSrc = loadedAudioDataUri === targetUri
    && targetOffset <= 0.08
    && (audio.ended || stoppedGapSpeech);
  const srcChanged = ensureMasterAudioSource(audio, targetUri, { forceNewBlob: needsFreshBlobForSameSrc });
  applySpeedToMasterAudio(audio);

  const needsReloadSameSrc = !srcChanged && (audio.ended || (targetOffset <= 0.08 && audio.currentTime > 0.05));
  if (isFastSameSentenceRepeat && !srcChanged && !needsReloadSameSrc && audio.readyState >= 2) {
    playMasterAudioAtOffset(audio, targetOffset, attemptId, false, { kickAfterSpeechCancel: stoppedGapSpeech });
    startProgressLoop();
    return;
  }

  playMasterAudioAtOffset(audio, targetOffset, attemptId, needsReloadSameSrc, { kickAfterSpeechCancel: stoppedGapSpeech });
  startProgressLoop();
}

function proceedAfterClipGap(expectedAttemptId) {
  if (!state.isPlaying || expectedAttemptId !== playbackAttemptId) return;
  activeGapSubPhase = '';
  state.isInGap = false;
  stopGapKeepAlive();
  const repeatTarget = effectiveRepeatTarget();
  if (repeatTarget >= 999 || state.repeatCountCurrent < repeatTarget) {
    state.repeatCountCurrent++;
    playCurrentSentenceClip(true, 0);
  } else {
    const fromIndex = state.currentIndex;
    const nextIndex = stepSentenceIndex(fromIndex, 1);
    state.repeatCountCurrent = 1;
    state.currentIndex = nextIndex;
    lastAutoAdvance = state.currentPack
      ? { pack: state.currentPack, fromIndex, toIndex: nextIndex, atMs: Date.now() }
      : null;
    manualJumpTarget = null;
    savePrefsSync();
    playCurrentSentenceClip(false, 0);
  }
}

function startGapChineseThenProceed(zhText, expectedAttemptId, opts = {}) {
  if (!state.isPlaying || expectedAttemptId !== playbackAttemptId) return;
  if (!zhText) {
    proceedAfterClipGap(expectedAttemptId);
    return;
  }
  state.isInGap = true;
  activeGapSubPhase = 'zh';
  playerCallbacks.onUpdatePlayPauseUI('唸中文翻譯...');
  // speakChineseThen manages keepAliveAudio itself: keeps it active while awaiting Gemini synthesis/IDB,
  // and stops it right before playing <audio id="zhTtsAudio"> or built-in speechSynthesis.
  speakChineseThen(zhText, () => {
    if (!state.isPlaying || expectedAttemptId !== playbackAttemptId) return;
    activeGapSubPhase = 'postZh';
    gapTimerId = setTimeout(() => proceedAfterClipGap(expectedAttemptId), ZH_SPEAK_PAUSE_AFTER_MS);
  }, opts);
}

function resumePausedGapPlayback(saved) {
  clearPausedGapState();
  const attemptId = ++playbackAttemptId;
  recoveryInProgress = false;
  watchdogRetryCount = 0;
  stopAllAudioTimers();
  stopZhAudioPlayback(null);
  stopGapKeepAlive();

  state.isPlaying = true;
  state.isInGap = true;
  state.pausedOffsetSec = 0;
  syncScreenWakeLock();
  playerCallbacks.onRenderMainStage();
  updateMediaSessionMetadata();
  setMediaSessionPlaybackState('playing');

  const item = state.currentPack?.items?.[state.currentIndex];
  const dur = Number(item?.durationSec) || 2.8;
  renderProgressBarAt(dur, dur);

  if (saved.phase === 'zh') {
    const allowedZh = chineseToSpeakAfterGap(item);
    if (allowedZh) {
      // If the user edited the Chinese translation while paused, read the updated text from the start
      const editedWhilePaused = Boolean(saved.rawZh && allowedZh !== saved.rawZh);
      const zhToRead = editedWhilePaused ? allowedZh : saved.zhText;
      const offsetSec = editedWhilePaused ? 0 : (Number(saved.zhAudioOffsetSec) || 0);
      if (zhToRead) {
        startGapChineseThenProceed(zhToRead, attemptId, { offsetSec });
        return 'zh';
      }
    }
    proceedAfterClipGap(attemptId);
    return 'next';
  }
  if (saved.phase === 'gap') {
    const zhText = chineseToSpeakAfterGap(item);
    if (zhText) {
      startGapChineseThenProceed(zhText, attemptId);
      return 'zh';
    }
    proceedAfterClipGap(attemptId);
    return 'next';
  }
  // saved.phase === 'postZh': Chinese already finished, move straight to the next repeat / sentence
  proceedAfterClipGap(attemptId);
  return 'next';
}

export function handleClipEnded() {
  if (!state.isPlaying || state.isInGap) return;
  // Ended while still muted after the speech priming: not heard yet, the timer starts it again
  if (primeQuietStart) {
    lastProgressAdvanceMs = Date.now();
    return;
  }
  const endedAttemptId = playbackAttemptId;
  // The "previous" key replays a sentence that has been heard to its end (see actionPrevSentence)
  heardSentence = { pack: state.currentPack, index: state.currentIndex, atMs: Date.now() };
  stopAllAudioTimers();
  clearPausedGapState();
  state.pausedOffsetSec = 0;
  watchdogRetryCount = 0;

  const item = state.currentPack?.items?.[state.currentIndex];
  const dur = Number(item?.durationSec) || 2.8;
  renderProgressBarAt(dur, dur);

  let gapSec = 0;
  if (state.gapMode === 'auto') gapSec = Math.max(1.0, Math.min(8.0, dur));
  else gapSec = Number(state.gapMode) || 0;

  // After the shadowing gap: read the Chinese translation aloud when that is switched on, then go on
  const speakChineseThenProceed = () => {
    if (!state.isPlaying || endedAttemptId !== playbackAttemptId) return;
    startGapChineseThenProceed(chineseToSpeakAfterGap(item), endedAttemptId);
  };

  if (gapSec > 0.05) {
    state.isInGap = true;
    activeGapSubPhase = 'gap';
    // Play pure silent keep-alive ONLY during inter-sentence gap while masterAudio is idle
    startGapKeepAlive();
    playerCallbacks.onUpdatePlayPauseUI(`跟讀留白 (${gapSec.toFixed(0)}秒)...`);
    gapTimerId = setTimeout(speakChineseThenProceed, gapSec * 1000);
  } else {
    speakChineseThenProceed();
  }
}

export function setupWatchdogTimer() {
  if (!systemHooksBound) {
    systemHooksBound = true;
    registerMediaSessionHandlers();

    const audio = document.getElementById('masterAudio');
    if (audio) {
      audio.addEventListener('error', () => {
        if (state.isPlaying && !state.isInGap && !activeWebAudioSource) {
          recoverStalledPlayback(playbackAttemptId, 'masterAudio error event');
        }
      });

      // Respect external pause (iOS Control Center, Lock Screen, AirPods removal, phone call)
      audio.addEventListener('pause', () => {
        if (!state.isPlaying || state.isInGap || activeWebAudioSource) return;
        // Stale queued pause event: masterAudio is already playing again (e.g. a repeat started
        // before WebKit delivered the previous clip-end pause event)
        if (!audio.paused) return;
        if (Date.now() < ignoreMasterPauseUntil) return;
        if (audio.ended) return;
        if (Number.isFinite(audio.duration) && audio.duration > 0 && audio.currentTime >= audio.duration - 0.1) {
          return;
        }
        // Stopped by the silent priming voice on the first play, not by the user: resumed in place
        if (absorbSystemPauseFromSpeechPrime('音軌暫停')) return;
        logExternalPause('主音軌被系統暫停（沒有收到媒體鍵：可能是藍牙切換、來電、Siri 或其他 App 搶走音訊）');
        pausePlaybackInPlace('系統面板暫停', { alreadyLogged: true });
      });

      // Respect external resume directly on masterAudio from iOS Control Center
      audio.addEventListener('play', () => {
        if (state.isPlaying) return;
        if (Date.now() < ignoreMasterPlayUntil) return;
        if (!state.currentPack || !state.currentPack.items.length) return;
        if (typeof window.logDiag === 'function') {
          window.logDiag('INFO', `主音軌被系統直接續播（沒有經過媒體鍵）｜畫面 ${document.visibilityState}`);
        }
        if (getActivePausedGapResume()) {
          ignoreMasterPauseUntil = Date.now() + 500;
          try { audio.pause(); } catch (e) {}
          resumePlaybackInPlace();
          return;
        }

        clearPausedGapState();
        state.isPlaying = true;
        state.isInGap = false;
        syncScreenWakeLock();
        state.pausedOffsetSec = 0;
        watchdogRetryCount = 0;
        lastObservedAudioTime = Number(audio.currentTime) || 0;
        lastProgressAdvanceMs = Date.now();
        updateMediaSessionMetadata();
        setMediaSessionPlaybackState('playing');
        playerCallbacks.onUpdatePlayPauseUI();
        startProgressLoop();
      });
    }

    const ka = document.getElementById('keepAliveAudio');
    if (ka) {
      // Respect external pause tapped in iOS Control Center during inter-sentence gap
      ka.addEventListener('pause', () => {
        if (!state.isPlaying || !state.isInGap) return;
        if (!ka.paused) return;
        if (Date.now() < ignoreKeepAlivePauseUntil) return;
        // Paused by the built-in voice starting, not by the user: the reading goes on
        if (gapSpeech) return;
        logExternalPause('留白期間靜音音軌被系統暫停（控制中心、藍牙切換、來電或其他 App 搶走音訊）');
        pausePlaybackInPlace('系統面板暫停', { alreadyLogged: true });
      });

      // If user taps Play in Control Center while paused after a gap, resume from where it paused
      ka.addEventListener('play', () => {
        if (state.isPlaying) return;
        if (Date.now() < ignoreKeepAlivePlayUntil) return;
        // The one-time audio unlock plays this track by itself (unlockiOSAudioAndSpeechSynchronously,
        // which also pauses it again): that is not the user asking for playback
        if (Date.now() < Number(ka.dataset?.unlockPlayUntil || 0)) return;
        ignoreKeepAlivePauseUntil = Date.now() + 350;
        try { ka.pause(); } catch (e) {}
        if (state.currentPack && state.currentPack.items.length) {
          resumePlaybackInPlace();
        }
      });
    }

    const zhAudio = document.getElementById('zhTtsAudio');
    if (zhAudio) {
      // Respect external resume directly on zhTtsAudio from iOS Control Center while paused mid-Chinese
      zhAudio.addEventListener('play', () => {
        if (state.isPlaying) return;
        // Ignore when our app itself started zhTtsAudio (e.g. AI explanation or settings voice test)
        if (getActiveZhAudioOwner()) return;
        if (!state.currentPack || !state.currentPack.items.length) return;
        if (typeof window.logDiag === 'function') {
          window.logDiag('INFO', `中文音軌被系統直接續播（沒有經過媒體鍵）｜畫面 ${document.visibilityState}`);
        }
        try { zhAudio.pause(); } catch (e) {}
        resumePlaybackInPlace();
      });
    }

    document.addEventListener('visibilitychange', () => {
      if (state.isPlaying && typeof window.logDiag === 'function') {
        window.logDiag('INFO', `畫面切到 ${document.visibilityState}（播放中）`);
      }
      // The browser released the wake lock when the page was hidden; take it again now that it is back
      if (document.visibilityState === 'visible') acquireScreenWakeLock();
      else leaveGapSpeechForBackground();
      if (document.visibilityState === 'visible' && state.isPlaying && !state.isInGap) {
        const cur = getLivePlaybackTimeSec();
        if (Math.abs(cur - lastObservedAudioTime) > 0.02) {
          lastObservedAudioTime = cur;
          lastProgressAdvanceMs = Date.now();
        }
        startProgressLoop();
      }
    });
  }

  if (watchdogIntervalId) clearInterval(watchdogIntervalId);
  watchdogIntervalId = setInterval(() => {
    if (!state.isPlaying || state.isInGap || recoveryInProgress) return;
    const item = state.currentPack?.items?.[state.currentIndex];
    if (!item) return;

    const audio = document.getElementById('masterAudio');
    const totalDur = Number(item.durationSec) || 2.8;

    // 1. Catch missed 'ended' event on HTMLAudioElement
    if (!activeWebAudioSource && audio && audio.ended) {
      handleClipEnded();
      return;
    }

    // 2. Read live audio clock directly (works even when screen is off & rAF is paused)
    const liveCur = getLivePlaybackTimeSec();
    if (Math.abs(liveCur - lastObservedAudioTime) > 0.02) {
      lastObservedAudioTime = liveCur;
      lastProgressAdvanceMs = Date.now();
      hasEverAdvancedPlayback = true;
      watchdogRetryCount = 0;
      renderProgressBarAt(liveCur, totalDur);
      return;
    }

    const stalledMs = Date.now() - lastProgressAdvanceMs;

    // 3. Catch near-end freeze where iOS stops 0.1s before end without firing 'ended'
    if (liveCur > 0.2 && liveCur >= totalDur - 0.15 && stalledMs > 900) {
      handleClipEnded();
      return;
    }

    // 4. Trigger progressive recovery when genuinely stalled (including stalled WebAudio).
    // Give the very first cold start (AVAudioSession + Bluetooth A2DP wake-up) a wider grace
    // window so the watchdog does not falsely pause and reload the first clip mid-startup.
    const stallThresholdMs = activeWebAudioSource
      ? 1500
      : (!hasEverAdvancedPlayback && liveCur <= 0.02
        ? 2500
        : (watchdogRetryCount === 1 ? 1800 : 1200));
    if (stalledMs > stallThresholdMs) {
      recoverStalledPlayback(playbackAttemptId, `stalled ${stalledMs}ms at ${liveCur.toFixed(1)}s`);
    }
  }, 400);
}

// ==========================================
// PLAYER ACTIONS (BLIND OPERATION CONTROLS)
// ==========================================
// ---- "Previous": this sentence again first, the sentence before on a second press ----
// The car's / Control Center's "previous track" key and the on-screen button both arrive here, and
// "this sentence once more" is what shadowing needs most. So the key goes back to the start of the
// current sentence when that sentence is under way:
//   - it is in the gap after the clip, or paused in that gap after it was heard to its end, or
//   - it is a later repeat of the sentence (2nd, 3rd ... time), however far that repeat has got:
//     the listener is inside this sentence's repeats, and going back to its start also resets the
//     count (1/3 again), so it is not the same as letting the repeat run on, or
//   - the first time of the sentence has been playing for more than PREV_RESTART_AFTER_SEC (measured
//     in real time, so the slow speeds do not stretch it).
// Only within the first PREV_RESTART_AFTER_SEC of the sentence's first time does it go to the sentence
// before: playback has just moved on to it and the listener wants the one that just ended. Pressed
// again within PREV_AGAIN_WINDOW_MS of a jump or a restart it goes back too, so "press twice" always
// reaches the sentence before and repeated presses walk back sentence by sentence.
const PREV_RESTART_AFTER_SEC = 4.0;
const PREV_AGAIN_WINDOW_MS = 4000;
const LIVE_PREV_AUTO_ADVANCE_WINDOW_MS = 30000;
let lastSentenceJumpMs = 0;
let heardSentence = { pack: null, index: -1 };
let lastAutoAdvance = null; // { pack, fromIndex, toIndex, atMs }
let manualJumpTarget = null; // { pack, index }

// A key action can run later than its key was pressed: the press was first counted for a double /
// triple click, or held back as the first signal of a sequence (see js/app.js). The rules here that
// depend on how long the sentence has been playing ("in its first 4 seconds it is about the sentence
// before") must go by the moment of the press, like the gestures that take a while do. While such an
// action runs, this is how long ago the key was pressed.
const KEY_PRESS_LAG_MAX_MS = 3000;
let keyPressLagMs = 0;

export function runWithKeyPressLag(lagMs, fn) {
  const before = keyPressLagMs;
  keyPressLagMs = Math.max(0, Math.min(KEY_PRESS_LAG_MAX_MS, Number(lagMs) || 0));
  try {
    return fn();
  } finally {
    keyPressLagMs = before;
  }
}

// How long (real time) the sentence had been playing when the key was pressed. Below zero: the press
// came before playback moved on to this sentence.
function playedRealSecAtKeyPress(playedRealSec) {
  return playedRealSec - keyPressLagMs / 1000;
}

export function markManualSentenceJump() {
  lastAutoAdvance = null;
  manualJumpTarget = state.currentPack
    ? { pack: state.currentPack, index: state.currentIndex }
    : null;
}

// Which sentence "Live 問這句" should ask about while main playback is running.
// Follows the same 4-second real-time rule as the "previous" button (prevShouldRestartCurrentSentence):
// within the first PREV_RESTART_AFTER_SEC (4.0s real time) of repeat #1 (and not in the gap), it asks
// about the previous sentence instead of the one that just started — while staying on the current
// sentence if the listener already heard it to its end, just manually jumped onto it (e.g. pressed
// Prev then Live), or is on the first sentence without having just wrapped around from the last.
export function resolveLiveExplainTarget() {
  const pack = state.currentPack;
  const items = pack?.items;
  if (!items || !items.length) return null;
  const curIdx = state.currentIndex;
  const currentItem = items[curIdx];
  if (!currentItem) return null;
  const current = { pack, index: curIdx, item: currentItem, isPrevious: false };

  if (!state.isPlaying || state.isInGap || state.repeatCountCurrent !== 1) return current;
  if (heardSentence.pack === pack && heardSentence.index === curIdx) return current;
  if (manualJumpTarget && manualJumpTarget.pack === pack && manualJumpTarget.index === curIdx) return current;

  const speed = effectiveSpeed();
  const playedSec = playedRealSecAtKeyPress((primeQuietStart ? primeQuietStart.offsetSec : getLivePlaybackTimeSec()) / speed);
  if (playedSec > PREV_RESTART_AFTER_SEC) return current;

  const adv = lastAutoAdvance;
  if (
    adv &&
    adv.pack === pack &&
    adv.toIndex === curIdx &&
    adv.fromIndex !== curIdx &&
    items[adv.fromIndex] &&
    Date.now() - adv.atMs <= LIVE_PREV_AUTO_ADVANCE_WINDOW_MS
  ) {
    return { pack, index: adv.fromIndex, item: items[adv.fromIndex], isPrevious: true };
  }

  const prevIdx = stepSentenceIndex(curIdx, -1);
  if (prevIdx === curIdx || !items[prevIdx] || prevIdx > curIdx) return current;
  return { pack, index: prevIdx, item: items[prevIdx], isPrevious: true };
}

function prevShouldRestartCurrentSentence() {
  if (Date.now() - lastSentenceJumpMs < PREV_AGAIN_WINDOW_MS) return false;
  if (state.isPlaying && state.isInGap) return true;
  if (state.repeatCountCurrent > 1) return true;
  const speed = effectiveSpeed();
  if (state.isPlaying) return playedRealSecAtKeyPress(getLivePlaybackTimeSec() / speed) > PREV_RESTART_AFTER_SEC;
  // Paused within the clip: by how far it had played
  const pausedAtSec = Number(state.pausedOffsetSec) || 0;
  if (pausedAtSec > 0.08) return pausedAtSec / speed > PREV_RESTART_AFTER_SEC;
  // Paused at the start: after the clip was heard to its end (paused in the gap), it is "once more"
  return heardSentence.pack === state.currentPack && heardSentence.index === state.currentIndex;
}

export function actionPrevSentence() {
  if (interceptedByOtherMode('prev')) return;
  if (state.currentPack?.items?.length && prevShouldRestartCurrentSentence()) {
    restartCurrentSentence('馬上再按一次：上一句');
    return;
  }
  unlockiOSAudioAndSpeechSynchronously();
  primeGapSpeech();
  if (!state.currentPack || !state.currentPack.items.length) return;
  lastSentenceJumpMs = Date.now();
  state.currentIndex = stepSentenceIndex(state.currentIndex, -1);
  markManualSentenceJump();
  state.repeatCountCurrent = 1;
  state.pausedOffsetSec = 0;
  document.getElementById('aiExplainDrawer')?.classList.add('hidden');
  savePrefsSync();
  showGiantHud('⏮️', `上一句 (#${formatIdx(state.currentIndex + 1)})`, state.currentPack.items[state.currentIndex].en);
  playCurrentSentenceClip(false, 0);
}

// The key action "回到這句開頭" (still bindable in the key settings; the on-screen button is gone)
export function actionRestartCurrentSentence() {
  if (interceptedByOtherMode('restart')) return;
  restartCurrentSentence('');
}

function restartCurrentSentence(hint) {
  unlockiOSAudioAndSpeechSynchronously();
  primeGapSpeech();
  if (!state.currentPack || !state.currentPack.items.length) return;
  lastSentenceJumpMs = Date.now();
  markManualSentenceJump();
  state.repeatCountCurrent = 1;
  state.pausedOffsetSec = 0;
  const timeCurEl = document.getElementById('timeCurrent');
  const fillEl = document.getElementById('progressBarFill');
  if (timeCurEl) timeCurEl.textContent = '00:00.0';
  if (fillEl) fillEl.style.width = '0%';
  showGiantHud(
    '🔄',
    '回到這句開頭',
    `第 #${formatIdx(state.currentIndex + 1)} 句 (重置為 1/${effectiveRepeatTarget() >= 999 ? '∞' : effectiveRepeatTarget()})${hint ? `｜${hint}` : ''}`,
    'border-emerald-400/90'
  );
  playCurrentSentenceClip(true, 0);
}

export function actionTogglePlayPause(trigger = '') {
  if (interceptedByOtherMode('play')) return;
  unlockiOSAudioAndSpeechSynchronously();
  primeGapSpeech();
  if (!state.currentPack || !state.currentPack.items.length) {
    showGiantHud('ℹ️', '還沒有教材', '請先按「匯入素材」加入教材', 'border-sky-400/90');
    return;
  }
  if (state.isPlaying) {
    pausePlaybackInPlace('已暫停', {
      trigger: (typeof trigger === 'string' && trigger) ? trigger : 'actionTogglePlayPause'
    });
    const pausedGapPhase = getPausedGapPhase();
    const pauseSub = pausedGapPhase === 'zh'
      ? '停於唸中文 (再按繼續唸中文)'
      : (pausedGapPhase === 'gap'
        ? '停於跟讀留白 (再按繼續播)'
        : (pausedGapPhase === 'postZh'
          ? '停於句尾 (再按播下一遍)'
          : `停於 ${formatTimeSec(state.pausedOffsetSec)} (再按繼續播)`));
    showGiantHud('⏸️', '原地暫停', pauseSub, 'border-amber-400/90');
  } else {
    const savedGap = getActivePausedGapResume();
    if (savedGap) {
      const outcome = resumePausedGapPlayback(savedGap);
      if (outcome === 'zh') {
        showGiantHud(
          '▶️',
          '繼續唸中文',
          savedGap.fromMiddle ? '從暫停處接續唸中文，唸完自動往下播' : '唸完這句中文後自動往下播',
          'border-sky-400/90'
        );
      } else {
        const repeatTarget = effectiveRepeatTarget();
        showGiantHud(
          '▶️',
          '繼續播放',
          `接續第 #${formatIdx(state.currentIndex + 1)} 句 (${state.repeatCountCurrent}/${repeatTarget >= 999 ? '∞' : repeatTarget})`,
          'border-sky-400/90'
        );
      }
      return;
    }
    const resumeFrom = state.pausedOffsetSec || 0;
    showGiantHud('▶️', resumeFrom > 0.08 ? '原地繼續播放' : '開始播放', `從 ${formatTimeSec(resumeFrom)} 接續`, 'border-sky-400/90');
    playCurrentSentenceClip(resumeFrom > 0.08, resumeFrom);
  }
}

export function actionNextSentence() {
  if (interceptedByOtherMode('next')) return;
  unlockiOSAudioAndSpeechSynchronously();
  primeGapSpeech();
  if (!state.currentPack || !state.currentPack.items.length) return;
  lastSentenceJumpMs = Date.now();
  state.currentIndex = stepSentenceIndex(state.currentIndex, 1);
  markManualSentenceJump();
  state.repeatCountCurrent = 1;
  state.pausedOffsetSec = 0;
  document.getElementById('aiExplainDrawer')?.classList.add('hidden');
  savePrefsSync();
  showGiantHud('⏭️', `下一句 (#${formatIdx(state.currentIndex + 1)})`, state.currentPack.items[state.currentIndex].en);
  playCurrentSentenceClip(false, 0);
}

// With "逐句自動調整" on, the speed belongs to the sentence's level: the speed key and the swipe on the
// speed button then change the level of the current sentence (and with it the repeats and the Chinese).
export function actionCycleSpeed() {
  if (interceptedByOtherMode('speed')) return;
  unlockiOSAudioAndSpeechSynchronously();
  if (adaptiveLevelsInUse()) {
    // Slower step by step like the speed key, then back to the fastest
    const levels = getSentenceLevels();
    const level = sentenceLevelOf(state.currentPack.items[state.currentIndex]);
    setCurrentSentenceLevel(level > 1 ? level - 1 : levels.length, '調速鍵');
    return;
  }
  applySpeedIndex((state.speedIndex + 1) % SPEED_STEPS.length, '按調速鍵可循環切換');
}

// SPEED_STEPS is in the order the speed key cycles through; the swipe on the speed button walks the
// speeds from slow to fast instead
const SPEEDS_SLOW_TO_FAST = [...SPEED_STEPS].sort((a, b) => a - b);

// The speeds slow to fast and where the current one is: what the swipe on the speed button shows
export function getMainSpeedLadder() {
  if (adaptiveLevelsInUse()) {
    const levels = getSentenceLevels();
    return {
      speeds: levels.map((cfg) => cfg.speed),
      current: sentenceLevelOf(state.currentPack.items[state.currentIndex]) - 1,
      levelMode: true
    };
  }
  const pos = SPEEDS_SLOW_TO_FAST.indexOf(SPEED_STEPS[state.speedIndex] || 1.0);
  return { speeds: SPEEDS_SLOW_TO_FAST, current: pos < 0 ? SPEEDS_SLOW_TO_FAST.indexOf(1.0) : pos, levelMode: false };
}

// `steps` steps faster (> 0) or slower (< 0), applied at once. Stops at the fastest and the slowest
// speed instead of wrapping round, so a swipe never jumps from 1.3x to 0.3x.
export function actionShiftSpeed(steps) {
  steps = Math.round(Number(steps) || 0);
  if (!steps) return;
  if (interceptedByOtherMode('speedShift', steps)) return;
  unlockiOSAudioAndSpeechSynchronously();
  if (adaptiveLevelsInUse()) {
    shiftCurrentSentenceLevel(steps, '調速鍵');
    return;
  }
  const { speeds, current } = getMainSpeedLadder();
  const target = Math.max(0, Math.min(speeds.length - 1, current + steps));
  if (target === current) {
    showGiantHud('⚡', `語速 ${speeds[current].toFixed(2)}x`, steps > 0 ? '已經是最快' : '已經是最慢', 'border-amber-400/90');
    return;
  }
  applySpeedIndex(SPEED_STEPS.indexOf(speeds[target]), '在調速鍵上：上滑加速、下滑減速');
}

// The speed in force has just changed from prevSpeed (another speed chosen, or the sentence moved to
// another level): the clip that is playing takes the new speed from where it is
function applySpeedChangeToLiveAudio(prevSpeed) {
  applySpeedToMasterAudio(document.getElementById('masterAudio'));
  if (activeWebAudioSource && activeWebAudioCtx) {
    const item = state.currentPack?.items?.[state.currentIndex];
    const curOffset = Math.max(0, webAudioStartOffset + (activeWebAudioCtx.currentTime - webAudioStartTimestamp) * (webAudioSpeed || prevSpeed));
    if (item && state.isPlaying && !state.isInGap) {
      startWebAudioMainPlaybackFallback(item, curOffset, playbackAttemptId);
    }
  }
  updateMediaSessionMetadata();
}

function applySpeedIndex(newIndex, hudHint) {
  const prevSpeed = effectiveSpeed();
  state.speedIndex = newIndex;
  const speed = SPEED_STEPS[state.speedIndex];
  applySpeedChangeToLiveAudio(prevSpeed);
  savePrefsSync();
  playerCallbacks.onRenderMainStage();
  showGiantHud('⚡', `語速 ${speed.toFixed(2)}x`, hudHint, 'border-amber-400/90');
}

// ==========================================
// SENTENCE LEVELS: "逐句自動調整" AND THE LISTENER'S FEEDBACK
// ==========================================
// See SENTENCE_LEVELS in state-storage.js. The feedback ("這句輕鬆" / "這句吃力": a swipe right / left
// on the sentence card, a key, or the speed button) moves the current sentence one level and takes
// effect at once. "這句輕鬆" while it plays starts the sentence over: the count goes back to 1 and the
// sentence is played from its start as many times as the new level asks. Otherwise the clip that is
// playing changes speed, and the repeats still to come follow the new level. The level is kept with
// the sentence in the pack.
function adaptiveLevelsInUse() {
  return Boolean(state.adaptiveLevels && state.currentPack?.items?.[state.currentIndex]);
}

// The pack is written a moment after the last change: two quick steps make one write, and the pack's
// audio is not copied to storage while the listener is still swiping
const LEVEL_SAVE_DELAY_MS = 1200;
let levelSaveTimerId = null;
const levelSavePacks = new Set();

async function flushSentenceLevelSaves() {
  if (levelSaveTimerId) {
    clearTimeout(levelSaveTimerId);
    levelSaveTimerId = null;
  }
  const packs = [...levelSavePacks];
  levelSavePacks.clear();
  for (const pack of packs) {
    if (!state.packs.includes(pack)) continue;
    const saved = await savePackToDB(pack);
    if (!saved) {
      playCueTone('denied');
      showGiantHud('⚠️', '句子等級沒有存進裝置', '重新整理後會遺失（詳見診斷紀錄）', 'border-rose-400/90');
    }
  }
}

function scheduleSentenceLevelSave(pack) {
  levelSavePacks.add(pack);
  if (levelSaveTimerId) clearTimeout(levelSaveTimerId);
  levelSaveTimerId = setTimeout(flushSentenceLevelSaves, LEVEL_SAVE_DELAY_MS);
}

// Leaving the app within the delay: write now, while the page still runs
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && levelSavePacks.size) flushSentenceLevelSaves();
  });
}

// Which sentence a feedback given right now is about: { pack, item }, or null without a sentence.
// Normally the current one. But a sentence cannot be judged in the first moments of its first time:
// a feedback given within LEVEL_FEEDBACK_PREV_WITHIN_SEC of that start (real time, like the "previous"
// key) is about the sentence that was just heard to its end, the listener's hand having arrived a
// little after playback moved on. Gestures that take a while (hold, then swipe) ask at the moment the
// finger goes down and pass the answer on, so the time the gesture takes does not count.
const LEVEL_FEEDBACK_PREV_WITHIN_SEC = 4.0;
// "Just heard": the gap and the Chinese reading after that sentence fit well inside this
const LEVEL_FEEDBACK_PREV_HEARD_WITHIN_MS = 30000;

export function resolveLevelFeedbackTarget() {
  const pack = state.currentPack;
  const currentItem = pack?.items?.[state.currentIndex];
  if (!currentItem) return null;
  const current = { pack, item: currentItem };
  if (state.repeatCountCurrent !== 1 || state.isInGap || getPausedGapPhase()) return current;
  const heardItem = heardSentence.pack === pack ? pack.items[heardSentence.index] : null;
  if (!heardItem || heardItem === currentItem) return current;
  if (Date.now() - (heardSentence.atMs || 0) > LEVEL_FEEDBACK_PREV_HEARD_WITHIN_MS) return current;
  const speed = effectiveSpeed();
  // Paused: the position did not move while the key press waited
  const playedSec = state.isPlaying
    ? playedRealSecAtKeyPress(getLivePlaybackTimeSec() / speed)
    : (Number(state.pausedOffsetSec) || 0) / speed;
  return playedSec <= LEVEL_FEEDBACK_PREV_WITHIN_SEC ? { pack, item: heardItem } : current;
}

// Where the target of a feedback is now: its index in the current pack, or -1 when it is gone
// (another pack was opened, the sentence was deleted or merged)
function levelFeedbackTargetIndex(target) {
  if (!target || target.pack !== state.currentPack) return -1;
  return target.pack.items.indexOf(target.item);
}

// Sets the level of sentence `index` of the current pack. `source` says how it was asked for, for the
// hint line of the HUD. A sentence other than the current one (the one just heard, see
// resolveLevelFeedbackTarget) only gets its level changed: what is playing stays as it is.
function setSentenceLevelAt(index, newLevel, source = '') {
  const pack = state.currentPack;
  const item = pack?.items?.[index];
  if (!item) return;
  const levels = getSentenceLevels();
  const isCurrent = index === state.currentIndex;
  const who = isCurrent ? '這句' : `上一句 (#${formatIdx(index + 1)}) `;
  const oldLevel = sentenceLevelOf(item);
  const top = levels.length;
  const level = Math.max(1, Math.min(top, Math.round(Number(newLevel)) || oldLevel));
  if (level === oldLevel) {
    playCueTone('denied');
    showGiantHud(
      '🎚️',
      `${isCurrent ? '' : who}${level === top ? `已經是最輕鬆的第 ${top} 級` : '已經是最慢的第 1 級'}`,
      describeSentenceLevel(level),
      'border-slate-500/90'
    );
    return;
  }
  const prevSpeed = effectiveSpeed();
  item.level = level;
  const up = level > oldLevel;
  if (isCurrent && up && state.isPlaying) {
    // "這句輕鬆" while it plays: the count starts over and the sentence is played from its start as
    // many times as the new level asks (a level of 3 repeats: 1/3, 2/3, 3/3, then the next sentence)
    state.repeatCountCurrent = 1;
    state.pausedOffsetSec = 0;
    playCurrentSentenceClip(true, 0);
  } else if (isCurrent) {
    // 4/5 at a level of 5 repeats is the last time at a level of 3: shown as 3/3, then the next sentence
    if (state.repeatTarget < 999) {
      state.repeatCountCurrent = Math.min(state.repeatCountCurrent, levels[level - 1].repeat);
      if (pausedGapResume && pausedGapResume.pack === pack && pausedGapResume.index === index) {
        pausedGapResume.repeatCount = state.repeatCountCurrent;
      }
    }
    applySpeedChangeToLiveAudio(prevSpeed);
  }
  playerCallbacks.onRenderMainStage();
  playCueTone(up ? 'levelUp' : 'levelDown');
  showGiantHud(
    up ? '👍' : '🐢',
    `${who}${up ? '輕鬆' : '吃力'} → 第 ${level} 級`,
    `${describeSentenceLevel(level)}${source ? `｜${source}` : ''}`,
    up ? 'border-emerald-400/90' : 'border-amber-400/90'
  );
  scheduleSentenceLevelSave(pack);
}

function setCurrentSentenceLevel(newLevel, source = '') {
  setSentenceLevelAt(state.currentIndex, newLevel, source);
}

function shiftCurrentSentenceLevel(steps, source = '') {
  const item = state.currentPack?.items?.[state.currentIndex];
  if (!item) return;
  setCurrentSentenceLevel(sentenceLevelOf(item) + steps, source);
}

// Why a feedback cannot be taken right now: '' (it can), 'none' (no sentence, or the word-by-word
// practice is running: it has its own speeds), 'off' ("逐句自動調整" is switched off)
export function levelFeedbackBlockedBy() {
  if (actionInterceptor || !state.currentPack || !state.currentPack.items.length) return 'none';
  return state.adaptiveLevels ? '' : 'off';
}

function showLevelFeedbackOffHint() {
  playCueTone('denied');
  showGiantHud('🎚️', '逐句自動調整還沒打開', '在設定列打開後，才能回饋這句輕鬆 / 吃力', 'border-slate-500/90');
}

// The feedback itself: steps > 0 "這句輕鬆", steps < 0 "這句吃力". `target` is the sentence it is about
// when the caller asked resolveLevelFeedbackTarget() earlier (at the start of its gesture); without
// it, the question is asked now.
export function actionShiftSentenceLevel(steps, target = null) {
  steps = Math.round(Number(steps) || 0);
  if (!steps) return;
  const blockedBy = levelFeedbackBlockedBy();
  if (blockedBy === 'none') return;
  unlockiOSAudioAndSpeechSynchronously();
  if (blockedBy === 'off') {
    showLevelFeedbackOffHint();
    return;
  }
  if (adaptiveLevelsNeedZhSpeech()) primeGapSpeech();
  let index = levelFeedbackTargetIndex(target);
  if (index < 0) index = levelFeedbackTargetIndex(resolveLevelFeedbackTarget());
  if (index < 0) return;
  setSentenceLevelAt(index, sentenceLevelOf(state.currentPack.items[index]) + steps);
}

export function actionSentenceEasier() {
  actionShiftSentenceLevel(1);
}

export function actionSentenceHarder() {
  actionShiftSentenceLevel(-1);
}

// Switches "逐句自動調整" on or off. The clip that is playing takes the speed that now applies.
export function actionToggleAdaptiveLevels() {
  unlockiOSAudioAndSpeechSynchronously();
  const prevSpeed = effectiveSpeed();
  state.adaptiveLevels = !state.adaptiveLevels;
  if (adaptiveLevelsNeedZhSpeech()) primeGapSpeech();
  if (state.repeatTarget < 999) {
    state.repeatCountCurrent = Math.min(state.repeatCountCurrent, effectiveRepeatTarget());
    if (pausedGapResume && pausedGapResume.pack === state.currentPack && pausedGapResume.index === state.currentIndex) {
      pausedGapResume.repeatCount = state.repeatCountCurrent;
    }
  }
  applySpeedChangeToLiveAudio(prevSpeed);
  savePrefsSync();
  playerCallbacks.onRenderMainStage();
  playCueTone(state.adaptiveLevels ? 'modeOn' : 'modeOff');
  const item = state.currentPack?.items?.[state.currentIndex];
  if (state.adaptiveLevels) {
    showGiantHud(
      '🎚️',
      '逐句自動調整：開',
      item ? `這句第 ${sentenceLevelOf(item)} 級｜右滑＝輕鬆、左滑＝吃力（句子卡片上，或任何地方快點兩下、長按後）` : '右滑＝輕鬆、左滑＝吃力（句子卡片上，或任何地方快點兩下、長按後）',
      'border-emerald-400/90'
    );
  } else {
    showGiantHud('🎚️', '逐句自動調整：關', '恢復用畫面上選的語速、次數和唸中文', 'border-sky-400/90');
  }
}

// Synchronizes live audio, repeat counter, speech priming, and UI after the level table changed
// (either edited in the Level Settings modal or restored from a library backup).
export function refreshPlaybackForSentenceLevels(prevSpeed = effectiveSpeed()) {
  if (adaptiveLevelsNeedZhSpeech()) primeGapSpeech();
  if (state.repeatTarget < 999) {
    state.repeatCountCurrent = Math.min(state.repeatCountCurrent, effectiveRepeatTarget());
    if (pausedGapResume && pausedGapResume.pack === state.currentPack && pausedGapResume.index === state.currentIndex) {
      pausedGapResume.repeatCount = state.repeatCountCurrent;
    }
  }
  applySpeedChangeToLiveAudio(prevSpeed);
  playerCallbacks.onRenderMainStage();
}

export function applySentenceLevelsConfig(rawLevels, rawDefaultLevel, { notify = true } = {}) {
  unlockiOSAudioAndSpeechSynchronously();
  const prevSpeed = effectiveSpeed();
  const cfg = setSentenceLevelsConfig(rawLevels, rawDefaultLevel);
  refreshPlaybackForSentenceLevels(prevSpeed);
  if (notify) {
    showGiantHud(
      '🎚️',
      `等級設定已套用（共 ${cfg.levels.length} 級）`,
      `新句子預設第 ${cfg.defaultLevel} 級｜${describeSentenceLevel(cfg.defaultLevel)}`,
      'border-emerald-400/90',
      2200
    );
  }
  return cfg;
}

export function actionToggleInfiniteLoop() {
  if (state.repeatTarget >= 999) {
    state.repeatTarget = state.previousFiniteRepeatTarget || 2;
    showGiantHud('🔁', `恢復每句重複 ${effectiveRepeatTarget()} 次`, '已關閉無限單句循環', 'border-emerald-400/90');
  } else {
    // With "逐句自動調整" on, the count to go back to is the one of the sentence's level
    const backTo = effectiveRepeatTarget();
    state.previousFiniteRepeatTarget = state.repeatTarget;
    state.repeatTarget = 999;
    showGiantHud('♾️', '開啟無限單句循環', `再按一次可回到 ${backTo} 次`, 'border-amber-400/90');
  }
  savePrefsSync();
  playerCallbacks.onRenderMainStage();
}

export function actionResetToFirstSentence() {
  unlockiOSAudioAndSpeechSynchronously();
  if (!state.currentPack || !state.currentPack.items.length) return;
  clearPausedGapState();
  state.currentIndex = firstSentenceIndex();
  markManualSentenceJump();
  state.repeatCountCurrent = 1;
  state.pausedOffsetSec = 0;
  savePrefsSync();
  playerCallbacks.onRenderMainStage();
  showGiantHud(
    '⏮️',
    isReviewActive()
      ? `已回到第一個練好的句子 (#${formatIdx(state.currentIndex + 1)})`
      : (isHardOnlyActive() ? `已回到第一個難句 (#${formatIdx(state.currentIndex + 1)})` : '已回到第 #01 句'),
    state.currentPack.items[state.currentIndex].en,
    'border-sky-400/90'
  );
  if (state.isPlaying) playCurrentSentenceClip(false, 0);
}

// ==========================================
// HARD SENTENCES: MARK & "HARD ONLY" PRACTICE MODE
// ==========================================
// Marks or unmarks one sentence of the current pack. Playback is not interrupted.
export async function toggleHardMarkAt(index, showHud = true) {
  const pack = state.currentPack;
  const item = pack?.items?.[index];
  if (!item) return;
  const countBefore = countHardSentences(pack);
  item.hard = !item.hard;
  const count = countHardSentences(pack);
  // The mode has no effect on a pack without marks; switching it off here keeps the first mark in such a
  // pack from silently turning it on, and makes "last mark removed" end the mode
  let modeEnded = false;
  if (state.hardOnly && (countBefore === 0 || count === 0)) {
    modeEnded = countBefore > 0;
    state.hardOnly = false;
    savePrefsSync();
  }
  playerCallbacks.onRenderMainStage();
  if (showHud) {
    // Heard without looking: rising = marked, falling = unmarked, three falling = the mode ended too
    playCueTone(modeEnded ? 'modeOff' : item.hard ? 'hardOn' : 'hardOff');
    showGiantHud(
      item.hard ? '⭐' : '☆',
      item.hard ? `已標為難句 (#${formatIdx(index + 1)})` : `已取消難句標記 (#${formatIdx(index + 1)})`,
      modeEnded ? '已經沒有難句，恢復播放全部句子' : `這份教材共 ${count} 句難句`,
      item.hard ? 'border-amber-400/90' : 'border-slate-500/90'
    );
  }
  if (state.packs.includes(pack)) {
    const saved = await savePackToDB(pack);
    if (!saved) {
      playCueTone('denied');
      showGiantHud('⚠️', '難句標記沒有存進裝置', '重新整理後會遺失（詳見診斷紀錄）', 'border-rose-400/90');
    }
  }
}

export function actionToggleHardMark() {
  return toggleHardMarkAt(state.currentIndex, true);
}

export function actionToggleHardOnly() {
  unlockiOSAudioAndSpeechSynchronously();
  const pack = state.currentPack;
  if (!pack || !pack.items.length) return;
  const count = countHardSentences(pack);
  if (isHardOnlyActive()) {
    state.hardOnly = false;
    playCueTone('modeOff');
    showGiantHud('📚', '已關閉只練難句', '恢復播放全部句子', 'border-sky-400/90');
  } else if (count === 0) {
    state.hardOnly = false;
    playCueTone('denied');
    showGiantHud('☆', '這份教材還沒有難句', '先在不熟的句子按「難句」標記', 'border-slate-500/90');
  } else {
    state.hardOnly = true;
    state.reviewOnly = false; // one mode at a time
    playCueTone('modeOn');
    showGiantHud('🎯', '只練難句', `共 ${count} 句，其他句子會跳過`, 'border-amber-400/90');
    // Start from a marked sentence: the next one when the current sentence is not marked
    if (!pack.items[state.currentIndex]?.hard) {
      state.currentIndex = stepSentenceIndex(state.currentIndex, 1);
      markManualSentenceJump();
      state.repeatCountCurrent = 1;
      state.pausedOffsetSec = 0;
      document.getElementById('aiExplainDrawer')?.classList.add('hidden');
      savePrefsSync();
      if (state.isPlaying) {
        playCurrentSentenceClip(false, 0);
        return;
      }
    }
  }
  savePrefsSync();
  playerCallbacks.onRenderMainStage();
}

// ==========================================
// MASTERED SENTENCES: MARK & REVIEW MODE ("總複習")
// ==========================================
// A sentence is marked as mastered when its speaking practice is finished ("練好了" in the word-by-word
// practice, or the ✅ in the sentence list). The review mode plays only those, in order, round and round.
export async function setMasteredMarkAt(index, mastered, showHud = true) {
  const pack = state.currentPack;
  const item = pack?.items?.[index];
  if (!item) return;
  const countBefore = countMasteredSentences(pack);
  item.mastered = Boolean(mastered);
  const count = countMasteredSentences(pack);
  // Same rule as the hard-only mode: no effect on a pack without marks, so the first mark in such a
  // pack must not silently turn the mode on, and removing the last mark ends it
  let modeEnded = false;
  if (state.reviewOnly && (countBefore === 0 || count === 0)) {
    modeEnded = countBefore > 0;
    state.reviewOnly = false;
    savePrefsSync();
  }
  playerCallbacks.onRenderMainStage();
  if (showHud) {
    playCueTone(modeEnded ? 'modeOff' : item.mastered ? 'masteredOn' : 'masteredOff');
    showGiantHud(
      item.mastered ? '✅' : '◻️',
      item.mastered ? `已標為練好 (#${formatIdx(index + 1)})` : `已取消練好標記 (#${formatIdx(index + 1)})`,
      modeEnded ? '已經沒有練好的句子，恢復播放全部句子' : `這份教材共 ${count} 句可以總複習`,
      item.mastered ? 'border-emerald-400/90' : 'border-slate-500/90'
    );
  }
  if (state.packs.includes(pack)) {
    const saved = await savePackToDB(pack);
    if (!saved) {
      playCueTone('denied');
      showGiantHud('⚠️', '練好標記沒有存進裝置', '重新整理後會遺失（詳見診斷紀錄）', 'border-rose-400/90');
    }
  }
}

// ==========================================
// "待辦" SENTENCES: SET ASIDE WHILE LISTENING, LOOKED INTO LATER
// ==========================================
// See todoFieldsOf() in state-storage.js. A mark only: playback is not interrupted and nothing about
// how the sentence is played changes. `pack` need not be the open pack (the list runs across packs).
// Resolves to false when the sentence is gone or the change could not be stored.
export async function setTodoMarkFor(pack, item, todo, { showHud = true, clearNote = false } = {}) {
  const index = pack?.items ? pack.items.indexOf(item) : -1;
  if (index < 0) return false;
  item.todo = Boolean(todo);
  if (item.todo) {
    if (!item.todoAt) item.todoAt = Date.now();
  } else {
    item.todoAt = 0;
    // The note stays with a mark taken off by a key press (easily pressed by mistake): marking the
    // sentence again brings it back. "完成" in the list is the one that drops it.
    if (clearNote) item.todoNote = '';
  }
  playerCallbacks.onRenderMainStage();
  if (showHud) {
    const isCurrent = pack === state.currentPack && index === state.currentIndex;
    const who = isCurrent ? '' : (pack === state.currentPack ? '上一句' : '');
    // Heard without looking: an octave up = marked, an octave down = unmarked
    playCueTone(item.todo ? 'todoOn' : 'todoOff');
    showGiantHud(
      '📌',
      item.todo ? `${who}已加入待辦 (#${formatIdx(index + 1)})` : `${who}已取消待辦 (#${formatIdx(index + 1)})`,
      `全部教材共 ${countAllTodoSentences()} 句待辦`,
      item.todo ? 'border-fuchsia-400/90' : 'border-slate-500/90'
    );
  }
  if (state.packs.includes(pack)) {
    const saved = await savePackToDB(pack);
    if (!saved) {
      playCueTone('denied');
      showGiantHud('⚠️', '待辦標記沒有存進裝置', '重新整理後會遺失（詳見診斷紀錄）', 'border-rose-400/90');
      return false;
    }
  }
  return true;
}

// The key for the mark (remote, keyboard). Which sentence it is about follows the level feedback
// (resolveLevelFeedbackTarget): in the first seconds of a new sentence it is the one just heard to its
// end, the hand having arrived a little late. Pressed again shortly after, it is about the same
// sentence again wherever playback has moved on to, so a mark set by mistake is taken off by one more
// press.
const TODO_SAME_SENTENCE_WITHIN_MS = 8000;
let lastTodoToggle = null; // { pack, item, atMs }

export function actionToggleTodoMark() {
  const last = lastTodoToggle;
  const again = last && Date.now() - last.atMs <= TODO_SAME_SENTENCE_WITHIN_MS
    && last.pack === state.currentPack && last.pack.items.includes(last.item);
  const target = again ? last : resolveLevelFeedbackTarget();
  if (!target) return false;
  unlockiOSAudioAndSpeechSynchronously();
  lastTodoToggle = { pack: target.pack, item: target.item, atMs: Date.now() };
  return setTodoMarkFor(target.pack, target.item, !target.item.todo);
}

// ==========================================
// DELETE ONE SENTENCE OF AN IMPORTED PACK
// ==========================================
// Removes the sentence (its audio lives inside the item, so it goes too) and keeps the position on the
// same sentence it was on: positions after the removed one move up by one. The last sentence of a pack
// cannot be removed this way (a pack without sentences is dropped at startup): delete the pack instead.
// Resolves to { ok, reason?, saved? }.
export async function deleteSentenceAt(index) {
  const pack = state.currentPack;
  const items = pack?.items;
  if (!items || !items[index]) return { ok: false, reason: 'missing' };
  if (items.length <= 1) return { ok: false, reason: 'last' };

  const wasCurrent = index === state.currentIndex;
  if (state.isPlaying) pausePlaybackInPlace('刪除句子', { trigger: `刪除句子 #${index + 1}` });
  const hardBefore = countHardSentences(pack);
  const masteredBefore = countMasteredSentences(pack);
  items.splice(index, 1);

  if (index < state.currentIndex) {
    state.currentIndex -= 1;
    if (pausedGapResume && pausedGapResume.pack === pack && pausedGapResume.index > index) {
      pausedGapResume.index -= 1;
    }
  }
  if (state.currentIndex >= items.length) state.currentIndex = items.length - 1;
  if (wasCurrent) {
    clearPausedGapState();
    state.repeatCountCurrent = 1;
    state.pausedOffsetSec = 0;
    document.getElementById('aiExplainDrawer')?.classList.add('hidden');
  }
  state.packProgressMap[pack.id] = state.currentIndex;
  // Positions shifted: the "already heard" memory of the previous-sentence button no longer applies
  heardSentence = { pack: null, index: -1 };
  lastAutoAdvance = null;
  manualJumpTarget = null;
  // A mode whose last marked sentence was removed has nothing left to play
  if (state.hardOnly && hardBefore > 0 && countHardSentences(pack) === 0) state.hardOnly = false;
  if (state.reviewOnly && masteredBefore > 0 && countMasteredSentences(pack) === 0) state.reviewOnly = false;
  savePrefsSync();
  playerCallbacks.onRenderMainStage();

  const saved = state.packs.includes(pack) ? await savePackToDB(pack) : true;
  return { ok: true, saved };
}

// ==========================================
// MERGE ONE SENTENCE WITH THE NEXT (a sentence that the import cut in two)
// ==========================================
// The two clips become one clip, the two texts one text. What was worked out for a half no longer
// fits the whole: the AI explanation is dropped (asked again on demand), the word times are kept only
// when both halves had them. The merged sentence is hard when either half was, and mastered only
// when both were. Resolves to { ok, reason?, saved?, index? }.
export async function mergeSentenceWithNext(index) {
  const pack = state.currentPack;
  const first = pack?.items?.[index];
  const second = pack?.items?.[index + 1];
  if (!first || !second) return { ok: false, reason: 'missing' };
  if (!first.audioDataUri || !second.audioDataUri) return { ok: false, reason: 'no-audio' };
  if (state.isPlaying) pausePlaybackInPlace('合併句子', { trigger: `合併句子 #${index + 1}+#${index + 2}` });

  let joined;
  try {
    joined = await joinSentenceClips(first.audioDataUri, second.audioDataUri);
  } catch (e) {
    return { ok: false, reason: 'audio', error: e };
  }
  // Decoding took a moment: the pack may have changed meanwhile
  const at = state.currentPack === pack ? pack.items.indexOf(first) : -1;
  if (at < 0 || pack.items[at + 1] !== second) return { ok: false, reason: 'changed' };

  const joinText = (a, b, sep) => [a, b].map((t) => String(t || '').trim()).filter(Boolean).join(sep);
  const timesA = sanitizeWordTimes(first.wordTimes);
  const timesB = sanitizeWordTimes(second.wordTimes);
  const hardBefore = countHardSentences(pack);
  const masteredBefore = countMasteredSentences(pack);

  const mergedZh = joinText(first.zh, second.zh, '');
  const merged = {
    ...first,
    // The second half's own line number ("8. ") would end up in the middle of the sentence
    en: joinText(first.en, stripLineNumber(second.en), ' '),
    zh: mergedZh,
    // Keep manual protection if either half was manually edited; otherwise only keep matching sources
    zhSource: mergedZh
      ? (first.zhSource === MANUAL_ZH_SOURCE || second.zhSource === MANUAL_ZH_SOURCE
        ? MANUAL_ZH_SOURCE
        : (first.zhSource === second.zhSource ? (first.zhSource || '') : ''))
      : '',
    aiNotes: '',
    aiGrammarNote: '',
    wordNotes: { ...(second.wordNotes || {}), ...(first.wordNotes || {}) },
    hard: Boolean(first.hard || second.hard),
    mastered: Boolean(first.mastered && second.mastered),
    // Set aside when either half was; both notes are kept
    todo: Boolean(first.todo || second.todo),
    todoNote: joinText(first.todoNote || '', second.todoNote || '', '\n'),
    todoAt: Number(first.todoAt) || Number(second.todoAt) || 0,
    // The harder of the two levels; unrated when neither half was rated
    level: (storedSentenceLevel(first.level) || storedSentenceLevel(second.level))
      ? Math.min(sentenceLevelOf(first), sentenceLevelOf(second))
      : 0,
    wordTimes: timesA && timesB
      ? { v: 1, words: [...timesA.words, ...timesB.words.map((w) => ({ w: w.w, s: w.s + joined.firstDurationSec, e: w.e + joined.firstDurationSec }))] }
      : null,
    audioDataUri: joined.audioDataUri,
    durationSec: Number(joined.durationSec.toFixed(1))
  };
  pack.items.splice(at, 2, merged);

  const touchedCurrent = state.currentIndex === at || state.currentIndex === at + 1;
  if (state.currentIndex > at) {
    state.currentIndex -= 1;
    if (pausedGapResume && pausedGapResume.pack === pack && pausedGapResume.index > at) {
      pausedGapResume.index -= 1;
    }
  }
  if (touchedCurrent) {
    clearPausedGapState();
    state.repeatCountCurrent = 1;
    state.pausedOffsetSec = 0;
    document.getElementById('aiExplainDrawer')?.classList.add('hidden');
  }
  state.packProgressMap[pack.id] = state.currentIndex;
  heardSentence = { pack: null, index: -1 };
  lastAutoAdvance = null;
  manualJumpTarget = null;
  if (state.hardOnly && hardBefore > 0 && countHardSentences(pack) === 0) state.hardOnly = false;
  if (state.reviewOnly && masteredBefore > 0 && countMasteredSentences(pack) === 0) state.reviewOnly = false;
  savePrefsSync();
  playerCallbacks.onRenderMainStage();

  const saved = state.packs.includes(pack) ? await savePackToDB(pack) : true;
  return { ok: true, saved, index: at };
}

export function actionToggleReviewOnly() {
  unlockiOSAudioAndSpeechSynchronously();
  const pack = state.currentPack;
  if (!pack || !pack.items.length) return;
  const count = countMasteredSentences(pack);
  if (isReviewActive()) {
    state.reviewOnly = false;
    playCueTone('modeOff');
    showGiantHud('📚', '已關閉總複習', '恢復播放全部句子', 'border-sky-400/90');
  } else if (count === 0) {
    state.reviewOnly = false;
    playCueTone('denied');
    showGiantHud('◻️', '這份教材還沒有練好的句子', '逐字練習完按「練好了」，或在句子清單點 ✅', 'border-slate-500/90');
  } else {
    state.reviewOnly = true;
    state.hardOnly = false; // one mode at a time
    playCueTone('modeOn');
    showGiantHud('📚', '總複習', `共 ${count} 句練好的句子，依序循環播放`, 'border-emerald-400/90');
    // Start from a mastered sentence: the next one when the current sentence is not marked
    if (!pack.items[state.currentIndex]?.mastered) {
      state.currentIndex = stepSentenceIndex(state.currentIndex, 1);
      markManualSentenceJump();
      state.repeatCountCurrent = 1;
      state.pausedOffsetSec = 0;
      document.getElementById('aiExplainDrawer')?.classList.add('hidden');
      savePrefsSync();
      if (state.isPlaying) {
        playCurrentSentenceClip(false, 0);
        return;
      }
    }
  }
  savePrefsSync();
  playerCallbacks.onRenderMainStage();
}

// ==========================================
// COPY CURRENT SENTENCE
// ==========================================
export function triggerCopyCurrentSentence(trigger = '') {
  if (!state.currentPack || !state.currentPack.items.length) return;
  if (state.isPlaying) {
    pausePlaybackInPlace('複製暫停', {
      trigger: (typeof trigger === 'string' && trigger) ? trigger : 'triggerCopyCurrentSentence'
    });
  }
  const item = state.currentPack.items[state.currentIndex];
  const cleanEn = String(item.en || '').replace(/^\d+[\.\)、\-\s]+/, '').trim();
  copyTextSynchronously(cleanEn);
  showGiantHud('📋', '已複製乾淨英文並原地暫停', cleanEn, 'border-sky-400/90');
}

// EOF: js/player-engine.js