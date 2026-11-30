// Layer 2: Word-by-word imitation practice ("逐字練習")
//
// One sentence is taken apart into its words. A practice range (start word .. end word, one word by
// default) is replayed without end at a slow speed, which the user raises step by step up to the
// original speed. From there the user can wander to any other word to hear it alone, and come back
// to the practice range at once.
//
// Where each word begins and ends comes from a Whisper request with word timestamps, made once per
// sentence and saved with the pack (item.wordTimes). The loop itself is a small WAV built from the
// sentence's audio (the range plus a short silence) and played by its own <audio loop> element at the
// chosen playback rate, so the browser keeps the pitch and the loop also runs with the screen off.

import {
  state,
  showGiantHud,
  savePackToDB,
  safeStorage,
  stripLineNumber,
  sanitizeWordTimes
} from './state-storage.js';

import {
  getAudioContext,
  playCueTone,
  createSilentWavDataUri,
  unlockiOSAudioAndSpeechSynchronously
} from './audio-processor.js';

import { estimateAudioCost, recordSpend } from './cost.js';
import { pausePlaybackInPlace, setPlayerActionInterceptor } from './player-engine.js';

// Slow to original; the speed key goes up one step and from the original speed back to the slowest
export const WORD_SPEED_STEPS = [0.3, 0.5, 0.75, 0.85, 1.0];
// Pause between two repeats, in real time whatever the speed
export const WORD_LOOP_GAP_SEC = 0.6;
const WORD_PRACTICE_LS_KEY = 'car_shadow_word_practice_v1';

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
// followed by silenceSec of silence. 16-bit mono WAV.
const FADE_SEC = 0.005;
export function buildLoopWav(samples, sampleRate, fromSec, toSec, silenceSec) {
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
    let v = samples[s0 + i];
    if (i < fade) v *= i / fade;
    else if (i >= voiced - fade) v *= (voiced - 1 - i) / fade;
    v = Math.max(-1, Math.min(1, v));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  // The silence is already zero
  return buffer;
}

// Which words are being practised and which one the user is on.
//   start..end   the practice range, replayed in 'range' mode
//   cursor       the word the user is on; in 'roam' mode that one word is replayed, the range untouched
export function createWordSession(count, saved = null) {
  const clamp = (n) => Math.max(0, Math.min(count - 1, Math.round(Number(n) || 0)));
  let start = saved ? clamp(saved.start) : 0;
  let end = saved ? Math.max(start, clamp(saved.end)) : start;
  let cursor = start;
  let mode = 'range';
  return {
    get start() { return start; },
    get end() { return end; },
    get cursor() { return cursor; },
    get mode() { return mode; },
    // The words that are playing now: [first, last]
    span: () => (mode === 'range' ? [start, end] : [cursor, cursor]),
    // Moves to the neighbouring word and plays it alone; false at the first / last word
    step(direction) {
      const next = cursor + (direction < 0 ? -1 : 1);
      if (next < 0 || next > count - 1) return false;
      cursor = next;
      mode = 'roam';
      return true;
    },
    // Tapping a word: go there and play it alone
    select(index) {
      cursor = clamp(index);
      mode = 'roam';
    },
    // The practice range starts over at the word the user is on: that one word
    setStart() {
      start = cursor;
      end = cursor;
      mode = 'range';
    },
    // The practice range is stretched to the word the user is on (before the start: that word becomes the start)
    setEnd() {
      if (cursor >= start) end = cursor;
      else start = cursor;
      cursor = start;
      mode = 'range';
    },
    // Back to the practice range from wherever the user wandered
    returnToRange() {
      cursor = start;
      mode = 'range';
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
const callbacks = { onRender: () => {} };
let audioEventsBound = false;

export function registerWordPracticeCallbacks(cbs = {}) {
  if (typeof cbs.onRender === 'function') callbacks.onRender = cbs.onRender;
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

function describeStatus() {
  const p = practice;
  if (!p) return '';
  if (p.loading) return p.loadingText;
  const s = p.session;
  const range = s.start === s.end ? `第 ${s.start + 1} 個字` : `第 ${s.start + 1}–${s.end + 1} 個字`;
  const speed = `${WORD_SPEED_STEPS[p.speedIndex].toFixed(2)}x`;
  const doing = s.mode === 'range'
    ? `${p.playing ? '重播中' : '已暫停'}｜${speed}`
    : `正在聽第 ${s.cursor + 1} 個字（練習範圍不變）｜${speed}${p.playing ? '' : '｜已暫停'}`;
  return `練習範圍：${range}｜${doing}`;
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
    start: s ? s.start : 0,
    end: s ? s.end : 0,
    cursor: s ? s.cursor : 0,
    mode: s ? s.mode : 'range',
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

function bindAudioEvents(el) {
  if (audioEventsBound) return;
  audioEventsBound = true;
  // Paused or resumed from outside (Control Center, a phone call, the headset): the screen follows
  const follow = () => {
    if (!practice || practice.loading || practice.switching) return;
    const playing = !el.paused;
    if (playing === practice.playing) return;
    practice.playing = playing;
    setMediaSession(playing);
    callbacks.onRender();
  };
  el.addEventListener('pause', follow);
  el.addEventListener('play', follow);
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

// (Re)builds the loop for the words that should be playing now and starts it
function startLoop() {
  const p = practice;
  const el = wordAudioEl();
  if (!p || p.loading || !el) return;
  const [a, b] = p.session.span();
  const speed = WORD_SPEED_STEPS[p.speedIndex];
  const { fromSec, toSec } = computeSpanBounds(p.units, a, b, p.durationSec, p.loudness);
  // The silence is stretched by the playback rate like the rest, so it is written shorter by that much
  const wav = buildLoopWav(p.samples, p.sampleRate, fromSec, toSec, WORD_LOOP_GAP_SEC * speed);
  const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
  const oldUrl = p.blobUrl;
  p.blobUrl = url;
  p.switching = true;
  p.playing = true;
  try {
    el.loop = true;
    el.preservesPitch = true;
    el.webkitPreservesPitch = true;
    el.src = url;
    // Loading a new source puts the rate back to the default one
    el.defaultPlaybackRate = speed;
    el.playbackRate = speed;
    const started = el.play();
    const settle = (ok) => {
      if (practice !== p || p.blobUrl !== url) return;
      p.switching = false;
      if (ok) el.playbackRate = speed;
      else p.playing = false;
      setMediaSession(p.playing);
      callbacks.onRender();
    };
    if (started && started.then) started.then(() => settle(true), () => settle(false));
    else settle(true);
  } catch (e) {
    p.switching = false;
    p.playing = false;
  }
  if (oldUrl) setTimeout(() => { try { URL.revokeObjectURL(oldUrl); } catch (e) {} }, 1500);
  savePractice();
  setMediaSession(p.playing);
  callbacks.onRender();
}

function pauseLoop() {
  const el = wordAudioEl();
  if (!practice || !el) return;
  practice.playing = false;
  try { el.pause(); } catch (e) {}
  setMediaSession(false);
  callbacks.onRender();
}

function resumeLoop() {
  const el = wordAudioEl();
  if (!practice || practice.loading || !el) return;
  if (!practice.blobUrl) {
    startLoop();
    return;
  }
  practice.playing = true;
  const p = el.play();
  if (p && p.catch) p.catch(() => { if (practice) { practice.playing = false; callbacks.onRender(); } });
  setMediaSession(true);
  callbacks.onRender();
}

function describeWord(index) {
  return `第 ${index + 1} 個字：${practice.units[index].text}`;
}

function stepWord(direction) {
  const s = practice.session;
  if (!s.step(direction)) {
    playCueTone('denied');
    showGiantHud('ℹ️', direction < 0 ? '已經是第一個字' : '已經是最後一個字', '', 'border-sky-400/90');
    return;
  }
  showGiantHud(direction < 0 ? '⏮️' : '⏭️', describeWord(s.cursor), '只聽這個字，練習範圍不變', 'border-sky-400/90');
  startLoop();
}

function speedUp() {
  practice.speedIndex = (practice.speedIndex + 1) % WORD_SPEED_STEPS.length;
  const speed = WORD_SPEED_STEPS[practice.speedIndex];
  showGiantHud('⚡', `逐字語速 ${speed.toFixed(2)}x`, practice.speedIndex === WORD_SPEED_STEPS.length - 1 ? '已到原速；再按一次回到最慢' : '熟了再按一次加速', 'border-amber-400/90');
  startLoop();
}

// The transport keys (on-screen buttons, keyboard, remote, the car's media keys) while the practice runs.
// Returns true when the action was taken over.
function handleTransportAction(action) {
  if (!practice) return false;
  if (!['prev', 'next', 'play', 'mediaPlay', 'mediaPause', 'speed', 'restart'].includes(action)) return false;
  if (practice.loading) return true;
  if (action === 'prev') stepWord(-1);
  else if (action === 'next') stepWord(1);
  else if (action === 'speed') speedUp();
  else if (action === 'restart') wordPracticeReturnToRange();
  else if (action === 'mediaPause') pauseLoop();
  else if (action === 'mediaPlay') resumeLoop();
  else if (practice.playing) {
    pauseLoop();
    showGiantHud('⏸️', '暫停重播', '再按一次繼續', 'border-amber-400/90');
  } else {
    resumeLoop();
  }
  return true;
}

export function wordPracticeSetStart() {
  if (!practice || practice.loading) return;
  practice.session.setStart();
  playCueTone('wordStart');
  showGiantHud('🎯', '設為起點', `練習範圍：${describeWord(practice.session.start)}`, 'border-emerald-400/90');
  startLoop();
}

export function wordPracticeSetEnd() {
  if (!practice || practice.loading) return;
  const s = practice.session;
  s.setEnd();
  playCueTone('wordEnd');
  const words = practice.units.slice(s.start, s.end + 1).map((u) => u.text).join(' ');
  showGiantHud('↔️', '設為終點', `練習範圍：第 ${s.start + 1}–${s.end + 1} 個字｜${words}`, 'border-emerald-400/90');
  startLoop();
}

export function wordPracticeReturnToRange() {
  if (!practice || practice.loading) return;
  const s = practice.session;
  s.returnToRange();
  const words = practice.units.slice(s.start, s.end + 1).map((u) => u.text).join(' ');
  showGiantHud('↩️', '回到練習範圍', words, 'border-emerald-400/90');
  startLoop();
}

export function wordPracticeSelectWord(index) {
  if (!practice || practice.loading) return;
  practice.session.select(index);
  startLoop();
}

export function wordPracticeSetSpeed(speedIndex) {
  if (!practice || practice.loading) return;
  const idx = Math.round(Number(speedIndex));
  if (!(idx >= 0 && idx < WORD_SPEED_STEPS.length)) return;
  practice.speedIndex = idx;
  startLoop();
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
  if (p.blobUrl) {
    try { URL.revokeObjectURL(p.blobUrl); } catch (e) {}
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

export async function enterWordPractice() {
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
  primeWordAudio();
  if (state.isPlaying) pausePlaybackInPlace('逐字練習');

  const p = {
    pack, index, item, loading: true, loadingText: '正在準備這一句…',
    units: [], source: 'sentence', session: null, speedIndex: 0, playing: false, switching: false,
    samples: null, sampleRate: 0, durationSec: 0, loudness: null, blobUrl: null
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
    const saved = loadSavedPractice();
    const sameSentence = saved && saved.packId === pack.id && saved.index === index;
    p.session = createWordSession(p.units.length, sameSentence ? saved : null);
    p.speedIndex = sameSentence && saved.speedIndex >= 0 && saved.speedIndex < WORD_SPEED_STEPS.length ? Math.round(saved.speedIndex) : 0;
    p.loading = false;
    playCueTone('modeOn');
    showGiantHud('🔬', '逐字練習', `共 ${p.units.length} 個字｜從 ${WORD_SPEED_STEPS[p.speedIndex].toFixed(2)}x 開始重播`, 'border-emerald-400/90');
    startLoop();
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

export function toggleWordPractice() {
  if (practice) {
    exitWordPractice();
    return Promise.resolve(false);
  }
  return enterWordPractice();
}

// EOF: js/word-practice.js
