// Layer 1: Audio Synthesis, WAV/PCM Processing, Active Speech RMS Normalization,
// Soft Limiter, VAD Smart Audio Splitter & ZIP/Multi-File Importer

import {
  APP_VERSION,
  state,
  escapeHtml,
  formatIdx,
  showGiantHud,
  stripLineNumber,
  sanitizeWordTimes,
  storedSentenceLevel,
  todoFieldsOf,
  MANUAL_ZH_SOURCE,
  appVolumeGain
} from './state-storage.js';

let sharedAudioCtx = null;
let audioCtxUnlocked = false;

// ==========================================
// AUDIO CONTEXT & WAV / PCM UTILITIES
// ==========================================
export function getAudioContext() {
  if (sharedAudioCtx && sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = null;
    audioCtxUnlocked = false;
  }
  if (!sharedAudioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      sharedAudioCtx = new AudioCtx();
      try {
        sharedAudioCtx.addEventListener?.('statechange', handleAudioContextStateChange);
      } catch (e) {}
    }
  }
  // On iOS Safari, speechSynthesis (AVSpeechSynthesizer) puts AudioContext into 'interrupted'
  // rather than 'suspended', so resume any non-running state. Not while the built-in voice is
  // speaking: resuming then takes the audio output away from it, the voice fades out and never comes
  // back (seen on the iPhone, 2026-12-16: any button pressed during the Chinese reading). A cue tone
  // that has to sound during a reading resumes the context itself, see playCueTone.
  if (sharedAudioCtx && sharedAudioCtx.state !== 'running') {
    if (!builtInVoiceBusy()) {
      try { sharedAudioCtx.resume().catch(() => {}); } catch (e) {}
    }
  }
  return sharedAudioCtx;
}

function builtInVoiceBusy() {
  try {
    const synth = window.speechSynthesis;
    return Boolean(synth && (synth.speaking || synth.pending));
  } catch (e) {
    return false;
  }
}

export function getAudioContextState() {
  return sharedAudioCtx ? String(sharedAudioCtx.state || '') : 'none';
}

export function createToneWavDataUri(durationSec = 2.8, freqHz = 440, gain = 0.06) {
  const sampleRate = 8000;
  const numSamples = Math.max(800, Math.floor(sampleRate * durationSec));
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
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
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let env = 1.0;
    if (t < 0.08) env = t / 0.08;
    else if (t > durationSec - 0.15) env = Math.max(0, (durationSec - t) / 0.15);
    const chime = t < 0.18 ? Math.sin(2 * Math.PI * freqHz * 1.5 * t) * 0.22 : 0;
    const pad = Math.sin(2 * Math.PI * (freqHz * 0.5) * t) * gain;
    const sample = Math.max(-1, Math.min(1, (chime + pad) * env));
    view.setInt16(44 + i * 2, sample * 32767, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return 'data:audio/wav;base64,' + btoa(binary);
}

// Soft limiter: unchanged up to the knee, then bent smoothly towards full scale. The curve has no
// step at the knee (plain tanh above 0.75 turned 0.76 into 0.64, a break in the waveform on every
// loud peak).
const LIMITER_KNEE = 0.75;
const LIMITER_CEILING = 0.98;
export function softLimitSample(value) {
  const a = Math.abs(value);
  if (!(a > LIMITER_KNEE)) return value;
  const room = 1 - LIMITER_KNEE;
  const out = Math.min(LIMITER_CEILING, LIMITER_KNEE + room * Math.tanh((a - LIMITER_KNEE) / room));
  return value < 0 ? -out : out;
}

// How far a quiet recording may be turned up (46 dB). A recording whose loudest sentences peak at
// -30 dB and whose quietest at -48 dB still comes out even; noise alone stays quiet.
export const MAX_NORMALIZE_GAIN = 200;

export function encodeMonoFloat32ToWavDataUri(samples, sampleRate, normMode = 'rms', globalGain = 1.0) {
  const len = samples.length;
  if (len === 0) return createToneWavDataUri(0.5, 300, 0.001);

  let gain = 1.0;
  if (normMode === 'rms') {
    // Active Speech RMS (-16 dBFS target = 0.158) ignoring silence.
    // What counts as silence follows the clip's own level: in a normal recording everything under
    // 0.008, in a quiet one everything 26 dB under its peak. (A fixed 0.008 left nothing to measure
    // in a sentence recorded below -42 dB, and the correction fell back to a guess.)
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const v = Math.abs(samples[i]);
      if (v > peak) peak = v;
    }
    const silenceBelow = Math.min(0.008, peak * 0.05);
    let sumSq = 0;
    let activeCount = 0;
    for (let i = 0; i < len; i++) {
      const v = Math.abs(samples[i]);
      if (v > silenceBelow) {
        sumSq += samples[i] * samples[i];
        activeCount++;
      }
    }
    const rms = activeCount > 50 ? Math.sqrt(sumSq / activeCount) : 0.05;
    const targetRms = 0.158; // -16 dBFS
    gain = Math.min(MAX_NORMALIZE_GAIN, Math.max(0.4, targetRms / Math.max(targetRms / MAX_NORMALIZE_GAIN, rms)));
  } else if (normMode === 'global') {
    gain = globalGain;
  }

  const buffer = new ArrayBuffer(44 + len * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + len * 2, true);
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
  view.setUint32(40, len * 2, true);

  for (let i = 0; i < len; i++) {
    // Soft limiter above 0.75 to prevent plosive clipping
    view.setInt16(44 + i * 2, softLimitSample(samples[i] * gain) * 32767, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return 'data:audio/wav;base64,' + btoa(binary);
}

export function decodeWavDataUriToPCM(dataUri) {
  try {
    const commaIdx = String(dataUri || '').indexOf(',');
    if (commaIdx === -1) return null;
    const b64 = dataUri.slice(commaIdx + 1);
    const bin = atob(b64);
    const len = bin.length;
    if (len < 44) return null;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
    if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

    const view = new DataView(bytes.buffer);
    let sampleRate = 0;
    let numChannels = 0;
    let bitsPerSample = 0;
    let audioFormat = 0;
    let dataOffset = -1;
    let dataByteLen = 0;

    let pos = 12;
    while (pos + 8 <= len) {
      const id = tag(pos);
      const size = view.getUint32(pos + 4, true);
      const body = pos + 8;
      if (id === 'fmt ') {
        if (size < 16 || body + 16 > len) return null;
        audioFormat = view.getUint16(body, true);
        numChannels = view.getUint16(body + 2, true);
        sampleRate = view.getUint32(body + 4, true);
        bitsPerSample = view.getUint16(body + 14, true);
      } else if (id === 'data') {
        dataOffset = body;
        dataByteLen = Math.min(len - body, size);
        break;
      }
      pos = body + size + (size & 1);
    }

    if (audioFormat !== 1 || bitsPerSample !== 16 || numChannels < 1 || sampleRate <= 0 || dataOffset < 0) {
      return null;
    }
    const frameBytes = numChannels * 2;
    const numFrames = Math.floor(dataByteLen / frameBytes);
    if (numFrames <= 0) return null;

    const floatSamples = new Float32Array(numFrames);
    if (numChannels === 1) {
      for (let i = 0; i < numFrames; i++) {
        floatSamples[i] = view.getInt16(dataOffset + i * 2, true) / 32768.0;
      }
    } else {
      for (let i = 0; i < numFrames; i++) {
        let sum = 0;
        const base = dataOffset + i * frameBytes;
        for (let ch = 0; ch < numChannels; ch++) {
          sum += view.getInt16(base + ch * 2, true);
        }
        floatSamples[i] = (sum / numChannels) / 32768.0;
      }
    }
    return { sampleRate, samples: floatSamples };
  } catch (e) {
    return null;
  }
}

// Pitch-preserving speech time-stretch (WSOLA: Waveform Similarity Overlap-Add).
// AudioBufferSourceNode.playbackRate shifts pitch along with speed (at 0.75x a female voice drops
// 5 semitones and sounds like a deep male voice). Stretching the PCM beforehand lets the WebAudio
// fallback play at playbackRate = 1.0 with the original voice pitch intact.
export function timeStretchSpeechPCM(samples, sampleRate, speed) {
  if (!samples || !samples.length) return samples;
  const rate = Number(speed);
  if (!Number.isFinite(rate) || rate <= 0 || Math.abs(rate - 1) < 0.01) return samples;
  const clampedRate = Math.max(0.25, Math.min(2.0, rate));
  const sr = Math.max(8000, Number(sampleRate) || 16000);

  // ~32ms even Hann window with 50% overlap (hann[i] + hann[i + hopOut] === 1.0 everywhere)
  const win = Math.max(256, (Math.round(sr * 0.032) & ~1));
  const hopOut = win >> 1;
  if (samples.length < win * 2) return samples;

  const hann = new Float32Array(win);
  const twoPiOverWin = (2 * Math.PI) / win;
  for (let i = 0; i < win; i++) {
    hann[i] = 0.5 * (1 - Math.cos(twoPiOverWin * i));
  }

  // ±12ms search tolerance covers a full pitch cycle down to ~83 Hz
  const maxDelta = Math.max(16, Math.round(sr * 0.012));
  const corrLen = hopOut;
  const stride = sr >= 32000 ? 4 : 2;
  const maxInPos = samples.length - win;
  const outLen = Math.max(win, Math.round(samples.length / clampedRate));
  const out = new Float32Array(outLen);

  // First frame: unity gain on the opening half, Hann fade-out on the overlap half
  for (let i = 0; i < hopOut; i++) out[i] = samples[i];
  for (let i = hopOut; i < win; i++) out[i] = samples[i] * hann[i];

  let naturalNext = hopOut;

  for (let outPos = hopOut; outPos < outLen; outPos += hopOut) {
    const target = Math.round(outPos * clampedRate);
    if (target >= samples.length) break;
    const minPos = Math.max(0, Math.min(maxInPos, target - maxDelta));
    const maxPos = Math.max(minPos, Math.min(maxInPos, target + maxDelta));
    let bestPos = Math.max(minPos, Math.min(maxPos, target));

    // Align the new frame to the natural continuation of the previously pasted frame
    const refPos = naturalNext;
    if (maxPos > minPos && refPos + corrLen <= samples.length) {
      let refEnergy = 0;
      for (let k = 0; k < corrLen; k += stride) {
        const rv = samples[refPos + k];
        refEnergy += rv * rv;
      }
      if (refEnergy > 1e-8) {
        let bestScore = -Infinity;
        let bestCoarse = bestPos;
        for (let cand = minPos; cand <= maxPos; cand += stride) {
          let dot = 0;
          let candEnergy = 0;
          for (let k = 0; k < corrLen; k += stride) {
            const rv = samples[refPos + k];
            const cv = samples[cand + k];
            dot += rv * cv;
            candEnergy += cv * cv;
          }
          const score = dot / Math.sqrt(refEnergy * candEnergy + 1e-12);
          if (score > bestScore) {
            bestScore = score;
            bestCoarse = cand;
          }
        }
        // Fine pass around the best coarse offset at single-sample resolution
        const fineStart = Math.max(minPos, bestCoarse - stride + 1);
        const fineEnd = Math.min(maxPos, bestCoarse + stride - 1);
        let fineBestScore = -Infinity;
        let fullRefEnergy = 0;
        for (let k = 0; k < corrLen; k++) {
          const rv = samples[refPos + k];
          fullRefEnergy += rv * rv;
        }
        for (let cand = fineStart; cand <= fineEnd; cand++) {
          let dot = 0;
          let candEnergy = 0;
          for (let k = 0; k < corrLen; k++) {
            const rv = samples[refPos + k];
            const cv = samples[cand + k];
            dot += rv * cv;
            candEnergy += cv * cv;
          }
          const score = dot / Math.sqrt(fullRefEnergy * candEnergy + 1e-12);
          if (score > fineBestScore) {
            fineBestScore = score;
            bestPos = cand;
          }
        }
      }
    }

    const copyLen = Math.min(win, outLen - outPos);
    for (let i = 0; i < copyLen; i++) {
      out[outPos + i] += samples[bestPos + i] * hann[i];
    }
    naturalNext = Math.min(maxInPos, bestPos + hopOut);
  }

  for (let i = 0; i < outLen; i++) {
    if (out[i] > 1) out[i] = 1;
    else if (out[i] < -1) out[i] = -1;
  }
  return out;
}

// ==========================================
// JOINING TWO SENTENCE CLIPS (sentence list: "merge with the next sentence")
// ==========================================
// The app's own clips are 16-bit mono PCM WAV with a 44-byte header: those are read directly at their
// own rate. Anything else (a restored original file, a ZIP clip that could not be converted) goes
// through the browser's decoder.
function readPlainMonoWav(dataUri) {
  const m = /^data:([^;,]*)(?:;[^;,]*)*;base64,(.*)$/s.exec(String(dataUri || ''));
  if (!m) return null;
  let bin;
  try { bin = atob(m[2]); } catch (e) { return null; }
  if (bin.length < 44) return null;
  const head = (from, n) => bin.slice(from, from + n);
  const u16 = (o) => bin.charCodeAt(o) | (bin.charCodeAt(o + 1) << 8);
  if (head(0, 4) !== 'RIFF' || head(8, 4) !== 'WAVE' || head(12, 4) !== 'fmt ' || head(36, 4) !== 'data') return null;
  if (u16(20) !== 1 || u16(22) !== 1 || u16(34) !== 16) return null;
  return decodeWavDataUriToPCM(dataUri);
}

async function decodeClipToMono(dataUri) {
  const plain = readPlainMonoWav(dataUri);
  if (plain && plain.samples.length) return plain;
  const m = /^data:[^,]*;base64,(.*)$/s.exec(String(dataUri || ''));
  if (!m) throw new Error('這一句沒有可用的音檔');
  const ctx = getAudioContext();
  if (!ctx) throw new Error('這個瀏覽器無法解碼音檔');
  const bin = atob(m[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const decoded = await new Promise((resolve, reject) => {
    const maybePromise = ctx.decodeAudioData(bytes.buffer, resolve, reject);
    if (maybePromise && typeof maybePromise.catch === 'function') maybePromise.catch(reject);
  });
  const mono = new Float32Array(decoded.length);
  for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
    const data = decoded.getChannelData(ch);
    for (let i = 0; i < mono.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
  }
  return { samples: mono, sampleRate: decoded.sampleRate };
}

function resampleLinear(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples;
  const outLen = Math.max(1, Math.round(samples.length * toRate / fromRate));
  const out = new Float32Array(outLen);
  const step = fromRate / toRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * step;
    const i0 = Math.floor(pos);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = (samples[i0] || 0) * (1 - frac) + (samples[i1] || 0) * frac;
  }
  return out;
}

// One clip made of clip A followed by clip B, at A's rate (16 kHz when A was decoded by the browser).
// The levels are kept as they are: both clips were already evened out when they were imported.
// Resolves to { audioDataUri, durationSec, firstDurationSec }: B's words begin at firstDurationSec.
export async function joinSentenceClips(dataUriA, dataUriB) {
  const a = await decodeClipToMono(dataUriA);
  const b = await decodeClipToMono(dataUriB);
  const rate = readPlainMonoWav(dataUriA) ? a.sampleRate : 16000;
  const pcmA = resampleLinear(a.samples, a.sampleRate, rate);
  const pcmB = resampleLinear(b.samples, b.sampleRate, rate);
  const joined = new Float32Array(pcmA.length + pcmB.length);
  joined.set(pcmA, 0);
  joined.set(pcmB, pcmA.length);
  return {
    audioDataUri: encodeMonoFloat32ToWavDataUri(joined, rate, 'none'),
    durationSec: joined.length / rate,
    firstDurationSec: pcmA.length / rate
  };
}

export function createSilentWavDataUri(durationSec = 1.0) {
  const sampleRate = 8000;
  const numSamples = Math.max(800, Math.floor(sampleRate * durationSec));
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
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
  view.setUint32(40, numSamples * 2, true);

  // Near-zero dither (-90dBFS, completely inaudible) so iOS CoreAudio stays active during gaps
  for (let i = 0; i < numSamples; i++) {
    view.setInt16(44 + i * 2, (i & 1) ? 1 : -1, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return 'data:audio/wav;base64,' + btoa(binary);
}

// ==========================================
// APP VOLUME: A QUIETER COPY OF A CLIP
// ==========================================
// The iPhone does not let a page set the volume of an <audio> element (element.volume is ignored
// there), so the app's own volume (see APP VOLUME in state-storage.js) is written into the samples of
// the clip that is handed to the element.

// Multiplies every sample of a 16-bit PCM WAV file by `gain` (0..1: it can only get quieter), in place.
// Returns false, with the bytes untouched, for anything else (compressed audio, another sample size).
export function scalePcm16WavBytes(bytes, gain) {
  if (!bytes || bytes.length < 44) return false;
  const factor = Math.max(0, Math.min(1, Number(gain)));
  if (!Number.isFinite(factor)) return false;
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let isPcm16 = false;
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const id = tag(pos);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > bytes.length) return false;
      isPcm16 = view.getUint16(body, true) === 1 && view.getUint16(body + 14, true) === 16;
      if (!isPcm16) return false;
    } else if (id === 'data') {
      if (!isPcm16) return false;
      // A size that runs past the file (a header written before the length was known): up to the end
      const end = Math.min(bytes.length, body + size);
      for (let o = body; o + 1 < end; o += 2) {
        view.setInt16(o, Math.round(view.getInt16(o, true) * factor), true);
      }
      return true;
    }
    pos = body + size + (size % 2);
  }
  return false;
}

// A blob URL for the clip at the app volume `gain` (1 = as it is, never more).
// Returns { url, scaled }: scaled is false when the clip could not be made quieter (see above); the
// caller then has to fall back on the element's own volume.
export function dataUriToBlobUrlAtVolume(dataUri, gain = 1) {
  try {
    const str = String(dataUri || '');
    const match = str.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return { url: str, scaled: false };
    const mime = match[1] || 'audio/wav';
    const bin = atob(match[2]);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    const scaled = gain < 1 ? scalePcm16WavBytes(bytes, gain) : false;
    const blob = new Blob([bytes], { type: mime });
    return { url: URL.createObjectURL(blob), scaled };
  } catch (e) {
    return { url: dataUri, scaled: false };
  }
}

// A blob URL for raw WAV bytes at the app volume `gain` (1 = as it is, never more).
// Always scales a copy so the cached Uint8Array stays untouched at full volume.
export function wavBytesToBlobUrlAtVolume(wavBytes, gain = 1, mime = 'audio/wav') {
  try {
    const src = wavBytes instanceof Uint8Array
      ? wavBytes
      : (wavBytes instanceof ArrayBuffer ? new Uint8Array(wavBytes) : null);
    if (!src || !src.byteLength) return { url: '', scaled: false };
    const copy = src.slice();
    const scaled = gain < 1 ? scalePcm16WavBytes(copy, gain) : true;
    const blob = new Blob([copy], { type: mime || 'audio/wav' });
    return { url: URL.createObjectURL(blob), scaled };
  } catch (e) {
    return { url: '', scaled: false };
  }
}

export function unlockiOSAudioAndSpeechSynchronously() {
  try {
    if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
      navigator.audioSession.type = 'playback';
    }
  } catch (e) {}
  try {
    const ctx = getAudioContext();
    if (ctx && !audioCtxUnlocked) {
      audioCtxUnlocked = true;
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch (e) {}
  const unlockMediaElement = (el, silentSec) => {
    if (!el || el.dataset.unlocked) return;
    if (!el.src) {
      el.src = createSilentWavDataUri(silentSec);
    }
    // Calling load() inside a user gesture triggers HTMLMediaElement::prepareForLoad() ->
    // removeBehaviorRestrictionsAfterFirstUserGesture() in WebKit, lifting per-element
    // autoplay & Control Center restrictions without calling play(). Calling play()
    // here collided with masterAudio on first playback and was immediately aborted by
    // stopGapKeepAlive(), wiping dataset.unlocked so it kept colliding on later taps.
    if (el.paused) {
      try { el.load(); } catch (e) {}
    }
    el.dataset.unlocked = '1';
  };
  try {
    unlockMediaElement(document.getElementById('keepAliveAudio'), 1.0);
  } catch (e) {}
  try {
    unlockMediaElement(document.getElementById('zhTtsAudio'), 0.2);
  } catch (e) {}
}

// ==========================================
// CONFIRMATION TONES (actions done without looking at the screen)
// ==========================================
// Each cue is a short run of notes; the shape tells them apart by ear:
// two notes = one sentence's mark (higher pair: "mastered"; a whole octave apart: "待辦"), three notes =
// a mode that plays only the marked sentences, rising = on, falling = off, two low notes of the same
// pitch = nothing was done.
const CUE_TONES = {
  hardOn: [659, 988],
  hardOff: [988, 659],
  todoOn: [523, 1047],
  todoOff: [1047, 523],
  masteredOn: [880, 1319],
  masteredOff: [1319, 880],
  modeOn: [523, 659, 784],
  modeOff: [784, 659, 523],
  denied: [311, 311],
  // "逐句自動調整": the sentence went one level up (easier) / down (harder)
  levelUp: [587, 784],
  levelDown: [587, 440],
  // One note: the hold was long enough, the whole screen now listens for the feedback swipe
  gestureOn: [1047],
  // Word-by-word practice: the practice range was set
  wordStart: [440, 660],
  wordEnd: [660, 880],
  // Quick diagnostic snapshot captured ("🐞 抓現場")
  bugSnap: [784, 1047],
  // Volume mode (js/volume.js): two high notes of the same pitch = the keys now change the volume,
  // one lower note = they are back to normal. A step itself sounds as two neighbouring notes of
  // VOLUME_LEVEL_TONES_HZ (from the old level to the new one), passed to playCueTone as `notes`.
  volModeOn: [1319, 1319],
  volModeOff: [659],
  volStep: [523, 587]
};

// One pitch per volume level, lowest level first (a scale from G4 up to B5): a step up is heard as a
// rising pair, a step down as a falling one, and how high the pair sits tells roughly where the volume is
export const VOLUME_LEVEL_TONES_HZ = [392, 440, 494, 523, 587, 659, 698, 784, 880, 988];
const CUE_NOTE_SEC = 0.11;
const CUE_NOTE_STEP_SEC = 0.14;
const CUE_TONE_GAIN = 0.25;
const CUE_PENDING_MAX_AGE_MS = 8000;
const CUE_CLOCK_CHECK_MS = 80;

// Told about every cue tone: onRequest(kind) before the tone touches the AudioContext, onDone(kind)
// when its last note has sounded. The player uses it to stop the Chinese reading for the tone and
// read it again afterwards (the built-in voice and the tone cannot sound together on iOS).
let cueToneObserver = null;
let cueDoneTimerId = null;

export function setCueToneObserver(observer) {
  cueToneObserver = observer || null;
}

let pendingCueTone = null; // { kind, notes, queuedAtMs, retryCount }
let cueFlushRetryTimerId = null;
let activeCueRunId = 0;

function clearPendingCueRetryTimer() {
  if (cueFlushRetryTimerId) {
    clearTimeout(cueFlushRetryTimerId);
    cueFlushRetryTimerId = null;
  }
}

function resumeContextForPendingCue(ctx) {
  if (!ctx || ctx.state === 'closed') return;
  try {
    const p = ctx.resume();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (ctx === sharedAudioCtx && ctx.state === 'running') {
          flushPendingCueTone();
        }
      }).catch(() => {});
    }
  } catch (e) {}
}

function handleAudioContextStateChange() {
  const ctx = sharedAudioCtx;
  if (!ctx || !pendingCueTone) return;
  if (Date.now() - pendingCueTone.queuedAtMs > CUE_PENDING_MAX_AGE_MS) {
    pendingCueTone = null;
    clearPendingCueRetryTimer();
    return;
  }
  if (ctx.state === 'running') {
    flushPendingCueTone();
  } else if (ctx.state === 'suspended') {
    // When iOS ends an AVAudioSession interruption with MayResume::No, WebKit moves
    // AudioContext from 'interrupted' -> 'suspended' instead of 'running'.
    resumeContextForPendingCue(ctx);
  }
}

function scheduleCueToneNotes(ctx, entry) {
  const runId = ++activeCueRunId;
  const tBefore = Number(ctx.currentTime) || 0;
  const startAt = tBefore + 0.02;
  const gains = [];
  // The tones follow the app volume like everything else the app plays
  const peak = Math.max(0.0002, CUE_TONE_GAIN * appVolumeGain());
  entry.notes.forEach((freqHz, i) => {
    const t = startAt + i * CUE_NOTE_STEP_SEC;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freqHz;
    // Short fade in and out, otherwise each note starts and ends with a click
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.01);
    g.gain.setValueAtTime(peak, t + CUE_NOTE_SEC - 0.03);
    g.gain.linearRampToValueAtTime(0.0001, t + CUE_NOTE_SEC);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + CUE_NOTE_SEC + 0.02);
    gains.push(g);
  });

  clearTimeout(cueDoneTimerId);
  const toneMs = Math.round((0.02 + (entry.notes.length - 1) * CUE_NOTE_STEP_SEC + CUE_NOTE_SEC + 0.03) * 1000);
  cueDoneTimerId = setTimeout(() => {
    cueDoneTimerId = null;
    try { cueToneObserver?.onDone?.(entry.kind); } catch (e) {}
  }, toneMs);

  // Guard against iOS Safari silently freezing AudioContext.currentTime while AVSpeechSynthesizer
  // holds the hardware render unit despite ctx.state still reporting 'running'.
  if ((entry.retryCount || 0) < 1) {
    const timer = setTimeout(() => {
      if (runId !== activeCueRunId || ctx !== sharedAudioCtx) return;
      const curTime = Number(ctx.currentTime) || 0;
      if (ctx.state === 'running' && curTime > tBefore + 0.005) return;
      // Clock did not advance: disconnect the unrendered nodes so they cannot double-play later,
      // then queue once to flush when speech / interruption ends.
      gains.forEach((g) => { try { g.disconnect(); } catch (e) {} });
      clearTimeout(cueDoneTimerId);
      cueDoneTimerId = null;
      if (!pendingCueTone) {
        pendingCueTone = {
          kind: entry.kind,
          notes: entry.notes,
          queuedAtMs: entry.queuedAtMs,
          retryCount: (entry.retryCount || 0) + 1
        };
      }
      if (ctx.state !== 'running') {
        resumeContextForPendingCue(ctx);
      }
    }, CUE_CLOCK_CHECK_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }
}

export function flushPendingCueTone({ retryOnBlocked = false } = {}) {
  if (!pendingCueTone) {
    clearPendingCueRetryTimer();
    return false;
  }
  if (Date.now() - pendingCueTone.queuedAtMs > CUE_PENDING_MAX_AGE_MS) {
    pendingCueTone = null;
    clearPendingCueRetryTimer();
    return false;
  }
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'running') {
      const queued = pendingCueTone;
      pendingCueTone = null;
      clearPendingCueRetryTimer();
      scheduleCueToneNotes(ctx, queued);
      return true;
    }
    resumeContextForPendingCue(ctx);
    if (retryOnBlocked && !cueFlushRetryTimerId) {
      cueFlushRetryTimerId = setTimeout(() => {
        cueFlushRetryTimerId = null;
        flushPendingCueTone({ retryOnBlocked: false });
      }, 150);
    }
    return false;
  } catch (e) {
    return false;
  }
}

// Plays through the shared AudioContext, so it mixes over the sentence audio without pausing it.
// On iOS Safari, built-in speechSynthesis puts AudioContext into 'interrupted': instead of dropping
// notes into a halted context, we resume and play as soon as the context returns to 'running'.
// Returns false when the tone could not be scheduled (unknown cue, no WebAudio).
// `customNotes` (frequencies in Hz) replaces the cue's own notes: the volume step uses it.
export function playCueTone(kind, customNotes = null) {
  const notes = Array.isArray(customNotes) && customNotes.length ? customNotes : CUE_TONES[kind];
  if (!notes) return false;
  try {
    // First, so a Chinese reading in progress can make way before the context is resumed
    try { cueToneObserver?.onRequest?.(kind); } catch (e) {}
    const ctx = getAudioContext();
    if (!ctx) return false;
    const entry = { kind, notes, queuedAtMs: Date.now(), retryCount: 0 };
    if (ctx.state === 'running') {
      pendingCueTone = null;
      clearPendingCueRetryTimer();
      scheduleCueToneNotes(ctx, entry);
      return true;
    }
    activeCueRunId++;
    pendingCueTone = entry;
    clearPendingCueRetryTimer();
    resumeContextForPendingCue(ctx);
    return true;
  } catch (e) {
    return false;
  }
}

// ==========================================
// VAD SMART SPLITTER WORKBENCH
// ==========================================
export function precomputeAudioEnvelope(audioBuffer) {
  const raw = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate;
  const hop = Math.max(1, Math.floor(sr * 0.01)); // 10ms window
  const numFrames = Math.ceil(raw.length / hop);
  const envDb = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    const end = Math.min(raw.length, start + hop);
    let sum = 0;
    for (let i = start; i < end; i++) sum += raw[i] * raw[i];
    const rms = Math.sqrt(sum / Math.max(1, end - start));
    envDb[f] = 20 * Math.log10(Math.max(1e-5, rms));
  }
  state.vadAudioBuffer = audioBuffer;
  state.vadEnvelopeDb = envDb;
  state.vadSampleRate = sr;
  state.vadHopSamples = hop;
}

export function computeVadSegmentsFromEnvelope(dbThreshold, minSilenceMs, minClipMs, padMs) {
  const env = state.vadEnvelopeDb;
  if (!env || !env.length) return [];
  const minSilenceFrames = Math.max(1, Math.round(minSilenceMs / 10));
  const minClipFrames = Math.max(1, Math.round(minClipMs / 10));
  const padFrames = Math.max(0, Math.round(padMs / 10));

  const rawSegments = [];
  let inSpeech = false;
  let segStart = 0;
  let silenceRun = 0;

  for (let i = 0; i < env.length; i++) {
    if (env[i] >= dbThreshold) {
      if (!inSpeech) {
        inSpeech = true;
        segStart = i;
      }
      silenceRun = 0;
    } else if (inSpeech) {
      silenceRun++;
      if (silenceRun >= minSilenceFrames) {
        const segEnd = i - silenceRun + 1;
        if (segEnd - segStart >= minClipFrames) {
          rawSegments.push({
            startSec: Math.max(0, (segStart - padFrames) * 0.01),
            endSec: Math.min(env.length * 0.01, (segEnd + padFrames) * 0.01)
          });
        }
        inSpeech = false;
        silenceRun = 0;
      }
    }
  }
  if (inSpeech && (env.length - segStart) >= minClipFrames) {
    rawSegments.push({
      startSec: Math.max(0, (segStart - padFrames) * 0.01),
      endSec: env.length * 0.01
    });
  }
  return rawSegments;
}

export function parsePlainTextLines() {
  const raw = document.getElementById('textareaLongSubs')?.value || '';
  const keepNumbers = document.getElementById('chkKeepLineNumbers')?.checked;
  return raw.split('\n').map(l => l.trim()).filter(Boolean).map((line, idx) => {
    const parts = line.split('||');
    let en = parts[0].trim();
    const zh = (parts[1] || '').trim();
    if (!keepNumbers) {
      en = stripLineNumber(en);
    } else if (!/^\d+[\.\)、]/.test(en)) {
      en = `${idx + 1}. ${en}`;
    }
    return { en, zh };
  });
}

export function drawVadWaveformCanvas() {
  const canvas = document.getElementById('vadWaveformCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const env = state.vadEnvelopeDb;
  if (!env || !env.length) return;

  const totalSec = env.length * 0.01;
  // Draw detected speech segments in emerald green
  ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
  state.vadSegments.forEach(seg => {
    const x1 = (seg.startSec / totalSec) * w;
    const x2 = (seg.endSec / totalSec) * w;
    ctx.fillRect(x1, 0, Math.max(2, x2 - x1), h);
  });

  // Draw waveform bars
  ctx.fillStyle = '#38bdf8';
  const step = Math.max(1, Math.floor(env.length / w));
  for (let x = 0; x < w; x++) {
    const idx = Math.min(env.length - 1, x * step);
    const norm = Math.max(0, Math.min(1, (env[idx] + 60) / 55));
    const barH = norm * (h - 8);
    ctx.fillRect(x, h - barH, 1, barH);
  }

  // Draw threshold red dashed line
  const db = Number(document.getElementById('sliderVadDb')?.value || -30);
  const yNorm = Math.max(0, Math.min(1, (db + 60) / 55));
  const y = h - yNorm * (h - 8);
  ctx.strokeStyle = '#fb7185';
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(w, y);
  ctx.stroke();
  ctx.setLineDash([]);
}

export function refreshVadWorkbenchPreview() {
  const t0 = performance.now();
  const db = Number(document.getElementById('sliderVadDb')?.value || -30);
  const silenceMs = Number(document.getElementById('sliderVadSilenceMs')?.value || 320);
  const minClipMs = Number(document.getElementById('sliderVadMinClipMs')?.value || 400);
  const padMs = Number(document.getElementById('sliderVadPadMs')?.value || 120);

  document.getElementById('valVadDb').textContent = `${db} dB`;
  document.getElementById('valVadSilenceMs').textContent = `${silenceMs} ms`;
  document.getElementById('valVadMinClipMs').textContent = `${minClipMs} ms`;
  document.getElementById('valVadPadMs').textContent = `${padMs} ms`;

  if (state.vadEnvelopeDb) {
    state.vadSegments = computeVadSegmentsFromEnvelope(db, silenceMs, minClipMs, padMs);
  }
  const elapsed = (performance.now() - t0).toFixed(1);
  document.getElementById('vadCalcLatency').textContent = `${elapsed} ms`;
  renderVadChunkListUI();
  drawVadWaveformCanvas();
}

// Removes the idx-th subtitle line from the text of the subtitle box, counting non-empty lines the way
// parsePlainTextLines does. Lines below it that carried their own position as a line number ("7. …" on
// the 7th line) move up by one, so the numbering stays continuous; other numbering is left as typed.
// Returns null when there is no such line.
export function removeSubtitleLineText(text, idx) {
  const out = [];
  let position = -1;
  let removed = false;
  String(text || '').split('\n').forEach((line) => {
    if (!line.trim()) {
      out.push(line);
      return;
    }
    position += 1;
    if (position === idx) {
      removed = true;
      return;
    }
    if (position > idx) {
      const numbered = line.match(/^(\s*)(\d+)(?=[\.\)、](?!\d))/);
      if (numbered && Number(numbered[2]) === position + 1) {
        out.push(`${numbered[1]}${position}${line.slice(numbered[0].length)}`);
        return;
      }
    }
    out.push(line);
  });
  return removed ? out.join('\n') : null;
}

// ---- Where a cut came from (for sentence ends that sound clipped) ----
// A segment made from a Whisper transcript carries the times Whisper itself gave (asrStartSec /
// asrEndSec, whole-file seconds). Next to the cut the app made, they tell which layer set an end point:
//   'padded'   the app's end is later than Whisper's (the small pad after a sentence followed by a gap)
//   'asr'      the app cut exactly where Whisper put the end (the next sentence starts right there)
//   'earlier'  the app cut before Whisper's end (Whisper's own times for two sentences overlapped)
//   'pause'    the app moved the end to a pause it found in the sound level (alignVadCutsToPauses)
// endIssue says whether the end sits in a real pause:
//   'sound'    there is sound right at the cut
//   'short'    the cut is in a quiet spot too brief to be a pause between sentences (quietMs long):
//              typically the closure of a t / k / d inside the last word
//   ''         the cut is in a pause of at least REAL_PAUSE_MIN_FRAMES, or at the end of the audio
// A hint only: steady background noise reads as sound, and a soft s / f under the speech threshold
// reads as part of the pause.
const ASR_SAME_TIME_SEC = 0.005;
const REAL_PAUSE_MIN_FRAMES = 15; // 150 ms: longer than the closure of a stop consonant

// The quiet stretch a cut sits in, as frames { start, end } (end exclusive); null when the cut is on sound
function quietRunAtCut(envDb, thresholdDb, sec) {
  const frame = Math.round(sec * 100); // the cut lies between frame - 1 and frame
  let at = -1;
  if (frame >= 0 && frame < envDb.length && envDb[frame] < thresholdDb) at = frame;
  else if (frame - 1 >= 0 && frame - 1 < envDb.length && envDb[frame - 1] < thresholdDb) at = frame - 1;
  if (at < 0) return null;
  let start = at;
  while (start > 0 && envDb[start - 1] < thresholdDb) start -= 1;
  let end = at + 1;
  while (end < envDb.length && envDb[end] < thresholdDb) end += 1;
  return { start, end };
}

function isRealPause(run, envDb) {
  return Boolean(run) && (run.end - run.start >= REAL_PAUSE_MIN_FRAMES || run.end >= envDb.length);
}

export function diagnoseVadCuts(segs = state.vadSegments || [], envDb = state.vadEnvelopeDb) {
  const thresholdDb = envDb && envDb.length ? estimateSpeechTrimThresholdDb(envDb) : null;
  return segs.map((seg) => {
    if (!Number.isFinite(seg.asrStartSec) || !Number.isFinite(seg.asrEndSec)) return null;
    const endDeltaSec = seg.endSec - seg.asrEndSec;
    let endSource = 'asr';
    if (seg.endAtPause) endSource = 'pause';
    else if (endDeltaSec > ASR_SAME_TIME_SEC) endSource = 'padded';
    else if (endDeltaSec < -ASR_SAME_TIME_SEC) endSource = 'earlier';

    let endIssue = '';
    let quietMs = 0;
    if (thresholdDb !== null && Math.round(seg.endSec * 100) < envDb.length) {
      const run = quietRunAtCut(envDb, thresholdDb, seg.endSec);
      if (!run) endIssue = 'sound';
      else if (!isRealPause(run, envDb)) {
        endIssue = 'short';
        quietMs = (run.end - run.start) * 10;
      }
    }
    return { endSource, endDeltaMs: Math.round(endDeltaSec * 1000), endIssue, quietMs };
  });
}

function describeCutRowText(seg, cut) {
  let endText = '結尾切在 Whisper 給的時間（下一句緊接著開始）';
  if (cut.endSource === 'padded') endText = `結尾 App 比 Whisper 多留 ${cut.endDeltaMs} 毫秒`;
  else if (cut.endSource === 'earlier') endText = `⚠️ 結尾 App 比 Whisper 早 ${-cut.endDeltaMs} 毫秒`;
  else if (cut.endSource === 'pause') endText = `結尾 App 移到停頓處（比 Whisper ${cut.endDeltaMs >= 0 ? '晚' : '早'} ${Math.abs(cut.endDeltaMs)} 毫秒）`;
  let issueText = '';
  if (cut.endIssue === 'sound') issueText = '｜⚠️ 切點上有聲音';
  else if (cut.endIssue === 'short') issueText = `｜⚠️ 切點在很短的無聲處（${cut.quietMs} 毫秒），可能切在單字中間`;
  return `Whisper ${seg.asrStartSec.toFixed(2)}–${seg.asrEndSec.toFixed(2)}s → App ${seg.startSec.toFixed(2)}–${seg.endSec.toFixed(2)}s｜${endText}${issueText}`;
}

// One line over the list; '' when no segment carries Whisper's times
export function describeVadCutSummaryText(segs = state.vadSegments || [], envDb = state.vadEnvelopeDb) {
  const cuts = diagnoseVadCuts(segs, envDb);
  const known = cuts.filter(Boolean);
  if (!known.length) return '';
  const count = (source) => known.filter((cut) => cut.endSource === source).length;
  const notInPause = cuts.map((cut, idx) => (cut?.endIssue ? `#${formatIdx(idx + 1)}` : '')).filter(Boolean);
  return `🔎 切點檢查：${known.length} 句有 Whisper 的時間｜結尾 App 移到停頓處的 ${count('pause')} 句、多留的 ${count('padded')} 句、切在 Whisper 時間上的 ${count('asr')} 句、App 比 Whisper 早的 ${count('earlier')} 句｜切點不在停頓裡：${notInPause.length ? notInPause.join('、') : '沒有'}`;
}

// ---- Moving sentence ends to the pause they belong to ----
// Whisper's sentence times are often a few tenths of a second early, so a cut made on them clips the
// end of a sentence (and hands the clipped part to the next one). The sound level shows where the
// speaker really paused. For every sentence end:
//  1. Which pause: the one the cut already sits in, when that is a real pause (REAL_PAUSE_MIN_FRAMES);
//     otherwise the longest pause within reach. A cut on sound, or in the brief closure of a t / k / d
//     inside the last word, is thereby moved to the pause after the word.
//     Reach, two sentences that touch: 0.4 s back / 0.8 s ahead, never past the middle of either one.
//     Reach, a sentence followed by a gap (or the last one): ahead only, up to the next sentence.
//  2. Where in that pause: the sentence keeps the first PAUSE_TAIL_KEEP_SEC of it (a soft final s / f /
//     x can lie under the speech threshold and read as pause), and a touching next sentence starts
//     PAUSE_HEAD_KEEP_SEC before its first sound. A cut already between those two points is left alone.
// With no pause within reach (continuous speech, background music) the cut stays where it was.
const PAUSE_MIN_FRAMES = 6;        // 60 ms under the speech threshold is a candidate pause
const PAUSE_REACH_BACK_SEC = 0.4;
const PAUSE_REACH_AHEAD_SEC = 0.8;
const PAUSE_TAIL_KEEP_SEC = 0.3;   // of the pause, kept after the sentence that ends there
const PAUSE_HEAD_KEEP_SEC = 0.08;  // kept before the sentence that starts there
const CUT_TOUCHING_SEC = 0.02;
const CUT_MIN_SENTENCE_SEC = 0.2;
const CUT_SAME_SEC = 1e-6;

// Runs of quiet frames that overlap [fromFrame, toFrame], each given in full: { start, end } (end exclusive)
function findPauseRuns(envDb, thresholdDb, fromFrame, toFrame) {
  const runs = [];
  const last = Math.min(envDb.length - 1, toFrame);
  let f = Math.max(0, fromFrame);
  while (f <= last) {
    if (envDb[f] >= thresholdDb) {
      f += 1;
      continue;
    }
    let start = f;
    while (start > 0 && envDb[start - 1] < thresholdDb) start -= 1;
    let end = f + 1;
    while (end < envDb.length && envDb[end] < thresholdDb) end += 1;
    if (end - start >= PAUSE_MIN_FRAMES) runs.push({ start, end });
    f = end;
  }
  return runs;
}

// The pause a cut belongs to (step 1 above), or null
function pickPauseForCut(envDb, thresholdDb, cutSec, fromSec, toSec) {
  const own = quietRunAtCut(envDb, thresholdDb, cutSec);
  if (isRealPause(own, envDb)) return own;
  const distance = (run) => Math.min(Math.abs(run.start * 0.01 - cutSec), Math.abs(run.end * 0.01 - cutSec));
  let best = null;
  findPauseRuns(envDb, thresholdDb, Math.ceil(fromSec * 100), Math.floor(toSec * 100)).forEach((run) => {
    const longer = best && run.end - run.start > best.end - best.start;
    const sameButNearer = best && run.end - run.start === best.end - best.start && distance(run) < distance(best);
    if (!best || longer || sameButNearer) best = run;
  });
  return best;
}

// Returns the number of sentence ends moved. One undo step puts all of them back.
export function alignVadCutsToPauses(segs = state.vadSegments || [], envDb = state.vadEnvelopeDb) {
  if (!envDb || !envDb.length || !segs.length) return 0;
  const thresholdDb = estimateSpeechTrimThresholdDb(envDb);
  const totalSec = envDb.length * 0.01;
  const work = segs.map((seg) => ({ ...seg }));
  let moved = 0;

  for (let i = 0; i < work.length; i++) {
    const cur = work[i];
    const next = work[i + 1] || null;
    const cutSec = cur.endSec;

    if (next && Math.abs(next.startSec - cutSec) < CUT_TOUCHING_SEC) {
      const back = Math.min(PAUSE_REACH_BACK_SEC, (cur.endSec - cur.startSec) / 2);
      const ahead = Math.min(PAUSE_REACH_AHEAD_SEC, (next.endSec - next.startSec) / 2);
      const pause = pickPauseForCut(envDb, thresholdDb, cutSec, cutSec - back, cutSec + ahead);
      if (!pause) continue;
      const pauseSec = (pause.end - pause.start) * 0.01;
      const newEnd = pause.start * 0.01 + Math.min(PAUSE_TAIL_KEEP_SEC, pauseSec * 0.6);
      const newNextStart = Math.max(newEnd, pause.end * 0.01 - Math.min(PAUSE_HEAD_KEEP_SEC, pauseSec * 0.4));
      if (cutSec >= newEnd - CUT_SAME_SEC && cutSec <= newNextStart + CUT_SAME_SEC) continue;
      if (newEnd < cur.startSec + CUT_MIN_SENTENCE_SEC || newNextStart > next.endSec - CUT_MIN_SENTENCE_SEC) continue;
      cur.endSec = newEnd;
      cur.endAtPause = true;
      next.startSec = newNextStart;
      moved += 1;
    } else {
      const limitSec = next ? next.startSec : totalSec;
      const pause = pickPauseForCut(envDb, thresholdDb, cutSec, cutSec, Math.min(limitSec, cutSec + PAUSE_REACH_AHEAD_SEC));
      if (!pause) continue;
      const pauseSec = (pause.end - pause.start) * 0.01;
      const newEnd = Math.min(limitSec, pause.start * 0.01 + Math.min(PAUSE_TAIL_KEEP_SEC, pauseSec * 0.6));
      if (newEnd <= cutSec + CUT_SAME_SEC) continue;
      cur.endSec = newEnd;
      cur.endAtPause = true;
      moved += 1;
    }
  }

  if (moved > 0) {
    pushVadUndoStep(`句尾移到停頓處（${moved} 句）`);
    work.forEach((seg, i) => Object.assign(segs[i], seg));
  }
  return moved;
}

// ---- Undo for the edits made in the chunk list (split, merge, the two deletes) ----
// A step holds the segments as they were, and the subtitle text when the edit changed it. Steps apply
// only to the segment list they were taken from: once it is recomputed or replaced (sliders, new audio,
// transcription) they are dropped. Typing in the subtitle box drops them too (clearVadEditUndo), so an
// undo never throws away something typed afterwards.
const VAD_UNDO_LIMIT = 30;
let vadUndoSteps = [];

function currentVadUndoSteps() {
  vadUndoSteps = vadUndoSteps.filter((step) => step.segmentsRef === state.vadSegments);
  return vadUndoSteps;
}

function pushVadUndoStep(label, textBefore = null) {
  const steps = currentVadUndoSteps();
  steps.push({
    label,
    segmentsRef: state.vadSegments,
    segments: state.vadSegments.map((seg) => ({ ...seg })),
    text: textBefore
  });
  if (steps.length > VAD_UNDO_LIMIT) steps.shift();
}

export function countVadUndoSteps() {
  return currentVadUndoSteps().length;
}

export function clearVadEditUndo() {
  vadUndoSteps = [];
}

export function undoLastVadEdit() {
  const steps = currentVadUndoSteps();
  const step = steps[steps.length - 1];
  if (!step) return false;
  const textarea = document.getElementById('textareaLongSubs');
  if (step.text !== null) {
    // The translation pass rewrites the box batch by batch; putting old text back now would be overwritten
    if (!textarea || textarea.readOnly) {
      showGiantHud('⏳', '翻譯進行中', '等翻譯完成後再復原', 'border-amber-400/90');
      return false;
    }
    textarea.value = step.text;
  }
  steps.pop();
  // In place, so that the earlier steps still belong to this list
  state.vadSegments.splice(0, state.vadSegments.length, ...step.segments);
  renderVadChunkListUI();
  drawVadWaveformCanvas();
  showGiantHud('↩', '已復原', step.label, 'border-sky-400/90');
  return true;
}

export function renderVadChunkListUI() {
  const subs = parsePlainTextLines();
  const segs = state.vadSegments || [];
  const statusText = document.getElementById('vadMatchStatusText');
  const badge = document.getElementById('vadMatchBadge');
  const headerTitle = document.getElementById('vadPreviewHeaderTitle');

  if (statusText) statusText.textContent = `音檔切出：${segs.length} 段 ｜ 字幕行數：${subs.length} 行`;
  if (headerTitle) headerTitle.textContent = `切分對齊預覽與微調清單 (音檔 ${segs.length} 段 ｜ 字幕 ${subs.length} 行)`;

  if (badge) {
    if (segs.length > 0 && segs.length === subs.length) {
      badge.textContent = '✅ 完美對齊';
      badge.className = 'px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[11px]';
    } else if (segs.length === 0) {
      badge.textContent = '尚未切出段落';
      badge.className = 'px-2 py-0.5 rounded bg-slate-800 text-slate-400 font-bold text-[11px]';
    } else {
      const diff = segs.length - subs.length;
      badge.textContent = diff > 0 ? `⚠️ 音檔多 ${diff} 段` : `⚠️ 音檔少 ${Math.abs(diff)} 段`;
      badge.className = 'px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold text-[11px]';
    }
  }

  const cuts = diagnoseVadCuts(segs);
  const cutSummaryEl = document.getElementById('vadCutDiagnosis');
  if (cutSummaryEl) {
    const summary = describeVadCutSummaryText(segs);
    cutSummaryEl.textContent = summary;
    cutSummaryEl.classList.toggle('hidden', !summary);
  }

  const undoBtn = document.getElementById('btnUndoVadEdit');
  if (undoBtn) undoBtn.classList.toggle('hidden', countVadUndoSteps() === 0);

  const listEl = document.getElementById('vadChunkPreviewList');
  if (!listEl) return;
  if (!segs.length) {
    listEl.innerHTML = `<div class="text-center py-6 text-slate-500">還沒有切出段落：請先選長音檔，或調整上方的 dB 門檻</div>`;
    return;
  }

  listEl.innerHTML = '';
  segs.forEach((seg, idx) => {
    const sub = subs[idx];
    const dur = (seg.endSec - seg.startSec).toFixed(1);
    const row = document.createElement('div');
    row.className = 'p-2.5 rounded-xl bg-slate-900 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2';
    row.innerHTML = `
      <div class="space-y-0.5 min-w-0 flex-1">
        <div class="flex items-center gap-2 font-mono text-[11px]">
          <span class="px-2 py-0.5 rounded bg-slate-800 text-sky-300 font-bold">#${formatIdx(idx + 1)}</span>
          <span class="text-slate-400">${seg.startSec.toFixed(1)}s - ${seg.endSec.toFixed(1)}s (${dur}s)</span>
        </div>
        <div class="text-xs font-bold ${sub ? 'text-white' : 'text-amber-300'} truncate">
          ${sub ? escapeHtml(sub.en) : '⚠️ 多出的聲音（沒有對應的字幕，可合併或刪除）'}
        </div>
        ${cuts[idx] ? `<div class="font-mono text-[10px] ${cuts[idx].endIssue || cuts[idx].endSource === 'earlier' ? 'text-amber-300/90' : 'text-slate-500'}">${escapeHtml(describeCutRowText(seg, cuts[idx]))}</div>` : ''}
      </div>
      <div class="flex flex-wrap items-center gap-1.5 shrink-0">
        <button type="button" data-act="play" data-idx="${idx}" class="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-sky-300 font-bold text-[11px]">▶ 試聽</button>
        <button type="button" data-act="split" data-idx="${idx}" class="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-300 font-bold text-[11px]">✂️ 從中切開</button>
        ${idx < segs.length - 1 ? `<button type="button" data-act="merge" data-idx="${idx}" class="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-300 font-bold text-[11px]">🔗 合併下段</button>` : ''}
        ${sub
          ? `<button type="button" data-act="delpair" data-idx="${idx}" title="這段聲音和這行字幕一起刪除" class="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/40 text-rose-300 font-bold text-[11px]">🗑️ 整句刪除</button>
        <button type="button" data-act="del" data-idx="${idx}" title="只移除這段聲音，字幕不動（下面的字幕會往上遞補）" class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 font-bold text-[11px]">🔇 只刪聲音</button>`
          : `<button type="button" data-act="del" data-idx="${idx}" title="移除這段沒有字幕的聲音" class="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/40 text-rose-300 font-bold text-[11px]">🗑️ 刪除這段聲音</button>`}
      </div>
    `;
    listEl.appendChild(row);
  });

  listEl.querySelectorAll('button[data-act]').forEach(btn => {
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-act');
      const i = Number(btn.getAttribute('data-idx'));
      handleVadChunkItemAction(act, i, btn);
    });
  });
}

export function handleVadChunkItemAction(act, idx, btnEl) {
  unlockiOSAudioAndSpeechSynchronously();
  const seg = state.vadSegments[idx];
  if (!seg) return;

  if (act === 'play') {
    if (!state.vadAudioBuffer) return;
    const sr = state.vadAudioBuffer.sampleRate;
    const raw = state.vadAudioBuffer.getChannelData(0);
    const s0 = Math.max(0, Math.floor(seg.startSec * sr));
    const s1 = Math.min(raw.length, Math.floor(seg.endSec * sr));
    const slice = raw.subarray(s0, s1);
    const wavUri = encodeMonoFloat32ToWavDataUri(slice, sr, 'rms', 1.0);
    const pAudio = document.getElementById('previewAudio');
    if (pAudio) {
      pAudio.src = wavUri;
      btnEl.textContent = '⏹ 播放中';
      pAudio.onended = () => { btnEl.textContent = '▶ 試聽'; };
      pAudio.play().catch(() => {});
    }
  } else if (act === 'split') {
    // Find quietest valley in the middle 60% of this segment
    const env = state.vadEnvelopeDb;
    const fStart = Math.floor(seg.startSec * 100);
    const fEnd = Math.floor(seg.endSec * 100);
    let splitSec = (seg.startSec + seg.endSec) / 2;
    if (env && fEnd - fStart > 20) {
      const m0 = fStart + Math.floor((fEnd - fStart) * 0.2);
      const m1 = fStart + Math.floor((fEnd - fStart) * 0.8);
      let minDb = 999;
      let minFrame = Math.floor((m0 + m1) / 2);
      for (let f = m0; f <= m1; f++) {
        if (env[f] < minDb) {
          minDb = env[f];
          minFrame = f;
        }
      }
      splitSec = minFrame * 0.01;
    }
    pushVadUndoStep(`從中切開 #${formatIdx(idx + 1)}`);
    state.vadSegments.splice(
      idx,
      1,
      { startSec: seg.startSec, endSec: splitSec },
      { startSec: splitSec, endSec: seg.endSec }
    );
    renderVadChunkListUI();
    drawVadWaveformCanvas();
  } else if (act === 'merge' && idx < state.vadSegments.length - 1) {
    const nextSeg = state.vadSegments[idx + 1];
    pushVadUndoStep(`合併 #${formatIdx(idx + 1)} 和下一段`);
    state.vadSegments.splice(idx, 2, { startSec: seg.startSec, endSec: nextSeg.endSec });
    renderVadChunkListUI();
    drawVadWaveformCanvas();
  } else if (act === 'del') {
    // The sound only: the subtitle lines stay, so the ones below move up to the earlier sounds.
    // For a stretch of sound that has no line of its own (noise, a cough, a split that went wrong).
    pushVadUndoStep(`只刪聲音 #${formatIdx(idx + 1)}`);
    state.vadSegments.splice(idx, 1);
    renderVadChunkListUI();
    drawVadWaveformCanvas();
  } else if (act === 'delpair') {
    // The sound and its subtitle line together: the sentences below keep their pairing
    const textarea = document.getElementById('textareaLongSubs');
    if (textarea?.readOnly) {
      // The translation pass rewrites the box batch by batch; a line removed now would come back
      showGiantHud('⏳', '翻譯進行中', '等翻譯完成後再刪除整句', 'border-amber-400/90');
      return;
    }
    const textBefore = textarea ? textarea.value : '';
    const textAfter = textarea ? removeSubtitleLineText(textBefore, idx) : null;
    pushVadUndoStep(`整句刪除 #${formatIdx(idx + 1)}`, textAfter !== null ? textBefore : null);
    if (textAfter !== null) textarea.value = textAfter;
    state.vadSegments.splice(idx, 1);
    renderVadChunkListUI();
    drawVadWaveformCanvas();
  }
}

export function autoFindMatchingDbThreshold() {
  if (!state.vadEnvelopeDb) return;
  const targetLines = parsePlainTextLines().length;
  if (targetLines <= 0) {
    showGiantHud('⚠️', '請先貼上字幕文字', '需要知道目標行數才能自動對齊', 'border-amber-400/90');
    return;
  }
  const silenceMs = Number(document.getElementById('sliderVadSilenceMs')?.value || 320);
  const minClipMs = Number(document.getElementById('sliderVadMinClipMs')?.value || 400);
  const padMs = Number(document.getElementById('sliderVadPadMs')?.value || 120);

  let bestDb = -30;
  let bestDiff = 9999;
  for (let db = -52; db <= -14; db++) {
    const segs = computeVadSegmentsFromEnvelope(db, silenceMs, minClipMs, padMs);
    const diff = Math.abs(segs.length - targetLines);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestDb = db;
      if (diff === 0) break;
    }
  }
  const slider = document.getElementById('sliderVadDb');
  if (slider) slider.value = String(bestDb);
  refreshVadWorkbenchPreview();
}

export function buildSplitPackFromVad(packName, normMode = 'rms') {
  if (!state.vadAudioBuffer || !state.vadSegments.length) return null;

  const subs = parsePlainTextLines();
  const translated = state.vadTranslatedZh;
  const sr = state.vadAudioBuffer.sampleRate;
  const raw = state.vadAudioBuffer.getChannelData(0);

  let globalGain = 1.0;
  if (normMode === 'global') {
    let maxPeak = 0.01;
    for (let i = 0; i < raw.length; i++) {
      const a = Math.abs(raw[i]);
      if (a > maxPeak) maxPeak = a;
    }
    // A quiet recording is brought up to the same peak as a loud one (the limit used to be 4x)
    globalGain = Math.min(MAX_NORMALIZE_GAIN, 0.88 / maxPeak);
  }

  const items = state.vadSegments.map((seg, idx) => {
    const s0 = Math.max(0, Math.floor(seg.startSec * sr));
    const s1 = Math.min(raw.length, Math.floor(seg.endSec * sr));
    const slice = raw.subarray(s0, s1);
    const wavUri = encodeMonoFloat32ToWavDataUri(slice, sr, normMode, globalGain);
    const sub = subs[idx] || { en: `${idx + 1}. Sentence #${idx + 1}`, zh: '' };
    // Where this line's Chinese came from decides its mark (see zhSource in state-storage.js):
    //  - still exactly as the translation pass wrote it: that pass's mark;
    //  - still exactly as the transcription engine wrote it: machine text, no mark;
    //  - anything else was typed, pasted or edited by the user: "manual".
    const pairKey = `${stripLineNumber(sub.en)}\n${sub.zh}`;
    const fromTranslationPass = Boolean(sub.zh) && Boolean(translated?.pairs?.has(pairKey));
    const fromTranscription = Boolean(sub.zh) && Boolean(state.vadTranscribedZhPairs?.has(pairKey));
    let zhSource = '';
    if (fromTranslationPass) zhSource = translated.zhSource;
    else if (sub.zh && !fromTranscription) zhSource = MANUAL_ZH_SOURCE;
    return {
      index: idx,
      en: sub.en,
      zh: sub.zh,
      zhSource,
      aiNotes: '',
      aiGrammarNote: '',
      wordNotes: {},
      audioDataUri: wavUri,
      durationSec: Number((seg.endSec - seg.startSec).toFixed(1))
    };
  });

  const cleanName = (packName || '長音檔切分教材').trim();
  return {
    id: 'pack_' + Date.now(),
    name: `${cleanName} (${items.length}句)`,
    createdAt: Date.now(),
    audioModeLabel: '長音檔精準切分',
    items
  };
}

// ==========================================
// TAB B: ZIP LAZY-PACK & MULTI-FILE IMPORTER
// ==========================================
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|webm)$/i;
const SUB_EXT_RE = /\.(txt|json|srt)$/i;

function naturalCompareNames(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, {
    numeric: true,
    sensitivity: 'base'
  });
}

function getBaseNameWithoutExt(filename) {
  const leaf = String(filename || '').split('/').pop() || '';
  return leaf.replace(/\.[^.]+$/, '').trim().toLowerCase();
}

function guessAudioMimeFromName(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a') || lower.endsWith('.aac')) return 'audio/mp4';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.webm')) return 'audio/webm';
  return 'audio/mpeg';
}

function arrayBufferToBase64DataUri(arrBuf, mime) {
  const bytes = new Uint8Array(arrBuf);
  let binary = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function downsampleMonoIfNeeded(samples, srcRate, maxRate = 16000) {
  if (srcRate <= maxRate) return { samples, sampleRate: srcRate };
  const ratio = srcRate / maxRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = samples[idx] || 0;
    const s1 = samples[Math.min(samples.length - 1, idx + 1)] || s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return { samples: out, sampleRate: maxRate };
}

function parseSubtitleContent(text, filename) {
  const lower = String(filename || '').toLowerCase();
  const raw = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!raw) return [];

  if (lower.endsWith('.json')) {
    try {
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
      return arr.map((entry, idx) => {
        if (typeof entry === 'string') {
          const [enPart, zhPart] = entry.split('||');
          return { en: (enPart || '').trim(), zh: (zhPart || '').trim() };
        }
        return {
          en: String(entry?.en || entry?.text || `${idx + 1}. Sentence #${idx + 1}`).trim(),
          zh: String(entry?.zh || entry?.translation || '').trim()
        };
      }).filter(x => x.en);
    } catch (e) {
      return [];
    }
  }

  if (lower.endsWith('.srt')) {
    const blocks = raw.split(/\r?\n\r?\n+/);
    const list = [];
    for (const block of blocks) {
      const lines = block.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const contentLines = lines.filter(l => !/^\d+$/.test(l) && !/-->/.test(l));
      if (!contentLines.length) continue;
      if (contentLines.length >= 2) {
        list.push({ en: contentLines[0], zh: contentLines.slice(1).join(' ') });
      } else {
        const [enPart, zhPart] = contentLines[0].split('||');
        list.push({ en: (enPart || '').trim(), zh: (zhPart || '').trim() });
      }
    }
    return list;
  }

  // Plain .txt (one line per sentence, optional "||" for Chinese translation)
  return raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
    const parts = line.split('||');
    return {
      en: (parts[0] || '').trim(),
      zh: (parts[1] || '').trim()
    };
  });
}

async function convertAudioBufferToNormalizedClip(arrBuf, filename) {
  const ctx = getAudioContext();
  if (ctx) {
    try {
      const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
      const mono = decoded.getChannelData(0);
      const { samples, sampleRate } = downsampleMonoIfNeeded(mono, decoded.sampleRate, 16000);
      const wavUri = encodeMonoFloat32ToWavDataUri(samples, sampleRate, 'rms', 1.0);
      return {
        audioDataUri: wavUri,
        durationSec: Number(Math.max(0.4, decoded.duration).toFixed(1))
      };
    } catch (e) {}
  }
  const mime = guessAudioMimeFromName(filename);
  return {
    audioDataUri: arrayBufferToBase64DataUri(arrBuf, mime),
    durationSec: 3.0
  };
}

// ==========================================
// PACK BACKUP: EXPORT TO ZIP & RESTORE
// ==========================================
// A backup ZIP holds the manifest below plus one audio file per sentence under audio/.
// Unlike a plain audio ZIP, restoring it brings back translations, AI notes and word lookups,
// and the audio is stored as-is (no re-encoding, no second volume normalization).
export const PACK_BACKUP_MANIFEST_NAME = 'pack-backup.json';
const PACK_BACKUP_FORMAT = 'car-shadowing-pack-backup';
const PACK_BACKUP_FORMAT_VERSION = 1;

const BACKUP_AUDIO_EXT_BY_MIME = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm'
};

function splitBase64DataUri(dataUri) {
  const m = /^data:([^;,]*)(?:;[^;,]*)*;base64,(.*)$/s.exec(String(dataUri || ''));
  return m ? { mime: (m[1] || 'application/octet-stream').toLowerCase(), base64: m[2] } : null;
}

function buildBackupFileName(packName) {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`;
  const safe = String(packName || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'pack';
  return `${safe}_備份_${stamp}.zip`;
}

// Writes one pack (its manifest plus one audio file per sentence) into `zip`: a JSZip, or one of
// its folders when several packs share a ZIP. Returns { itemCount, skippedAudioCount }.
function writePackBackupInto(zip, pack) {
  const items = Array.isArray(pack?.items) ? pack.items : [];
  const digits = Math.max(3, String(items.length).length);
  let skippedAudioCount = 0;

  const manifestItems = items.map((it, idx) => {
    const entry = {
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
      durationSec: Number(it.durationSec) || 2.8,
      audioFile: null,
      audioMime: null
    };
    if (it.audioDataUri) {
      const audio = splitBase64DataUri(it.audioDataUri);
      if (audio) {
        const ext = BACKUP_AUDIO_EXT_BY_MIME[audio.mime] || 'bin';
        entry.audioFile = `audio/${String(idx + 1).padStart(digits, '0')}.${ext}`;
        entry.audioMime = audio.mime;
        zip.file(entry.audioFile, audio.base64, { base64: true });
      } else {
        skippedAudioCount += 1;
      }
    }
    return entry;
  });

  const manifest = {
    format: PACK_BACKUP_FORMAT,
    formatVersion: PACK_BACKUP_FORMAT_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    pack: {
      name: pack.name || '未命名教材',
      createdAt: pack.createdAt || Date.now(),
      audioModeLabel: pack.audioModeLabel || 'WAV 獨立音檔'
    },
    items: manifestItems
  };
  zip.file(PACK_BACKUP_MANIFEST_NAME, JSON.stringify(manifest, null, 1));
  return { itemCount: items.length, skippedAudioCount };
}

function generateBackupZipBlob(zip, onProgress) {
  return zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } },
    (meta) => onProgress(Math.round(meta.percent || 0))
  );
}

async function generateBackupZipFile(zip, fileName, onProgress) {
  const blob = await generateBackupZipBlob(zip, onProgress);
  let file = blob;
  try {
    file = new File([blob], fileName, { type: 'application/zip' });
  } catch (e) {}
  return { file, fileName, sizeBytes: blob.size };
}

// Returns { file, fileName, sizeBytes, itemCount, skippedAudioCount }
export async function buildPackBackupZip(pack, onProgress = () => {}) {
  if (typeof window.JSZip === 'undefined') {
    throw new Error('JSZip 元件未載入，請確認網路連線後重新整理頁面');
  }
  if (!Array.isArray(pack?.items) || !pack.items.length) throw new Error('這個教材包沒有任何句子');

  const zip = new window.JSZip();
  const counts = writePackBackupInto(zip, pack);
  const built = await generateBackupZipFile(zip, buildBackupFileName(pack.name), onProgress);
  return { ...built, ...counts };
}

// ==========================================
// LIBRARY BACKUP: EVERY PACK OF THIS DEVICE IN ONE ZIP, ONE PACK AT A TIME
// ==========================================
// Layout: library-backup.json plus one ordinary pack backup per pack (packs/001.zip, packs/002.zip...).
// The built-in demo pack is left out: every installation has it already.
//
// The outer ZIP only stores those files (no second compression) and is written and read by the code
// below instead of JSZip, for memory. JSZip builds, and loads, a whole ZIP in memory; on an older
// phone a whole library does not fit a second time. Here one pack is packed at a time, each finished
// piece is handed to the browser as a Blob, and the outer file is put together from those Blobs.
// Restoring reads one pack's piece out of the file at a time, and stores it before reading the next.
export const LIBRARY_BACKUP_MANIFEST_NAME = 'library-backup.json';
const LIBRARY_BACKUP_FORMAT = 'car-shadowing-library-backup';
const LIBRARY_BACKUP_FORMAT_VERSION = 1;
const LIBRARY_BACKUP_SETTINGS_NAME = 'settings.json';
const ZIP_READ_CHUNK_BYTES = 4 * 1024 * 1024;

// The packs a library backup would hold, in library order
export function listPacksForLibraryBackup(packs) {
  return (Array.isArray(packs) ? packs : []).filter(
    (p) => p && Array.isArray(p.items) && p.items.length > 0
  );
}

// Rough size of the audio the backup will hold (base64 text is 4/3 of the bytes), for showing in advance
export function estimateLibraryBackupBytes(packs) {
  let base64Chars = 0;
  for (const pack of listPacksForLibraryBackup(packs)) {
    for (const it of pack.items) {
      const uri = typeof it?.audioDataUri === 'string' ? it.audioDataUri : '';
      base64Chars += Math.max(0, uri.length - uri.indexOf(',') - 1);
    }
  }
  return Math.round(base64Chars * 0.75);
}

function buildLibraryBackupFileName(packCount) {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `教材庫_備份_${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}_${packCount}份.zip`;
}

// ----- reading a File / Blob piece by piece (a typed array is accepted too) -----
const fileByteLength = (source) => Number(source?.size ?? source?.byteLength) || 0;

async function readFileBytes(source, start, end) {
  if (typeof source.arrayBuffer === 'function' && typeof source.slice === 'function') {
    return new Uint8Array(await source.slice(start, end).arrayBuffer());
  }
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
  return bytes.subarray(start, end);
}

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

// ----- CRC-32, as the ZIP format requires for every stored file -----
let crc32Table = null;
function crc32Update(crc, bytes) {
  if (!crc32Table) {
    crc32Table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      crc32Table[n] = c >>> 0;
    }
  }
  let c = crc;
  for (let i = 0; i < bytes.length; i++) c = crc32Table[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return c;
}

async function crc32OfFile(source) {
  const size = fileByteLength(source);
  let crc = 0xFFFFFFFF;
  for (let pos = 0; pos < size; pos += ZIP_READ_CHUNK_BYTES) {
    crc = crc32Update(crc, await readFileBytes(source, pos, Math.min(size, pos + ZIP_READ_CHUNK_BYTES)));
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// ----- writing a ZIP whose files are stored as they are -----
// entries: [{ name, data: Blob | Uint8Array, size, crc }]. The result is a Blob made of the given
// pieces, so nothing is copied through memory here.
function buildStoredZipBlob(entries) {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = viewOf(local);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);       // version needed
    lv.setUint16(6, 0x0800, true);   // names are UTF-8
    lv.setUint16(8, 0, true);        // stored, not compressed
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, entry.crc, true);
    lv.setUint32(18, entry.size, true);
    lv.setUint32(22, entry.size, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = viewOf(central);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, entry.crc, true);
    cv.setUint32(20, entry.size, true);
    cv.setUint32(24, entry.size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);  // where this file's local header starts
    central.set(nameBytes, 46);

    parts.push(local, entry.data);
    directory.push(central);
    offset += local.length + entry.size;
    directorySize += central.length;
  }
  // The plain ZIP format holds 32-bit sizes; beyond that it would need the ZIP64 extension
  if (offset + directorySize + 22 >= 0xFFFFFFFF || entries.length >= 0xFFFF) {
    throw new Error('教材庫超過 4 GB，無法放進單一備份檔；請改用單份教材的匯出鍵分開備份');
  }
  const tail = new Uint8Array(22);
  const tv = viewOf(tail);
  tv.setUint32(0, 0x06054b50, true);
  tv.setUint16(8, entries.length, true);
  tv.setUint16(10, entries.length, true);
  tv.setUint32(12, directorySize, true);
  tv.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, tail], { type: 'application/zip' });
}

// ----- reading such a ZIP without loading it whole -----
// Returns Map(name -> { method, size, localOffset }), or null when `source` is not a ZIP this reader handles
async function readZipDirectory(source) {
  const size = fileByteLength(source);
  if (size < 22) return null;
  const tailLength = Math.min(size, 22 + 0xFFFF);
  const tail = await readFileBytes(source, size - tailLength, size);
  const tv = viewOf(tail);
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === 0x06054b50) { at = i; break; }
  }
  if (at < 0) return null;
  const count = tv.getUint16(at + 10, true);
  const directorySize = tv.getUint32(at + 12, true);
  const directoryOffset = tv.getUint32(at + 16, true);
  if (count === 0xFFFF || directoryOffset === 0xFFFFFFFF || directoryOffset + directorySize > size) return null;

  const bytes = await readFileBytes(source, directoryOffset, directoryOffset + directorySize);
  const dv = viewOf(bytes);
  const decoder = new TextDecoder();
  const entries = new Map();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) return null;
    const nameLength = dv.getUint16(p + 28, true);
    const extraLength = dv.getUint16(p + 30, true);
    const commentLength = dv.getUint16(p + 32, true);
    entries.set(decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength)), {
      method: dv.getUint16(p + 10, true),
      size: dv.getUint32(p + 20, true),
      localOffset: dv.getUint32(p + 42, true)
    });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function readStoredZipEntry(source, entry) {
  const header = await readFileBytes(source, entry.localOffset, entry.localOffset + 30);
  const hv = viewOf(header);
  if (header.length < 30 || hv.getUint32(0, true) !== 0x04034b50) throw new Error('備份檔損毀：讀不到檔案內容');
  const dataStart = entry.localOffset + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
  if (dataStart + entry.size > fileByteLength(source)) throw new Error('備份檔不完整：檔案可能沒有傳完');
  return readFileBytes(source, dataStart, dataStart + entry.size);
}

// A library backup as this app writes it: returns { readEntry(name) -> Uint8Array | null }, or null
// for any other file (ordinary ZIPs, single-pack backups, a library backup re-compressed by another tool)
async function openStoredLibraryBackup(source) {
  let directory = null;
  try {
    directory = await readZipDirectory(source);
  } catch (e) {
    return null;
  }
  const manifest = directory?.get(LIBRARY_BACKUP_MANIFEST_NAME);
  if (!manifest || manifest.method !== 0) return null;
  return {
    readEntry: async (name) => {
      const entry = directory.get(name);
      return entry && entry.method === 0 ? readStoredZipEntry(source, entry) : null;
    }
  };
}

// progressMap: { [packId]: index of the sentence the user was on }.
// onProgress(percent, { packIndex, packCount, packName }).
// options.settingsText: content of the settings file (key bindings, encrypted AI keys), stored as settings.json.
// Returns { file, fileName, sizeBytes, packCount, itemCount, skippedAudioCount }
export async function buildLibraryBackupZip(packs, progressMap = {}, onProgress = () => {}, options = {}) {
  if (typeof window.JSZip === 'undefined') {
    throw new Error('JSZip 元件未載入，請確認網路連線後重新整理頁面');
  }
  const own = listPacksForLibraryBackup(packs);
  if (!own.length) throw new Error('還沒有教材可以備份');

  const digits = Math.max(3, String(own.length).length);
  const entries = [];
  const manifestPacks = [];
  let itemCount = 0;
  let skippedAudioCount = 0;

  for (let i = 0; i < own.length; i++) {
    const pack = own[i];
    const info = { packIndex: i + 1, packCount: own.length, packName: pack.name || '未命名教材' };
    onProgress(Math.floor((i / own.length) * 100), info);
    // One pack at a time: this JSZip and everything it holds can be freed before the next pack starts
    const zip = new window.JSZip();
    const counts = writePackBackupInto(zip, pack);
    const blob = await generateBackupZipBlob(zip, (percent) => {
      onProgress(Math.min(99, Math.floor(((i + percent / 100) / own.length) * 100)), info);
    });
    const name = `packs/${String(i + 1).padStart(digits, '0')}.zip`;
    entries.push({ name, data: blob, size: blob.size, crc: await crc32OfFile(blob) });
    itemCount += counts.itemCount;
    skippedAudioCount += counts.skippedAudioCount;
    manifestPacks.push({
      file: name,
      name: info.packName,
      createdAt: Number(pack.createdAt) || null,
      itemCount: counts.itemCount,
      progressIndex: Math.max(0, Math.min(counts.itemCount - 1, Math.floor(Number(progressMap?.[pack.id]) || 0)))
    });
    // Gives the browser a turn to release this pack's working memory
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const manifestBytes = new TextEncoder().encode(JSON.stringify({
    format: LIBRARY_BACKUP_FORMAT,
    formatVersion: LIBRARY_BACKUP_FORMAT_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    settings: options.settingsText ? LIBRARY_BACKUP_SETTINGS_NAME : null,
    packs: manifestPacks
  }, null, 1));
  entries.unshift({
    name: LIBRARY_BACKUP_MANIFEST_NAME,
    data: manifestBytes,
    size: manifestBytes.length,
    crc: (crc32Update(0xFFFFFFFF, manifestBytes) ^ 0xFFFFFFFF) >>> 0
  });
  if (options.settingsText) {
    const settingsBytes = new TextEncoder().encode(options.settingsText);
    entries.push({
      name: LIBRARY_BACKUP_SETTINGS_NAME,
      data: settingsBytes,
      size: settingsBytes.length,
      crc: (crc32Update(0xFFFFFFFF, settingsBytes) ^ 0xFFFFFFFF) >>> 0
    });
  }

  const blob = buildStoredZipBlob(entries);
  const fileName = buildLibraryBackupFileName(own.length);
  let file = blob;
  try {
    file = new File([blob], fileName, { type: 'application/zip' });
  } catch (e) {}
  onProgress(100, { packIndex: own.length, packCount: own.length, packName: '' });
  return { file, fileName, sizeBytes: blob.size, packCount: own.length, itemCount, skippedAudioCount };
}

// container: { readEntry(name) -> Uint8Array | null }.
// storePack(pack, progressIndex) -> true when the pack was stored; false stops the restore (the device
// refused it, usually because storage is full). Each pack is handed over as soon as it is read, so a
// restore that is cut short keeps what it stored; packs already on the device (same name, creation
// time and sentence count) are skipped, so running the same backup again carries on with the rest.
// Without storePack the packs are collected in the result.
// Returns null when the manifest is not a library backup's. Otherwise:
// { restoredLibrary: true, totalInBackup, packs: [{ pack, progressIndex }], storedCount,
//   skippedExisting: [name], failed: [{ name, reason }], notStoredFrom: name | '', settingsText: string | null }
async function restoreLibraryBackup(container, onStatusUpdate, storePack) {
  let manifest;
  try {
    const bytes = await container.readEntry(LIBRARY_BACKUP_MANIFEST_NAME);
    manifest = JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''));
  } catch (e) {
    return null;
  }
  if (manifest?.format !== LIBRARY_BACKUP_FORMAT) return null;
  if (Number(manifest.formatVersion) > LIBRARY_BACKUP_FORMAT_VERSION) {
    throw new Error('這個備份是由較新版本的 App 匯出的，請先更新 App 再匯入');
  }
  const entries = Array.isArray(manifest.packs) ? manifest.packs : [];
  if (!entries.length) throw new Error('備份檔裡沒有任何教材');

  const result = { restoredLibrary: true, totalInBackup: entries.length, packs: [], storedCount: 0, skippedExisting: [], failed: [], notStoredFrom: '', settingsText: null };
  // Key bindings and AI keys: only read here; the caller applies them (an encrypted part needs the user's password)
  if (manifest.settings === LIBRARY_BACKUP_SETTINGS_NAME) {
    try {
      const settingsBytes = await container.readEntry(LIBRARY_BACKUP_SETTINGS_NAME);
      if (settingsBytes) result.settingsText = new TextDecoder().decode(settingsBytes);
    } catch (e) {}
  }
  const store = typeof storePack === 'function'
    ? storePack
    : async (pack, progressIndex) => { result.packs.push({ pack, progressIndex }); return true; };
  const idStamp = Date.now();

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] || {};
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : `教材 ${i + 1}`;
    const createdAt = Number(entry.createdAt) || null;
    const onDevice = Array.isArray(state.packs) ? state.packs : [];
    const alreadyHere = createdAt !== null && onDevice.some(
      (p) => p && p.name === name && Number(p.createdAt) === createdAt && (p.items || []).length === Number(entry.itemCount)
    );
    if (alreadyHere) {
      result.skippedExisting.push(name);
      continue;
    }
    let pack = null;
    try {
      if (typeof entry.file !== 'string' || !/^packs\/\d+\.zip$/.test(entry.file)) throw new Error('備份檔裡的檔名不正確');
      const prefix = `(${i + 1}/${entries.length}) ${name}：`;
      onStatusUpdate(`${prefix}讀取中...`);
      const bytes = await container.readEntry(entry.file);
      if (!bytes) throw new Error('備份檔不完整：缺少這份教材的檔案');
      const zip = await window.JSZip.loadAsync(bytes);
      pack = await restorePackFromBackupZip(zip, (msg) => onStatusUpdate(`${prefix}${msg}`));
      if (!pack) throw new Error('備份檔不完整：這份教材的內容無法辨識');
      // restorePackFromBackupZip stamps the id with the clock; several packs restored in a row need distinct ids
      pack.id = `pack_${idStamp}_${i + 1}`;
    } catch (err) {
      result.failed.push({ name, reason: err?.message || String(err) });
      continue;
    }
    const progressIndex = Math.max(0, Math.min(pack.items.length - 1, Math.floor(Number(entry.progressIndex) || 0)));
    onStatusUpdate(`(${i + 1}/${entries.length}) ${name}：存入裝置...`);
    if (!(await store(pack, progressIndex))) {
      result.notStoredFrom = name;
      break;
    }
    result.storedCount += 1;
  }
  return result;
}

// Returns a restored pack when `zip` is one of our backups, or null when it is an ordinary audio ZIP
async function restorePackFromBackupZip(zip, onStatusUpdate) {
  const manifestEntry = zip.file(PACK_BACKUP_MANIFEST_NAME);
  if (!manifestEntry) return null;
  let manifest;
  try {
    manifest = JSON.parse((await manifestEntry.async('string')).replace(/^﻿/, ''));
  } catch (e) {
    return null;
  }
  if (manifest?.format !== PACK_BACKUP_FORMAT) return null;
  if (Number(manifest.formatVersion) > PACK_BACKUP_FORMAT_VERSION) {
    throw new Error('這個備份是由較新版本的 App 匯出的，請先更新 App 再匯入');
  }
  const srcItems = Array.isArray(manifest.items) ? manifest.items : [];
  if (!srcItems.length) throw new Error('備份檔裡沒有任何句子');

  const asText = (v) => (typeof v === 'string' ? v : '');
  const items = [];
  for (let i = 0; i < srcItems.length; i++) {
    const src = srcItems[i] || {};
    if (i % 10 === 0) onStatusUpdate(`♻️ 正在還原備份 (${i + 1}/${srcItems.length})...`);
    let audioDataUri = null;
    if (typeof src.audioFile === 'string' && src.audioFile) {
      const audioEntry = zip.file(src.audioFile);
      if (!audioEntry) throw new Error(`備份檔不完整：缺少音檔 ${src.audioFile}`);
      const mime = /^audio\/[\w.+-]+$/.test(asText(src.audioMime)) ? src.audioMime : guessAudioMimeFromName(src.audioFile);
      audioDataUri = `data:${mime};base64,${await audioEntry.async('base64')}`;
    }
    const wordNotes = (src.wordNotes && typeof src.wordNotes === 'object' && !Array.isArray(src.wordNotes)) ? src.wordNotes : {};
    items.push({
      index: i,
      en: asText(src.en) || `${i + 1}. Sentence #${i + 1}`,
      zh: asText(src.zh),
      zhSource: asText(src.zhSource),
      aiNotes: asText(src.aiNotes),
      aiGrammarNote: asText(src.aiGrammarNote),
      wordNotes,
      hard: src.hard === true,
      mastered: src.mastered === true,
      ...todoFieldsOf(src),
      level: storedSentenceLevel(src.level),
      wordTimes: sanitizeWordTimes(src.wordTimes),
      audioDataUri,
      durationSec: Number(src.durationSec) > 0 ? Number(src.durationSec) : 2.8
    });
  }

  const meta = manifest.pack || {};
  return {
    // Always a new id: restoring never overwrites a pack that is already on this device
    id: 'pack_' + Date.now(),
    name: asText(meta.name).trim() || `還原的教材 (${items.length}句)`,
    createdAt: Number(meta.createdAt) || Date.now(),
    audioModeLabel: asText(meta.audioModeLabel) || 'WAV 獨立音檔',
    restoredFromBackup: true,
    items
  };
}

// options.storeLibraryPack(pack, progressIndex): see restoreLibraryBackup(); used for a backup of the whole library
export async function importZipOrMultiFiles(fileList, packNameInput, onStatusUpdate = () => {}, options = {}) {
  const files = Array.from(fileList || []);
  if (!files.length) {
    throw new Error('請先選擇 ZIP 壓縮檔或多檔音訊');
  }

  const audioEntries = [];
  const subEntries = [];
  let inferredName = (packNameInput || '').trim();

  for (const file of files) {
    const name = file.name || '';
    if (name.toLowerCase().endsWith('.zip')) {
      if (typeof window.JSZip === 'undefined') {
        throw new Error('JSZip 元件未載入，無法解壓縮 ZIP');
      }
      if (!inferredName || inferredName === 'ZIP_匯入教材') {
        inferredName = name.replace(/\.zip$/i, '');
      }
      onStatusUpdate(`📦 正在解壓縮 ${name}...`);
      // A backup of the whole library is read piece by piece, never loaded whole (see restoreLibraryBackup)
      const storedLibrary = await openStoredLibraryBackup(file);
      if (storedLibrary) {
        const library = await restoreLibraryBackup(storedLibrary, onStatusUpdate, options.storeLibraryPack);
        if (library) return library;
      }
      const zip = await window.JSZip.loadAsync(file);
      // The same backup after another tool re-compressed it: readable, but only by loading it whole
      if (zip.file(LIBRARY_BACKUP_MANIFEST_NAME)) {
        const library = await restoreLibraryBackup(
          { readEntry: async (entryName) => (zip.file(entryName) ? zip.file(entryName).async('uint8array') : null) },
          onStatusUpdate,
          options.storeLibraryPack
        );
        if (library) return library;
      }
      // A backup exported by this app is restored exactly as it was, notes included
      const restored = await restorePackFromBackupZip(zip, onStatusUpdate);
      if (restored) return restored;
      const entryNames = Object.keys(zip.files).sort(naturalCompareNames);

      for (const path of entryNames) {
        const entry = zip.files[path];
        if (entry.dir) continue;
        const leaf = path.split('/').pop() || '';
        if (!leaf || leaf.startsWith('.') || path.includes('__MACOSX/')) continue;

        if (AUDIO_EXT_RE.test(leaf)) {
          audioEntries.push({
            name: leaf,
            getArrayBuffer: () => entry.async('arraybuffer')
          });
        } else if (SUB_EXT_RE.test(leaf)) {
          subEntries.push({
            name: leaf,
            getText: () => entry.async('string')
          });
        }
      }
    } else if (AUDIO_EXT_RE.test(name)) {
      audioEntries.push({
        name,
        getArrayBuffer: () => file.arrayBuffer()
      });
    } else if (SUB_EXT_RE.test(name)) {
      subEntries.push({
        name,
        getText: () => file.text()
      });
    }
  }

  audioEntries.sort((a, b) => naturalCompareNames(a.name, b.name));
  subEntries.sort((a, b) => naturalCompareNames(a.name, b.name));

  if (!audioEntries.length) {
    throw new Error('未找到任何音訊檔 (.mp3 / .wav / .m4a / .aac / .ogg)');
  }

  // Parse per-clip subtitles (e.g. 01.txt) and/or combined subtitle list (e.g. sentences.txt)
  const audioBaseSet = new Set(audioEntries.map(a => getBaseNameWithoutExt(a.name)));
  const perClipSubMap = new Map();
  let combinedSubs = [];

  for (const subEntry of subEntries) {
    const text = await subEntry.getText();
    const base = getBaseNameWithoutExt(subEntry.name);
    const isPerClip = subEntries.length > 1 && audioBaseSet.has(base) && subEntry.name.toLowerCase().endsWith('.txt');
    if (isPerClip) {
      const parsedLines = parseSubtitleContent(text, subEntry.name);
      if (parsedLines.length > 0) {
        perClipSubMap.set(base, {
          en: parsedLines[0].en,
          zh: parsedLines[0].zh || (parsedLines[1]?.en || '')
        });
      }
    } else if (combinedSubs.length === 0) {
      combinedSubs = parseSubtitleContent(text, subEntry.name);
    }
  }

  const items = [];
  for (let i = 0; i < audioEntries.length; i++) {
    const entry = audioEntries[i];
    onStatusUpdate(`🎚️ 處理與平衡音訊 (${i + 1}/${audioEntries.length})：${entry.name}`);
    const arrBuf = await entry.getArrayBuffer();
    const clip = await convertAudioBufferToNormalizedClip(arrBuf, entry.name);
    const base = getBaseNameWithoutExt(entry.name);
    const sub = perClipSubMap.get(base) || combinedSubs[i] || {
      en: `${i + 1}. ${entry.name.replace(/\.[^.]+$/, '')}`,
      zh: ''
    };
    const enText = /^\d+[\.\)、]/.test(sub.en) ? sub.en : `${i + 1}. ${sub.en}`;
    items.push({
      index: i,
      en: enText,
      zh: sub.zh || '',
      // Chinese from the subtitle files the user chose to import
      zhSource: sub.zh ? MANUAL_ZH_SOURCE : '',
      aiNotes: '',
      aiGrammarNote: '',
      wordNotes: {},
      audioDataUri: clip.audioDataUri,
      durationSec: clip.durationSec
    });
  }

  const finalName = inferredName || 'ZIP_匯入教材';
  return {
    id: 'pack_' + Date.now(),
    name: `${finalName} (${items.length}句)`,
    createdAt: Date.now(),
    audioModeLabel: 'ZIP / 獨立音檔',
    items
  };
}

// ==========================================
// AUDIO CHUNKING & 16kHz ANTI-ALIASED WAV ENCODING FOR AI TRANSCRIPTION
// ==========================================
function mixDownAudioBufferToMono(audioBuffer) {
  const numChannels = audioBuffer.numberOfChannels || 1;
  const len = audioBuffer.length;
  if (numChannels === 1) return audioBuffer.getChannelData(0);
  const mono = new Float32Array(len);
  const inv = 1 / numChannels;
  for (let ch = 0; ch < numChannels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      mono[i] += data[i] * inv;
    }
  }
  return mono;
}

function lowPassDecimateMono(samples, srcRate, targetRate = 16000) {
  if (srcRate <= targetRate) return { samples, sampleRate: srcRate };
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    out[i] = sum / (end - start);
  }
  return { samples: out, sampleRate: targetRate };
}

async function resampleBufferTo16kMono(audioBuffer) {
  const targetRate = 16000;
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (OfflineCtx && audioBuffer.sampleRate !== targetRate) {
    try {
      const targetLen = Math.max(1, Math.ceil(audioBuffer.duration * targetRate));
      const offline = new OfflineCtx(1, targetLen, targetRate);
      const src = offline.createBufferSource();
      src.buffer = audioBuffer;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      return {
        samples: rendered.getChannelData(0),
        sampleRate: targetRate,
        resamplerUsed: 'OfflineAudioContext'
      };
    } catch (e) {}
  }
  const mono = mixDownAudioBufferToMono(audioBuffer);
  if (audioBuffer.sampleRate === targetRate) {
    return { samples: mono, sampleRate: targetRate, resamplerUsed: 'native-16k' };
  }
  const decimated = lowPassDecimateMono(mono, audioBuffer.sampleRate, targetRate);
  return { ...decimated, resamplerUsed: 'boxcar-LPF' };
}

function compute10msDbEnvelope(samples, sampleRate) {
  const hop = Math.max(1, Math.floor(sampleRate * 0.01));
  const numFrames = Math.ceil(samples.length / hop);
  const envDb = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    const end = Math.min(samples.length, start + hop);
    let sum = 0;
    for (let i = start; i < end; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / Math.max(1, end - start));
    envDb[f] = 20 * Math.log10(Math.max(1e-5, rms));
  }
  return envDb;
}

function estimateSpeechTrimThresholdDb(envDb) {
  if (!envDb || !envDb.length) return -60;
  const step = Math.max(1, Math.floor(envDb.length / 2000));
  const sampled = [];
  for (let i = 0; i < envDb.length; i += step) sampled.push(envDb[i]);
  sampled.sort((a, b) => a - b);
  const p10 = sampled[Math.floor(sampled.length * 0.1)] ?? -80;
  const p85 = sampled[Math.floor(sampled.length * 0.85)] ?? -35;
  const spread = p85 - p10;
  if (spread < 6) {
    // Near-flat level or very quiet audio: stay close to floor so quiet speech is never stripped
    return Math.max(-72, p85 - 12);
  }
  // Place threshold just above noise floor, never forcing a hard -46 dB floor
  const adaptive = p10 + Math.min(10, Math.max(4, spread * 0.2));
  return Math.max(-70, Math.min(-34, adaptive));
}

function findSpeechBoundsInRange(envDb, fromSec, toSec, trimDb, prePadSec = 0.15, postPadSec = 0.2) {
  const fMin = Math.max(0, Math.floor(fromSec * 100));
  const fMax = Math.min(envDb.length - 1, Math.ceil(toSec * 100));
  const minRunFrames = 6; // Require 60ms continuous energy so brief clicks do not count as speech

  let onsetFrame = -1;
  let run = 0;
  for (let f = fMin; f <= fMax; f++) {
    if (envDb[f] >= trimDb) {
      run++;
      if (run >= minRunFrames) {
        onsetFrame = f - minRunFrames + 1;
        break;
      }
    } else {
      run = 0;
    }
  }

  let offsetFrame = -1;
  run = 0;
  for (let f = fMax; f >= fMin; f--) {
    if (envDb[f] >= trimDb) {
      run++;
      if (run >= minRunFrames) {
        offsetFrame = f + minRunFrames - 1;
        break;
      }
    } else {
      run = 0;
    }
  }

  if (onsetFrame === -1 || offsetFrame === -1 || offsetFrame <= onsetFrame) {
    return { startSec: fromSec, endSec: toSec };
  }

  const startSec = Math.max(fromSec, onsetFrame * 0.01 - prePadSec);
  const endSec = Math.min(toSec, offsetFrame * 0.01 + postPadSec);
  return { startSec, endSec };
}

function encodeFloat32SliceToWavArrayBuffer(samples, sampleRate) {
  const len = samples.length;
  // Use active-speech RMS instead of global peak so one loud Chinese cue cannot starve quiet English
  let sumSq = 0;
  let activeCount = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(samples[i]);
    if (a > 0.001) {
      sumSq += samples[i] * samples[i];
      activeCount++;
    }
  }
  const rms = activeCount > 50 ? Math.sqrt(sumSq / activeCount) : 0.05;
  const targetRms = 0.14; // ~ -17 dBFS
  const gain = Math.min(18.0, Math.max(1.0, targetRms / Math.max(0.002, rms)));

  const buffer = new ArrayBuffer(44 + len * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + len * 2, true);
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
  view.setUint32(40, len * 2, true);

  for (let i = 0; i < len; i++) {
    view.setInt16(44 + i * 2, softLimitSample(samples[i] * gain) * 32767, true);
  }
  return buffer;
}

function arrayBufferToPureBase64(arrBuf) {
  const bytes = new Uint8Array(arrBuf);
  let binary = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function buildTranscribeAudioChunks(audioBuffer, maxChunkSec = 80) {
  const { samples, sampleRate, resamplerUsed } = await resampleBufferTo16kMono(audioBuffer);
  const totalSec = samples.length / sampleRate;
  const envDb = compute10msDbEnvelope(samples, sampleRate);
  const trimDb = estimateSpeechTrimThresholdDb(envDb);

  // 1. Strip only genuine leading/trailing silence; fall back to full range if trim looks overly aggressive
  let globalBounds = findSpeechBoundsInRange(envDb, 0, totalSec, trimDb, 0.15, 0.25);
  if ((globalBounds.endSec - globalBounds.startSec) < totalSec * 0.5) {
    globalBounds = { startSec: 0, endSec: totalSec };
  }
  const trimmedHeadSec = Number(globalBounds.startSec.toFixed(2));

  // 2. Partition remaining speech into chunks strictly under maxChunkSec
  // Search for a genuine >=240ms inter-sentence silence gap so we never split mid-word
  const boundaries = [globalBounds.startSec];
  let cursorSec = globalBounds.startSec;
  const silenceWinFrames = 24; // 240ms window

  while (globalBounds.endSec - cursorSec > maxChunkSec + 6) {
    const searchStartSec = Math.max(cursorSec + 20, cursorSec + maxChunkSec - 18);
    const searchEndSec = Math.min(globalBounds.endSec - 3, cursorSec + maxChunkSec + 2);
    const fStart = Math.max(0, Math.floor(searchStartSec * 100));
    const fEnd = Math.min(envDb.length - silenceWinFrames - 1, Math.floor(searchEndSec * 100));

    let splitSec = cursorSec + maxChunkSec;
    if (fEnd > fStart) {
      let bestScore = Infinity;
      let bestCenterFrame = Math.floor(splitSec * 100);
      for (let f = fStart; f <= fEnd; f++) {
        let winMax = -100;
        let winSum = 0;
        for (let k = 0; k < silenceWinFrames; k++) {
          const v = envDb[f + k];
          if (v > winMax) winMax = v;
          winSum += v;
        }
        // Prefer windows where EVERY frame is quiet (true pause between sentences)
        const score = winMax + (winSum / silenceWinFrames) * 0.25;
        if (score < bestScore) {
          bestScore = score;
          bestCenterFrame = f + Math.floor(silenceWinFrames / 2);
        }
      }
      splitSec = bestCenterFrame * 0.01;
    }

    boundaries.push(splitSec);
    cursorSec = splitSec;
  }
  boundaries.push(globalBounds.endSec);

  // 3. Encode each partitioned chunk without re-trimming interior speech
  const chunks = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const startSec = boundaries[i];
    const endSec = boundaries[i + 1];
    const s0 = Math.max(0, Math.floor(startSec * sampleRate));
    const s1 = Math.min(samples.length, Math.floor(endSec * sampleRate));
    if (s1 - s0 < sampleRate * 0.2) continue;
    const wavBuf = encodeFloat32SliceToWavArrayBuffer(samples.subarray(s0, s1), sampleRate);
    chunks.push({
      index: chunks.length,
      startSec,
      endSec,
      wavBlob: new Blob([wavBuf], { type: 'audio/wav' }),
      toBase64: () => arrayBufferToPureBase64(wavBuf)
    });
  }

  return {
    chunks,
    trimmedHeadSec,
    totalDurSec: totalSec,
    resamplerUsed
  };
}

// EOF: js/audio-processor.js