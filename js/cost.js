// Layer 1: Cost Estimates & Monthly Spend Ledger
// Everything here is an estimate worked out from published list prices; no provider returns an amount.
// Kept apart from the modules that make the calls so that all of them (translation, lookups,
// transcription, GPT-Live) can price and record what they used.

import { safeStorage } from './state-storage.js';
import { PRICES_AS_OF, USD_TO_TWD_DEFAULT, MODEL_PRICES, AUDIO_PRICES_PER_HOUR } from './prices.js';

// ==========================================
// PRICES: THE TABLE IN prices.js, PLUS CORRECTIONS MADE ON THIS DEVICE
// ==========================================
// The token counts come from the provider and are exact. The amount is an estimate: the API never returns a
// price, so it is worked out from the table in prices.js. Prices go out of date, so the user can correct a
// model's price, add one that is missing, and change the exchange rate in the AI settings window; those
// corrections are kept in this device's storage and win over the table.
const PRICE_OVERRIDES_LS_KEY = 'car_shadowing_price_overrides_v1';
const PRICE_TABLE_STALE_DAYS = 60;

// { usdToTwd: number | null, models: { [model]: { in, out } } }
function loadPriceOverrides() {
  const empty = { usdToTwd: null, models: {} };
  try {
    const parsed = JSON.parse(safeStorage.getItem(PRICE_OVERRIDES_LS_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return empty;
    const rate = Number(parsed.usdToTwd);
    const models = {};
    Object.entries(parsed.models && typeof parsed.models === 'object' ? parsed.models : {}).forEach(([model, p]) => {
      if (Number.isFinite(Number(p?.in)) && Number.isFinite(Number(p?.out)) && Number(p.in) >= 0 && Number(p.out) >= 0) {
        models[model] = { in: Number(p.in), out: Number(p.out) };
      }
    });
    return { usdToTwd: rate > 0 ? rate : null, models };
  } catch (e) {
    return empty;
  }
}

export function usdToTwd() {
  return loadPriceOverrides().usdToTwd || USD_TO_TWD_DEFAULT;
}

// The text the settings window shows for the corrections: one model per line, "model input output"
export function describePriceOverridesText() {
  return Object.entries(loadPriceOverrides().models).map(([model, p]) => `${model} ${p.in} ${p.out}`).join('\n');
}

// Reads that text. Returns { models, errors }; a line that cannot be read is reported, never guessed at.
// Lines may be separated by spaces, commas or tabs; empty lines and lines starting with # are ignored.
export function parsePriceOverridesText(text) {
  const models = {};
  const errors = [];
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const parts = line.split(/[\s,，]+/).filter(Boolean);
    const [model, inText, outText] = parts;
    const inPrice = Number(inText);
    const outPrice = Number(outText);
    if (parts.length !== 3 || !/^[\w.:/-]+$/.test(model) || !(inPrice >= 0) || !(outPrice >= 0) || inText === '' || outText === '') {
      errors.push(`第 ${i + 1} 行讀不懂：${line}（格式：模型名稱 輸入單價 輸出單價）`);
      return;
    }
    models[model.toLowerCase()] = { in: inPrice, out: outPrice };
  });
  return { models, errors };
}

// Saves the corrections. rateText: '' means "use the default rate". Returns { errors }; nothing is saved when
// there is an error.
export function savePriceOverrides({ rateText, modelsText }) {
  const { models, errors } = parsePriceOverridesText(modelsText);
  const rateTrimmed = String(rateText ?? '').trim();
  const rate = rateTrimmed === '' ? null : Number(rateTrimmed);
  if (rate !== null && !(rate > 0 && rate < 1000)) errors.push('匯率要是大於 0 的數字（例如 32.5），留空就用預設值');
  if (errors.length) return { errors };
  try {
    if (rate === null && !Object.keys(models).length) safeStorage.removeItem(PRICE_OVERRIDES_LS_KEY);
    else safeStorage.setItem(PRICE_OVERRIDES_LS_KEY, JSON.stringify({ usdToTwd: rate, models }));
  } catch (e) {
    return { errors: ['存不進裝置，請稍後再試'] };
  }
  return { errors: [] };
}

// The exchange rate that is typed in the settings window ('' when the default is used)
export function describeUsdToTwdOverride() {
  const rate = loadPriceOverrides().usdToTwd;
  return rate ? String(rate) : '';
}

// How old the table in prices.js is. '' while it is recent; a warning line once it is not.
export function describePriceTableAge(now = new Date()) {
  const days = Math.floor((now.getTime() - new Date(`${PRICES_AS_OF}T00:00:00Z`).getTime()) / 86400000);
  const base = `單價表核對日期：${PRICES_AS_OF}`;
  if (!(days > PRICE_TABLE_STALE_DAYS)) return base;
  return `⚠️ ${base}（已經 ${days} 天沒核對）。模型調價後估算會失準，請對照各家定價頁，在下方「單價設定」修正，或請我更新程式裡的單價表`;
}

function priceFor(model, now) {
  const rows = MODEL_PRICES[model];
  const own = loadPriceOverrides().models[String(model || '').toLowerCase()];
  // A correction made on this device wins; whether the model has a free tier is still the table's knowledge
  if (own) return { in: own.in, out: own.out, free: Boolean(rows?.some((row) => row.free)), corrected: true };
  if (!rows) return null;
  const today = now.toISOString().slice(0, 10);
  let current = rows[0];
  rows.forEach((row) => { if (row.from && row.from <= today) current = row; });
  return current;
}

// Shown beside each model in the list; '' when the model has no price on file
export function describeModelPrice(model, now = new Date()) {
  const price = priceFor(model, now);
  if (!price) return '';
  return `每百萬 token：輸入 $${price.in}／輸出 $${price.out}${price.free ? '｜有免費額度' : ''}${price.corrected ? '｜你自己設定的單價' : ''}`;
}

export const hasReportedUsage = (usage) => Boolean(usage) && usage.requests > usage.unreportedRequests;

// Returns { usd, twd, free } or null when the model has no price on file or nothing was reported
export function estimateCost(model, usage, now = new Date()) {
  const price = priceFor(model, now);
  if (!price || !hasReportedUsage(usage)) return null;
  const usd = (usage.inputTokens * price.in + usage.outputTokens * price.out) / 1e6;
  return { usd, twd: usd * usdToTwd(), free: Boolean(price.free) };
}

export const formatUsd = (usd) => `US$${usd.toFixed(usd >= 1 ? 2 : usd >= 0.01 ? 3 : 4)}`;
export const formatTwd = (twd) => `NT$${twd.toFixed(twd >= 10 ? 0 : twd >= 0.1 ? 1 : 2)}`;

// One line for the result display; '' when the provider reported nothing at all
export function describeUsage(engine, usage, now = new Date()) {
  if (!hasReportedUsage(usage)) return '';
  const count = (n) => Math.round(n).toLocaleString('en-US');
  let text = `用量：輸入 ${count(usage.inputTokens)}、輸出 ${count(usage.outputTokens)} token（輸出含模型思考）`;
  const cost = estimateCost(engine.model, usage, now);
  text += cost
    ? `｜依公開定價估算約 ${formatUsd(cost.usd)}（約 ${formatTwd(cost.twd)}）${cost.free ? '；若用的是 Gemini 免費額度則不扣款' : ''}`
    : '｜沒有這個模型的單價資料，無法估算金額';
  if (usage.unreportedRequests > 0) text += `｜另有 ${usage.unreportedRequests} 次請求沒有回報用量，實際會再多一些`;
  return text;
}

// ==========================================
// AUDIO TRANSCRIPTION PRICES
// ==========================================
// The per-hour prices are in prices.js. Groq bills at least 10 seconds for every request.
const GROQ_MIN_BILLED_SEC = 10;

// One transcription request. Returns { usd, twd, free } or null when this model has no audio price on file.
// free: the provider has a free plan, on which nothing is charged.
export function estimateAudioCost(provider, model, seconds) {
  const perHour = AUDIO_PRICES_PER_HOUR[provider]?.[model];
  if (!Number.isFinite(perHour) || !(seconds >= 0)) return null;
  const billedSec = provider === 'groq' ? Math.max(GROQ_MIN_BILLED_SEC, seconds) : seconds;
  const usd = (billedSec / 3600) * perHour;
  return { usd, twd: usd * usdToTwd(), free: provider === 'groq' };
}

// One line for the transcription result. spend: { audioSec, usd, pricedRequests, unpricedRequests, free }
export function describeAudioUsage(spend) {
  const sec = Math.round(spend.audioSec);
  const length = sec >= 60 ? `${Math.floor(sec / 60)} 分 ${sec % 60} 秒` : `${sec} 秒`;
  let text = `聽打用量：音訊 ${length}`;
  if (spend.pricedRequests > 0) {
    text += `｜依公開定價估算約 ${formatUsd(spend.usd)}（約 ${formatTwd(spend.usd * usdToTwd())}）${spend.free ? '；若你的 Groq 是免費方案則不扣款' : ''}`;
    if (spend.unpricedRequests > 0) text += `｜另有 ${spend.unpricedRequests} 段沒有單價資料，未計入`;
  } else {
    text += '｜沒有這個聽打模型的單價資料，無法估算金額';
  }
  return text;
}

// "約 NT$0.12" for a single small request (shown beside the model name); '' without a price
export function describeSmallCost(cost) {
  return cost ? `約 ${formatTwd(cost.twd)}` : '';
}

// ==========================================
// MONTHLY SPEND LEDGER
// ==========================================
// { months: { "2026-11": { translate: { usd, maybeFreeUsd, count, unpriced }, lookup: {...}, ... } } }
// usd: estimated amount at list price. maybeFreeUsd: the part of it spent on a service that has a free
// tier or free plan (so it may not have been charged at all). count: recorded uses. unpriced: uses whose
// amount could not be estimated (no price on file, or the provider reported no usage).
const SPEND_LEDGER_LS_KEY = 'car_shadowing_spend_ledger_v1';
const SPEND_MONTHS_KEPT = 12;
export const SPEND_KIND_LABELS = {
  translate: '翻譯',
  lookup: 'AI 簡答與查單字',
  transcribe: '聽打',
  zhTts: '中文語音 (Gemini TTS)',
  gptLive: 'GPT-Live 通話'
};

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function loadSpendLedger() {
  try {
    const parsed = JSON.parse(safeStorage.getItem(SPEND_LEDGER_LS_KEY) || 'null');
    if (parsed && typeof parsed.months === 'object' && parsed.months) return parsed;
  } catch (e) {}
  return { months: {} };
}

// cost: { usd, free } from one of the estimate functions, or null when the amount is unknown
export function recordSpend(kind, cost, now = new Date()) {
  if (!SPEND_KIND_LABELS[kind]) return;
  try {
    const ledger = loadSpendLedger();
    const key = monthKey(now);
    const month = ledger.months[key] || (ledger.months[key] = {});
    const row = month[kind] || (month[kind] = { usd: 0, maybeFreeUsd: 0, count: 0, unpriced: 0 });
    row.count += 1;
    if (cost && Number.isFinite(cost.usd)) {
      row.usd = Number((row.usd + cost.usd).toFixed(6));
      if (cost.free) row.maybeFreeUsd = Number(((row.maybeFreeUsd || 0) + cost.usd).toFixed(6));
    } else {
      row.unpriced += 1;
    }
    Object.keys(ledger.months).sort().slice(0, -SPEND_MONTHS_KEPT).forEach((old) => { delete ledger.months[old]; });
    safeStorage.setItem(SPEND_LEDGER_LS_KEY, JSON.stringify(ledger));
  } catch (e) {}
}

// { key, kinds: [{ kind, label, usd, maybeFreeUsd, count, unpriced }], usd, maybeFreeUsd, count, unpriced }
export function readMonthSpend(now = new Date()) {
  const key = monthKey(now);
  const month = loadSpendLedger().months[key] || {};
  const kinds = Object.keys(SPEND_KIND_LABELS)
    .filter((kind) => month[kind] && month[kind].count > 0)
    .map((kind) => ({
      kind,
      label: SPEND_KIND_LABELS[kind],
      usd: Number(month[kind].usd) || 0,
      maybeFreeUsd: Number(month[kind].maybeFreeUsd) || 0,
      count: Number(month[kind].count) || 0,
      unpriced: Number(month[kind].unpriced) || 0
    }));
  const sum = (field) => kinds.reduce((total, row) => total + row[field], 0);
  return { key, kinds, usd: sum('usd'), maybeFreeUsd: sum('maybeFreeUsd'), count: sum('count'), unpriced: sum('unpriced') };
}

const formatAmount = (usd) => `${formatUsd(usd)}（約 ${formatTwd(usd * usdToTwd())}）`;

// Short form for a result line; '' when nothing was recorded this month
export function describeMonthSpendLine(now = new Date()) {
  const month = readMonthSpend(now);
  if (month.count === 0) return '';
  return `本月 AI 花費估算累計約 ${formatAmount(month.usd)}`;
}

// Lines for the AI settings window: this month in detail, last month as one line
export function describeMonthSpendDetail(now = new Date()) {
  const month = readMonthSpend(now);
  const title = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月`;
  const lines = [];
  if (month.count === 0) {
    lines.push(`${title}：還沒有記錄`);
  } else {
    lines.push(`${title}合計：約 ${formatAmount(month.usd)}`);
    month.kinds.forEach((row) => {
      const amount = row.count > row.unpriced ? `約 ${formatAmount(row.usd)}` : '沒有單價資料';
      lines.push(`・${row.label}：${amount}｜${row.count} 次${row.unpriced > 0 && row.count > row.unpriced ? `，其中 ${row.unpriced} 次沒有單價資料` : ''}`);
    });
    if (month.maybeFreeUsd > 0) {
      lines.push(`其中約 ${formatUsd(month.maybeFreeUsd)} 用的是有免費額度的服務（Gemini 免費額度、Groq 免費方案），實際可能沒有扣款`);
    }
  }
  const last = readMonthSpend(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  if (last.count > 0) lines.push(`上個月合計：約 ${formatAmount(last.usd)}`);
  return lines;
}
