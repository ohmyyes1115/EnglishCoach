// Layer 1: key bindings, sentence level settings and AI keys inside a library backup.
// The key bindings and sentence level settings are stored as they are. The AI keys are encrypted with a password the user types
// (PBKDF2 -> AES-GCM through WebCrypto), so a backup file that gets passed around cannot be used to
// spend the user's money. The password itself is never stored anywhere.

import {
  state,
  loadAiConfigSync,
  saveAiConfigSync,
  loadKeymapSync,
  saveKeymapSync,
  safeStorage,
  KEYMAP_LS_KEY,
  SENTENCE_LEVELS_MIN,
  getSentenceLevels,
  getDefaultSentenceLevel,
  sanitizeSentenceLevelItem,
  setSentenceLevelsConfig
} from './state-storage.js';

export const SETTINGS_BACKUP_FILE_NAME = 'settings.json';
const SETTINGS_FORMAT = 'car-shadowing-settings-backup';
const SETTINGS_FORMAT_VERSION = 1;
const PBKDF2_ITERATIONS = 600000;
export const MIN_BACKUP_PASSWORD_LENGTH = 6;
const KEY_FIELDS = ['geminiKey', 'groqKey', 'openaiKey'];

const toBase64 = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function deriveKey(password, salt, iterations) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('這個瀏覽器不支援加密（需要 HTTPS 網址）');
  const material = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptJson(value, password) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  const data = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value))));
  return { iterations: PBKDF2_ITERATIONS, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(data) };
}

async function decryptJson(box, password) {
  try {
    const key = await deriveKey(password, fromBase64(box.salt), Number(box.iterations) || PBKDF2_ITERATIONS);
    const plain = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(box.iv) }, key, fromBase64(box.data));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch (e) {
    // AES-GCM cannot tell a wrong password from damaged data
    throw new Error('密碼不對，或備份裡的金鑰資料已損壞');
  }
}

// What goes into the backup. Returns { text, hasKeymap, hasLevels, hasKeys } where text is the settings file's content.
export async function buildSettingsBackup({ includeKeymap, includeLevels = false, includeKeys, password }) {
  const out = { format: SETTINGS_FORMAT, formatVersion: SETTINGS_FORMAT_VERSION, keymap: null, sentenceLevels: null, keys: null };
  if (includeKeymap) {
    out.keymap = {};
    Object.entries(state.keymap || {}).forEach(([action, info]) => {
      out.keymap[action] = { codes: Array.isArray(info?.codes) ? [...info.codes] : [] };
    });
  }
  if (includeLevels) {
    out.sentenceLevels = {
      levels: getSentenceLevels().map((cfg) => ({ speed: cfg.speed, repeat: cfg.repeat, zh: cfg.zh })),
      defaultLevel: getDefaultSentenceLevel()
    };
  }
  let hasKeys = false;
  if (includeKeys) {
    const cfg = loadAiConfigSync();
    const keys = {};
    KEY_FIELDS.forEach((f) => { if (cfg[f]) keys[f] = cfg[f]; });
    hasKeys = Object.keys(keys).length > 0;
    if (hasKeys) {
      if (String(password || '').length < MIN_BACKUP_PASSWORD_LENGTH) {
        throw new Error(`金鑰要用密碼加密：密碼至少 ${MIN_BACKUP_PASSWORD_LENGTH} 個字`);
      }
      out.keys = await encryptJson(keys, password);
    }
  }
  return { text: JSON.stringify(out), hasKeymap: Boolean(includeKeymap), hasLevels: Boolean(includeLevels), hasKeys };
}

// What a settings file holds, without needing the password: { hasKeymap, hasLevels, hasKeys } or null when unreadable
export function describeSettingsBackup(text) {
  try {
    const p = JSON.parse(text);
    if (p?.format !== SETTINGS_FORMAT) return null;
    return {
      hasKeymap: Boolean(p.keymap),
      hasLevels: Boolean(p.sentenceLevels && Array.isArray(p.sentenceLevels.levels)),
      hasKeys: Boolean(p.keys)
    };
  } catch (e) {
    return null;
  }
}

// Puts the backup's settings on this device.
//  - key bindings replace the current ones;
//  - sentence level settings replace the current ones when valid;
//  - AI keys only fill in or replace the keys the backup has; a key the backup lacks stays as it is.
// Returns { keymapRestored, levelsRestored, keysRestored: [field names] }. Throws with a readable reason; a wrong password
// leaves everything, key bindings and sentence levels included, untouched.
export async function applySettingsBackup(text, password) {
  const p = JSON.parse(text);
  if (p?.format !== SETTINGS_FORMAT) throw new Error('備份裡的設定檔格式不認得');
  if (Number(p.formatVersion) > SETTINGS_FORMAT_VERSION) throw new Error('備份裡的設定是較新版本匯出的，請先更新 App');
  let keys = null;
  if (p.keys) {
    if (!String(password || '')) throw new Error('這個備份帶有 AI 金鑰，需要輸入備份時設的密碼');
    keys = await decryptJson(p.keys, password);
  }
  const result = { keymapRestored: false, levelsRestored: false, keysRestored: [] };
  if (p.keymap && typeof p.keymap === 'object') {
    // Written in the stored shape, then read back through the normal loader so it is sanitized the same way
    try { safeStorage.setItem(KEYMAP_LS_KEY, JSON.stringify(p.keymap)); } catch (e) {}
    saveKeymapSync(loadKeymapSync());
    result.keymapRestored = true;
  }
  if (p.sentenceLevels && typeof p.sentenceLevels === 'object' && Array.isArray(p.sentenceLevels.levels)) {
    const validCount = p.sentenceLevels.levels.map(sanitizeSentenceLevelItem).filter(Boolean).length;
    if (validCount >= SENTENCE_LEVELS_MIN) {
      setSentenceLevelsConfig(p.sentenceLevels.levels, p.sentenceLevels.defaultLevel);
      result.levelsRestored = true;
    }
  }
  if (keys) {
    const cfg = { ...loadAiConfigSync() };
    KEY_FIELDS.forEach((f) => {
      if (typeof keys[f] === 'string' && keys[f].trim()) {
        cfg[f] = keys[f].trim();
        result.keysRestored.push(f);
      }
    });
    saveAiConfigSync(cfg);
  }
  return result;
}
