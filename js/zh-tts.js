// Layer 1: Gemini 3.8 Chinese TTS Synthesis, IndexedDB Audio Cache,
// Background Prefetcher & Volume-Scaled <audio>/WebAudio Playback

import {
  state,
  openDatabase,
  STORE_ZH_TTS_CACHE,
  ZH_TTS_DEFAULT_MODEL,
  ZH_TTS_DEFAULT_VOICE,
  ZH_TTS_MODELS,
  appVolumeGain
} from './state-storage.js';

import {
  getAudioContext,
  wavBytesToBlobUrlAtVolume,
  unlockiOSAudioAndSpeechSynchronously
} from './audio-processor.js';

import { estimateCost, recordSpend } from './cost.js';

// ==========================================
// CONSTANTS & CURATED VOICE LIST
// ==========================================
export const ZH_TTS_STYLE_PROMPT = 'Taiwanese Mandarin (zh-TW) accent, clear, natural, calm everyday tone, moderate pace';
const ZH_TTS_CACHE_SCHEMA_VERSION = 'v1';
const ZH_TTS_MAX_TEXT_CHARS = 1800;
const ZH_TTS_MEMORY_CACHE_MAX = 60;
const ZH_TTS_IDB_CACHE_MAX = 1500;
const ZH_TTS_NETWORK_TIMEOUT_MS = 28000;
const ZH_TTS_RATE_LIMIT_COOLDOWN_MS = 45000;
const ZH_TTS_TRANSIENT_ERR_COOLDOWN_MS = 8000;

export const ZH_TTS_VOICES = [
  { id: 'Kore', label: 'Kore（女聲・清晰沉穩，預設）' },
  { id: 'Aoede', label: 'Aoede（女聲・自然輕快）' },
  { id: 'Leda', label: 'Leda（女聲・年輕親切）' },
  { id: 'Sulafat', label: 'Sulafat（女聲・溫暖柔和）' },
  { id: 'Zephyr', label: 'Zephyr（女聲・明亮）' },
  { id: 'Puck', label: 'Puck（男聲・活潑自然）' },
  { id: 'Charon', label: 'Charon（男聲・穩重知性）' },
  { id: 'Orus', label: 'Orus（男聲・清晰有力）' }
];

// ==========================================
// RUNTIME STATE (MEMORY CACHE, COOLDOWN, SCHEMA SELF-HEALING)
// ==========================================
// L1 LRU cache: key -> { key, text, model, voice, wavBytes: Uint8Array, durationSec, lastUsedAt }
const memoryCache = new Map();
// Deduplicates concurrent synthesis requests for the same cache key
const inFlightByKey = new Map();

// Runtime schema compatibility flags (reset when key changes)
let runtimeKeyFp = '';
let omitSpeechMetadata = false;
let useDirectVoiceField = false;
let authDisabledForKeyFp = '';
let rateLimitCooldownUntilMs = 0;
let lastFailureReason = '';
let lastFailureCode = '';
let builtInVoiceFallbackNeeded = false;

// Sequential background prefetch queue (max concurrency 1 to stay friendly with Gemini free-tier RPM)
const prefetchQueue = [];
const prefetchQueuedKeys = new Set();
let prefetchWorkerRunning = false;

function keyFingerprint(key) {
  const s = String(key || '').trim();
  return s ? `${s.length}:${s.slice(-8)}` : '';
}

function syncRuntimeKeyFp(cleanKey) {
  const fp = keyFingerprint(cleanKey);
  if (fp !== runtimeKeyFp) {
    runtimeKeyFp = fp;
    omitSpeechMetadata = false;
    useDirectVoiceField = false;
    if (authDisabledForKeyFp && authDisabledForKeyFp !== fp) {
      authDisabledForKeyFp = '';
    }
    rateLimitCooldownUntilMs = 0;
    lastFailureReason = '';
    lastFailureCode = '';
    builtInVoiceFallbackNeeded = false;
  }
  return fp;
}

export function resetZhTtsRuntimeState() {
  omitSpeechMetadata = false;
  useDirectVoiceField = false;
  authDisabledForKeyFp = '';
  rateLimitCooldownUntilMs = 0;
  lastFailureReason = '';
  lastFailureCode = '';
  builtInVoiceFallbackNeeded = false;
}

export function noteGeminiZhTtsFallback() {
  builtInVoiceFallbackNeeded = true;
}

export function isBuiltInVoiceFallbackNeeded() {
  return builtInVoiceFallbackNeeded;
}

// ==========================================
// CONFIGURATION & STATUS HELPERS
// ==========================================
export function getZhTtsSettings() {
  const cfg = state.aiConfig || {};
  const geminiKey = String(cfg.geminiKey || '').trim();
  const engine = cfg.zhTtsEngine === 'builtin' ? 'builtin' : 'gemini';
  const model = ZH_TTS_MODELS.includes(cfg.zhTtsModel) ? cfg.zhTtsModel : ZH_TTS_DEFAULT_MODEL;
  const voice = String(cfg.zhTtsVoice || '').trim() || ZH_TTS_DEFAULT_VOICE;
  return { engine, model, voice, geminiKey };
}

export function isGeminiZhTtsConfigured() {
  const { engine, geminiKey } = getZhTtsSettings();
  return engine !== 'builtin' && Boolean(geminiKey);
}

export function isGeminiZhTtsCoolingDown() {
  const { geminiKey } = getZhTtsSettings();
  const fp = syncRuntimeKeyFp(geminiKey);
  if (authDisabledForKeyFp && authDisabledForKeyFp === fp) {
    return {
      coolingDown: true,
      code: 'auth',
      reason: lastFailureReason || 'Gemini 金鑰無法使用 TTS',
      remainingMs: Infinity
    };
  }
  const left = rateLimitCooldownUntilMs - Date.now();
  if (left > 0) {
    return {
      coolingDown: true,
      code: lastFailureCode || 'cooldown',
      reason: lastFailureReason || '暫時冷卻中',
      remainingMs: left
    };
  }
  return { coolingDown: false, code: '', reason: '', remainingMs: 0 };
}

export function describeZhTtsConfig() {
  const { engine, model, voice, geminiKey } = getZhTtsSettings();
  if (engine === 'builtin') return '手機內建語音（手動指定）';
  if (!geminiKey) return '手機內建語音（未填 Gemini 金鑰）';
  const cd = isGeminiZhTtsCoolingDown();
  const suffix = cd.coolingDown ? `｜暫退回內建（${cd.reason}）` : '';
  return `Gemini 3.8 (${model} / ${voice}，失敗退回內建)${suffix}`;
}

// ==========================================
// TEXT SANITIZATION & DETERMINISTIC CACHE KEY
// ==========================================
export function sanitizeChineseTextForTts(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  // Gemini 3.8 TTS interprets angle brackets (<...>) as inline vocal tags (<laugh>, <sigh>, etc.),
  // so convert them to full-width brackets to guarantee verbatim recitation.
  let cleaned = raw
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/</g, '＜')
    .replace(/>/g, '＞')
    .replace(/&/g, ' 和 ');
  try {
    cleaned = cleaned.replace(/\p{Extended_Pictographic}/gu, ' ');
  } catch (e) {}
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  if (cleaned.length > ZH_TTS_MAX_TEXT_CHARS) {
    cleaned = cleaned.slice(0, ZH_TTS_MAX_TEXT_CHARS).trim();
  }
  return cleaned;
}

// Fast deterministic 64-bit FNV-1a (two 32-bit halves) so cache keys work synchronously everywhere
function hashString64Hex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch & 0xff;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (ch >>> 8) ^ (ch & 0xff);
    h2 = Math.imul(h2, 0x01000193);
    h2 ^= (h1 >>> 13);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function buildZhTtsCacheKey(text, opts = {}) {
  const cleanText = sanitizeChineseTextForTts(text);
  if (!cleanText) return '';
  const defaults = getZhTtsSettings();
  const model = opts.model || defaults.model;
  const voice = opts.voice || defaults.voice;
  const style = opts.style !== undefined ? String(opts.style || '') : ZH_TTS_STYLE_PROMPT;
  const payload = `${ZH_TTS_CACHE_SCHEMA_VERSION}|${model}|${voice}|${style}|${cleanText}`;
  return `zhtts_${ZH_TTS_CACHE_SCHEMA_VERSION}_${cleanText.length}_${hashString64Hex(payload)}`;
}

// ==========================================
// WAV PARSING & RAW PCM16 WRAPPING
// ==========================================
// Walks RIFF chunks cleanly (supports extra metadata chunks, not just fixed 44-byte headers).
export function parseWavPcm16Info(bytes) {
  const u8 = bytes instanceof Uint8Array
    ? bytes
    : (bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null);
  if (!u8 || u8.byteLength < 44) return null;
  const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataBytes = 0;
  let pos = 12;
  while (pos + 8 <= u8.byteLength) {
    const id = tag(pos);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ' && size >= 16 && body + 16 <= u8.byteLength) {
      audioFormat = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataOffset = body;
      dataBytes = Math.min(size, Math.max(0, u8.byteLength - body));
      break;
    }
    pos = body + size + (size % 2);
  }
  if (audioFormat !== 1 || channels < 1 || sampleRate < 4000 || bitsPerSample !== 16 || dataOffset < 0 || dataBytes < 32) {
    return null;
  }
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  return {
    sampleRate,
    channels,
    bitsPerSample,
    dataOffset,
    dataBytes,
    durationSec: dataBytes / byteRate
  };
}

export function wrapPcm16ToWav(pcmBytes, sampleRate = 24000, channels = 1) {
  const pcm = pcmBytes instanceof Uint8Array
    ? pcmBytes
    : new Uint8Array(pcmBytes || 0);
  const rate = Number.isFinite(Number(sampleRate)) && Number(sampleRate) >= 8000 ? Math.round(Number(sampleRate)) : 24000;
  const ch = channels === 2 ? 2 : 1;
  const byteLength = pcm.byteLength - (pcm.byteLength % (2 * ch));
  const out = new Uint8Array(44 + byteLength);
  const view = new DataView(out.buffer);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, ch, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * ch * 2, true);
  view.setUint16(32, ch * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, byteLength, true);
  out.set(pcm.subarray(0, byteLength), 44);
  return out;
}

function base64ToUint8Array(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// Normalizes inlineData from Gemini TTS (standard audio/wav or raw audio/L16 PCM) into a validated PCM16 WAV Uint8Array.
export function normalizeGeminiAudioToWav(base64Data, mimeType = '') {
  const raw = base64ToUint8Array(base64Data);
  if (raw.byteLength < 64) {
    throw new Error('Gemini 回傳的音訊內容過短');
  }
  const existing = parseWavPcm16Info(raw);
  if (existing) {
    return { wavBytes: raw, durationSec: existing.durationSec, sampleRate: existing.sampleRate };
  }
  // If Gemini returned headerless raw PCM (audio/L16;codec=pcm;rate=24000 or audio/pcm)
  const mime = String(mimeType || '').toLowerCase();
  if (!mime || /l16|pcm/i.test(mime)) {
    const rateMatch = /rate=(\d+)/i.exec(mime);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    const wrapped = wrapPcm16ToWav(raw, sampleRate, 1);
    const info = parseWavPcm16Info(wrapped);
    if (!info) throw new Error('無法封裝 Gemini PCM 音訊');
    return { wavBytes: wrapped, durationSec: info.durationSec, sampleRate: info.sampleRate };
  }
  throw new Error(`不支援的音訊格式 (${mimeType || '未知'})`);
}

// ==========================================
// TWO-TIER CACHE (L1 MEMORY LRU + L2 INDEXEDDB)
// ==========================================
function touchMemoryCache(entry) {
  if (!entry || !entry.key) return;
  if (memoryCache.has(entry.key)) memoryCache.delete(entry.key);
  memoryCache.set(entry.key, entry);
  while (memoryCache.size > ZH_TTS_MEMORY_CACHE_MAX) {
    const oldestKey = memoryCache.keys().next().value;
    memoryCache.delete(oldestKey);
  }
}

export function peekCachedZhTtsSync(text, opts = {}) {
  const key = buildZhTtsCacheKey(text, opts);
  if (!key) return null;
  const hit = memoryCache.get(key);
  if (!hit) return null;
  hit.lastUsedAt = Date.now();
  touchMemoryCache(hit);
  return hit;
}

export async function getCachedZhTts(text, opts = {}) {
  const key = buildZhTtsCacheKey(text, opts);
  if (!key) return null;
  const mem = memoryCache.get(key);
  if (mem) {
    mem.lastUsedAt = Date.now();
    touchMemoryCache(mem);
    return mem;
  }
  const db = await openDatabase();
  if (!db || !db.objectStoreNames.contains(STORE_ZH_TTS_CACHE)) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_ZH_TTS_CACHE], 'readonly');
      const req = tx.objectStore(STORE_ZH_TTS_CACHE).get(key);
      req.onsuccess = () => {
        const rec = req.result;
        if (!rec || !rec.wavBuffer) return resolve(null);
        const wavBytes = rec.wavBuffer instanceof Uint8Array
          ? rec.wavBuffer
          : new Uint8Array(rec.wavBuffer);
        const info = parseWavPcm16Info(wavBytes);
        if (!info) return resolve(null);
        const entry = {
          key: rec.key,
          text: rec.text || '',
          model: rec.model || '',
          voice: rec.voice || '',
          wavBytes,
          durationSec: Number(rec.durationSec) || info.durationSec,
          createdAt: rec.createdAt || Date.now(),
          lastUsedAt: Date.now()
        };
        touchMemoryCache(entry);
        resolve(entry);
      };
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

async function trimIdbCacheIfNeeded(db) {
  try {
    const tx = db.transaction([STORE_ZH_TTS_CACHE], 'readwrite');
    const store = tx.objectStore(STORE_ZH_TTS_CACHE);
    const countReq = store.count();
    countReq.onsuccess = () => {
      const total = Number(countReq.result) || 0;
      if (total <= ZH_TTS_IDB_CACHE_MAX) return;
      const toDrop = total - Math.floor(ZH_TTS_IDB_CACHE_MAX * 0.85);
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const rows = (allReq.result || [])
          .map((r) => ({ key: r.key, ts: Number(r.lastUsedAt || r.createdAt) || 0 }))
          .sort((a, b) => a.ts - b.ts);
        for (let i = 0; i < Math.min(toDrop, rows.length); i++) {
          try { store.delete(rows[i].key); } catch (e) {}
        }
      };
    };
  } catch (e) {}
}

async function putCachedZhTts(entry) {
  if (!entry || !entry.key || !entry.wavBytes) return false;
  touchMemoryCache(entry);
  const db = await openDatabase();
  if (!db || !db.objectStoreNames.contains(STORE_ZH_TTS_CACHE)) return false;
  const wavCopy = entry.wavBytes.slice();
  const record = {
    key: entry.key,
    text: entry.text || '',
    model: entry.model || '',
    voice: entry.voice || '',
    durationSec: Number(entry.durationSec) || 0,
    sizeBytes: wavCopy.byteLength,
    wavBuffer: wavCopy.buffer,
    createdAt: entry.createdAt || Date.now(),
    lastUsedAt: Date.now()
  };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const tx = db.transaction([STORE_ZH_TTS_CACHE], 'readwrite');
      tx.objectStore(STORE_ZH_TTS_CACHE).put(record);
      tx.oncomplete = () => {
        trimIdbCacheIfNeeded(db);
        finish(true);
      };
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch (e) {
      finish(false);
    }
  });
}

export async function getZhTtsCacheStats() {
  const db = await openDatabase();
  if (!db || !db.objectStoreNames.contains(STORE_ZH_TTS_CACHE)) {
    let memBytes = 0;
    memoryCache.forEach((v) => { memBytes += v?.wavBytes?.byteLength || 0; });
    return { count: memoryCache.size, totalBytes: memBytes };
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_ZH_TTS_CACHE], 'readonly');
      const req = tx.objectStore(STORE_ZH_TTS_CACHE).getAll();
      req.onsuccess = () => {
        const rows = req.result || [];
        let totalBytes = 0;
        rows.forEach((r) => {
          totalBytes += Number(r?.sizeBytes) || (r?.wavBuffer?.byteLength || 0);
        });
        resolve({ count: rows.length, totalBytes });
      };
      req.onerror = () => resolve({ count: memoryCache.size, totalBytes: 0 });
    } catch (e) {
      resolve({ count: memoryCache.size, totalBytes: 0 });
    }
  });
}

export async function clearZhTtsCache() {
  memoryCache.clear();
  const db = await openDatabase();
  if (!db || !db.objectStoreNames.contains(STORE_ZH_TTS_CACHE)) return true;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_ZH_TTS_CACHE], 'readwrite');
      tx.objectStore(STORE_ZH_TTS_CACHE).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
}

// ==========================================
// GEMINI 3.8 TTS REST CALL
// ==========================================
function buildGeminiTtsRequestBody(cleanText, { voice, style, skipMetadata, directVoice }) {
  const part = { text: cleanText };
  if (style && !skipMetadata) {
    part.speechMetadata = { style };
  }
  const voiceConfig = directVoice
    ? { voice }
    : { prebuiltVoiceConfig: { voiceName: voice } };
  // Gemini 3.8 TTS rejects temperature / topP / topK / candidateCount / systemInstruction with 400
  return {
    contents: [{ role: 'user', parts: [part] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig }
    }
  };
}

async function fetchGeminiTtsOnce(model, cleanKey, body, timeoutMs = ZH_TTS_NETWORK_TIMEOUT_MS) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl?.signal
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

function findInlineAudioPart(data) {
  const candidates = Array.isArray(data?.candidates) ? data.candidates : [];
  for (const cand of candidates) {
    const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
    for (const p of parts) {
      const inline = p?.inlineData || p?.inline_data;
      if (inline && typeof inline.data === 'string' && inline.data.length > 0) {
        return {
          data: inline.data,
          mimeType: inline.mimeType || inline.mime_type || ''
        };
      }
    }
  }
  return null;
}

async function requestGeminiZhTtsAudio(cleanText, { model, voice, style, cleanKey, timeoutMs }) {
  const fp = syncRuntimeKeyFp(cleanKey);
  const candidateModels = model === ZH_TTS_DEFAULT_MODEL
    ? [ZH_TTS_DEFAULT_MODEL, 'gemini-3.8-flash-tts']
    : [model];

  let lastErr = null;
  for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
    const activeModel = candidateModels[mIdx];
    let skipMetadata = omitSpeechMetadata;
    let directVoice = useDirectVoiceField;

    for (let schemaTry = 0; schemaTry < 3; schemaTry++) {
      const body = buildGeminiTtsRequestBody(cleanText, { voice, style, skipMetadata, directVoice });
      let res;
      let data;
      try {
        ({ res, data } = await fetchGeminiTtsOnce(activeModel, cleanKey, body, timeoutMs));
      } catch (err) {
        const isAbort = err?.name === 'AbortError';
        const wrapped = new Error(isAbort ? 'Gemini 中文語音請求逾時' : (err?.message || '網路連線失敗'));
        wrapped.code = isAbort ? 'timeout' : 'network';
        throw wrapped;
      }

      if (res.ok) {
        const audioPart = findInlineAudioPart(data);
        if (!audioPart) {
          const reason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || '空內容';
          const err = new Error(`Gemini 沒有回傳音訊（${reason}）`);
          err.code = 'empty';
          throw err;
        }
        const normalized = normalizeGeminiAudioToWav(audioPart.data, audioPart.mimeType);
        // Record estimated cost in the app's monthly ledger
        const meta = data?.usageMetadata;
        const inputTokens = Number.isFinite(meta?.promptTokenCount)
          ? meta.promptTokenCount
          : Math.max(1, Math.ceil(cleanText.length * 1.5));
        const reportedOut = (Number(meta?.candidatesTokenCount) || 0) + (Number(meta?.thoughtsTokenCount) || 0);
        // Gemini 3.8 TTS bills 25 audio tokens per second of generated audio
        const outputTokens = reportedOut > 0 ? reportedOut : Math.max(1, Math.round(normalized.durationSec * 25));
        const cost = estimateCost(activeModel, {
          requests: 1,
          unreportedRequests: 0,
          inputTokens,
          outputTokens
        });
        recordSpend('zhTts', cost);
        builtInVoiceFallbackNeeded = false;
        return {
          wavBytes: normalized.wavBytes,
          durationSec: normalized.durationSec,
          modelUsed: activeModel,
          voice
        };
      }

      const errMsg = String(data?.error?.message || `HTTP ${res.status}`);
      if (res.status === 400) {
        if (!skipMetadata && /speechMetadata|speech_metadata/i.test(errMsg)) {
          skipMetadata = true;
          omitSpeechMetadata = true;
          continue;
        }
        if (!directVoice && /prebuiltVoiceConfig|voiceName/i.test(errMsg)) {
          directVoice = true;
          useDirectVoiceField = true;
          continue;
        }
        if (directVoice && /voiceConfig\.voice|Unknown name "voice"/i.test(errMsg)) {
          directVoice = false;
          useDirectVoiceField = false;
          continue;
        }
      }

      if (res.status === 404 && mIdx + 1 < candidateModels.length) {
        lastErr = new Error(errMsg);
        break; // try fallback TTS model
      }

      const err = new Error(errMsg);
      err.status = res.status;
      if (res.status === 429) {
        err.code = 'rate_limit';
        rateLimitCooldownUntilMs = Date.now() + ZH_TTS_RATE_LIMIT_COOLDOWN_MS;
        lastFailureCode = 'rate_limit';
        lastFailureReason = '達請求頻率上限 (429)';
      } else if (res.status === 401 || res.status === 403 || /api key not valid|api key expired|API_KEY_INVALID/i.test(errMsg)) {
        err.code = 'auth';
        authDisabledForKeyFp = fp;
        lastFailureCode = 'auth';
        lastFailureReason = 'Gemini 金鑰無效或無權限';
      } else if (res.status >= 500) {
        err.code = 'server';
        rateLimitCooldownUntilMs = Date.now() + ZH_TTS_TRANSIENT_ERR_COOLDOWN_MS;
        lastFailureCode = 'server';
        lastFailureReason = `伺服器暫時異常 (${res.status})`;
      } else {
        err.code = 'api_error';
      }
      throw err;
    }
  }
  throw lastErr || new Error('Gemini 中文語音呼叫失敗');
}

// ==========================================
// PUBLIC CACHE-FIRST SYNTHESIS & PREFETCH
// ==========================================
// Returns:
//   { ok: true, wavBytes, durationSec, model, voice, fromCache, elapsedMs }
//   { ok: false, code, reason, timedOut }
export async function getOrSynthesizeZhTts(text, opts = {}) {
  const cleanText = sanitizeChineseTextForTts(text);
  if (!cleanText) {
    return { ok: false, code: 'empty_text', reason: '沒有可唸的中文', timedOut: false };
  }
  const settings = getZhTtsSettings();
  const model = opts.model || settings.model;
  const voice = opts.voice || settings.voice;
  const style = opts.style !== undefined ? String(opts.style || '') : ZH_TTS_STYLE_PROMPT;
  const cleanKey = (opts.geminiKey !== undefined ? String(opts.geminiKey || '') : settings.geminiKey).trim();
  const forceRefresh = Boolean(opts.forceRefresh);
  const allowNetwork = opts.allowNetwork !== false;
  const waitTimeoutMs = Number(opts.waitTimeoutMs) > 0 ? Number(opts.waitTimeoutMs) : 0;
  const networkTimeoutMs = Number(opts.networkTimeoutMs) > 0 ? Number(opts.networkTimeoutMs) : ZH_TTS_NETWORK_TIMEOUT_MS;

  if (!opts.ignoreEngineSetting && settings.engine === 'builtin') {
    return { ok: false, code: 'disabled', reason: '已設定為僅使用內建語音', timedOut: false };
  }

  const key = buildZhTtsCacheKey(cleanText, { model, voice, style });
  const startedAt = Date.now();

  if (!forceRefresh) {
    const cached = await getCachedZhTts(cleanText, { model, voice, style });
    if (cached && cached.wavBytes) {
      return {
        ok: true,
        wavBytes: cached.wavBytes,
        durationSec: cached.durationSec,
        model: cached.model || model,
        voice: cached.voice || voice,
        fromCache: true,
        elapsedMs: Date.now() - startedAt
      };
    }
  }

  if (!allowNetwork) {
    return { ok: false, code: 'cache_miss', reason: '本機尚無快取', timedOut: false };
  }
  if (!cleanKey) {
    return { ok: false, code: 'no_key', reason: '未設定 Gemini 金鑰', timedOut: false };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, code: 'offline', reason: '目前離線且沒有快取', timedOut: false };
  }
  const cd = isGeminiZhTtsCoolingDown();
  if (cd.coolingDown && !opts.bypassCooldown) {
    return { ok: false, code: cd.code, reason: cd.reason, timedOut: false };
  }

  let promise = !forceRefresh ? inFlightByKey.get(key) : null;
  if (!promise) {
    promise = (async () => {
      const generated = await requestGeminiZhTtsAudio(cleanText, {
        model,
        voice,
        style,
        cleanKey,
        timeoutMs: networkTimeoutMs
      });
      const entry = {
        key,
        text: cleanText,
        model: generated.modelUsed,
        voice: generated.voice,
        wavBytes: generated.wavBytes,
        durationSec: generated.durationSec,
        createdAt: Date.now(),
        lastUsedAt: Date.now()
      };
      await putCachedZhTts(entry);
      return entry;
    })().finally(() => {
      if (inFlightByKey.get(key) === promise) inFlightByKey.delete(key);
    });
    inFlightByKey.set(key, promise);
  }

  try {
    let entry;
    if (waitTimeoutMs > 0) {
      let timerId = null;
      entry = await Promise.race([
        promise,
        new Promise((_, reject) => {
          timerId = setTimeout(() => {
            const err = new Error(`等待 Gemini 語音超過 ${Math.round(waitTimeoutMs / 1000)} 秒`);
            err.code = 'wait_timeout';
            reject(err);
          }, waitTimeoutMs);
        })
      ]).finally(() => {
        if (timerId) clearTimeout(timerId);
      });
    } else {
      entry = await promise;
    }
    return {
      ok: true,
      wavBytes: entry.wavBytes,
      durationSec: entry.durationSec,
      model: entry.model || model,
      voice: entry.voice || voice,
      fromCache: false,
      elapsedMs: Date.now() - startedAt
    };
  } catch (err) {
    const code = err?.code || 'error';
    return {
      ok: false,
      code,
      reason: err?.message || 'Gemini 中文語音失敗',
      timedOut: code === 'wait_timeout' || code === 'timeout'
    };
  }
}

async function runPrefetchWorker() {
  if (prefetchWorkerRunning) return;
  prefetchWorkerRunning = true;
  try {
    while (prefetchQueue.length > 0) {
      if (!isGeminiZhTtsConfigured()) break;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
      if (isGeminiZhTtsCoolingDown().coolingDown) break;
      const item = prefetchQueue.shift();
      if (!item) continue;
      prefetchQueuedKeys.delete(item.key);
      if (memoryCache.has(item.key) || inFlightByKey.has(item.key)) continue;
      const res = await getOrSynthesizeZhTts(item.text, {
        model: item.model,
        voice: item.voice
      });
      if (!res.ok && (res.code === 'rate_limit' || res.code === 'auth' || res.code === 'offline')) {
        break;
      }
    }
  } finally {
    prefetchWorkerRunning = false;
  }
}

// Queues upcoming Chinese texts for gentle sequential background synthesis (1 at a time).
export function prefetchZhTtsTexts(texts) {
  if (!isGeminiZhTtsConfigured()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (isGeminiZhTtsCoolingDown().coolingDown) return;
  const { model, voice } = getZhTtsSettings();
  const list = Array.isArray(texts) ? texts : [texts];
  // Put newly requested priority texts at the front (e.g. current sentence before next sentences)
  const fresh = [];
  for (const raw of list) {
    const cleanText = sanitizeChineseTextForTts(raw);
    if (!cleanText) continue;
    const key = buildZhTtsCacheKey(cleanText, { model, voice });
    if (!key || memoryCache.has(key) || inFlightByKey.has(key) || prefetchQueuedKeys.has(key)) continue;
    prefetchQueuedKeys.add(key);
    fresh.push({ key, text: cleanText, model, voice });
  }
  if (!fresh.length) return;
  // Cap backlog so rapid skipping never leaves a huge stale queue
  while (prefetchQueue.length > 4) {
    const dropped = prefetchQueue.pop();
    if (dropped) prefetchQueuedKeys.delete(dropped.key);
  }
  prefetchQueue.unshift(...fresh);
  runPrefetchWorker();
}

// ==========================================
// UNIFIED <audio id="zhTtsAudio"> + WEBAUDIO PLAYBACK
// ==========================================
let activePlayback = null; // { id, owner, wavBytes, durationSec, blobUrl, usingWebAudio, webSrc, webCtx, webGain, webStartCtxTime, webStartOffset, ignorePauseUntil, safetyTimerId, finish, onExternalPause }
let playbackSeq = 0;

function zhAudioEl() {
  return document.getElementById('zhTtsAudio');
}

// Must be called synchronously inside a user gesture before awaiting async synthesis (e.g. AI explain button).
export function unlockZhTtsAudioForGesture() {
  unlockiOSAudioAndSpeechSynchronously();
}

export function getActiveZhAudioOwner() {
  return activePlayback ? activePlayback.owner : '';
}

export function describeZhTtsAudioStatus() {
  const el = zhAudioEl();
  if (!el) return '';
  if (!activePlayback) return '';
  const cur = getActiveZhAudioTimeSec();
  const dur = Number(activePlayback.durationSec) || Number(el.duration) || 0;
  const ch = activePlayback.usingWebAudio ? 'WebAudio' : 'audio';
  return `zhTts(${activePlayback.owner}/${ch} ${cur.toFixed(1)}/${dur.toFixed(1)}s)`;
}

function getActiveZhAudioTimeSec() {
  const pb = activePlayback;
  if (!pb) return 0;
  if (pb.usingWebAudio && pb.webCtx) {
    const elapsed = pb.webCtx.state === 'running' ? Math.max(0, pb.webCtx.currentTime - pb.webStartCtxTime) : 0;
    return Math.min(pb.durationSec || Infinity, pb.webStartOffset + elapsed);
  }
  const el = zhAudioEl();
  return el ? (Number(el.currentTime) || 0) : 0;
}

function cleanupPlaybackResources(pb) {
  if (!pb) return;
  clearTimeout(pb.safetyTimerId);
  clearInterval(pb.pollId);
  const el = zhAudioEl();
  if (el && pb.listeners) {
    pb.listeners.forEach(([ev, fn]) => {
      try { el.removeEventListener(ev, fn); } catch (e) {}
    });
    pb.listeners = null;
  }
  if (el && !pb.usingWebAudio && !el.paused) {
    pb.ignorePauseUntil = Date.now() + 600;
    try { el.pause(); } catch (e) {}
  }
  if (pb.webSrc) {
    try { pb.webSrc.onended = null; } catch (e) {}
    try { pb.webSrc.stop(); } catch (e) {}
    pb.webSrc = null;
    pb.webGain = null;
    pb.webCtx = null;
  }
  if (pb.blobUrl && pb.blobUrl.startsWith('blob:')) {
    const urlToRevoke = pb.blobUrl;
    pb.blobUrl = '';
    setTimeout(() => { try { URL.revokeObjectURL(urlToRevoke); } catch (e) {} }, 1200);
  }
}

export function stopZhAudioPlayback(ownerFilter = null) {
  const pb = activePlayback;
  if (!pb) return false;
  if (ownerFilter && pb.owner !== ownerFilter) return false;
  activePlayback = null;
  pb.stopped = true;
  cleanupPlaybackResources(pb);
  if (!pb.settled) {
    pb.settled = true;
    try { pb.onStop?.(); } catch (e) {}
  }
  return true;
}

async function startWebAudioPlaybackFallback(pb, wavBytes, offsetSec) {
  const ctx = getAudioContext();
  if (!ctx) return false;
  if (ctx.state !== 'running') {
    try {
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 450))]);
    } catch (e) {}
  }
  if (activePlayback !== pb || pb.stopped || ctx.state !== 'running') return false;
  const copy = wavBytes.slice();
  let audioBuf;
  try {
    audioBuf = await new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(copy.buffer, resolve, reject);
      if (p && typeof p.catch === 'function') p.catch(reject);
    });
  } catch (e) {
    return false;
  }
  if (activePlayback !== pb || pb.stopped) return false;
  const src = ctx.createBufferSource();
  src.buffer = audioBuf;
  const gainNode = ctx.createGain();
  gainNode.gain.value = appVolumeGain();
  src.connect(gainNode);
  gainNode.connect(ctx.destination);
  const clampedOffset = Math.min(Math.max(0, audioBuf.duration - 0.05), Math.max(0, offsetSec));
  pb.usingWebAudio = true;
  pb.webSrc = src;
  pb.webCtx = ctx;
  pb.webGain = gainNode;
  pb.webStartCtxTime = ctx.currentTime;
  pb.webStartOffset = clampedOffset;
  pb.durationSec = audioBuf.duration || pb.durationSec;
  src.onended = () => {
    if (activePlayback === pb && !pb.stopped) {
      pb.finish('ended');
    }
  };
  src.start(0, clampedOffset);
  return true;
}

export function playZhAudioClip(wavBytes, {
  owner = 'gap',
  offsetSec = 0,
  durationSec = 0,
  onEnded = null,
  onError = null,
  onStop = null,
  onExternalPause = null
} = {}) {
  stopZhAudioPlayback(null);

  const info = parseWavPcm16Info(wavBytes);
  const clipDuration = Number(durationSec) || info?.durationSec || 3.0;
  const startOffset = Math.max(0, Math.min(Math.max(0, clipDuration - 0.08), Number(offsetSec) || 0));

  const pb = {
    id: ++playbackSeq,
    owner,
    wavBytes,
    durationSec: clipDuration,
    blobUrl: '',
    usingWebAudio: false,
    webSrc: null,
    webCtx: null,
    webGain: null,
    webStartCtxTime: 0,
    webStartOffset: startOffset,
    ignorePauseUntil: Date.now() + 700,
    listeners: [],
    safetyTimerId: null,
    pollId: null,
    stopped: false,
    settled: false,
    onStop,
    onExternalPause,
    finish(outcome, errMsg = '') {
      if (pb.settled) return;
      pb.settled = true;
      if (activePlayback === pb) activePlayback = null;
      cleanupPlaybackResources(pb);
      if (outcome === 'ended') {
        try { onEnded?.(); } catch (e) {}
      } else if (outcome === 'error') {
        try { onError?.(errMsg); } catch (e) {}
      }
    }
  };
  activePlayback = pb;

  const armSafetyTimer = (remSec) => {
    clearTimeout(pb.safetyTimerId);
    const maxWaitMs = Math.max(8000, Math.min(180000, Math.ceil((remSec + 6) * 1000)));
    pb.safetyTimerId = setTimeout(() => {
      if (activePlayback === pb && !pb.stopped) {
        pb.finish('error', '中文音檔播放逾時');
      }
    }, maxWaitMs);
  };
  armSafetyTimer(Math.max(1, clipDuration - startOffset));

  const el = zhAudioEl();
  let webAudioFallbackStarted = false;
  const tryWebAudioOrFail = (reason) => {
    if (webAudioFallbackStarted || activePlayback !== pb || pb.stopped || pb.settled) return;
    webAudioFallbackStarted = true;
    startWebAudioPlaybackFallback(pb, wavBytes, startOffset).then((ok) => {
      if (!ok && activePlayback === pb && !pb.stopped) {
        pb.finish('error', reason);
      }
    });
  };

  if (!el) {
    tryWebAudioOrFail('找不到中文音訊元素');
  } else {
    const startOnElement = (targetOffset) => {
      if (activePlayback !== pb || pb.stopped) return;
      const gain = appVolumeGain();
      const made = wavBytesToBlobUrlAtVolume(wavBytes, gain, 'audio/wav');
      if (!made.url) {
        tryWebAudioOrFail('無法建立中文音訊 Blob');
        return;
      }
      if (pb.blobUrl && pb.blobUrl.startsWith('blob:')) {
        try { URL.revokeObjectURL(pb.blobUrl); } catch (e) {}
      }
      pb.blobUrl = made.url;
      pb.loadedGain = gain;
      pb.ignorePauseUntil = Date.now() + 700;

      // Detach any old listeners before re-attaching (used when volume updates mid-clip)
      if (pb.listeners.length) {
        pb.listeners.forEach(([ev, fn]) => {
          try { el.removeEventListener(ev, fn); } catch (e) {}
        });
        pb.listeners = [];
      }
      const listen = (ev, fn, opts) => {
        el.addEventListener(ev, fn, opts);
        pb.listeners.push([ev, fn]);
      };

      listen('ended', () => {
        if (activePlayback === pb && !pb.stopped) pb.finish('ended');
      });
      listen('error', () => {
        if (activePlayback === pb && !pb.stopped) {
          tryWebAudioOrFail(`音訊播放錯誤 (code ${el.error?.code || '?'})`);
        }
      });
      listen('pause', () => {
        if (activePlayback !== pb || pb.stopped || pb.usingWebAudio) return;
        if (!el.paused) return;
        if (Date.now() < pb.ignorePauseUntil) return;
        if (el.ended) return;
        if (Number.isFinite(el.duration) && el.duration > 0 && el.currentTime >= el.duration - 0.12) return;
        const pausedAt = Number(el.currentTime) || 0;
        if (typeof pb.onExternalPause === 'function') {
          pb.onExternalPause(pausedAt);
        }
      });

      try {
        el.loop = false;
        el.muted = false;
        el.defaultPlaybackRate = 1.0;
        el.playbackRate = 1.0;
        el.volume = (gain < 1 && !made.scaled) ? gain : 1;
        el.src = pb.blobUrl;
      } catch (e) {
        tryWebAudioOrFail(e?.message || '設定音訊來源失敗');
        return;
      }

      const seekAndPlay = () => {
        if (activePlayback !== pb || pb.stopped) return;
        try {
          if (targetOffset > 0.05) el.currentTime = targetOffset;
          el.playbackRate = 1.0;
        } catch (e) {}
        pb.ignorePauseUntil = Date.now() + 400;
        const p = el.play();
        if (p && typeof p.catch === 'function') {
          p.catch((err) => {
            if (activePlayback !== pb || pb.stopped) return;
            if (err && err.name === 'AbortError') return;
            tryWebAudioOrFail(`audio.play() 失敗 (${err?.name || 'error'})`);
          });
        }
      };

      if (targetOffset > 0.05 && el.readyState < 1) {
        let fired = false;
        const onMeta = () => {
          if (fired) return;
          fired = true;
          seekAndPlay();
        };
        listen('loadedmetadata', onMeta, { once: true });
        listen('canplay', onMeta, { once: true });
        setTimeout(() => { if (!fired) onMeta(); }, 180);
      } else {
        seekAndPlay();
      }
    };

    pb.reloadAtVolume = () => {
      if (activePlayback !== pb || pb.stopped) return;
      const gain = appVolumeGain();
      if (pb.usingWebAudio) {
        if (pb.webGain) {
          try { pb.webGain.gain.value = gain; } catch (e) {}
        }
        return;
      }
      if (pb.loadedGain === gain) return;
      const cur = Number(el.currentTime) || 0;
      const dur = Number(el.duration) || pb.durationSec || 0;
      if (dur > 0 && cur > dur - 0.25) return;
      startOnElement(cur);
    };

    // Guard against iOS dropping 'ended' at the very tail of a short WAV
    clearInterval(pb.pollId);
    pb.pollId = setInterval(() => {
      if (activePlayback !== pb || pb.stopped || pb.usingWebAudio) {
        clearInterval(pb.pollId);
        return;
      }
      if (el.ended) {
        pb.finish('ended');
      }
    }, 250);

    startOnElement(startOffset);
  }

  return {
    stop: () => {
      if (activePlayback === pb) stopZhAudioPlayback(owner);
    },
    getCurrentTimeSec: () => (activePlayback === pb ? getActiveZhAudioTimeSec() : 0),
    isPlaying: () => activePlayback === pb && !pb.stopped && !pb.settled,
    applyVolume: () => {
      if (activePlayback === pb) pb.reloadAtVolume?.();
    }
  };
}

export function reapplyVolumeToActiveZhAudio() {
  if (!activePlayback || activePlayback.stopped) return false;
  if (activePlayback.usingWebAudio && activePlayback.webGain) {
    try { activePlayback.webGain.gain.value = appVolumeGain(); } catch (e) {}
    return true;
  }
  if (typeof activePlayback.reloadAtVolume === 'function') {
    activePlayback.reloadAtVolume();
    return true;
  }
  return false;
}
