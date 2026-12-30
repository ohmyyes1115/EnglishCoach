// Layer 2: The app's own volume ("音量") and the remote's volume mode ("音量模式")
//
// The volume has to be reachable from the Bluetooth remote, and a remote gets pressed by accident all
// the time. A volume that jumps up by accident can damage hearing, so four things work together:
//
//  1. The app only turns down. Its volume is a step down from the phone's system volume, which a page
//     cannot change: the highest level plays exactly what the phone is set to, and nothing in the app
//     can go above that (see APP VOLUME in state-storage.js).
//  2. One press is one small step (VOLUME_STEP_DB), up and down alike. Louder is also slow: after a
//     press on "louder", further presses within VOLUME_UP_MIN_INTERVAL_MS do nothing and start that
//     wait again, so a key that is held down or hammered raises the volume by one step in total.
//  3. The keys change the volume only inside the volume mode. The key bound to "音量模式：進入" opens
//     it; while it is open that key and the "小聲一格" key (defaulting to the "重聽這句" key when unset)
//     mean quieter, and the "大聲一格" key (defaulting to the "下一句" key when unset) means louder.
//     It closes by itself VOLUME_MODE_IDLE_MS after the last press, and at once when any other key is
//     pressed (that key then does its normal job). Pressing the opening key over and over can only
//     make it quieter: getting louder by accident takes the opening key followed by another key.
//  4. Every change is confirmed by ear (a rising or falling pair of notes, played at the new volume)
//     and on the HUD, and the level is kept, so the app starts at the volume it was left at.
//
// The on-screen buttons step the volume directly: a tap on them is deliberate.

import {
  state,
  VOLUME_LEVEL_MAX,
  VOLUME_LEVEL_MIN,
  VOLUME_STEP_DB,
  sanitizeVolumeLevel,
  appVolumeGain,
  savePrefsSync,
  showGiantHud,
  logKeyEvent
} from './state-storage.js';

import { playCueTone, VOLUME_LEVEL_TONES_HZ } from './audio-processor.js';
import { reapplyVolumeToActiveZhAudio } from './zh-tts.js';
import { applyAppVolumeToPlayback } from './player-engine.js';
import { wordPracticeApplyVolume } from './word-practice.js';

export const VOLUME_MODE_IDLE_MS = 3000;
export const VOLUME_UP_MIN_INTERVAL_MS = 1500;
// Several steps in quick succession reload the playing clip once, not once per step
const VOLUME_APPLY_DELAY_MS = 120;

// ==========================================
// THE MODE'S RULES (no DOM, no audio, no timers: the time is passed in)
// ==========================================
// press(action, nowMs, { customDown, customUp }) says what a key press means:
//   'pass'         the mode is closed and the key is not the opening key: nothing to do with the volume
//   'open'         the opening key while the mode is closed: the mode opens, the volume stays
//   'down'         one step quieter
//   'up'           one step louder
//   'up-too-soon'  a "louder" press within upMinIntervalMs of the previous one: nothing changes
//   'leave'        another key while the mode is open: the mode closes and the key does its normal job
export function createVolumeModeGate({ idleMs = VOLUME_MODE_IDLE_MS, upMinIntervalMs = VOLUME_UP_MIN_INTERVAL_MS } = {}) {
  let openUntilMs = 0;
  // Kept when the mode closes and opens again: leaving and coming back does not shorten the wait
  let lastUpPressMs = -Infinity;
  const isOpen = (nowMs) => nowMs < openUntilMs;
  return {
    isOpen,
    msLeft: (nowMs) => Math.max(0, openUntilMs - nowMs),
    // A press that is still being counted (double / triple click) keeps the mode open meanwhile
    touch(nowMs) {
      if (isOpen(nowMs)) openUntilMs = nowMs + idleMs;
    },
    close() {
      openUntilMs = 0;
    },
    press(action, nowMs, { customDown = false, customUp = false } = {}) {
      if (!isOpen(nowMs)) {
        if (action !== 'volMode') return 'pass';
        openUntilMs = nowMs + idleMs;
        return 'open';
      }
      if (action === 'volMode' || action === 'volDown' || (!customDown && action === 'prev')) {
        openUntilMs = nowMs + idleMs;
        return 'down';
      }
      if (action === 'volUp' || (!customUp && action === 'next')) {
        openUntilMs = nowMs + idleMs;
        const tooSoon = nowMs - lastUpPressMs < upMinIntervalMs;
        // Every press counts for the wait, also one that was refused
        lastUpPressMs = nowMs;
        return tooSoon ? 'up-too-soon' : 'up';
      }
      openUntilMs = 0;
      return 'leave';
    }
  };
}

// ==========================================
// THE VOLUME ITSELF
// ==========================================
let onVolumeChanged = () => {};
let getModeKeysHint = () => DEFAULT_MODE_KEYS_HINT;
let applyTimerId = null;

export function registerVolumeCallbacks(cbs = {}) {
  if (typeof cbs.onChange === 'function') onVolumeChanged = cbs.onChange;
  if (typeof cbs.getModeKeysHint === 'function') getModeKeysHint = cbs.getModeKeysHint;
}

// "▮▮▮▮▮▮▮▯▯▯"
export function describeVolumeBar(level = state.volumeLevel) {
  const n = sanitizeVolumeLevel(level);
  return '▮'.repeat(n) + '▯'.repeat(VOLUME_LEVEL_MAX - n);
}

// "音量 7 / 10"
export function describeVolumeLevel(level = state.volumeLevel) {
  return `音量 ${sanitizeVolumeLevel(level)} / ${VOLUME_LEVEL_MAX}`;
}

// Sounds that are not clips the app can rewrite (the GPT-Live voice is a live stream, the import
// preview plays the original file) get the volume through their <audio> element. A computer honours
// that; the iPhone ignores an element's volume, so there these two stay at the phone's volume.
const ELEMENT_VOLUME_IDS = ['gptLiveRemoteAudio', 'previewAudio'];

function applyVolumeToElements() {
  const gain = appVolumeGain();
  ELEMENT_VOLUME_IDS.forEach((id) => {
    try {
      const el = document.getElementById(id);
      if (el && el.volume !== gain) el.volume = gain;
    } catch (e) {}
  });
}

function applyVolumeToPlaybackSoon() {
  if (applyTimerId) clearTimeout(applyTimerId);
  applyTimerId = setTimeout(() => {
    applyTimerId = null;
    try { applyAppVolumeToPlayback(); } catch (e) {}
    try { wordPracticeApplyVolume(); } catch (e) {}
    try { reapplyVolumeToActiveZhAudio(); } catch (e) {}
  }, VOLUME_APPLY_DELAY_MS);
}

// At startup, once the saved level is in state.volumeLevel
export function initVolume() {
  state.volumeLevel = sanitizeVolumeLevel(state.volumeLevel);
  applyVolumeToElements();
  onVolumeChanged();
}

// Returns true when the level changed. `source` goes to the diagnostic log.
export function setVolumeLevel(level, source = '') {
  const from = sanitizeVolumeLevel(state.volumeLevel);
  const to = sanitizeVolumeLevel(level);
  state.volumeLevel = to;
  if (to === from) return false;
  savePrefsSync();
  applyVolumeToElements();
  applyVolumeToPlaybackSoon();
  if (typeof window.logDiag === 'function') {
    window.logDiag('INFO', `音量 ${from} → ${to}（共 ${VOLUME_LEVEL_MAX} 格，每格 ${VOLUME_STEP_DB} dB）${source ? `：${source}` : ''}`);
  }
  onVolumeChanged();
  return true;
}

// One step louder (direction > 0) or quieter, with the tone and the HUD. Returns true when it changed.
//   hint    shown after the bar on the HUD
//   hudMs   how long the HUD stays
export function stepVolume(direction, { source = '', hint = '', hudMs = 1500 } = {}) {
  const from = sanitizeVolumeLevel(state.volumeLevel);
  const up = direction > 0;
  const to = Math.max(VOLUME_LEVEL_MIN, Math.min(VOLUME_LEVEL_MAX, from + (up ? 1 : -1)));
  if (to === from) {
    playCueTone('denied');
    showGiantHud(
      '🔊',
      describeVolumeLevel(from),
      up ? '已經最大聲：再大要調手機本身的音量' : '已經最小聲',
      'border-amber-400/90',
      hudMs
    );
    return false;
  }
  // The level first: the tone is played at the new volume
  setVolumeLevel(to, source);
  playCueTone('volStep', [VOLUME_LEVEL_TONES_HZ[from - 1], VOLUME_LEVEL_TONES_HZ[to - 1]]);
  showGiantHud(
    up ? '🔊' : '🔉',
    describeVolumeLevel(to),
    `${describeVolumeBar(to)}${hint ? `｜${hint}` : ''}`,
    up ? 'border-sky-400/90' : 'border-emerald-400/90',
    hudMs
  );
  return true;
}

// ==========================================
// THE VOLUME MODE OF THE KEYS
// ==========================================
const DEFAULT_MODE_KEYS_HINT = '重聽鍵＝小聲・下一句鍵＝大聲';
const gate = createVolumeModeGate();
let modeTimerId = null;

export function isVolumeModeOpen() {
  return gate.isOpen(Date.now());
}

function armModeTimer() {
  if (modeTimerId) clearTimeout(modeTimerId);
  modeTimerId = null;
  const left = gate.msLeft(Date.now());
  if (left > 0) modeTimerId = setTimeout(onModeTimer, left + 20);
}

function onModeTimer() {
  modeTimerId = null;
  // A press that came meanwhile moved the end
  if (gate.isOpen(Date.now())) {
    armModeTimer();
    return;
  }
  logKeyEvent(`音量模式：${VOLUME_MODE_IDLE_MS / 1000} 秒沒有再按，自動結束（${describeVolumeLevel()}）`);
  playCueTone('volModeOff');
  showGiantHud('🔊', '音量模式結束', `${describeVolumeLevel()}｜按鍵恢復原本的功能`, 'border-slate-500/90', 900);
}

// A key press is being counted for a double / triple click while the mode is open: the mode must not
// run out before the press is resolved
export function noteVolumeModeKeyPress() {
  const now = Date.now();
  if (!gate.isOpen(now)) return;
  gate.touch(now);
  armModeTimer();
}

// Called with every action a key press resolved to, before the action runs.
// Returns true when the volume mode took the press (the action must then not run).
export function handleVolumeKeyAction(action, trigger = '') {
  const customDown = Array.isArray(state.keymap?.volDown?.codes) && state.keymap.volDown.codes.length > 0;
  const customUp = Array.isArray(state.keymap?.volUp?.codes) && state.keymap.volUp.codes.length > 0;
  const result = gate.press(action, Date.now(), { customDown, customUp });
  if (result === 'pass') return false;
  if (result === 'leave') {
    if (modeTimerId) clearTimeout(modeTimerId);
    modeTimerId = null;
    logKeyEvent(`音量模式：按了別的鍵，結束（${describeVolumeLevel()}）`);
    return false;
  }
  armModeTimer();
  const keysHint = getModeKeysHint() || DEFAULT_MODE_KEYS_HINT;
  if (result === 'open') {
    logKeyEvent(`音量模式：開啟（${describeVolumeLevel()}）`);
    playCueTone('volModeOn');
    showGiantHud(
      '🔊',
      '音量模式',
      `${describeVolumeLevel()}｜${keysHint}`,
      'border-sky-400/90',
      VOLUME_MODE_IDLE_MS
    );
    return true;
  }
  if (result === 'up-too-soon') {
    logKeyEvent(`音量模式：大聲按太快，這一下不算（${VOLUME_UP_MIN_INTERVAL_MS / 1000} 秒內最多一格）`);
    playCueTone('denied');
    showGiantHud(
      '🔊',
      describeVolumeLevel(),
      `大聲一次一格：等 ${VOLUME_UP_MIN_INTERVAL_MS / 1000} 秒再按`,
      'border-amber-400/90',
      VOLUME_MODE_IDLE_MS
    );
    return true;
  }
  stepVolume(result === 'up' ? 1 : -1, {
    source: `音量模式${trigger ? `，${trigger}` : ''}`,
    hint: keysHint,
    hudMs: VOLUME_MODE_IDLE_MS
  });
  return true;
}
