// Layer 2: Word-by-word imitation practice ("逐字練習")
//
// One sentence is taken apart into its words and replayed without end at a slow speed, which the
// user raises step by step up to the original speed. The user can go to any word and the playback
// goes on from there. A word can be marked as the start: "back to the start" jumps there at once.
// With an end mark as well, only the words start..end are replayed.
//
// Where each word begins and ends comes from a Whisper request with word timestamps, made once per
// sentence and saved with the pack (item.wordTimes). The loop itself is a WAV built from the
// sentence's audio (the whole sentence or the marked range, plus a short silence) and played by its
// own <audio loop> element at the chosen playback rate, so the browser keeps the pitch and the loop
// also runs with the screen off. Going to a word is a seek inside that clip.

import {
  state,
  showGiantHud,
  savePackToDB,
  safeStorage,
  stripLineNumber,
  sanitizeWordTimes,
  appVolumeGain
} from './state-storage.js';

import {
  getAudioContext,
  playCueTone,
  createSilentWavDataUri,
  unlockiOSAudioAndSpeechSynchronously
} from './audio-processor.js';

import { estimateAudioCost, recordSpend } from './cost.js';
import { pausePlaybackInPlace, setPlayerActionInterceptor, setMasteredMarkAt } from './player-engine.js';
import { stopZhAudioPlayback } from './zh-tts.js';

// Slow to original; the speed key goes up one step and from the original speed back to the slowest
export const WORD_SPEED_STEPS = [0.3, 0.5, 0.75, 0.85, 1.0];
// Pause between two repeats, in real time whatever the speed
export const WORD_LOOP_GAP_SEC = 0.6;
// v2: start / end are marks that may be missing (v1 always had a range)
const WORD_PRACTICE_LS_KEY = 'car_shadow_word_practice_v2';

// ==========================================
// PURE PARTS (no DOM, no audio)
// ==========================================
const normalizeWord = (text) => String(text || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '');

// The practice units of a sentence: [{ text, s, e }] with times in seconds inside the sentence's clip.
// When the recognised words are the sentence's own words one for one, the sentence's spelling and
// punctuation are shown; otherwise (the text was edited, numbers were written out…) the recognised
// words are shown, because only they have times. source: 'sentence' | 'asr'
export function matchWordsToSentence(sentenceText, words) {
  const asr = (Array.isArray(words) ? words : []).filter((w) => w && normalizeWord(w.w));
  const tokens = stripLineNumber(sentenceText).split(/\s+/).filter(Boolean);
  const spoken = [];
  tokens.forEach((token) => {
    // A token without letters or digits ("—", "…") has no sound of its own: it is shown with the word before it
    if (normalizeWord(token) || spoken.length === 0) spoken.push(token);
    else spoken[spoken.length - 1] += ` ${token}`;
  });
  const sameWords = spoken.length === asr.length && spoken.every((token, i) => normalizeWord(token) === normalizeWord(asr[i].w));
  return {
    source: sameWords ? 'sentence' : 'asr',
    units: asr.map((w, i) => ({ text: sameWords ? spoken[i] : String(w.w).trim(), s: w.s, e: w.e }))
  };
}

// Loudness of the clip in 5 ms frames (linear RMS), for moving a cut to the quietest spot nearby
const ENVELOPE_FRAME_SEC = 0.005;
export function computeLoudnessFrames(samples, sampleRate) {
  const hop = Math.max(1, Math.round(sampleRate * ENVELOPE_FRAME_SEC));
  const frames = new Float32Array(Math.ceil(samples.length / hop));
  for (let f = 0; f < frames.length; f++) {
    const from = f * hop;
    const to = Math.min(samples.length, from + hop);
    let sum = 0;
    for (let i = from; i < to; i++) sum += samples[i] * samples[i];
    frames[f] = Math.sqrt(sum / Math.max(1, to - from));
  }
  return { frames, frameSec: hop / sampleRate };
}

function quietestTimeBetween(loudness, loSec, hiSec, fallbackSec) {
  if (!loudness || !(hiSec > loSec)) return fallbackSec;
  const { frames, frameSec } = loudness;
  const first = Math.max(0, Math.ceil(loSec / frameSec));
  const last = Math.min(frames.length - 1, Math.floor(hiSec / frameSec));
  let best = -1;
  for (let f = first; f <= last; f++) {
    if (best < 0 || frames[f] < frames[best]) best = f;
  }
  return best < 0 ? fallbackSec : (best + 0.5) * frameSec;
}

// Where to cut the clip for the words a..b.
// Words run into each other in connected speech and the recognised times are a little off, so a cut
// between two words moves to the quietest spot within 40 ms of the recognised boundary, without
// going deeper than the middle of the neighbour or a third into the word itself. The first word of the
// sentence keeps a little of what precedes it, the last word a little of what follows.
const CUT_SEARCH_SEC = 0.04;
const SENTENCE_HEAD_KEEP_SEC = 0.06;
const SENTENCE_TAIL_KEEP_SEC = 0.12;
const MIN_SPAN_SEC = 0.06;
export function computeSpanBounds(units, a, b, durationSec, loudness = null) {
  const first = units[a];
  const last = units[b];
  const len = (u) => Math.max(0, u.e - u.s);
  let fromSec;
  if (a === 0) {
    fromSec = Math.max(0, first.s - SENTENCE_HEAD_KEEP_SEC);
  } else {
    const before = units[a - 1];
    const lo = Math.max(before.s + len(before) / 2, first.s - CUT_SEARCH_SEC);
    const hi = Math.min(first.s + CUT_SEARCH_SEC, first.s + len(first) * 0.3);
    fromSec = quietestTimeBetween(loudness, lo, hi, first.s);
  }
  let toSec;
  if (b === units.length - 1) {
    toSec = Math.min(durationSec, last.e + SENTENCE_TAIL_KEEP_SEC);
  } else {
    const after = units[b + 1];
    const lo = Math.max(last.e - CUT_SEARCH_SEC, last.s + len(last) * 0.7);
    const hi = Math.min(last.e + CUT_SEARCH_SEC, after.s + len(after) / 2);
    toSec = quietestTimeBetween(loudness, lo, hi, last.e);
  }
  fromSec = Math.max(0, Math.min(fromSec, durationSec));
  toSec = Math.max(fromSec + MIN_SPAN_SEC, Math.min(toSec, durationSec));
  return { fromSec, toSec: Math.min(toSec, Math.max(durationSec, fromSec + MIN_SPAN_SEC)) };
}

// The loop clip: samples fromSec..toSec with a short fade at both ends (no click at the cut),
// followed by silenceSec of silence. 16-bit mono WAV. `gain` is the app volume (1 = as recorded,
// never more): it is written into the samples because the iPhone ignores an <audio> element's volume.
const FADE_SEC = 0.005;
export function buildLoopWav(samples, sampleRate, fromSec, toSec, silenceSec, gain = 1) {
  const level = Math.max(0, Math.min(1, Number(gain) || 0));
  const s0 = Math.max(0, Math.min(samples.length, Math.floor(fromSec * sampleRate)));
  const s1 = Math.max(s0, Math.min(samples.length, Math.ceil(toSec * sampleRate)));
  const voiced = s1 - s0;
  const silent = Math.max(0, Math.round(silenceSec * sampleRate));
  const total = voiced + silent;
  const buffer = new ArrayBuffer(44 + total * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + total * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, total * 2, true);

  const fade = Math.min(Math.floor(voiced / 2), Math.round(FADE_SEC * sampleRate));
  for (let i = 0; i < voiced; i++) {
    let v = samples[s0 + i] * level;
    if (i < fade) v *= i / fade;
    else if (i >= voiced - fade) v *= (voiced - 1 - i) / fade;
    v = Math.max(-1, Math.min(1, v));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  // The silence is already zero
  return buffer;
}

// Which words loop and where the user is.
//   start   the word marked as the start (null: none). "Back to the start" goes there; without a mark, to the first word
//   end     the word marked as the end (null: none). With an end the words start..end loop, without one the whole sentence
//   cursor  the word that is playing
//   mode    'range': the marked range is looping
//           'whole': the whole sentence is (no end is set, or the user went to a word outside the range)
export function createWordSession(count, saved = null) {
  const last = Math.max(0, count - 1);
  const clamp = (n) => Math.max(0, Math.min(last, Math.round(Number(n) || 0)));
  const mark = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : clamp(v));
  let start = saved ? mark(saved.start) : null;
  let end = saved ? mark(saved.end) : null;
  const anchor = () => (start === null ? 0 : start);
  if (end !== null && end < anchor()) end = anchor();
  const inRange = (i) => end !== null && i >= anchor() && i <= end;
  let cursor = anchor();
  let mode = end !== null ? 'range' : 'whole';
  const goTo = (index) => {
    cursor = clamp(index);
    mode = inRange(cursor) ? 'range' : 'whole';
  };
  return {
    get start() { return start; },
    get end() { return end; },
    get anchor() { return anchor(); },
    get cursor() { return cursor; },
    get mode() { return mode; },
    // The words of the loop that is playing now: [first, last]
    span: () => (mode === 'range' ? [anchor(), end] : [0, last]),
    // The playback moved on to another word by itself
    follow(index) {
      cursor = clamp(index);
    },
    // The user goes to a word: inside the marked range the range keeps looping, outside it the whole sentence plays
    jump(index) {
      goTo(index);
    },
    // To the neighbour of the word `from`; before the first word: the first word again; false after the last word
    step(direction, from = cursor) {
      const next = clamp(from) + (direction < 0 ? -1 : 1);
      if (next > last) return false;
      goTo(Math.max(0, next));
      return true;
    },
    // A new start: the end mark is dropped, the whole sentence loops, the playback goes on where it is
    setStart(index = cursor) {
      start = clamp(index);
      end = null;
      mode = 'whole';
    },
    // The end mark: from now on the words start..end loop. A word before the start: the two swap roles
    // (no end yet) or the range is stretched back to it (an end exists). The loop starts over at its first word.
    setEnd(index = cursor) {
      const at = clamp(index);
      const a = anchor();
      if (at >= a) end = at;
      else {
        if (end === null) end = a;
        start = at;
      }
      cursor = anchor();
      mode = 'range';
    },
    // Back to the start mark (the first word without one), in the loop that belongs to it
    returnToStart() {
      goTo(anchor());
    },
    // Both marks removed: the whole sentence loops, the playback goes on where it is
    clear() {
      start = null;
      end = null;
      mode = 'whole';
    }
  };
}

// ==========================================
// WORD TIMES (ONE WHISPER REQUEST PER SENTENCE, SAVED WITH THE PACK)
// ==========================================
const AUDIO_EXT_BY_MIME = {
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/flac': 'flac'
};

function dataUriToBytes(dataUri) {
  const m = /^data:([^;,]*)(?:;[^;,]*)*;base64,(.*)$/s.exec(String(dataUri || ''));
  if (!m) return null;
  const binary = atob(m[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, mime: (m[1] || 'audio/wav').toLowerCase() };
}

export async function requestWordTimes(item, durationSec) {
  const cfg = state.aiConfig || {};
  const provider = cfg.groqKey ? 'groq' : (cfg.openaiKey ? 'openai' : '');
  if (!provider) {
    const err = new Error('逐字練習要先取得每個字的時間，需要 Groq 或 OpenAI 金鑰，請到「AI設定」填入');
    err.code = 'NO_API_KEY';
    throw err;
  }
  const audio = dataUriToBytes(item.audioDataUri);
  if (!audio) throw new Error('這一句沒有可用的音檔');
  const key = String(provider === 'groq' ? cfg.groqKey : cfg.openaiKey).trim();
  const endpoint = provider === 'groq'
    ? 'https://api.groq.com/openai/v1/audio/transcriptions'
    : 'https://api.openai.com/v1/audio/transcriptions';
  const models = provider === 'groq' ? ['whisper-large-v3', 'whisper-large-v3-turbo'] : ['whisper-1'];
  const label = provider === 'groq' ? 'Groq' : 'OpenAI';
  const fileName = `sentence.${AUDIO_EXT_BY_MIME[audio.mime] || 'wav'}`;

  let lastErr = null;
  for (const model of models) {
    const form = new FormData();
    form.append('file', new Blob([audio.bytes], { type: audio.mime }), fileName);
    form.append('model', model);
    form.append('language', 'en');
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('temperature', '0');
    // The known text steers the recognition towards the sentence's own words and spelling
    form.append('prompt', stripLineNumber(item.en).slice(0, 600));

    const res = await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      recordSpend('transcribe', estimateAudioCost(provider, model, durationSec));
      const times = sanitizeWordTimes(json.words);
      if (!times) throw new Error(`${label} 沒有回傳每個字的時間`);
      return { ...times, model };
    }
    lastErr = new Error(json?.error?.message || `${label} Whisper HTTP ${res.status}`);
    if (res.status === 401) break;
  }
  throw lastErr || new Error('取得每個字的時間失敗');
}

async function decodeItemAudio(item) {
  const audio = dataUriToBytes(item.audioDataUri);
  if (!audio) throw new Error('這一句沒有可用的音檔');
  const ctx = getAudioContext();
  if (!ctx) throw new Error('這個瀏覽器無法解碼音檔');
  const arrayBuffer = audio.bytes.buffer.slice(audio.bytes.byteOffset, audio.bytes.byteOffset + audio.bytes.byteLength);
  const decoded = await new Promise((resolve, reject) => {
    const maybePromise = ctx.decodeAudioData(arrayBuffer, resolve, reject);
    if (maybePromise && typeof maybePromise.catch === 'function') maybePromise.catch(reject);
  });
  let samples = decoded.getChannelData(0);
  if (decoded.numberOfChannels > 1) {
    const mono = new Float32Array(decoded.length);
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = 0; i < mono.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
    }
    samples = mono;
  }
  return { samples, sampleRate: decoded.sampleRate, durationSec: decoded.duration };
}

// ==========================================
// THE RUNNING PRACTICE
// ==========================================
let practice = null;
// onRender: the whole stage; onCursor(index): only the word that is playing changed
const callbacks = { onRender: () => {}, onCursor: () => {} };
let audioEventsBound = false;

export function registerWordPracticeCallbacks(cbs = {}) {
  if (typeof cbs.onRender === 'function') callbacks.onRender = cbs.onRender;
  if (typeof cbs.onCursor === 'function') callbacks.onCursor = cbs.onCursor;
}

export function isWordPracticeActive() {
  return practice !== null;
}

const wordAudioEl = () => document.getElementById('wordAudio');

function loadSavedPractice() {
  try {
    return JSON.parse(safeStorage.getItem(WORD_PRACTICE_LS_KEY) || 'null');
  } catch (e) {
    return null;
  }
}

function savePractice() {
  if (!practice || !practice.session) return;
  try {
    safeStorage.setItem(WORD_PRACTICE_LS_KEY, JSON.stringify({
      packId: practice.pack.id,
      index: practice.index,
      start: practice.session.start,
      end: practice.session.end,
      speedIndex: practice.speedIndex
    }));
  } catch (e) {}
}

function clearSavedPractice() {
  try { safeStorage.removeItem(WORD_PRACTICE_LS_KEY); } catch (e) {}
}

// A sentence of a pack was deleted: the saved practice of that sentence is dropped, and one on a later
// sentence moves up with it, so "continue" still opens the same sentence
export function noteSentenceDeleted(packId, index) {
  if (practice && practice.pack && practice.pack.id === packId) exitWordPractice({ silent: true });
  const saved = loadSavedPractice();
  if (!saved || saved.packId !== packId) return;
  const savedIndex = Number(saved.index);
  if (!Number.isInteger(savedIndex)) return;
  if (savedIndex === index) {
    clearSavedPractice();
  } else if (savedIndex > index) {
    try { safeStorage.setItem(WORD_PRACTICE_LS_KEY, JSON.stringify({ ...saved, index: savedIndex - 1 })); } catch (e) {}
  }
}

// Sentences index and index + 1 became one: a practice of either half no longer matches its clip and
// is dropped; one on a later sentence moves up with it
export function noteSentencesMerged(packId, index) {
  if (practice && practice.pack && practice.pack.id === packId) exitWordPractice({ silent: true });
  const saved = loadSavedPractice();
  if (!saved || saved.packId !== packId) return;
  const savedIndex = Number(saved.index);
  if (!Number.isInteger(savedIndex)) return;
  if (savedIndex === index || savedIndex === index + 1) {
    clearSavedPractice();
  } else if (savedIndex > index + 1) {
    try { safeStorage.setItem(WORD_PRACTICE_LS_KEY, JSON.stringify({ ...saved, index: savedIndex - 1 })); } catch (e) {}
  }
}

// The practice that was left unfinished: the sentence practised last, with its marks and speed.
// It stays until that sentence is marked as mastered or another sentence is practised.
// null when there is none, or when its pack or sentence is gone.
export function getResumablePractice() {
  const saved = loadSavedPractice();
  if (!saved || typeof saved.packId !== 'string') return null;
  const pack = state.packs.find((p) => p && p.id === saved.packId);
  const index = Number(saved.index);
  const item = Number.isInteger(index) ? pack?.items?.[index] : null;
  if (!item || item.mastered || !item.audioDataUri) return null;
  return { pack, index, item };
}

function describeWord(index) {
  return `第 ${index + 1} 個字：${practice.units[index].text}`;
}

function describeRange(s) {
  return s.anchor === s.end ? `第 ${s.end + 1} 個字` : `第 ${s.anchor + 1}–${s.end + 1} 個字`;
}

// The status line. It does not name the word that is playing: that one is shown on the words themselves.
function describeStatus() {
  const p = practice;
  if (!p) return '';
  if (p.loading) return p.loadingText;
  const s = p.session;
  const speed = `${WORD_SPEED_STEPS[p.speedIndex].toFixed(2)}x`;
  const doing = p.playing ? '播放中' : '已暫停';
  if (s.end === null) {
    return `整句循環${s.start === null ? '' : `｜起點：${describeWord(s.start)}`}｜${doing}｜${speed}`;
  }
  if (s.mode === 'range') return `循環${describeRange(s)}｜${doing}｜${speed}`;
  return `整句${doing}（循環範圍：${describeRange(s)}，按「回到起點」回去）｜${speed}`;
}

// What the screen needs; null when the practice is not running
export function getWordPracticeView() {
  if (!practice) return null;
  const s = practice.session;
  return {
    loading: practice.loading,
    status: describeStatus(),
    words: practice.units.map((u) => u.text),
    wordsFromRecognition: practice.source === 'asr',
    // The marks as the user set them (null: not set)
    start: s ? s.start : null,
    end: s ? s.end : null,
    // The marked range [first, last], null while no end is set
    range: s && s.end !== null ? [s.anchor, s.end] : null,
    cursor: s ? s.cursor : 0,
    mode: s ? s.mode : 'whole',
    playing: Boolean(practice.playing),
    speedIndex: practice.speedIndex,
    speeds: WORD_SPEED_STEPS
  };
}

function setMediaSession(playing) {
  try {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    if (practice?.session && typeof window.MediaMetadata !== 'undefined') {
      const [a, b] = practice.session.span();
      navigator.mediaSession.metadata = new window.MediaMetadata({
        title: practice.units.slice(a, b + 1).map((u) => u.text).join(' '),
        artist: `逐字練習 ${WORD_SPEED_STEPS[practice.speedIndex].toFixed(2)}x`,
        album: practice.pack.name || ''
      });
    }
  } catch (e) {}
}

// ---- where the playback is ----
// Playback position in the sentence's own time (the loop clip may start later than the sentence)
function sentenceTimeNow() {
  const p = practice;
  const el = wordAudioEl();
  if (!p || !p.clip || !el) return 0;
  const voiced = p.clip.toSec - p.clip.fromSec;
  return p.clip.fromSec + Math.max(0, Math.min(Number(el.currentTime) || 0, voiced));
}

// Moves the cursor to the word under the playback position; true when it is another word than before.
// During the silence between two rounds the cursor stays on the last word.
const WORD_START_TOLERANCE_SEC = 0.012;
function refreshCursor() {
  const p = practice;
  if (!p || p.loading || !p.clip || p.switching) return false;
  const [a, b] = p.session.span();
  const t = sentenceTimeNow() + WORD_START_TOLERANCE_SEC;
  let i = a;
  while (i < b && p.wordStarts[i + 1] <= t) i += 1;
  if (i === p.session.cursor) return false;
  p.session.follow(i);
  return true;
}

function onPlayheadMoved() {
  if (refreshCursor()) callbacks.onCursor(practice.session.cursor);
}

// The highlight follows the playback: every frame while the page is visible. With the screen off
// nothing has to be drawn, and the actions read the position themselves.
let trackingFrame = 0;
function trackPlayhead() {
  trackingFrame = 0;
  if (!practice || !practice.playing) return;
  onPlayheadMoved();
  startTracking();
}

function startTracking() {
  if (trackingFrame || typeof window.requestAnimationFrame !== 'function') return;
  trackingFrame = window.requestAnimationFrame(trackPlayhead) || 0;
}

// The word an action is about. Right after the user went to a word that is this word, although the
// playback may already have run on into the next one: stepping twice goes two words back, and
// "next, set start" marks the word that was jumped to.
const JUMP_HOLD_MS = 1200;
function actionWord() {
  const p = practice;
  refreshCursor();
  if (p.jump && Date.now() - p.jump.atMs < JUMP_HOLD_MS) return p.jump.index;
  return p.session.cursor;
}

function bindAudioEvents(el) {
  if (audioEventsBound) return;
  audioEventsBound = true;
  // Paused or resumed from outside (Control Center, a phone call, the headset): the screen follows
  const follow = () => {
    if (!practice || practice.loading || practice.switching) return;
    const playing = !el.paused;
    if (playing === practice.playing) return;
    practice.playing = playing;
    if (playing) startTracking();
    setMediaSession(playing);
    callbacks.onRender();
  };
  el.addEventListener('pause', follow);
  el.addEventListener('play', follow);
  el.addEventListener('timeupdate', () => { if (practice && practice.playing) onPlayheadMoved(); });
}

// Inside the user's gesture: iOS only lets an <audio> element play later on its own once it has
// been started from a tap or a key press. What it plays here is silence.
function primeWordAudio() {
  const el = wordAudioEl();
  if (!el) return;
  bindAudioEvents(el);
  if (el.dataset.unlocked) return;
  el.dataset.unlocked = '1';
  try {
    el.loop = false;
    el.src = createSilentWavDataUri(0.2);
    const p = el.play();
    if (p && p.catch) p.catch(() => { delete el.dataset.unlocked; });
  } catch (e) {
    delete el.dataset.unlocked;
  }
}

// ---- the loop clip ----
// The clip of the loop that should be playing: the whole sentence, or the marked range, followed by
// the silence between two rounds. Built again only when the loop or the speed changed. true: a new clip.
function ensureClip() {
  const p = practice;
  const speed = WORD_SPEED_STEPS[p.speedIndex];
  const [a, b] = p.session.span();
  const whole = p.session.mode !== 'range';
  const gain = appVolumeGain();
  const key = `${whole ? 'whole' : `${a}-${b}`}@${speed}@${gain}`;
  if (p.clip && p.clip.key === key) return false;
  const bounds = whole
    ? { fromSec: 0, toSec: p.durationSec }
    : computeSpanBounds(p.units, a, b, p.durationSec, p.loudness);
  // The silence is stretched by the playback rate like the rest, so it is written shorter by that much
  const wav = buildLoopWav(p.samples, p.sampleRate, bounds.fromSec, bounds.toSec, WORD_LOOP_GAP_SEC * speed, gain);
  const old = p.clip;
  p.clip = { key, url: URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })), fromSec: bounds.fromSec, toSec: bounds.toSec };
  if (old) setTimeout(() => { try { URL.revokeObjectURL(old.url); } catch (e) {} }, 1500);
  return true;
}

// Brings the <audio> element in line with the session: the right clip, the right speed, and the
// position at the start of the word `toWord` (null: where the playback is now). play: start or go on
// playing; false keeps a pause.
function syncAudio({ toWord = null, play = true } = {}) {
  const p = practice;
  const el = wordAudioEl();
  if (!p || p.loading || !el) return;
  // Read before the clip changes: the position is kept across a change of clip
  const atSec = toWord === null ? sentenceTimeNow() : p.wordStarts[toWord];
  const rebuilt = ensureClip();
  const speed = WORD_SPEED_STEPS[p.speedIndex];
  const voiced = p.clip.toSec - p.clip.fromSec;
  const target = Math.max(0, Math.min(atSec - p.clip.fromSec, Math.max(0, voiced - 0.02)));
  const url = p.clip.url;
  try {
    el.loop = true;
    el.preservesPitch = true;
    el.webkitPreservesPitch = true;
    if (rebuilt) {
      el.src = url;
      // Loading a new source puts the rate back to the default one
      el.defaultPlaybackRate = speed;
      // A position set before the new clip is known can be lost: set it again once it is
      el.addEventListener('loadedmetadata', () => {
        if (practice !== p || p.clip.url !== url) return;
        try {
          if (target > 0.05 && (Number(el.currentTime) || 0) < target - 0.05) el.currentTime = target;
        } catch (e) {}
      }, { once: true });
    }
    el.playbackRate = speed;
    if (rebuilt || toWord !== null) el.currentTime = target;
    if (play) {
      p.switching = rebuilt;
      p.playing = true;
      const started = el.play();
      const settle = (ok) => {
        if (practice !== p || p.clip.url !== url) return;
        p.switching = false;
        if (ok) el.playbackRate = speed;
        else p.playing = false;
        if (p.playing) startTracking();
        setMediaSession(p.playing);
        callbacks.onRender();
      };
      if (started && started.then) started.then(() => settle(true), () => settle(false));
      else settle(true);
    } else if (rebuilt) {
      p.playing = false;
    }
  } catch (e) {
    p.switching = false;
    p.playing = false;
  }
  if (p.playing) startTracking();
  savePractice();
  setMediaSession(p.playing);
  callbacks.onRender();
}

function pauseLoop() {
  const el = wordAudioEl();
  if (!practice || !el) return;
  refreshCursor();
  practice.playing = false;
  try { el.pause(); } catch (e) {}
  setMediaSession(false);
  callbacks.onRender();
}

function resumeLoop() {
  const el = wordAudioEl();
  if (!practice || practice.loading || !el) return;
  if (!practice.clip) {
    syncAudio({ toWord: practice.session.cursor });
    return;
  }
  const pRef = practice;
  const speed = WORD_SPEED_STEPS[pRef.speedIndex];
  try {
    el.defaultPlaybackRate = speed;
    el.playbackRate = speed;
  } catch (e) {}
  pRef.playing = true;
  const p = el.play();
  if (p && p.then) {
    p.then(
      () => { if (practice === pRef) { try { el.playbackRate = speed; } catch (e) {} } },
      () => { if (practice === pRef) { practice.playing = false; setMediaSession(false); callbacks.onRender(); } }
    );
  }
  startTracking();
  setMediaSession(true);
  callbacks.onRender();
}

export function pauseWordPractice() {
  if (!practice || practice.loading || !practice.playing) return false;
  pauseLoop();
  return true;
}

export function resumeWordPractice() {
  if (!practice || practice.loading || practice.playing) return false;
  resumeLoop();
  return true;
}

// The user goes to a word: the playback jumps to its beginning and goes on from there
function goToWord(index) {
  const p = practice;
  p.session.jump(index);
  p.jump = { index: p.session.cursor, atMs: Date.now() };
  syncAudio({ toWord: p.session.cursor });
}

function stepWord(direction) {
  const p = practice;
  const from = actionWord();
  if (direction > 0 && from >= p.units.length - 1) {
    playCueTone('denied');
    showGiantHud('ℹ️', '已經是最後一個字', '', 'border-sky-400/90');
    return;
  }
  goToWord(Math.max(0, from + (direction < 0 ? -1 : 1)));
  showGiantHud(direction < 0 ? '⏮️' : '⏭️', describeWord(p.session.cursor), '從這個字接著念', 'border-sky-400/90');
}

function speedUp() {
  practice.speedIndex = (practice.speedIndex + 1) % WORD_SPEED_STEPS.length;
  const speed = WORD_SPEED_STEPS[practice.speedIndex];
  showGiantHud('⚡', `逐字語速 ${speed.toFixed(2)}x`, practice.speedIndex === WORD_SPEED_STEPS.length - 1 ? '已到原速；再按一次回到最慢' : '熟了再按一次加速', 'border-amber-400/90');
  syncAudio();
}

// The swipe on the speed button: `steps` steps faster (> 0) or slower, stopping at the slowest and the
// fastest (WORD_SPEED_STEPS runs slow to fast)
function shiftSpeed(steps) {
  steps = Math.round(Number(steps) || 0);
  if (!steps) return;
  const idx = Math.max(0, Math.min(WORD_SPEED_STEPS.length - 1, practice.speedIndex + steps));
  if (idx === practice.speedIndex) {
    showGiantHud('⚡', `逐字語速 ${WORD_SPEED_STEPS[idx].toFixed(2)}x`, steps > 0 ? '已經是最快' : '已經是最慢', 'border-amber-400/90');
    return;
  }
  practice.speedIndex = idx;
  showGiantHud('⚡', `逐字語速 ${WORD_SPEED_STEPS[idx].toFixed(2)}x`, '上滑加速、下滑減速', 'border-amber-400/90');
  syncAudio();
}

// The transport keys (on-screen buttons, keyboard, remote, the car's media keys) while the practice runs.
// Returns true when the action was taken over.
function handleTransportAction(action, arg) {
  if (!practice) return false;
  if (!['prev', 'next', 'play', 'mediaPlay', 'mediaPause', 'speed', 'speedShift', 'restart'].includes(action)) return false;
  if (practice.loading) return true;
  if (action === 'prev') stepWord(-1);
  else if (action === 'next') stepWord(1);
  else if (action === 'speed') speedUp();
  else if (action === 'speedShift') shiftSpeed(arg);
  else if (action === 'restart') wordPracticeReturnToStart();
  else if (action === 'mediaPause') pauseLoop();
  else if (action === 'mediaPlay') resumeLoop();
  else if (practice.playing) {
    pauseLoop();
    showGiantHud('⏸️', '暫停', '再按一次從這裡接著念', 'border-amber-400/90');
  } else {
    resumeLoop();
  }
  return true;
}

// Marks the word as the start. The playback goes on where it is, now looping the whole sentence.
export function wordPracticeSetStart() {
  if (!practice || practice.loading) return;
  const p = practice;
  p.session.setStart(actionWord());
  playCueTone('wordStart');
  showGiantHud('🎯', '設為起點', `${describeWord(p.session.start)}｜整句循環，按「回到起點」跳回這裡`, 'border-emerald-400/90');
  syncAudio({ play: p.playing });
}

// Marks the word as the end. From now on only start..end loops, beginning at the start.
export function wordPracticeSetEnd() {
  if (!practice || practice.loading) return;
  const p = practice;
  const s = p.session;
  s.setEnd(actionWord());
  p.jump = { index: s.cursor, atMs: Date.now() };
  playCueTone('wordEnd');
  const words = p.units.slice(s.anchor, s.end + 1).map((u) => u.text).join(' ');
  showGiantHud('↔️', '設為終點', `只循環${describeRange(s)}｜${words}`, 'border-emerald-400/90');
  syncAudio({ toWord: s.cursor });
}

// Jumps back to the start mark and goes on playing: the marked range when there is an end, otherwise
// the whole sentence. Without a start mark: the beginning of the sentence.
export function wordPracticeReturnToStart() {
  if (!practice || practice.loading) return;
  const p = practice;
  const s = p.session;
  s.returnToStart();
  p.jump = { index: s.cursor, atMs: Date.now() };
  const what = s.end !== null ? `循環${describeRange(s)}` : (s.start === null ? '還沒設起點：回到句子開頭' : '接著念整句');
  showGiantHud('↩️', '回到起點', `${describeWord(s.cursor)}｜${what}`, 'border-emerald-400/90');
  syncAudio({ toWord: s.cursor });
}

// Removes the start and the end mark: the whole sentence loops, the playback goes on where it is
export function wordPracticeClearMarks() {
  if (!practice || practice.loading) return;
  const p = practice;
  if (p.session.start === null && p.session.end === null) {
    showGiantHud('ℹ️', '沒有起點或終點可以清除', '', 'border-sky-400/90');
    return;
  }
  refreshCursor();
  p.session.clear();
  showGiantHud('🧹', '已清除起點和終點', '整句循環', 'border-sky-400/90');
  syncAudio({ play: p.playing });
}

// A tap on a word: the playback jumps there and goes on
export function wordPracticeSelectWord(index) {
  if (!practice || practice.loading) return;
  goToWord(index);
}

// The app volume was changed: the loop is built again at the new volume and goes on where it is
// (playing or paused). Returns true when a practice was running.
export function wordPracticeApplyVolume() {
  if (!practice || practice.loading || !practice.session) return false;
  if (practice.clip) syncAudio({ play: practice.playing });
  return true;
}

export function wordPracticeSetSpeed(speedIndex) {
  if (!practice || practice.loading) return;
  const idx = Math.round(Number(speedIndex));
  if (!(idx >= 0 && idx < WORD_SPEED_STEPS.length)) return;
  practice.speedIndex = idx;
  syncAudio();
}

// "練好了": the sentence is marked as mastered (it joins the review mode) and the practice ends.
// Nothing is left to resume.
export function wordPracticeMarkDone() {
  if (!practice || practice.loading) return;
  const index = practice.index;
  clearSavedPractice();
  exitWordPractice({ silent: true });
  // Renders the stage and shows what was done
  setMasteredMarkAt(index, true, true);
}

export function exitWordPractice({ silent = false } = {}) {
  if (!practice) return;
  const p = practice;
  practice = null;
  setPlayerActionInterceptor(null);
  const el = wordAudioEl();
  if (el) {
    try {
      el.pause();
      el.loop = false;
      el.removeAttribute('src');
      el.load();
    } catch (e) {}
  }
  if (p.clip) {
    try { URL.revokeObjectURL(p.clip.url); } catch (e) {}
  }
  try {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  } catch (e) {}
  if (!silent) {
    playCueTone('modeOff');
    showGiantHud('📚', '已結束逐字練習', '回到一般播放', 'border-sky-400/90');
    callbacks.onRender();
  }
}

// The practice belongs to one sentence. When the stage moved to another sentence or pack, or the
// normal player started (a tap in the sentence list…), it ends by itself. Called at the top of the render.
export function syncWordPracticeWithStage() {
  if (!practice) return;
  if (state.currentPack !== practice.pack || state.currentIndex !== practice.index || state.isPlaying) {
    exitWordPractice({ silent: true });
  }
}

export async function enterWordPractice(options = {}) {
  if (practice) return true;
  const pack = state.currentPack;
  const index = state.currentIndex;
  const item = pack?.items?.[index];
  if (!item || !item.audioDataUri) {
    playCueTone('denied');
    showGiantHud('ℹ️', item ? '這一句沒有音檔' : '還沒有教材', '逐字練習需要句子的音檔', 'border-sky-400/90');
    return false;
  }
  // Everything that must happen inside the tap / key press
  unlockiOSAudioAndSpeechSynchronously();
  stopZhAudioPlayback(null);
  primeWordAudio();
  if (state.isPlaying) {
    const trigger = typeof options?.trigger === 'string' && options.trigger ? options.trigger : '逐字練習';
    pausePlaybackInPlace('逐字練習', { trigger });
  }

  const p = {
    pack, index, item, loading: true, loadingText: '正在準備這一句…',
    units: [], source: 'sentence', session: null, speedIndex: 0, playing: false, switching: false,
    samples: null, sampleRate: 0, durationSec: 0, loudness: null,
    // wordStarts: where each word begins in the sentence; clip: the loop clip in use; jump: the last word the user went to
    wordStarts: [], clip: null, jump: null
  };
  practice = p;
  setPlayerActionInterceptor(handleTransportAction);
  callbacks.onRender();

  try {
    const decoded = await decodeItemAudio(item);
    let times = sanitizeWordTimes(item.wordTimes);
    if (!times) {
      p.loadingText = '正在取得每個字的時間（每一句只有第一次需要）…';
      if (practice === p) callbacks.onRender();
      times = await requestWordTimes(item, decoded.durationSec);
      item.wordTimes = times;
      await savePackToDB(pack);
    }
    if (practice !== p) return false; // ended while waiting
    const matched = matchWordsToSentence(item.en, times.words);
    if (!matched.units.length) throw new Error('這一句沒有辨識出任何字');
    p.units = matched.units;
    p.source = matched.source;
    p.samples = decoded.samples;
    p.sampleRate = decoded.sampleRate;
    p.durationSec = decoded.durationSec;
    p.loudness = computeLoudnessFrames(decoded.samples, decoded.sampleRate);
    // The beginning of each word is the same cut a range starting at that word would get
    let latest = 0;
    p.wordStarts = p.units.map((u, i) => {
      latest = Math.max(latest, computeSpanBounds(p.units, i, i, p.durationSec, p.loudness).fromSec);
      return latest;
    });
    const saved = loadSavedPractice();
    const sameSentence = saved && saved.packId === pack.id && saved.index === index;
    p.session = createWordSession(p.units.length, sameSentence ? saved : null);
    p.speedIndex = sameSentence && saved.speedIndex >= 0 && saved.speedIndex < WORD_SPEED_STEPS.length ? Math.round(saved.speedIndex) : 0;
    p.loading = false;
    playCueTone('modeOn');
    const s = p.session;
    const loopText = s.end !== null ? `循環${describeRange(s)}` : (s.start === null ? '整句循環' : `整句循環，從起點（第 ${s.start + 1} 個字）開始`);
    showGiantHud('🔬', '逐字練習', `共 ${p.units.length} 個字｜${loopText}｜${WORD_SPEED_STEPS[p.speedIndex].toFixed(2)}x`, 'border-emerald-400/90');
    syncAudio({ toWord: s.cursor });
    return true;
  } catch (err) {
    if (practice === p) exitWordPractice({ silent: true });
    playCueTone('denied');
    if (typeof window.logDiag === 'function') window.logDiag('WARN', `逐字練習無法開始：${err?.message || err}`);
    showGiantHud('❌', '逐字練習無法開始', err?.message || '請再試一次', 'border-rose-400/90', 4000);
    callbacks.onRender();
    return false;
  }
}

export function toggleWordPractice(options = {}) {
  if (practice) {
    exitWordPractice();
    return Promise.resolve(false);
  }
  return enterWordPractice(options);
}

// EOF: js/word-practice.js
