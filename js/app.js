// Layer 3: Application Entry Point, UI Rendering, Modal Controllers & Event Bindings

import {
  APP_VERSION,
  SPEED_STEPS,
  speedIndexFromPrefs,
  state,
  DEFAULT_KEYMAP,
  VOLUME_MODE_INNER_ACTIONS,
  isVolumeModeInnerAction,
  cloneDefaultKeymap,
  safeOn,
  escapeHtml,
  formatIdx,
  formatTimeSec,
  showGiantHud,
  savePackToDB,
  loadAllPacksFromDB,
  deletePackFromDB,
  choosePacksAtStartup,
  LEGACY_SAMPLE_PACK_ID,
  showPackSaveFailedHud,
  copyTextSynchronously,
  keyEventLogs,
  logKeyEvent,
  clearKeyEventLogs,
  getKeyEventLogsSince,
  getKeyEventLogsForLaunch,
  flushKeyEventLogs,
  setKeyEventLogListener,
  MAX_KEY_CLICKS,
  makeKeyBinding,
  parseKeyBinding,
  KEY_SEQUENCE_LEARN_GAP_MS,
  keySequenceWaitForGap,
  makeKeySequence,
  parseKeySequence,
  keyBindingIdentity,
  storageProtection,
  requestPersistentStorage,
  refreshStorageUsage,
  describeStorageProtection,
  formatBytes,
  savePrefsSync,
  loadPrefsSync,
  loadAiConfigSync,
  saveAiConfigSync,
  loadKeymapSync,
  saveKeymapSync,
  safeStorage,
  PACK_TRANSLATE_ZH_SOURCE_PREFIX,
  MANUAL_ZH_SOURCE,
  isManualZh,
  countHardSentences,
  countAllTodoSentences,
  allPacksForMarks,
  isHardOnlyActive,
  hardSentencePosition,
  countMasteredSentences,
  isReviewActive,
  masteredSentencePosition,
  SENTENCE_LEVELS_MIN,
  SENTENCE_LEVELS_MAX,
  SENTENCE_LEVEL_REPEAT_MIN,
  SENTENCE_LEVEL_REPEAT_MAX,
  SENTENCE_LEVEL_SPEED_OPTIONS,
  DEFAULT_SENTENCE_LEVELS,
  DEFAULT_SENTENCE_LEVEL,
  cloneDefaultSentenceLevels,
  getSentenceLevels,
  getDefaultSentenceLevel,
  setSentenceLevelsConfig,
  findSentenceLevelSpeedOrderIssue,
  sortSentenceLevelsBySpeed,
  countSentencesAboveLevel,
  sentenceLevelOf,
  describeSentenceLevel,
  effectiveSpeed,
  effectiveRepeatTarget,
  effectiveZhSpeakMode,
  VOLUME_LEVEL_MAX,
  VOLUME_LEVEL_MIN,
  sanitizeVolumeLevel,
  ZH_TTS_DEFAULT_MODEL,
  ZH_TTS_DEFAULT_VOICE
} from './state-storage.js';

import {
  initVolume,
  registerVolumeCallbacks,
  stepVolume,
  isVolumeModeOpen,
  handleVolumeKeyAction,
  noteVolumeModeKeyPress
} from './volume.js';

import {
  buildSettingsBackup,
  applySettingsBackup,
  describeSettingsBackup,
  MIN_BACKUP_PASSWORD_LENGTH
} from './backup-settings.js';

import {
  getAudioContext,
  precomputeAudioEnvelope,
  refreshVadWorkbenchPreview,
  renderVadChunkListUI,
  describeVadCutSummaryText,
  alignVadCutsToPauses,
  undoLastVadEdit,
  clearVadEditUndo,
  drawVadWaveformCanvas,
  autoFindMatchingDbThreshold,
  buildSplitPackFromVad,
  importZipOrMultiFiles,
  buildPackBackupZip,
  buildLibraryBackupZip,
  listPacksForLibraryBackup,
  estimateLibraryBackupBytes,
  playCueTone
} from './audio-processor.js';

import {
  registerPlayerCallbacks,
  pausePlaybackInPlace,
  playCurrentSentenceClip,
  handleClipEnded,
  setupWatchdogTimer,
  actionPrevSentence,
  actionRestartCurrentSentence,
  actionTogglePlayPause,
  actionNextSentence,
  actionCycleSpeed,
  actionShiftSpeed,
  getMainSpeedLadder,
  actionToggleInfiniteLoop,
  actionResetToFirstSentence,
  triggerCopyCurrentSentence,
  describePlaybackSnapshot,
  describeAudioEngineStatus,
  describeScreenWakeLock,
  setScreenWakeLockHold,
  primeGapSpeech,
  primeGapSpeechOnGesture,
  prefetchUpcomingChineseTts,
  toggleHardMarkAt,
  actionToggleHardMark,
  actionToggleTodoMark,
  setTodoMarkFor,
  actionToggleHardOnly,
  setMasteredMarkAt,
  actionToggleReviewOnly,
  deleteSentenceAt,
  mergeSentenceWithNext,
  actionShiftSentenceLevel,
  resolveLevelFeedbackTarget,
  markManualSentenceJump,
  levelFeedbackBlockedBy,
  actionSentenceEasier,
  actionSentenceHarder,
  runWithKeyPressLag,
  actionToggleAdaptiveLevels,
  applySentenceLevelsConfig,
  refreshPlaybackForSentenceLevels,
  getPausedGapPhase
} from './player-engine.js';

import {
  listPackTranslationEngines,
  translatePack,
  describeTranslateError,
  describeUsage,
  cleanSentenceText,
  rememberPreferredEngine,
  findPreferredEngine,
  getRememberedModelName,
  pickAutoTranslationEngine,
  translateTranscriptLines,
  askChosenTextModel
} from './pack-translate.js';

import {
  describeMonthSpendLine,
  describeMonthSpendDetail,
  describePriceTableAge,
  describePriceOverridesText,
  describeUsdToTwdOverride,
  savePriceOverrides
} from './cost.js';

import {
  isGeminiZhTtsConfigured,
  describeZhTtsConfig,
  resetZhTtsRuntimeState,
  getZhTtsCacheStats,
  clearZhTtsCache,
  getOrSynthesizeZhTts,
  playZhAudioClip,
  stopZhAudioPlayback,
  getActiveZhAudioOwner,
  unlockZhTtsAudioForGesture
} from './zh-tts.js';

import {
  registerWordPracticeCallbacks,
  getWordPracticeView,
  syncWordPracticeWithStage,
  toggleWordPractice,
  enterWordPractice,
  exitWordPractice,
  getResumablePractice,
  wordPracticeMarkDone,
  wordPracticeSetStart,
  wordPracticeSetEnd,
  wordPracticeReturnToStart,
  wordPracticeClearMarks,
  wordPracticeSelectWord,
  wordPracticeSetSpeed,
  noteSentenceDeleted,
  noteSentencesMerged
} from './word-practice.js';

import {
  registerAiCallbacks,
  updateAiHeaderBadgeUI,
  speakChineseExplanationAloud,
  stopChineseExplanationAloud,
  fetchFreeGoogleTranslateZhTW,
  callGeminiFlashConciseApi,
  callGroqConciseApi,
  handleTapEnglishWordLookup,
  actionAiExplainCurrentSentence,
  hasCachedSentenceAnalysis,
  actionCopySentenceWithAiPrompt,
  transcribeLongAudioWithAi
} from './ai-lookup.js';

import {
  initGptLiveModule,
  openGptLiveModal,
  openGptLiveAndExplainCurrentSentence,
  loadIssueReports,
  deleteIssueReport,
  formatIssueReportsLines,
  formatReportTranscriptLine,
  storeQuickBugSnapshot
} from './gpt-live.js';

// Concise summary of a DOM event for internal pause diagnostics (click / pointerup / change...)
function describeUiEvent(label, e) {
  if (!e || typeof e !== 'object') return label;
  const parts = [e.type || '?'];
  if (e.pointerType) parts.push(`type=${e.pointerType}`);
  if (e.type === 'click' && typeof e.detail === 'number') parts.push(`detail=${e.detail}`);
  if (typeof e.isTrusted === 'boolean') parts.push(`trusted=${e.isTrusted ? 1 : 0}`);
  if (typeof e.clientX === 'number' && typeof e.clientY === 'number' && (e.clientX || e.clientY)) {
    parts.push(`(${Math.round(e.clientX)},${Math.round(e.clientY)})`);
  }
  return `${label} (${parts.join(' ')})`;
}

// Keeps iOS PWA hardware-keyboard / Bluetooth HID focus on the hidden catcher input.
// Must be called synchronously inside a user tap/click so iOS grants keyboard focus.
function focusBtKeyCatcher() {
  const catcher = document.getElementById('btKeyCatcher');
  if (!catcher) return;
  try {
    catcher.value = '';
    catcher.focus({ preventScroll: true });
  } catch (e) {
    try { catcher.focus(); } catch (err) {}
  }
}

function blurBtKeyCatcher() {
  const catcher = document.getElementById('btKeyCatcher');
  if (catcher && document.activeElement === catcher) {
    try { catcher.blur(); } catch (e) {}
  }
}

// ==========================================
// UI RENDERING & INTERACTIVE WORD TOKENS
// ==========================================
function renderInteractiveEnglishTokens(enText) {
  const container = document.getElementById('displayEnglish');
  if (!container) return;
  container.innerHTML = '';

  if (state.subMode === 'hide') {
    container.textContent = '🙈 盲聽跟讀模式（點擊右上角可顯示字幕）';
    return;
  }

  const tokens = String(enText || '').split(/(\s+)/);
  tokens.forEach((tok) => {
    if (/^\s+$/.test(tok)) {
      container.appendChild(document.createTextNode(tok));
      return;
    }
    const cleanAlpha = tok.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '');
    // Keep leading numbering like "1." non-lookup
    if (!cleanAlpha || /^\d+$/.test(cleanAlpha)) {
      const spanNum = document.createElement('span');
      spanNum.className = 'text-sky-400 mr-1';
      spanNum.textContent = tok;
      container.appendChild(spanNum);
      return;
    }
    const span = document.createElement('span');
    span.className = 'word-token';
    if (state.activeLookupWord && state.activeLookupWord.toLowerCase() === cleanAlpha.toLowerCase()) {
      span.classList.add('word-token-active');
    }
    span.textContent = tok;
    span.addEventListener('click', (e) => {
      e.stopPropagation();
      focusBtKeyCatcher();
      const trigger = describeUiEvent(`點字「${cleanAlpha}」`, e);
      // The tap may be the first of a double tap (see bindLevelGestureMode): then no word is looked up
      const pack = state.currentPack;
      const index = state.currentIndex;
      runUnlessDoubleTap(() => {
        // The lookup is about the sentence on the stage: not if it changed while the tap waited
        if (state.currentPack !== pack || state.currentIndex !== index) return;
        handleTapEnglishWordLookup(cleanAlpha, span, trigger);
      });
    });
    container.appendChild(span);
  });
}

function renderCoursePackDropdown() {
  const sel = document.getElementById('selectCoursePack');
  if (!sel) return;
  sel.innerHTML = '';
  sel.disabled = state.packs.length === 0;
  if (state.packs.length === 0) {
    const none = document.createElement('option');
    none.value = '';
    none.textContent = state.packsLoadState === 'loading' ? '載入教材中…' : '（還沒有教材）';
    sel.appendChild(none);
    return;
  }
  state.packs.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    const total = (p.items || []).length;
    const savedIdx = (state.packProgressMap[p.id] || 0) + 1;
    opt.textContent = `${p.name} (進度 ${formatIdx(Math.min(savedIdx, total))}/${formatIdx(total)})`;
    if (state.currentPack && state.currentPack.id === p.id) opt.selected = true;
    sel.appendChild(opt);
  });
}

function renderRepeatAndGapButtons() {
  // "逐句自動調整" on: the repeats and the Chinese reading come from the sentence's level. Their
  // buttons then show what is in force for this sentence, dimmed because they cannot be changed here.
  const adaptive = Boolean(state.adaptiveLevels);
  const hasSentence = Boolean(state.currentPack?.items?.[state.currentIndex]);
  const levelRuled = adaptive && hasSentence ? ' opacity-50' : '';
  const levels = getSentenceLevels();
  const defaultLevel = getDefaultSentenceLevel();
  const adaptiveBtn = document.getElementById('btnToggleAdaptive');
  if (adaptiveBtn) {
    adaptiveBtn.textContent = adaptive ? '開' : '關';
    adaptiveBtn.className = adaptive
      ? 'px-2.5 py-1 rounded-lg bg-emerald-500 text-slate-950 font-black transition shadow'
      : 'px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 font-bold transition';
    adaptiveBtn.setAttribute('aria-pressed', String(adaptive));
    const firstDesc = describeSentenceLevel(1);
    const lastDesc = describeSentenceLevel(levels.length);
    adaptiveBtn.title = `打開後，每一句用自己的等級播放（第 1 級 ${firstDesc} → 第 ${levels.length} 級 ${lastDesc}），新句子從第 ${defaultLevel} 級開始。在句子卡片右滑＝這句輕鬆（升一級），左滑＝這句吃力（降一級）。不想對準句子卡片：在畫面任何地方（按鈕除外）快點兩下，聽到提示音後左右滑，第二下也可以不放手直接滑；或用一根手指按住 1.5 秒（下方大按鈕除外）再滑`;
  }
  const adaptiveNote = document.getElementById('adaptiveLevelNote');
  if (adaptiveNote) {
    const level = hasSentence ? sentenceLevelOf(state.currentPack.items[state.currentIndex]) : 0;
    adaptiveNote.textContent = !adaptive
      ? `共 ${levels.length} 級（預設第 ${defaultLevel} 級）・每句各自記住語速、次數和唸中文`
      : `${level ? `這句第 ${level}/${levels.length} 級（${describeSentenceLevel(level)}）｜` : ''}右滑＝輕鬆、左滑＝吃力：在句子卡片上滑，或任何地方快點兩下（第二下可以不放直接滑）、長按 ${LEVEL_HOLD_MS / 1000} 秒後滑`;
  }

  const effRepeat = effectiveRepeatTarget();
  let matchedPresetRepeat = false;
  document.querySelectorAll('.repeat-btn').forEach((btn) => {
    const val = Number(btn.getAttribute('data-repeat'));
    const isActive = val === (val === 999 ? state.repeatTarget : effRepeat);
    if (val !== 999 && isActive) matchedPresetRepeat = true;
    if (val === 999) {
      btn.textContent = isActive
        ? (levelRuled ? '♾️ 無限單句 (再按回等級次數)' : `♾️ 無限單句 (再按回 ${state.previousFiniteRepeatTarget}次)`)
        : '♾️ 無限單句';
      btn.className = isActive
        ? 'repeat-btn px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-black transition shadow'
        : 'repeat-btn px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 font-bold transition';
    } else {
      btn.className = (isActive
        ? 'repeat-btn px-2.5 py-1 rounded-lg bg-emerald-500 text-slate-950 font-black transition shadow'
        : 'repeat-btn px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 font-bold transition') + levelRuled;
    }
  });

  const customRepeatBadge = document.getElementById('adaptiveRepeatCustomBadge');
  if (customRepeatBadge) {
    const showCustom = Boolean(adaptive && hasSentence && state.repeatTarget < 999 && !matchedPresetRepeat);
    customRepeatBadge.classList.toggle('hidden', !showCustom);
    if (showCustom) customRepeatBadge.textContent = `${effRepeat}次 (等級)`;
  }

  document.querySelectorAll('.gap-btn').forEach((btn) => {
    const g = btn.getAttribute('data-gap');
    const isActive = g === state.gapMode;
    btn.className = isActive
      ? 'gap-btn px-2.5 py-1 rounded-lg bg-sky-500 text-slate-950 font-black transition shadow'
      : 'gap-btn px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 font-bold transition';
  });

  document.querySelectorAll('.zh-speak-btn').forEach((btn) => {
    const isActive = btn.getAttribute('data-zh-speak') === effectiveZhSpeakMode();
    btn.className = (isActive
      ? 'zh-speak-btn px-2.5 py-1 rounded-lg bg-violet-400 text-slate-950 font-black transition shadow'
      : 'zh-speak-btn px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 font-bold transition') + levelRuled;
  });

  renderVolumeRow();
}

// The app's own volume in the settings bar (see APP VOLUME in state-storage.js and js/volume.js)
function renderVolumeRow() {
  const level = sanitizeVolumeLevel(state.volumeLevel);
  const text = document.getElementById('volumeLevelText');
  if (text) text.textContent = `${level} / ${VOLUME_LEVEL_MAX}`;
  const dim = (id, atLimit) => {
    const btn = document.getElementById(id);
    if (btn) btn.classList.toggle('opacity-40', atLimit);
  };
  dim('btnVolumeDown', level <= VOLUME_LEVEL_MIN);
  dim('btnVolumeUp', level >= VOLUME_LEVEL_MAX);
}

function updatePlayPauseUI(customStatusText = '') {
  const btn = document.getElementById('btnControlPlay');
  const icon = document.getElementById('iconPlayPause');
  const label = document.getElementById('labelPlayPause');
  const dot = document.getElementById('statusDot');
  const statText = document.getElementById('statStatusText');
  if (!btn || !icon || !label || !dot || !statText) return;

  // While the word-by-word practice runs, the button shows its loop, not the sentence player
  const wordView = getWordPracticeView();
  const playing = wordView ? wordView.playing : state.isPlaying;
  if (playing) {
    btn.className = 'bg-amber-400 hover:bg-amber-300 active:scale-95 border-2 border-amber-200 rounded-2xl p-2.5 sm:p-3.5 flex flex-col items-center justify-between transition shadow-xl shadow-amber-400/25 text-slate-950';
    icon.className = 'fa-solid fa-pause text-2xl sm:text-3xl my-2';
    label.textContent = '暫停播放';
    dot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0';
    const repeatTarget = effectiveRepeatTarget();
    statText.textContent = (!wordView && customStatusText) || (wordView ? '逐字練習播放中' : (state.isInGap ? '跟讀留白中...' : `播放中 (${state.repeatCountCurrent}/${repeatTarget >= 999 ? '∞' : repeatTarget})`));
    statText.className = 'text-xs sm:text-sm font-extrabold text-emerald-300 truncate';
  } else {
    const pausedGapPhase = getPausedGapPhase();
    const pausedGapLabel = pausedGapPhase === 'zh'
      ? '唸中文'
      : (pausedGapPhase === 'gap'
        ? '留白中'
        : (pausedGapPhase === 'postZh' ? '將進下遍' : ''));
    const hasResumePos = state.pausedOffsetSec > 0.08 || Boolean(pausedGapLabel);
    btn.className = 'bg-sky-500 hover:bg-sky-400 active:scale-95 border-2 border-sky-300 rounded-2xl p-2.5 sm:p-3.5 flex flex-col items-center justify-between transition shadow-xl shadow-sky-500/25 text-slate-950';
    icon.className = 'fa-solid fa-play text-2xl sm:text-3xl my-2';
    label.textContent = wordView ? '繼續播放' : (hasResumePos ? '繼續播放' : '開始播放');
    dot.className = 'w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0';
    statText.textContent = (!wordView && customStatusText) || (wordView
      ? (wordView.loading ? '逐字練習準備中' : '逐字練習已暫停')
      : (pausedGapLabel
        ? `已暫停 (${pausedGapLabel})`
        : (state.pausedOffsetSec > 0.08 ? `已暫停 (${formatTimeSec(state.pausedOffsetSec)})` : '待命就緒')));
    statText.className = 'text-xs sm:text-sm font-extrabold text-amber-300 truncate';
  }
}

// What the stage says while there is no pack to practise with
function describeEmptyLibrary() {
  if (state.packsLoadState === 'loading') return { title: '載入教材中…', detail: '' };
  if (state.packsLoadProblem === 'unavailable') {
    return {
      title: '這次開啟無法使用裝置的儲存空間',
      detail: '讀不到之前存的教材，新匯入的也只會留到關閉 App 為止。常見原因是私密瀏覽模式；請改用一般模式或主畫面 App 重新開啟。'
    };
  }
  if (state.packsLoadProblem === 'read-failed') {
    return { title: '讀取已存的教材失敗', detail: '請把 App 完全關閉後重新開啟再試一次。' };
  }
  return { title: '還沒有教材', detail: '點右上角的「匯入素材」，加入長音檔、音檔 ZIP 或備份檔。' };
}

// The stage with no pack (first start, the last pack deleted, or the saved packs could not be read):
// the counters are zeroed, the sentence area explains the situation, the settings stay usable
function renderEmptyStage() {
  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setText('statCurrentIdx', '00');
  setText('statTotalIdx', '00');
  setText('statRepeatText', `–/${state.repeatTarget >= 999 ? '∞' : state.repeatTarget}`);
  setText('stageMiniStatus', '');
  const dotsEl = document.getElementById('repeatDotsContainer');
  if (dotsEl) dotsEl.innerHTML = '';

  const speed = SPEED_STEPS[state.speedIndex] || 1.0;
  setText('statSpeedText', `${speed.toFixed(2)}x`);
  setText('statSpeedLabel', '播放語速');
  setText('btnSpeedLabel', `${speed.toFixed(2)}x 語速`);
  setText('timeCurrent', formatTimeSec(0));
  setText('timeTotal', formatTimeSec(0));
  const fillEl = document.getElementById('progressBarFill');
  if (fillEl) fillEl.style.width = '0%';

  setText('btnToggleSubMode', state.subMode === 'both'
    ? '👁️ 字幕：英+中'
    : (state.subMode === 'en' ? '👁️ 字幕：僅英文' : '🙈 字幕：隱藏'));
  const plainButton = 'px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-sans font-bold transition';
  const hardBtn = document.getElementById('btnToggleHardMark');
  if (hardBtn) {
    hardBtn.textContent = '☆ 難句';
    hardBtn.className = plainButton;
  }
  const todoBtn = document.getElementById('btnToggleTodoMark');
  if (todoBtn) todoBtn.className = plainButton;
  document.getElementById('btnOpenTodoList')?.classList.add('hidden');
  const hardOnlyBtn = document.getElementById('btnToggleHardOnly');
  if (hardOnlyBtn) {
    hardOnlyBtn.textContent = '🎯 只練難句';
    hardOnlyBtn.className = plainButton;
  }
  const reviewBtn = document.getElementById('btnToggleReviewOnly');
  if (reviewBtn) {
    reviewBtn.textContent = '📚 總複習';
    reviewBtn.className = plainButton;
  }
  document.getElementById('aiExplainDrawer')?.classList.add('hidden');
  document.getElementById('badgeAiParsed')?.classList.add('hidden');

  const { title, detail } = describeEmptyLibrary();
  setText('displayEnglish', title);
  const zhEl = document.getElementById('displayChinese');
  if (zhEl) {
    zhEl.textContent = detail;
    zhEl.classList.toggle('hidden', !detail);
  }

  renderRepeatAndGapButtons();
  renderCoursePackDropdown();
  updatePlayPauseUI();
}

// ---- word-by-word practice on the stage ----
// The sentence as tappable words: the marked range is filled in (the other words are dimmed), a start
// mark without an end carries a flag, the word that is playing is outlined
function renderWordPracticeWords(view) {
  const container = document.getElementById('displayEnglish');
  if (!container) return;
  container.innerHTML = '';
  if (view.loading) {
    container.textContent = view.status;
    return;
  }
  view.words.forEach((word, i) => {
    const chip = document.createElement('span');
    const inRange = Boolean(view.range) && i >= view.range[0] && i <= view.range[1];
    const classes = ['word-chip'];
    if (inRange) classes.push('word-chip-range');
    else if (view.range) classes.push('word-chip-outside');
    if (!view.range && view.start === i) classes.push('word-chip-start');
    if (i === view.cursor) classes.push('word-chip-now');
    chip.className = classes.join(' ');
    chip.textContent = word;
    chip.addEventListener('click', (e) => {
      e.stopPropagation();
      focusBtKeyCatcher();
      wordPracticeSelectWord(i);
    });
    container.appendChild(chip);
    container.appendChild(document.createTextNode(' '));
  });
}

// Only the word that is playing changed: move the outline, leave the words themselves alone
// (they are being tapped; rebuilding them several times a second would swallow taps)
function highlightWordPracticeCursor(index) {
  document.querySelectorAll('#displayEnglish .word-chip').forEach((chip, i) => {
    chip.classList.toggle('word-chip-now', i === index);
  });
}

// The panel under the sentence, the toolbar button and the labels of the transport buttons,
// which mean something else while the practice runs
let transportLabelsDefault = null;
function renderWordPracticeChrome(view) {
  document.getElementById('wordPracticePanel')?.classList.toggle('hidden', !view);
  // The practice left unfinished last time. On its own sentence the practice button says so; anywhere
  // else (another sentence, another pack) a second button leads back to it.
  const resumable = view ? null : getResumablePractice();
  const resumeHere = Boolean(resumable && resumable.pack === state.currentPack && resumable.index === state.currentIndex);
  const resumeBtn = document.getElementById('btnResumePractice');
  if (resumeBtn) {
    const elsewhere = Boolean(resumable && !resumeHere);
    resumeBtn.classList.toggle('hidden', !elsewhere);
    if (elsewhere) resumeBtn.title = `回到上次沒練完的逐字練習：${resumable.pack.name} 第 ${resumable.index + 1} 句`;
  }
  const toggleBtn = document.getElementById('btnWordPractice');
  if (toggleBtn) {
    toggleBtn.textContent = view ? '🔬 逐字練習中' : (resumeHere ? '🔬 接續逐字練習' : '🔬 逐字練習');
    toggleBtn.className = view
      ? 'px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 border border-emerald-200 text-slate-950 font-sans font-black transition shadow-sm'
      : 'px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-sans font-bold transition';
  }

  const prevLabel = document.getElementById('labelControlPrev');
  const nextLabel = document.getElementById('labelControlNext');
  if (prevLabel && nextLabel) {
    if (!transportLabelsDefault) transportLabelsDefault = { prev: prevLabel.innerHTML, next: nextLabel.innerHTML };
    if (view) {
      prevLabel.textContent = '上一個字';
      nextLabel.textContent = '下一個字';
    } else {
      prevLabel.innerHTML = transportLabelsDefault.prev;
      nextLabel.innerHTML = transportLabelsDefault.next;
    }
  }
  if (!view) return;

  const speedLabel = document.getElementById('btnSpeedLabel');
  if (speedLabel) speedLabel.textContent = `${view.speeds[view.speedIndex].toFixed(2)}x 加速`;
  const statusEl = document.getElementById('wordPracticeStatus');
  if (statusEl) statusEl.textContent = view.status;
  document.getElementById('wordPracticeAsrNote')?.classList.toggle('hidden', !view.wordsFromRecognition || view.loading);
  const speedBox = document.getElementById('wordSpeedChips');
  if (speedBox) {
    speedBox.innerHTML = view.speeds.map((speed, i) => `<button type="button" data-word-speed="${i}" class="px-2.5 py-1 rounded-lg font-bold transition ${i === view.speedIndex ? 'bg-amber-400 text-slate-950 font-black shadow' : 'bg-slate-800 text-slate-300'}">${speed.toFixed(2)}x</button>`).join('');
  }
}

function renderMainStage() {
  // The practice belongs to one sentence: it ends by itself when the stage has moved on
  syncWordPracticeWithStage();
  const wordView = getWordPracticeView();
  const hasPack = Boolean(state.currentPack && state.currentPack.items.length);
  // The "tap a word to look it up" hint only makes sense over a sentence in normal playback
  document.getElementById('stageTapHint')?.classList.toggle('hidden', !hasPack || Boolean(wordView));
  renderWordPracticeChrome(wordView);
  if (!hasPack) {
    renderEmptyStage();
    return;
  }
  const total = state.currentPack.items.length;
  if (state.currentIndex >= total) state.currentIndex = 0;
  const item = state.currentPack.items[state.currentIndex];

  document.getElementById('statCurrentIdx').textContent = formatIdx(state.currentIndex + 1);
  document.getElementById('statTotalIdx').textContent = formatIdx(total);

  // With "逐句自動調整" on, the repeats and the speed shown are those of this sentence's level
  const repeatTarget = effectiveRepeatTarget();
  const isInf = repeatTarget >= 999;
  const levelText = state.adaptiveLevels ? `第 ${sentenceLevelOf(item)} 級` : '';
  document.getElementById('statRepeatText').textContent = isInf
    ? `${state.repeatCountCurrent}/∞`
    : `${state.repeatCountCurrent}/${repeatTarget}`;

  // The same two counts under the sentence: the sideways-phone layout hides the cards above
  const miniStatusEl = document.getElementById('stageMiniStatus');
  if (miniStatusEl) {
    miniStatusEl.textContent = `第 ${state.currentIndex + 1}/${total} 句・第 ${state.repeatCountCurrent}/${isInf ? '∞' : repeatTarget} 遍${levelText ? `・${levelText}` : ''}`;
  }
  const speedCardLabel = document.getElementById('statSpeedLabel');
  if (speedCardLabel) speedCardLabel.textContent = levelText ? `播放語速・${levelText}` : '播放語速';

  const dotsEl = document.getElementById('repeatDotsContainer');
  if (dotsEl) {
    dotsEl.innerHTML = '';
    const dotCount = isInf ? 3 : Math.min(5, repeatTarget);
    const activeCount = isInf
      ? dotCount
      : (repeatTarget <= dotCount
        ? state.repeatCountCurrent
        : Math.max(1, Math.min(dotCount, Math.round((state.repeatCountCurrent / repeatTarget) * dotCount))));
    for (let i = 1; i <= dotCount; i++) {
      const d = document.createElement('span');
      const active = i <= activeCount;
      d.className = `w-2.5 h-2.5 rounded-full ${active ? 'bg-emerald-400' : 'bg-slate-700'}`;
      dotsEl.appendChild(d);
    }
  }

  const speed = effectiveSpeed();
  document.getElementById('statSpeedText').textContent = `${speed.toFixed(2)}x`;
  document.getElementById('btnSpeedLabel').textContent = `${speed.toFixed(2)}x 語速`;

  const dur = Number(item.durationSec) || 2.8;
  document.getElementById('timeTotal').textContent = formatTimeSec(dur);

  const mergeModeBtn = document.getElementById('btnToggleMergeMode');
  if (mergeModeBtn) {
    mergeModeBtn.textContent = state.mergeSubMode === 'audio_only_shift'
      ? '模式:僅合音檔(修錯位)'
      : '模式:音檔+字幕同合';
  }

  const subBtn = document.getElementById('btnToggleSubMode');
  if (subBtn) {
    subBtn.textContent = state.subMode === 'both'
      ? '👁️ 字幕：英+中'
      : (state.subMode === 'en' ? '👁️ 字幕：僅英文' : '🙈 字幕：隱藏');
  }

  if (wordView) renderWordPracticeWords(wordView);
  else renderInteractiveEnglishTokens(item.en);

  // "✨ 已解析": this sentence has a saved AI analysis; tapping the badge opens it without a request
  document.getElementById('badgeAiParsed')?.classList.toggle('hidden', !hasCachedSentenceAnalysis(item));

  const hardCount = countHardSentences(state.currentPack);
  const hardOnlyActive = isHardOnlyActive();
  const hardBtn = document.getElementById('btnToggleHardMark');
  if (hardBtn) {
    hardBtn.textContent = item.hard ? '⭐ 難句' : '☆ 難句';
    hardBtn.className = item.hard
      ? 'px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 border border-amber-200 text-slate-950 font-sans font-black transition shadow-sm'
      : 'px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-sans font-bold transition';
  }
  const todoBtn = document.getElementById('btnToggleTodoMark');
  if (todoBtn) {
    todoBtn.className = item.todo
      ? 'px-2.5 py-1 rounded-lg bg-fuchsia-400 hover:bg-fuchsia-300 border border-fuchsia-200 text-slate-950 font-sans font-black transition shadow-sm'
      : 'px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-sans font-bold transition';
  }
  // The number runs across all packs: the list is looked through in one go, whatever pack is open
  const todoTotal = countAllTodoSentences();
  const todoListBtn = document.getElementById('btnOpenTodoList');
  if (todoListBtn) {
    todoListBtn.textContent = `🗂️ 待辦 ${todoTotal} 句`;
    todoListBtn.classList.toggle('hidden', todoTotal === 0);
  }
  const hardOnlyBtn = document.getElementById('btnToggleHardOnly');
  if (hardOnlyBtn) {
    hardOnlyBtn.textContent = hardOnlyActive
      ? `🎯 只練難句 ${hardSentencePosition(state.currentIndex) || '–'}/${hardCount}`
      : (hardCount > 0 ? `🎯 只練難句 (${hardCount})` : '🎯 只練難句');
    hardOnlyBtn.className = hardOnlyActive
      ? 'px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 border border-amber-200 text-slate-950 font-sans font-black transition shadow-sm'
      : 'px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-sans font-bold transition';
  }
  const masteredCount = countMasteredSentences(state.currentPack);
  const reviewActive = isReviewActive();
  const reviewBtn = document.getElementById('btnToggleReviewOnly');
  if (reviewBtn) {
    reviewBtn.textContent = reviewActive
      ? `📚 總複習 ${masteredSentencePosition(state.currentIndex) || '–'}/${masteredCount}`
      : (masteredCount > 0 ? `📚 總複習 (${masteredCount})` : '📚 總複習');
    reviewBtn.className = reviewActive
      ? 'px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 border border-emerald-200 text-slate-950 font-sans font-black transition shadow-sm'
      : 'px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-sans font-bold transition';
  }

  const zhEl = document.getElementById('displayChinese');
  if (zhEl) {
    if (state.subMode === 'both') {
      zhEl.classList.remove('hidden');
      zhEl.textContent = item.zh || '（尚無中文字幕，點擊右上「💡 AI 簡答」自動補齊並儲存）';
    } else {
      zhEl.classList.add('hidden');
    }
  }

  renderRepeatAndGapButtons();
  renderCoursePackDropdown();
  updatePlayPauseUI();
  // After the normal render: the speed button shows the practice's own speed while it runs
  if (wordView) renderWordPracticeChrome(wordView);
}

// Set once the event handlers exist: lists the models of the saved keys in the settings window
let refreshAiModelPickers = () => {};

// The "this month's spend" card of the AI settings window
function renderAiSpendCard() {
  const spendBox = document.getElementById('aiMonthSpendBox');
  if (spendBox) {
    spendBox.innerHTML = describeMonthSpendDetail()
      .map((line, i) => `<div class="${i === 0 ? 'font-bold text-white' : ''}">${escapeHtml(line)}</div>`)
      .join('');
  }
  const ageLine = document.getElementById('aiPriceTableAge');
  if (ageLine) {
    const text = describePriceTableAge();
    ageLine.textContent = text;
    ageLine.className = `text-[11px] leading-relaxed ${text.startsWith('⚠️') ? 'text-amber-300 font-bold' : 'text-slate-400'}`;
  }
}

function syncZhTtsVoicePickerEnabled() {
  const modelSel = document.getElementById('selectZhTtsModel');
  const voiceSel = document.getElementById('selectZhTtsVoice');
  if (!modelSel || !voiceSel) return;
  const isBuiltIn = modelSel.value === 'builtin';
  voiceSel.disabled = isBuiltIn;
  voiceSel.classList.toggle('opacity-50', isBuiltIn);
}

async function refreshZhTtsCacheStatsUI() {
  const el = document.getElementById('zhTtsCacheStatsText');
  if (!el) return;
  try {
    const stats = await getZhTtsCacheStats();
    el.textContent = stats.count > 0
      ? `已快取 ${stats.count} 段（約 ${formatBytes(stats.totalBytes)}）`
      : '尚未快取語音';
  } catch (e) {
    el.textContent = '';
  }
}

function openAiSettingsModal() {
  const modalAi = document.getElementById('modalAiSettings');
  const cfg = state.aiConfig || loadAiConfigSync();
  const keylessBox = document.getElementById('chkAiLookupKeyless');
  if (keylessBox) keylessBox.checked = Boolean(cfg.lookupKeyless);
  const zhModelSel = document.getElementById('selectZhTtsModel');
  if (zhModelSel) {
    zhModelSel.value = cfg.zhTtsEngine === 'builtin'
      ? 'builtin'
      : (cfg.zhTtsModel || ZH_TTS_DEFAULT_MODEL);
  }
  const zhVoiceSel = document.getElementById('selectZhTtsVoice');
  if (zhVoiceSel) {
    zhVoiceSel.value = cfg.zhTtsVoice || ZH_TTS_DEFAULT_VOICE;
  }
  syncZhTtsVoicePickerEnabled();
  const zhStatus = document.getElementById('zhTtsStatusText');
  if (zhStatus) {
    zhStatus.textContent = '';
    zhStatus.className = 'text-[11px] font-bold text-slate-400';
  }
  refreshZhTtsCacheStatsUI();
  refreshAiModelPickers();
  renderAiSpendCard();
  const rateInput = document.getElementById('inputUsdToTwd');
  if (rateInput) rateInput.value = describeUsdToTwdOverride();
  const overridesBox = document.getElementById('textareaPriceOverrides');
  if (overridesBox) overridesBox.value = describePriceOverridesText();
  const priceStatus = document.getElementById('priceOverrideStatus');
  if (priceStatus) priceStatus.textContent = '';
  document.getElementById('inputGeminiApiKey').value = cfg.geminiKey || '';
  document.getElementById('inputGroqApiKey').value = cfg.groqKey || '';
  document.getElementById('inputOpenAiApiKey').value = cfg.openaiKey || '';
  modalAi?.classList.remove('hidden');
}

// ==========================================
// KEY HINTS (FOLLOW THE CURRENT KEYMAP)
// ==========================================
// Short form for the narrow on-screen hints: "P", "P×2" (double click), "P×3" (triple click),
// "Y→X" (a sequence: Y, then X)
function formatKeyCodeLabel(binding) {
  const seq = parseKeySequence(binding);
  if (seq) return `${formatKeyCodeLabel(seq.first)}→${formatKeyCodeLabel(seq.second)}`;
  const { code: c, clicks } = parseKeyBinding(binding);
  const suffix = clicks > 1 ? `×${clicks}` : '';
  const named = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', PageUp: 'PgUp', PageDown: 'PgDn', ' ': 'Space' };
  if (named[c]) return named[c] + suffix;
  const letterOrDigit = c.match(/^(?:Key|Digit)([A-Z0-9])$/);
  return (letterOrDigit ? letterOrDigit[1] : c) + suffix;
}

// Long form for the keymap window and the diagnostics trace: "KeyP", "KeyP 雙擊", "KeyP 三擊",
// "KeyY 接 KeyX" (a sequence)
function describeKeyBinding(binding) {
  const seq = parseKeySequence(binding);
  if (seq) return `${describeKeyBinding(seq.first)} 接 ${describeKeyBinding(seq.second)}`;
  const { code, clicks } = parseKeyBinding(binding);
  return clicks === 2 ? `${code} 雙擊` : clicks === 3 ? `${code} 三擊` : code;
}

// "0.75" for 750 ms
function formatSecondsShort(ms) {
  return String(Math.round(ms / 10) / 100);
}

// The keymap window also shows how long a sequence waits for its second signal
function describeKeyBindingWithWait(binding) {
  const seq = parseKeySequence(binding);
  return seq ? `${describeKeyBinding(binding)}（最多等 ${formatSecondsShort(seq.waitMs)} 秒）` : describeKeyBinding(binding);
}

const GLOBAL_KEY_ACTIONS = Object.keys(DEFAULT_KEYMAP).filter((act) => !isVolumeModeInnerAction(act));
const VOLUME_MODE_GROUP_ACTIONS = ['volMode', ...VOLUME_MODE_INNER_ACTIONS];

// Which actions can be triggered right now: the volume-mode inner keys only exist while the volume
// mode is open, and take precedence over any normal action that shares the same key
function activeKeyActions() {
  return isVolumeModeOpen() ? [...VOLUME_MODE_INNER_ACTIONS, ...GLOBAL_KEY_ACTIONS] : GLOBAL_KEY_ACTIONS;
}

// Short description of the keys active inside volume mode, for the HUD and the volume row
function describeVolumeModeKeysHint() {
  const downCodes = state.keymap?.volDown?.codes || [];
  const upCodes = state.keymap?.volUp?.codes || [];
  const downPart = downCodes.length > 0 ? `${formatKeyCodeLabel(downCodes[0])}＝小聲` : '重聽鍵＝小聲';
  const upPart = upCodes.length > 0 ? `${formatKeyCodeLabel(upCodes[0])}＝大聲` : '下一句鍵＝大聲';
  return `${downPart}・${upPart}`;
}

// Highest click count bound to this key across currently active actions, the steps of sequences included:
// 0 = key unused, 1 = single click only, 2 or 3 = the key has a multi-click binding, so each press
// must wait to see whether another follows
function maxClicksBoundToKey(code) {
  let max = 0;
  activeKeyActions().forEach((action) => {
    (state.keymap[action]?.codes || []).forEach((binding) => {
      const seq = parseKeySequence(binding);
      (seq ? [seq.first, seq.second] : [binding]).forEach((step) => {
        const parsed = parseKeyBinding(step);
        if (parsed.code === code && parsed.clicks > max) max = parsed.clicks;
      });
    });
  });
  return max;
}

// The giant buttons are narrow: show the first key, plus the second one only when both stay short
function formatKeyHintText(action) {
  const labels = (state.keymap[action]?.codes || []).map(formatKeyCodeLabel);
  if (labels.length === 0) return '未綁定';
  const both = labels.slice(0, 2).join(' / ');
  return labels.length > 1 && both.length <= 8 ? both : labels[0];
}

function refreshKeyHints() {
  const hintIds = { prev: 'keyHintPrev', play: 'keyHintPlay', next: 'keyHintNext', speed: 'keyHintSpeed' };
  Object.entries(hintIds).forEach(([action, id]) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = formatKeyHintText(action);
  });

  const titledButtons = {
    ai: ['btnAiExplain', '一鍵翻譯本句並由 AI 簡答核心單字與句型'],
    liveExplain: ['btnGptLiveExplainSentence', '播放中按：一鍵開啟 GPT-Live 語音講解（本句第 1 遍前 4 秒內自動改問上一句）；暫停時按：直接進入語音回報流程（不帶主題）；通話中再按即可掛斷'],
    copy: ['btnCopySentence', '點擊複製本句乾淨英文並自動原地暫停'],
    hard: ['btnToggleHardMark', '把這一句標成難句，或取消標記'],
    todo: ['btnToggleTodoMark', '把這一句加入待辦（之後要查、要做的句子），或取消'],
    hardOnly: ['btnToggleHardOnly', '只播放標成難句的句子，其他句子跳過；再按一次恢復全部'],
    reviewOnly: ['btnToggleReviewOnly', '只播放練好的句子，依序循環，其他句子跳過；再按一次恢復全部'],
    wordDone: ['btnWordDone', '這一句練好了：標成練好（之後可以總複習）並結束逐字練習'],
    bugSnap: ['btnCaptureBugSnapshot', '立刻凍結當下的畫面狀態、播放設定與最近紀錄供查 bug（不暫停播放、免打字）']
  };
  Object.entries(titledButtons).forEach(([action, [id, text]]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const labels = (state.keymap[action]?.codes || []).map(formatKeyCodeLabel);
    el.title = labels.length > 0 ? `${text} (快捷鍵 ${labels.join(' / ')})` : text;
  });

  const volHintEl = document.getElementById('volumeRemoteHint');
  if (volHintEl) {
    const entryLabels = (state.keymap?.volMode?.codes || []).map(formatKeyCodeLabel);
    const entryText = entryLabels.length > 0 ? `「${entryLabels[0]}」` : '「音量模式」鍵';
    volHintEl.textContent = `最大＝手機本身的音量，App 只會往下調｜遙控器：先按 ${entryText}，3 秒內 ${describeVolumeModeKeysHint()}（可在「按鍵」自訂）`;
  }
}

// ==========================================
// STORAGE PROTECTION STATUS
// ==========================================
// Assigned in bindAllEvents(); resets the "backup the whole library" card of the import workbench
let refreshLibraryBackupCard = () => {};

// Restoring a backup of the whole library. The packs arrive one at a time from importZipOrMultiFiles()
// and each is stored before the next one is read, so the phone never holds the backup's packs twice
// and a restore that is cut short keeps what it stored.
function createLibraryRestoreSession() {
  const stored = [];
  let sentenceCount = 0;
  return {
    storedCount: () => stored.length,

    // Stores one pack; false when the device refused it (storage full), which stops the restore
    async storePack(pack, progressIndex) {
      delete pack.restoredFromBackup;
      const saved = await savePackToDB(pack);
      if (!saved) return false;
      state.packs.push(pack);
      state.packProgressMap[pack.id] = progressIndex;
      stored.push(pack);
      sentenceCount += pack.items.length;
      return true;
    },

    // Switches to the first restored pack, at the sentence it was left on. Does nothing when nothing was stored
    activate() {
      if (!stored.length) return;
      state.currentPack = stored[0];
      state.currentIndex = Number(state.packProgressMap[stored[0].id]) || 0;
      state.repeatCountCurrent = 1;
      state.pausedOffsetSec = 0;
      savePrefsSync();
    },

    // `restored` is the result of importZipOrMultiFiles() for a library backup.
    // Returns { restoredCount, hasProblem, statusText, hudIcon, hudTitle, hudSub }
    describe(restored) {
      const lines = [];
      if (stored.length) lines.push(`✅ 已還原 ${stored.length} 份教材（共 ${sentenceCount} 句），含各教材的進度`);
      if (restored.skippedExisting.length) lines.push(`⏭️ 略過 ${restored.skippedExisting.length} 份這台裝置已經有的：${restored.skippedExisting.join('、')}`);
      if (restored.failed.length) lines.push(`❌ ${restored.failed.length} 份無法還原：${restored.failed.map((f) => `${f.name}（${f.reason}）`).join('、')}`);
      if (restored.notStoredFrom) lines.push(`⚠️ 「${restored.notStoredFrom}」和排在它後面的教材沒有存進裝置（空間可能不足，詳見診斷紀錄）。清出空間後再匯入同一個備份檔，會從這裡接著還原`);
      if (!lines.length) lines.push('備份檔裡沒有可以還原的教材');

      const hasProblem = restored.failed.length > 0 || Boolean(restored.notStoredFrom);
      let hudIcon = '♻️';
      let hudTitle = `已還原 ${stored.length} 份教材`;
      let hudSub = restored.skippedExisting.length ? `共 ${sentenceCount} 句；略過 ${restored.skippedExisting.length} 份已經有的` : `共 ${sentenceCount} 句`;
      if (hasProblem) {
        hudIcon = '⚠️';
        hudTitle = stored.length ? `只還原了 ${stored.length} / ${restored.totalInBackup} 份` : '沒有還原任何教材';
        hudSub = '原因列在匯入視窗裡';
      } else if (!stored.length) {
        hudIcon = 'ℹ️';
        hudTitle = '沒有需要還原的教材';
        hudSub = `備份裡的 ${restored.totalInBackup} 份這台裝置都已經有了`;
      }
      return { restoredCount: stored.length, hasProblem, statusText: lines.join('\n'), hudIcon, hudTitle, hudSub };
    }
  };
}

// Applies the key bindings, sentence level settings and AI keys of a library backup. Never throws: returns { text, problem }.
// A wrong or missing password leaves the settings alone; typing it and importing the same file again
// restores them (the packs are skipped the second time).
async function restoreSettingsFromLibraryBackup(settingsText) {
  if (!settingsText) return { text: '', problem: false };
  const what = describeSettingsBackup(settingsText);
  if (!what) return { text: '⚠️ 備份裡的設定檔讀不懂，已略過', problem: true };
  try {
    const password = document.getElementById('inputRestorePassword')?.value || '';
    const prevSpeed = effectiveSpeed();
    const done = await applySettingsBackup(settingsText, password);
    if (done.keymapRestored) refreshKeyHints();
    if (done.levelsRestored) refreshPlaybackForSentenceLevels(prevSpeed);
    const parts = [];
    if (done.keymapRestored) parts.push('按鍵設定');
    if (done.levelsRestored) parts.push(`逐句等級設定（${getSentenceLevels().length} 級）`);
    if (done.keysRestored.length) parts.push(`AI 金鑰 ${done.keysRestored.length} 把`);
    return { text: parts.length ? `🔑 已還原：${parts.join('、')}` : '', problem: false };
  } catch (err) {
    return { text: `⚠️ 設定與 AI 金鑰沒有還原：${err?.message || err}\n輸入正確的密碼後，再匯入同一個備份檔一次即可（教材會自動略過）`, problem: true };
  }
}

function renderStorageStatusLine() {
  const el = document.getElementById('storageStatusLine');
  if (!el) return;
  const tone = storageProtection.status === 'granted'
    ? 'border-emerald-500/40 text-emerald-300'
    : storageProtection.status === 'unknown'
      ? 'border-slate-800 text-slate-400'
      : 'border-amber-500/40 text-amber-200';
  el.className = `px-3 py-2 rounded-xl bg-slate-950/90 border text-[11px] font-bold ${tone}`;
  el.textContent = describeStorageProtection();
}

// Asks the browser not to wipe the saved packs. Safe to call repeatedly: browsers that refused at
// startup often agree later, once the site has been used more or was added to the home screen.
async function ensureStorageProtection() {
  const before = storageProtection.status;
  const status = await requestPersistentStorage();
  if (status !== before && status !== 'granted' && typeof window.logDiag === 'function') {
    window.logDiag('WARN', status === 'denied'
      ? '瀏覽器未同意儲存保護：裝置空間不足時教材可能被自動清除，建議匯出備份'
      : '這個瀏覽器不支援儲存保護，建議匯出備份');
  }
  renderStorageStatusLine();
}

// ==========================================
// DIAGNOSTIC SNAPSHOT & LOG VIEWER
// ==========================================
const DIAG_PANEL_LABELS = [
  ['aiExplainDrawer', 'AI/單字面板'],
  ['wordPracticePanel', '逐字練習'],
  ['levelGestureOverlay', '手勢層'],
  ['modalGptLive', 'GPT-Live'],
  ['modalSentenceList', '句子清單'],
  ['modalTodoList', '待辦清單'],
  ['modalKeymap', '按鍵設定'],
  ['modalLevelSettings', '等級設定'],
  ['modalAiSettings', 'AI設定'],
  ['modalImport', '匯入工作台'],
  ['modalChangelog', '版本資訊'],
  ['modalDiag', '診斷紀錄']
];

const KEYMAP_SHORT_LABELS = {
  prev: '重聽',
  restart: '句首',
  play: '播放/暫停',
  next: '下一句',
  speed: '語速',
  loop: '無限循環',
  copy: '複製',
  ai: 'AI簡答',
  hard: '難句',
  todo: '待辦',
  hardOnly: '只練難句',
  reviewOnly: '總複習',
  wordMode: '逐字',
  wordStart: '起點',
  wordEnd: '終點',
  wordDone: '練好',
  easier: '輕鬆',
  harder: '吃力',
  liveExplain: 'Live問這句',
  bugSnap: '抓現場',
  volMode: '音量模式',
  volDown: '音量小聲',
  volUp: '音量大聲'
};

function describeBuildTag() {
  const mod = typeof window !== 'undefined' && window.__diagBuildModified ? String(window.__diagBuildModified) : '';
  return mod ? `${APP_VERSION}（頁面更新：${mod}）` : APP_VERSION;
}

function describePlaybackSettingsSnapshot() {
  const item = state.currentPack?.items?.[state.currentIndex];
  const speed = effectiveSpeed();
  const repeatTarget = effectiveRepeatTarget();
  const zhMode = effectiveZhSpeakMode();
  const zhText = zhMode === 'every' ? '每一遍' : (zhMode === 'first' ? '第一遍' : '關');
  const gapText = state.gapMode === 'auto' ? '等長' : `${state.gapMode}秒`;
  const levels = getSentenceLevels();
  const levelText = state.adaptiveLevels
    ? `逐句自動調整：開（共 ${levels.length} 級・預設第 ${getDefaultSentenceLevel()} 級${item ? `・本句第 ${sentenceLevelOf(item)} 級` : ''}）`
    : '逐句自動調整：關';
  const modeText = isHardOnlyActive() ? '只練難句' : (isReviewActive() ? '總複習' : '全部句子');
  const subText = state.subMode === 'both' ? '英+中' : (state.subMode === 'en' ? '僅英文' : '隱藏');
  return [
    `語速 ${speed.toFixed(2)}x`,
    `音量 ${sanitizeVolumeLevel(state.volumeLevel)}/${VOLUME_LEVEL_MAX}`,
    `重複 ${repeatTarget >= 999 ? '無限' : `${repeatTarget}次`}（目前第${state.repeatCountCurrent}遍）`,
    `留白 ${gapText}`,
    `唸中文 ${zhText}`,
    levelText,
    `模式 ${modeText}`,
    `字幕 ${subText}`
  ].join('｜');
}

function describeUiStateSnapshot() {
  const statusText = (document.getElementById('statStatusText')?.textContent || '').trim() || '無';
  const playBtnLabel = (document.getElementById('labelPlayPause')?.textContent || '').trim() || '無';
  const wordView = getWordPracticeView();
  const wordText = wordView
    ? (wordView.playing ? '播放中' : (wordView.loading ? '準備中' : '已暫停'))
    : '關';
  const openPanels = DIAG_PANEL_LABELS
    .filter(([id]) => {
      const el = document.getElementById(id);
      return el && !el.classList.contains('hidden');
    })
    .map(([, label]) => label);
  const w = window.innerWidth || 0;
  const h = window.innerHeight || 0;
  const orient = w > h ? '橫向' : '直向';
  const pausedGapPhase = !state.isPlaying ? getPausedGapPhase() : '';
  const pausedAt = !state.isPlaying
    ? (pausedGapPhase === 'zh'
      ? '，停於唸中文'
      : (pausedGapPhase === 'gap'
        ? '，停於留白中'
        : (pausedGapPhase === 'postZh'
          ? '，停於句尾'
          : (state.pausedOffsetSec > 0.08 ? `，停於 ${formatTimeSec(state.pausedOffsetSec)}` : ''))))
    : '';
  return [
    `狀態列「${statusText}」`,
    `播放鈕「${playBtnLabel}」（${state.isPlaying ? '播放中' : '未播放'}${pausedAt}）`,
    `逐字練習 ${wordText}`,
    `開啟面板 ${openPanels.length ? openPanels.join('、') : '無'}`,
    `視窗 ${w}×${h}（${orient}）`
  ].join('｜');
}

function describeAudioStateSnapshot() {
  const parts = [describePlaybackSnapshot(), describeAudioEngineStatus()].filter(Boolean);
  return parts.join('｜');
}

function describeKeymapSnapshot() {
  const parts = [];
  Object.entries(state.keymap || {}).forEach(([act, info]) => {
    const codes = Array.isArray(info?.codes) ? info.codes : [];
    if (!codes.length) return;
    const label = KEYMAP_SHORT_LABELS[act] || act;
    parts.push(`${label}=${codes.map((c) => describeKeyBindingWithWait(c)).join('/')}`);
  });
  return parts.length ? parts.join('｜') : '（無綁定）';
}

function captureDiagnosticSnapshot() {
  const atMs = Date.now();
  const pack = state.currentPack;
  const total = pack?.items?.length || 0;
  const item = pack?.items?.[state.currentIndex];
  const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true;
  const statusText = (document.getElementById('statStatusText')?.textContent || '').trim();
  const cleanEn = item ? String(item.en || '').replace(/^\d+[\.\)、\-\s]+/, '').trim().slice(0, 80) : '';
  const context = [
    describeBuildTag(),
    pack ? `教材「${pack.name || '未命名'}」第 ${state.currentIndex + 1}/${total} 句` : '沒有教材',
    cleanEn ? `句子：${cleanEn}` : '',
    statusText ? `狀態：${statusText}` : '',
    `播放：${describePlaybackSnapshot()}`,
    `視窗 ${window.innerWidth}×${window.innerHeight}${standalone ? '（主畫面 App）' : ''}`
  ].filter(Boolean).join('｜');
  const lines = [
    `播放設定：${describePlaybackSettingsSnapshot()}`,
    `畫面狀態：${describeUiStateSnapshot()}`,
    `音訊狀態：${describeAudioStateSnapshot()}`,
    `熱鍵綁定：${describeKeymapSnapshot()}`
  ];
  return {
    atMs,
    statusText,
    context,
    lines,
    keys: keyEventLogs.slice(0, 15),
    diag: (Array.isArray(window.__diagLogs) ? window.__diagLogs : []).slice(0, 20)
  };
}

function actionCaptureBugSnapshot(trigger = '') {
  // Capture FIRST before HUD / cue tone / diag log alter anything on screen
  const captured = captureDiagnosticSnapshot();
  flushKeyEventLogs();
  const note = typeof trigger === 'string' ? trigger.trim() : '';
  const { ok, report } = storeQuickBugSnapshot(captured, note);
  if (typeof window.logDiag === 'function') {
    window.logDiag(
      ok ? 'INFO' : 'WARN',
      ok
        ? `🐞 已記下現場快照｜${captured.statusText || '無狀態字'}｜${describePlaybackSnapshot()}`
        : '🐞 現場快照無法寫入儲存空間（空間可能已滿）'
    );
  }
  playCueTone(ok ? 'bugSnap' : 'denied');
  showGiantHud(
    ok ? '🐞' : '⚠️',
    ok ? '已記下這瞬間' : '現場快照儲存失敗',
    ok
      ? `${report.summary}｜稍後到診斷紀錄一鍵複製即可`
      : '裝置儲存空間可能已滿，請查看診斷紀錄',
    ok ? 'border-rose-400/90' : 'border-amber-400/90',
    1600
  );
  const modalDiag = document.getElementById('modalDiag');
  if (modalDiag && !modalDiag.classList.contains('hidden')) {
    renderDiagLogList();
  }
}

function renderDiagLogList() {
  const box = document.getElementById('diagLogContainer');
  if (!box) return;
  const logs = Array.isArray(window.__diagLogs) ? window.__diagLogs : [];
  box.innerHTML = '';

  const addHeading = (title, hint) => {
    const head = document.createElement('div');
    head.className = 'font-sans pt-1';
    const titleEl = document.createElement('div');
    titleEl.className = 'text-xs font-black text-white';
    titleEl.textContent = title;
    const hintEl = document.createElement('div');
    hintEl.className = 'text-[11px] text-slate-400';
    hintEl.textContent = hint;
    head.append(titleEl, hintEl);
    box.appendChild(head);
  };
  const addLine = (text, tone) => {
    const line = document.createElement('div');
    line.className = `px-2 py-1.5 rounded-lg bg-slate-950 border break-words ${tone}`;
    line.textContent = text;
    box.appendChild(line);
  };
  const addEmpty = (text) => {
    const empty = document.createElement('div');
    empty.className = 'text-slate-500 font-sans py-3 text-center';
    empty.textContent = text;
    box.appendChild(empty);
  };

  // Voice reports & quick bug snapshots. They stay until deleted one by one ("清空" keeps them).
  const reports = loadIssueReports();
  addHeading(
    `🐞 回報與現場快照（${reports.length}）`,
    '按「🐞 抓現場」（熱鍵 B）或透過 GPT-Live 語音回報凍結的現場紀錄。複製紀錄時會依所選範圍一起複製；「清空」不會刪掉這裡。'
  );
  if (reports.length === 0) {
    addEmpty('還沒有回報或現場快照。');
  } else {
    reports.forEach((r) => {
      const isSnap = r.kind === 'snapshot';
      const card = document.createElement('div');
      card.className = `px-2 py-1.5 rounded-lg bg-slate-950 border ${isSnap ? 'border-rose-500/35' : 'border-emerald-500/30'} font-sans space-y-1 break-words`;
      const top = document.createElement('div');
      top.className = 'flex items-center justify-between gap-2 text-[10px] text-slate-400';
      const when = document.createElement('span');
      const kindBadge = isSnap ? '📸 現場快照' : '🎙️ 語音回報';
      when.textContent = `${kindBadge}｜${new Date(Number(r.atMs) || 0).toLocaleString()}${!isSnap && !r.confirmed ? '｜未確認' : ''}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'px-2 py-0.5 rounded bg-slate-800 hover:bg-rose-900 border border-slate-700 text-slate-300 font-bold shrink-0';
      del.textContent = '刪除';
      del.addEventListener('click', () => {
        deleteIssueReport(r.id);
        renderDiagLogList();
      });
      top.append(when, del);
      const summary = document.createElement('div');
      summary.className = `text-xs font-bold ${isSnap ? 'text-rose-200' : 'text-emerald-200'}`;
      summary.textContent = r.summary || '';
      const detail = document.createElement('details');
      detail.className = 'text-[11px] text-slate-400';
      const detailHead = document.createElement('summary');
      detailHead.className = 'cursor-pointer select-none';
      detailHead.textContent = isSnap ? '凍結的現場狀態與最近輸入' : '對話與凍結的當時狀態';
      const detailBody = document.createElement('div');
      detailBody.className = 'mt-1 space-y-0.5 font-mono';
      [
        r.context || '',
        ...(Array.isArray(r.snapshot) ? r.snapshot : []),
        ...(Array.isArray(r.transcript) ? r.transcript : []).map(formatReportTranscriptLine),
        ...(Array.isArray(r.keys) && r.keys.length ? ['最近按鍵：', ...r.keys.slice(0, 5).map((k) => `  ${k}`)] : [])
      ]
        .filter(Boolean)
        .forEach((text) => {
          const row = document.createElement('div');
          row.textContent = text;
          detailBody.appendChild(row);
        });
      detail.append(detailHead, detailBody);
      card.append(top, summary, detail);
      box.appendChild(card);
    });
  }

  addHeading(
    `🎮 按鍵 / 遙控器事件（${keyEventLogs.length}）`,
    '開著這個視窗按遙控器會即時顯示；最近 30 筆（24 小時內）也會自動保留，重開 App 後仍可透過「一天內」複製查看。'
  );
  if (keyEventLogs.length === 0) {
    addEmpty('還沒有收到任何按鍵、媒體鍵或觸控事件。');
  } else {
    keyEventLogs.forEach((entry) => addLine(entry, 'text-sky-200 border-sky-500/30'));
  }

  addHeading(`⚠️ 錯誤與自動修復（${logs.length}）`, '播放中斷、AI 呼叫失敗、教材寫入失敗等。');
  if (logs.length === 0) {
    addEmpty('沒有紀錄，代表這次開啟以來沒有發生錯誤或自動修復。');
  } else {
    logs.forEach((entry) => {
      const tone = entry.includes('[ERROR]')
        ? 'text-rose-300 border-rose-500/30'
        : entry.includes('[WARN]')
          ? 'text-amber-200 border-amber-500/30'
          : 'text-slate-300 border-slate-800';
      addLine(entry, tone);
    });
  }
}

const DIAG_DAY_MS = 24 * 60 * 60 * 1000;

function getDiagLogEntries() {
  if (Array.isArray(window.__diagLogEntries)) return window.__diagLogEntries;
  const raw = Array.isArray(window.__diagLogs) ? window.__diagLogs : [];
  return raw.map((text) => ({ text, atMs: null, launchId: null, isLaunch: false }));
}

function filterDiagLogsByScope(entries, scope, nowMs) {
  if (scope === 'launch') {
    const launchId = window.__diagLaunchId || null;
    const launchAtMs = Number(window.__diagLaunchAtMs) || 0;
    return entries
      .filter((e) => {
        if (!e || e.isLaunch) return false;
        if (launchId) return e.launchId === launchId;
        return Number.isFinite(e.atMs) && e.atMs >= launchAtMs;
      })
      .map((e) => e.text);
  }
  if (scope === 'day') {
    const cutoff = nowMs - DIAG_DAY_MS;
    const inDay = entries.filter((e) => e && Number.isFinite(e.atMs) && e.atMs >= cutoff);
    // Avoid reporting a lone App-launch divider when no actual events occurred in the last 24 hours
    if (!inDay.some((e) => !e.isLaunch)) return [];
    return inDay.map((e) => e.text);
  }
  return entries.map((e) => e.text);
}

function filterIssueReportsByScope(reports, scope, nowMs) {
  if (scope === 'launch') {
    const launchId = window.__diagLaunchId || null;
    const launchAtMs = Number(window.__diagLaunchAtMs) || 0;
    return reports.filter((r) => {
      if (launchId && r.launchId) return r.launchId === launchId;
      const at = Number(r.atMs);
      return Number.isFinite(at) && at > 0 && launchAtMs > 0 && at >= launchAtMs;
    });
  }
  if (scope === 'day') {
    const cutoff = nowMs - DIAG_DAY_MS;
    return reports.filter((r) => {
      const at = Number(r.atMs);
      return Number.isFinite(at) && at > 0 && at >= cutoff;
    });
  }
  return reports;
}

function filterKeyEventsByScope(scope, nowMs) {
  if (scope === 'launch') {
    return getKeyEventLogsForLaunch(window.__diagLaunchId || null, Number(window.__diagLaunchAtMs) || 0);
  }
  if (scope === 'day') return getKeyEventLogsSince(nowMs - DIAG_DAY_MS);
  return keyEventLogs.slice();
}

function describeDiagScope(scope, nowMs) {
  if (scope === 'launch') {
    const since = Number(window.__diagLaunchAtMs) > 0
      ? `（自 ${new Date(window.__diagLaunchAtMs).toLocaleString()} 起）`
      : '';
    return `這次開 App${since}`;
  }
  if (scope === 'day') {
    const from = new Date(nowMs - DIAG_DAY_MS).toLocaleString();
    return `一天內（最近 24 小時，自 ${from} 起）`;
  }
  return '全部';
}

function buildDiagReport(scope = 'all', nowMs = Date.now()) {
  const reports = filterIssueReportsByScope(loadIssueReports(), scope, nowMs);
  const keyLogs = filterKeyEventsByScope(scope, nowMs);
  const logs = filterDiagLogsByScope(getDiagLogEntries(), scope, nowMs);
  const pack = state.currentPack;
  const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true;
  const text = [
    `車用盲操英文跟讀播放器 ${APP_VERSION} 診斷紀錄`,
    `版次：${describeBuildTag()}`,
    `時間：${new Date(nowMs).toLocaleString()}`,
    `範圍：${describeDiagScope(scope, nowMs)}`,
    `瀏覽器：${navigator.userAgent}`,
    `開啟方式：${standalone ? '主畫面 App (standalone)' : '瀏覽器分頁'}`,
    `AI 金鑰：${['gemini', 'groq', 'openai'].filter((p) => state.aiConfig?.[`${p}Key`]).join('、') || '無'}｜翻譯與查詢模型：${getRememberedModelName() || '未選（自動）'}${state.aiConfig?.lookupKeyless ? '｜查詢不使用金鑰' : ''}`,
    `中文語音：${describeZhTtsConfig()}`,
    `AI 花費：${describeMonthSpendLine() || '本月沒有記錄'}`,
    `目前教材：${pack ? `${pack.items?.length || 0} 句，第 ${state.currentIndex + 1} 句` : '無'}`,
    `播放設定：${describePlaybackSettingsSnapshot()}`,
    `畫面狀態：${describeUiStateSnapshot()}`,
    `音訊狀態：${describeAudioStateSnapshot()}`,
    `熱鍵綁定：${describeKeymapSnapshot()}`,
    `儲存：${describeStorageProtection()}`,
    `螢幕恆亮：${describeScreenWakeLock()}`,
    '',
    `回報與現場快照（新到舊，共 ${reports.length} 筆）：`,
    ...formatIssueReportsLines(reports),
    '',
    `按鍵 / 遙控器事件（新到舊，共 ${keyLogs.length} 筆）：`,
    ...(keyLogs.length > 0 ? keyLogs : ['（無）']),
    '',
    `錯誤與自動修復（新到舊，共 ${logs.length} 筆）：`,
    ...(logs.length > 0 ? logs : ['（無）'])
  ].join('\n');
  return {
    text,
    counts: { reports: reports.length, keys: keyLogs.length, logs: logs.length }
  };
}

// ==========================================
// APPLICATION INITIALIZATION
// ==========================================
async function initApplication() {
  registerPlayerCallbacks({
    onRenderMainStage: renderMainStage,
    onUpdatePlayPauseUI: updatePlayPauseUI
  });
  registerWordPracticeCallbacks({ onRender: renderMainStage, onCursor: highlightWordPracticeCursor });
  registerAiCallbacks({
    onRenderMainStage: renderMainStage,
    onOpenAiSettings: openAiSettingsModal,
    askTextModel: askChosenTextModel
  });

  state.aiConfig = loadAiConfigSync();
  updateAiHeaderBadgeUI();
  state.keymap = loadKeymapSync();
  refreshKeyHints();

  // 1. Nothing to practise with until the saved packs have been read: the stage says "loading"
  state.packs = [];
  state.currentPack = null;
  state.packsLoadState = 'loading';

  const prefs = loadPrefsSync();
  if (prefs) {
    state.packProgressMap = prefs.packProgressMap || {};
    state.repeatTarget = Number(prefs.repeatTarget) || 2;
    state.previousFiniteRepeatTarget = Number(prefs.previousFiniteRepeatTarget) || 2;
    state.gapMode = prefs.gapMode || '1';
    state.zhSpeakMode = ['first', 'every'].includes(prefs.zhSpeakMode) ? prefs.zhSpeakMode : 'off';
    state.adaptiveLevels = Boolean(prefs.adaptiveLevels);
    if (Array.isArray(prefs.sentenceLevels)) {
      setSentenceLevelsConfig(prefs.sentenceLevels, prefs.defaultSentenceLevel, { persist: false });
    } else {
      setSentenceLevelsConfig(DEFAULT_SENTENCE_LEVELS, DEFAULT_SENTENCE_LEVEL, { persist: false });
    }
    state.hardOnly = Boolean(prefs.hardOnly);
    state.reviewOnly = Boolean(prefs.reviewOnly) && !state.hardOnly;
    state.speedIndex = speedIndexFromPrefs(prefs);
    // The volume the app was left at: it starts there again
    state.volumeLevel = sanitizeVolumeLevel(prefs.volumeLevel);
    state.subMode = prefs.subMode || 'both';
  }
  initVolume();

  renderMainStage();

  // 2. Load saved packs from IndexedDB asynchronously
  const startup = choosePacksAtStartup(await loadAllPacksFromDB(), prefs?.lastPackId);
  // A pack imported while the saved ones were still being read is kept, and stays the open one
  const importedMeanwhile = state.packs.filter((p) => !startup.packs.some((saved) => saved.id === p.id));
  state.packs = [...startup.packs, ...importedMeanwhile];
  if (!state.currentPack) state.currentPack = startup.current;
  state.packsLoadState = 'ready';
  if (startup.hasLegacySample) {
    // The built-in sample pack of earlier versions is gone from the app; so is the copy such a version saved
    delete state.packProgressMap[LEGACY_SAMPLE_PACK_ID];
    deletePackFromDB(LEGACY_SAMPLE_PACK_ID);
  }

  const savedIdx = state.currentPack ? (Number(state.packProgressMap[state.currentPack.id]) || 0) : 0;
  if (state.currentPack && state.currentPack === startup.current && savedIdx > 0 && savedIdx < state.currentPack.items.length) {
    state.currentIndex = savedIdx;
    const toast = document.getElementById('badgeResumeToast');
    if (toast) {
      toast.textContent = `📌 已接續上次進度 (#${formatIdx(savedIdx + 1)})`;
      toast.classList.remove('hidden');
      setTimeout(() => toast.classList.add('hidden'), 4000);
    }
  }

  renderMainStage();
  setupWatchdogTimer();

  // Not awaited: the answer only affects the status line and the diagnostics report
  ensureStorageProtection();
}

// ---- Swipe up / down on the speed button ----
// Up is faster, down is slower. While the finger is down a ladder of all the speeds shows above the
// button: it marks the speed that will be chosen and fills up towards the next step, so it is clear how
// much further to drag. Nothing changes until the finger is lifted; dragging back to the start cancels.
//   - a quick flick is always exactly one step, however far it went
//   - a slow drag picks the speed on the ladder: one step per SPEED_SWIPE_STEP_PX of travel
// The speed stops at the slowest and the fastest instead of wrapping round. A tap still cycles as before.
// Holding the finger still for SPEED_LADDER_HOLD_MS opens the ladder before any movement, so the speeds
// can be read first; lifting the finger without dragging then leaves the speed as it is.
//
// A flick is timed from the moment the finger leaves the spot where it went down, not from the touch
// itself: resting the finger a moment before swiping (which also opens the ladder) is still a flick.
// The ladder always shows what letting go now would do, so during a flick it shows the one step.
const SPEED_SWIPE_STEP_PX = 44;
// Less vertical movement than this counts as a tap
const SPEED_SWIPE_START_PX = 12;
// Leaving the starting spot and letting go within this time is a flick
const SPEED_FLICK_MAX_MS = 300;
// Longer than a flick, so a flick never opens the ladder first; a little longer than an ordinary tap
const SPEED_LADDER_HOLD_MS = 350;
let speedSwipeUsedUntil = 0;

// The speeds slow to fast and the current one, for the normal player or the word-by-word practice
function currentSpeedLadder() {
  const word = getWordPracticeView();
  if (word && !word.loading) return { speeds: word.speeds, current: word.speedIndex };
  return getMainSpeedLadder();
}

// Steps for a drag of dy px (screen y grows downwards, so up is negative = faster)
function speedStepsForDrag(dy) {
  const dist = Math.abs(dy);
  if (dist < SPEED_SWIPE_START_PX) return 0;
  return Math.sign(-dy) * (1 + Math.floor((dist - SPEED_SWIPE_START_PX) / SPEED_SWIPE_STEP_PX));
}

// Steps that letting go now would make: one step for a flick, otherwise by the distance
function speedStepsForGesture(dy, isFlick) {
  const steps = speedStepsForDrag(dy);
  return isFlick ? Math.sign(steps) : steps;
}

function renderSpeedLadder(btn, ladder, dy, isFlick = false) {
  let el = document.getElementById('speedSwipeLadder');
  if (!el) {
    el = document.createElement('div');
    el.id = 'speedSwipeLadder';
    el.className = 'fixed z-50 pointer-events-none bg-slate-900/95 border-2 border-amber-400/80 rounded-2xl shadow-2xl p-2 flex flex-col gap-1';
    // A fixed width: the hint line and the "目前" mark change while dragging, and a width that
    // followed the text made the ladder grow and shrink (and shift sideways, as it is centred)
    el.style.width = '10.5rem';
    document.body.appendChild(el);
  }
  const { speeds, current, levelMode = false } = ladder;
  const maxIdx = speeds.length - 1;
  const rawSteps = speedStepsForGesture(dy, isFlick);
  const target = Math.max(0, Math.min(maxIdx, current + rawSteps));
  // How far the finger is towards the next step in the direction it is moving (0..1)
  const dist = Math.abs(dy);
  const dir = dy < 0 ? 1 : -1;
  const atEnd = dist >= SPEED_SWIPE_START_PX && (target === (dir > 0 ? maxIdx : 0));
  const progress = atEnd ? 1 : dist < SPEED_SWIPE_START_PX
    ? dist / SPEED_SWIPE_START_PX
    : ((dist - SPEED_SWIPE_START_PX) % SPEED_SWIPE_STEP_PX) / SPEED_SWIPE_STEP_PX;
  // During a flick it stays at one step, so the fill towards a further step would only mislead
  const nextIdx = atEnd || (isFlick && dist >= SPEED_SWIPE_START_PX)
    ? -1
    : target + (dist < SPEED_SWIPE_START_PX ? (dy === 0 ? 0 : dir) : dir);

  // Fastest at the top, like the direction of the swipe
  const rows = [];
  for (let i = maxIdx; i >= 0; i--) {
    const isTarget = i === target;
    const isCurrent = i === current;
    const cls = isTarget
      ? 'bg-amber-400 text-slate-950 border-amber-200'
      : isCurrent
        ? 'bg-slate-800 text-amber-200 border-amber-400/60 border-dashed'
        : 'bg-slate-800/70 text-slate-300 border-transparent';
    const fill = i === nextIdx && nextIdx !== target
      ? `<span class="absolute inset-y-0 left-0 bg-amber-400/35" style="width:${Math.round(progress * 100)}%"></span>`
      : '';
    const levelMark = levelMode
      ? `<span class="absolute inset-y-0 left-2 flex items-center text-[10px] font-bold opacity-75">L${i + 1}</span>`
      : '';
    // "目前" sits at the right edge on its own, so the speed itself stays put in the middle
    const nowMark = isCurrent && !isTarget
      ? '<span class="absolute inset-y-0 right-2 flex items-center text-[10px] font-bold">目前</span>'
      : '';
    rows.push(`<div class="relative overflow-hidden rounded-lg border-2 px-3 py-1 text-sm font-black font-mono text-center ${cls}">${fill}${levelMark}<span class="relative">${speeds[i].toFixed(2)}x</span>${nowMark}</div>`);
  }
  const hint = target === current
    ? (rawSteps === 0 ? '上滑加速・下滑減速' : (dir > 0 ? '已經是最快' : '已經是最慢'))
    : '放開套用｜拖回原處取消';
  rows.push(`<div class="text-[10px] font-bold text-amber-200 text-center pt-0.5 whitespace-nowrap overflow-hidden">${hint}</div>`);
  el.innerHTML = rows.join('');

  // Shown before it is measured: while still hidden (display: none) its width reads as 0, and the
  // ladder was then placed as if it had no width, running off the right edge until the next move
  el.classList.remove('hidden');
  // Above the button, kept inside the screen
  const r = btn.getBoundingClientRect();
  const w = el.offsetWidth;
  const left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2));
  el.style.left = `${left}px`;
  el.style.bottom = `${Math.max(6, window.innerHeight - r.top + 8)}px`;
  return target;
}

function hideSpeedLadder() {
  document.getElementById('speedSwipeLadder')?.classList.add('hidden');
}

function bindSpeedButtonSwipe() {
  const btn = document.getElementById('btnControlSpeed');
  if (!btn || !window.PointerEvent) return;
  // Without this the page scrolls instead of the finger's movement reaching the button
  btn.style.touchAction = 'none';
  // A long press must not bring up the system's callout / context menu, which would cancel the drag
  btn.style.webkitTouchCallout = 'none';
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  let drag = null;

  // A flick until SPEED_FLICK_MAX_MS after the finger left its starting spot
  const isFlickNow = (d) => d.leftSpotMs > 0 && Date.now() - d.leftSpotMs < SPEED_FLICK_MAX_MS;

  const showLadder = (d) => {
    const target = renderSpeedLadder(btn, d.ladder, d.lastDy, isFlickNow(d));
    if (target !== d.target) {
      if (d.target !== -1) {
        try { navigator.vibrate?.(8); } catch (err) {}
      }
      d.target = target;
    }
  };

  const openLadder = (d) => {
    d.swiping = true;
    d.ladder = currentSpeedLadder();
    showLadder(d);
  };

  btn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const d = {
      id: e.pointerId, startX: e.clientX, startY: e.clientY, lastDy: 0,
      leftSpotMs: 0, swiping: false, ladder: null, target: -1, holdTimer: null, flickTimer: null
    };
    // Held still: open the ladder now instead of waiting for the finger to move
    d.holdTimer = setTimeout(() => {
      d.holdTimer = null;
      if (drag !== d || d.swiping) return;
      openLadder(d);
      try { navigator.vibrate?.(10); } catch (err) {}
    }, SPEED_LADDER_HOLD_MS);
    drag = d;
    try { btn.setPointerCapture(e.pointerId); } catch (err) {}
  });

  btn.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    const dy = e.clientY - d.startY;
    d.lastDy = dy;
    if (!d.leftSpotMs && Math.abs(dy) >= SPEED_SWIPE_START_PX) {
      d.dragged = true;
      d.leftSpotMs = Date.now();
      // When the flick time is up the ladder switches to counting by distance: show that even if
      // the finger stops right then
      d.flickTimer = setTimeout(() => {
        d.flickTimer = null;
        if (drag === d && d.swiping) showLadder(d);
      }, SPEED_FLICK_MAX_MS + 10);
    }
    if (!d.swiping) {
      // Mostly vertical and far enough: a swipe from here on (a tap that wobbles stays a tap)
      if (Math.abs(dy) < SPEED_SWIPE_START_PX || Math.abs(dy) < Math.abs(e.clientX - d.startX)) return;
      clearTimeout(d.holdTimer);
      d.holdTimer = null;
      openLadder(d);
      return;
    }
    showLadder(d);
  });

  const endDrag = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    clearTimeout(d.holdTimer);
    clearTimeout(d.flickTimer);
    hideSpeedLadder();
    if (!d.swiping) {
      // Not a swipe: a press, decided here with the same leeway as the other control buttons (the
      // browser's click is lost when the finger slides a little)
      speedSwipeUsedUntil = Date.now() + 500;
      if (!cancelled && isForgivingTapRelease(btn, d.startX, d.startY, e)) actionCycleSpeed();
      return;
    }
    speedSwipeUsedUntil = Date.now() + 400;
    if (cancelled) return;
    const steps = speedStepsForGesture(e.clientY - d.startY, isFlickNow(d));
    if (steps) actionShiftSpeed(steps);
    // Opened by holding and let go without dragging: only looked, nothing to report
    else if (d.dragged) showGiantHud('↩️', '已取消調速', '', 'border-slate-500/90');
  };
  btn.addEventListener('pointerup', (e) => endDrag(e, false));
  btn.addEventListener('pointercancel', (e) => endDrag(e, true));
}

// ---- Forgiving taps on the big control buttons ----
// The browser's own click is lost as soon as the finger slides a little: from about 10 px on it takes
// the touch for the start of a scroll and sends no click. Pressed while walking, the finger nearly
// always slides that much, so the buttons seemed not to react. These buttons therefore handle the
// touch themselves: it counts as a press when the finger is lifted on the button or just beside it
// (TAP_SLOP_MARGIN_PX) and has not travelled further than TAP_MAX_TRAVEL_PX, which still tells a press
// apart from a real swipe across the screen. The press acts on lifting the finger, as a click does.
const TAP_SLOP_MARGIN_PX = 28;
const TAP_MAX_TRAVEL_PX = 64;

function isForgivingTapRelease(btn, startX, startY, e) {
  if (Math.hypot(e.clientX - startX, e.clientY - startY) > TAP_MAX_TRAVEL_PX) return false;
  const r = btn.getBoundingClientRect();
  return e.clientX >= r.left - TAP_SLOP_MARGIN_PX && e.clientX <= r.right + TAP_SLOP_MARGIN_PX
    && e.clientY >= r.top - TAP_SLOP_MARGIN_PX && e.clientY <= r.bottom + TAP_SLOP_MARGIN_PX;
}

// onTap runs for a press; onLongPress (optional) when the finger stays down longPressMs, and then the
// release is not a press. The browser's click is still listened to for the keyboard and for browsers
// without pointer events, and skipped right after a press that was already handled here.
function bindForgivingTap(id, onTap, { longPressMs = 0, onLongPress = null } = {}) {
  const btn = document.getElementById(id);
  if (!btn) return;
  let handledUntil = 0;
  btn.addEventListener('click', (e) => {
    if (handledUntil > Date.now()) {
      e.preventDefault();
      return;
    }
    onTap(e);
  });
  if (!window.PointerEvent) return;
  // Without this a small slide scrolls the page and cancels the touch before it is lifted
  btn.style.touchAction = 'none';
  // A press held a moment must not bring up the system's callout / context menu
  btn.style.webkitTouchCallout = 'none';
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  let press = null;

  btn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = { id: e.pointerId, startX: e.clientX, startY: e.clientY, longTimer: null, longFired: false };
    if (onLongPress && longPressMs > 0) {
      p.longTimer = setTimeout(() => {
        p.longTimer = null;
        if (press !== p) return;
        p.longFired = true;
        onLongPress();
      }, longPressMs);
    }
    press = p;
    try { btn.setPointerCapture(e.pointerId); } catch (err) {}
  });

  // Moved too far for a press: no long press either
  btn.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id || !press.longTimer) return;
    if (Math.hypot(e.clientX - press.startX, e.clientY - press.startY) > TAP_MAX_TRAVEL_PX) {
      clearTimeout(press.longTimer);
      press.longTimer = null;
    }
  });

  const finish = (e, cancelled) => {
    if (!press || e.pointerId !== press.id) return;
    const p = press;
    press = null;
    clearTimeout(p.longTimer);
    // The click that may still follow belongs to this touch: it was decided here
    handledUntil = Date.now() + 500;
    if (cancelled || p.longFired) return;
    if (isForgivingTapRelease(btn, p.startX, p.startY, e)) onTap(e);
  };
  btn.addEventListener('pointerup', (e) => finish(e, false));
  btn.addEventListener('pointercancel', (e) => finish(e, true));
}

// ==========================================
// SENTENCE LEVEL FEEDBACK: SWIPE RIGHT / LEFT ON THE SENTENCE CARD
// ==========================================
// Right = "這句輕鬆" (one level up), left = "這句吃力" (one level down); see SENTENCE_LEVELS.
// Sideways because up and down already scroll: the page when the phone is upright, the card itself
// when it is on its side. "touch-action: pan-y" keeps that scrolling with the browser and hands the
// sideways movement to the page, so the two never compete for the same touch.
// A swipe counts when the finger is lifted at least LEVEL_SWIPE_MIN_PX to the side of where it went
// down and has moved clearly more sideways than up or down; anything less stays a tap (a word lookup).
const LEVEL_SWIPE_MIN_PX = 70;
const LEVEL_SWIPE_SIDEWAYS_RATIO = 2;

function showLevelRuledHint(what) {
  showGiantHud('🎚️', '逐句自動調整開啟中', `${what}由每一句的等級決定；要自己選請先關閉逐句自動調整`, 'border-slate-500/90', 1800);
}

function bindSentenceLevelSwipe() {
  const zone = document.getElementById('subtitleTouchZone');
  if (!zone || !window.PointerEvent) return;
  zone.style.touchAction = 'pan-y';
  // Pinch zoom stays where the browser knows the combined value (an unknown value is ignored)
  zone.style.touchAction = 'pan-y pinch-zoom';
  let swipe = null;
  let swipeUsedUntil = 0;

  zone.addEventListener('pointerdown', (e) => {
    swipe = null;
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    // Not from the panels inside the card: their buttons and their own scrolling keep the touch
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('#aiExplainDrawer, #wordPracticePanel, button, input, textarea, select')) return;
    if (getWordPracticeView()) return;
    // Which sentence the feedback is about is settled now, when the finger goes down
    swipe = { id: e.pointerId, startX: e.clientX, startY: e.clientY, target: resolveLevelFeedbackTarget() };
  });

  const finish = (e, cancelled) => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.startX;
    const dy = e.clientY - swipe.startY;
    const target = swipe.target;
    swipe = null;
    if (cancelled) return;
    // The same touch was a hold-then-swipe (see bindLevelGestureMode): it has been counted there
    if (Date.now() - levelGestureConsumedAtMs < 200) return;
    if (Math.abs(dx) < LEVEL_SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * LEVEL_SWIPE_SIDEWAYS_RATIO) return;
    // The click some browsers still send when the finger is lifted must not look up a word
    swipeUsedUntil = Date.now() + 400;
    actionShiftSentenceLevel(dx > 0 ? 1 : -1, target);
  };
  zone.addEventListener('pointerup', (e) => finish(e, false));
  // The browser took the touch for scrolling
  zone.addEventListener('pointercancel', (e) => finish(e, true));

  zone.addEventListener('click', (e) => {
    if (swipeUsedUntil > Date.now()) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
}

// ---- Hold anywhere, then swipe anywhere ----
// The swipe on the sentence card has to start on the card, which is hard to hit without looking and
// moves when the page is scrolled. So one finger held still for LEVEL_HOLD_MS anywhere on the page
// (not on the docked control buttons, which have their own hold, nor in a window with text fields)
// opens a layer over the whole screen that only listens for the feedback: swipe right = "輕鬆",
// left = "吃力", from wherever the finger is. A note sounds when the layer opens. The swipe can follow
// in the same touch, without lifting the finger, or in a new touch after lifting it.
// The layer closes by itself LEVEL_MODE_IDLE_MS after the last touch, or at once with a tap.
// The feedback is about the sentence that was playing when the finger went down for the hold (see
// resolveLevelFeedbackTarget), not the one playing when the swipe ends.
const LEVEL_HOLD_MS = 1500;
// The finger may wobble this much during the hold; more is a scroll or a swipe, not a hold
const LEVEL_HOLD_SLOP_PX = 12;
const LEVEL_MODE_IDLE_MS = 3000;
// The layer has no other gesture to tell the swipe from, so it may be shorter and less straight
const LEVEL_MODE_SWIPE_MIN_PX = 50;
const LEVEL_MODE_SIDEWAYS_RATIO = 1.2;
const LEVEL_NO_HOLD_SELECTOR = '#controlDock, input, textarea, select, [contenteditable="true"], [id^="modal"], #levelGestureOverlay';
// When a touch ended as a hold-then-swipe, so the sentence card's own swipe does not count it again
let levelGestureConsumedAtMs = 0;

// ---- Double tap anywhere: the same layer, without the wait ----
// Two quick taps open the layer the moment the second one lands. The second tap may stay down and
// swipe at once (down, up, down, move), or be lifted and the swipe made afterwards: from the second
// landing on, the touch is treated exactly like a hold that has already run its time.
// Unlike a hold, the first tap is an ordinary tap before anyone can know a second one follows:
// - on a button (or anything else that acts on a tap) it stays a press, and so does a second quick
//   press: neither tap of a double tap may be on one;
// - on a word of the sentence it would look the word up: that lookup waits until the second tap can
//   no longer come (runUnlessDoubleTap), and is dropped when it does.
// The feedback is about the sentence that was playing when the FIRST tap landed.
// A tap: down and up within this time, without leaving LEVEL_HOLD_SLOP_PX
const LEVEL_TAP_MAX_MS = 300;
// The second tap lands within this time of the first one landing, and this close to it
const LEVEL_DOUBLE_TAP_MS = 400;
const LEVEL_DOUBLE_TAP_DIST_PX = 60;
const LEVEL_NO_TAP_SELECTOR = `${LEVEL_NO_HOLD_SELECTOR}, button, a, label, summary, [role="button"], .cursor-pointer, #aiExplainDrawer, #wordPracticePanel`;
// The tap that may become the first of a double tap: { downAtMs, x, y, target }
let levelFirstTap = null;
let pendingSingleTapTimer = null;

function cancelPendingSingleTap() {
  clearTimeout(pendingSingleTapTimer);
  pendingSingleTapTimer = null;
}

// Runs what a single tap does: at once, or, when that tap could still become a double tap, only
// after the time for the second tap has passed without one
function runUnlessDoubleTap(action) {
  cancelPendingSingleTap();
  const waitMs = levelFirstTap ? levelFirstTap.downAtMs + LEVEL_DOUBLE_TAP_MS - Date.now() : 0;
  if (waitMs <= 0) {
    action();
    return;
  }
  pendingSingleTapTimer = setTimeout(() => {
    pendingSingleTapTimer = null;
    action();
  }, waitMs + 20);
}

function bindLevelGestureMode() {
  const overlay = document.getElementById('levelGestureOverlay');
  if (!overlay || !window.PointerEvent) return;
  overlay.style.touchAction = 'none';
  let hold = null;          // the touch that may become, or has become, the opening hold
  let mode = null;          // { target, idleTimer } while the layer is open
  let overlayTouch = null;  // a touch that began on the open layer
  let swallowClickUntil = 0;

  const paintOverlay = () => {
    if (!mode) return;
    const index = mode.target && mode.target.pack === state.currentPack ? mode.target.pack.items.indexOf(mode.target.item) : -1;
    const item = index >= 0 ? mode.target.item : state.currentPack?.items?.[state.currentIndex];
    const shownIndex = index >= 0 ? index : state.currentIndex;
    const level = item ? sentenceLevelOf(item) : 0;
    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    setText('levelGestureTitle', `${shownIndex === state.currentIndex ? '這句' : '上一句'} #${formatIdx(shownIndex + 1)}・第 ${level} 級`);
    setText('levelGestureDetail', describeSentenceLevel(level));
  };

  const closeMode = () => {
    if (mode) clearTimeout(mode.idleTimer);
    mode = null;
    overlayTouch = null;
    overlay.classList.add('hidden');
  };

  // (Re)starts the countdown to closing; called when no finger is on the screen
  const keepModeOpen = () => {
    if (!mode) return;
    clearTimeout(mode.idleTimer);
    mode.idleTimer = setTimeout(closeMode, LEVEL_MODE_IDLE_MS);
  };

  // True when the movement was a feedback swipe (and was acted on)
  const applySwipe = (dx, dy) => {
    if (!mode) return false;
    if (Math.abs(dx) < LEVEL_MODE_SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * LEVEL_MODE_SIDEWAYS_RATIO) return false;
    actionShiftSentenceLevel(dx > 0 ? 1 : -1, mode.target);
    paintOverlay();
    return true;
  };

  const dropHold = () => {
    if (hold) clearTimeout(hold.timer);
    hold = null;
  };

  const arm = (h) => {
    h.timer = null;
    // "逐句自動調整" off: holding a finger on the page means nothing, as before
    if (hold !== h || levelFeedbackBlockedBy() !== '') {
      if (hold === h) hold = null;
      return;
    }
    h.armed = true;
    // The touch is a command now: what it rests on must not be clicked as well when it is lifted.
    // Limited in time in case the end of the touch never arrives.
    swallowClickUntil = Date.now() + 15000;
    mode = { target: h.target, idleTimer: null };
    paintOverlay();
    overlay.classList.remove('hidden');
    playCueTone('gestureOn');
  };

  window.addEventListener('pointerdown', (e) => {
    // Whatever this touch turns out to be, the tap before it is used up
    const firstTap = levelFirstTap;
    levelFirstTap = null;
    if (mode && !hold) return; // the open layer takes the touch itself
    if (!e.isPrimary) {
      // A second finger: a pinch, not a hold
      if (hold && !hold.armed) dropHold();
      return;
    }
    if (hold) {
      // A new first touch while the old one never ended (its end got lost)
      dropHold();
      swallowClickUntil = 0;
      if (mode) return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = e.target instanceof Element ? e.target : null;
    if (!el || el.closest(LEVEL_NO_HOLD_SELECTOR)) return;
    if (levelFeedbackBlockedBy() !== '') return;
    const now = Date.now();
    const tapOk = !el.closest(LEVEL_NO_TAP_SELECTOR);
    const isSecondTap = Boolean(tapOk && firstTap
      && now - firstTap.downAtMs <= LEVEL_DOUBLE_TAP_MS
      && Math.hypot(e.clientX - firstTap.x, e.clientY - firstTap.y) <= LEVEL_DOUBLE_TAP_DIST_PX);
    const h = {
      id: e.pointerId, x: e.clientX, y: e.clientY, armed: false, timer: null, downAtMs: now, tapOk,
      // A double tap is about the sentence its first tap landed on
      target: isSecondTap ? firstTap.target : resolveLevelFeedbackTarget()
    };
    hold = h;
    if (isSecondTap) {
      // What the first tap would have done on its own (a word lookup) is off
      cancelPendingSingleTap();
      arm(h);
      return;
    }
    h.timer = setTimeout(() => arm(h), LEVEL_HOLD_MS);
  }, true);

  window.addEventListener('pointermove', (e) => {
    if (!hold || e.pointerId !== hold.id || hold.armed) return;
    if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > LEVEL_HOLD_SLOP_PX) dropHold();
  }, true);

  const endHold = (e, cancelled) => {
    if (!hold || e.pointerId !== hold.id) return;
    const h = hold;
    dropHold();
    if (!h.armed) {
      // A short tap that stayed in place: a second one like it, soon and nearby, opens the layer
      if (!cancelled && h.tapOk && Date.now() - h.downAtMs <= LEVEL_TAP_MAX_MS
        && Math.hypot(e.clientX - h.x, e.clientY - h.y) <= LEVEL_HOLD_SLOP_PX) {
        levelFirstTap = { downAtMs: h.downAtMs, x: h.x, y: h.y, target: h.target };
      }
      return;
    }
    swallowClickUntil = Date.now() + 500;
    levelGestureConsumedAtMs = Date.now();
    if (!cancelled) applySwipe(e.clientX - h.x, e.clientY - h.y);
    keepModeOpen();
  };
  window.addEventListener('pointerup', (e) => endHold(e, false), true);
  window.addEventListener('pointercancel', (e) => endHold(e, true), true);

  // After the hold the same finger may swipe: the browser must not take that movement for scrolling.
  // (Which touches may scroll is otherwise decided when the finger goes down, before the hold is known.)
  document.addEventListener('touchmove', (e) => {
    if (hold && hold.armed && e.cancelable) e.preventDefault();
  }, { passive: false });
  // The second tap of a double tap is a command from the moment it lands (the pointer event that
  // opened the layer comes before this one): it neither scrolls nor clicks what is under it
  document.addEventListener('touchstart', (e) => {
    if (hold && hold.armed && e.cancelable) e.preventDefault();
  }, { passive: false });

  // Browsers that open a menu on a long press: not during the hold
  window.addEventListener('contextmenu', (e) => {
    if (hold) e.preventDefault();
  }, true);

  window.addEventListener('click', (e) => {
    if (swallowClickUntil > Date.now()) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);

  overlay.addEventListener('pointerdown', (e) => {
    if (!mode || !e.isPrimary || hold) return;
    overlayTouch = { id: e.pointerId, x: e.clientX, y: e.clientY };
    // The layer stays as long as a finger is on it
    clearTimeout(mode.idleTimer);
  });
  const endOverlayTouch = (e, cancelled) => {
    if (!overlayTouch || e.pointerId !== overlayTouch.id) return;
    const t = overlayTouch;
    overlayTouch = null;
    if (!mode) return;
    const dx = e.clientX - t.x;
    const dy = e.clientY - t.y;
    if (!cancelled && !applySwipe(dx, dy) && Math.hypot(dx, dy) <= LEVEL_HOLD_SLOP_PX) {
      // A tap: leave now. The click that follows must not reach what was under the layer.
      swallowClickUntil = Date.now() + 500;
      closeMode();
      return;
    }
    keepModeOpen();
  };
  overlay.addEventListener('pointerup', (e) => endOverlayTouch(e, false));
  overlay.addEventListener('pointercancel', (e) => endOverlayTouch(e, true));
}

// ==========================================
// SIDEWAYS PHONE: DRIVING VIEW
// ==========================================
// The layout itself is in styles.css, under the same media query. Sideways, the page is one screen
// that cannot scroll (sentence card + control buttons); the ☰ button puts the class "land-menu-open"
// on the body, which brings the header, the status cards and the repeat/gap bar back.
const LANDSCAPE_PHONE_QUERY = '(orientation: landscape) and (max-height: 500px)';

function setLandMenuOpen(open) {
  document.body.classList.toggle('land-menu-open', open);
  const btn = document.getElementById('btnLandMenu');
  if (btn) {
    btn.textContent = open ? '✕ 收起設定' : '☰';
    btn.setAttribute('aria-expanded', String(open));
  }
  // Open: the settings are at the top of the page. Closed: the page no longer scrolls, and a scroll
  // position left over from before must not stay.
  window.scrollTo(0, 0);
}

function bindLandscapeDrivingView() {
  safeOn('btnLandMenu', 'click', () => {
    setLandMenuOpen(!document.body.classList.contains('land-menu-open'));
  });

  // Every turn of the phone starts in the driving view: nothing to put right before driving off
  const query = window.matchMedia?.(LANDSCAPE_PHONE_QUERY);
  const onTurn = () => setLandMenuOpen(false);
  if (query?.addEventListener) query.addEventListener('change', onTurn);
  else if (query?.addListener) query.addListener(onTurn);

  // The AI answer opens under the sentence, inside the card's scrolling area: bring it into view
  const drawer = document.getElementById('aiExplainDrawer');
  if (drawer && typeof MutationObserver === 'function') {
    let wasHidden = drawer.classList.contains('hidden');
    new MutationObserver(() => {
      const hidden = drawer.classList.contains('hidden');
      if (wasHidden && !hidden && query?.matches) {
        drawer.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
      wasHidden = hidden;
    }).observe(drawer, { attributes: true, attributeFilter: ['class'] });
  }
}

// ==========================================
// EVENT BINDINGS & MODAL CONTROLLERS
// ==========================================
function bindAllEvents() {
  // The first tap anywhere, or key press, primes the built-in voice for the Chinese reading (see
  // primeGapSpeechOnGesture): done ahead of Play, the first clip need not wait for it
  const primeSpeechOnGesture = (e) => {
    if (e.isTrusted) primeGapSpeechOnGesture();
  };
  document.addEventListener('click', primeSpeechOnGesture, { capture: true, passive: true });
  document.addEventListener('keydown', primeSpeechOnGesture, { capture: true, passive: true });
  // The iPhone sends no click for a tap on an empty part of the page, so a finger lifted where it went
  // down counts as well. Only a short, still touch: iOS does not take a swipe, a scroll or a long
  // press as a user action, and a priming it ignored must not be remembered as done.
  const PRIME_TAP_MAX_TRAVEL_PX = 10;
  const PRIME_TAP_MAX_MS = 700;
  let primeTapPress = null; // { id, x, y, atMs } of the touch that may turn out to be a tap
  document.addEventListener('pointerdown', (e) => {
    primeTapPress = e.isPrimary ? { id: e.pointerId, x: e.clientX, y: e.clientY, atMs: Date.now() } : null;
  }, { capture: true, passive: true });
  document.addEventListener('pointercancel', () => { primeTapPress = null; }, { capture: true, passive: true });
  document.addEventListener('pointerup', (e) => {
    const press = primeTapPress;
    primeTapPress = null;
    if (!press || e.pointerId !== press.id) return;
    if (Date.now() - press.atMs > PRIME_TAP_MAX_MS) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > PRIME_TAP_MAX_TRAVEL_PX) return;
    primeSpeechOnGesture(e);
  }, { capture: true, passive: true });

  const masterAudio = document.getElementById('masterAudio');
  if (masterAudio) {
    masterAudio.addEventListener('ended', handleClipEnded);
  }

  // Main Controls
  bindForgivingTap('btnControlPrev', actionPrevSentence);
  bindForgivingTap('btnControlNext', actionNextSentence);
  bindForgivingTap('btnControlPlay', (e) => actionTogglePlayPause(describeUiEvent('點擊 #btnControlPlay', e)));
  safeOn('btnControlSpeed', 'click', (e) => {
    // The click the browser still sends at the end of a swipe is not a tap
    if (speedSwipeUsedUntil > Date.now()) {
      e.preventDefault();
      return;
    }
    actionCycleSpeed();
  });
  bindSpeedButtonSwipe();
  safeOn('cardSpeedQuick', 'click', actionCycleSpeed);
  safeOn('btnResetToFirst', 'click', actionResetToFirstSentence);



  // Repeat & Gap Buttons
  document.querySelectorAll('.repeat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const val = Number(btn.getAttribute('data-repeat'));
      if (val === 999) {
        actionToggleInfiniteLoop();
      } else if (state.adaptiveLevels) {
        showLevelRuledHint('重複次數');
      } else {
        state.repeatTarget = val;
        state.previousFiniteRepeatTarget = val;
        savePrefsSync();
        renderMainStage();
      }
    });
  });

  document.querySelectorAll('.gap-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.gapMode = btn.getAttribute('data-gap');
      savePrefsSync();
      renderMainStage();
    });
  });

  document.querySelectorAll('.zh-speak-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (state.adaptiveLevels) {
        showLevelRuledHint('唸中文');
        return;
      }
      const mode = btn.getAttribute('data-zh-speak');
      state.zhSpeakMode = ['first', 'every'].includes(mode) ? mode : 'off';
      savePrefsSync();
      renderMainStage();
      if (state.zhSpeakMode === 'off') return;
      const usingGemini = isGeminiZhTtsConfigured();
      if (!usingGemini && (!('speechSynthesis' in window) || !window.speechSynthesis)) {
        showGiantHud('🔇', '這個瀏覽器沒有內建語音', '可在 AI 設定填入 Gemini 金鑰改用 Gemini 中文語音', 'border-amber-400/90');
        return;
      }
      // Unlock <audio> elements / prime built-in voice (when needed) inside this user tap
      unlockZhTtsAudioForGesture();
      primeGapSpeech();
      if (usingGemini) prefetchUpcomingChineseTts();
      showGiantHud(
        '🗣️',
        state.zhSpeakMode === 'first' ? '每句第一遍唸中文' : '每一遍都唸中文',
        usingGemini
          ? '英文 → 留白跟讀 → Gemini 中文（失敗自動退回內建）'
          : '英文 → 留白跟讀 → 中文；沒有中譯的句子會略過',
        'border-violet-400/90'
      );
    });
  });

  safeOn('btnToggleAdaptive', 'click', actionToggleAdaptiveLevels);

  // Volume: the on-screen buttons step it directly (a tap is deliberate); the remote goes through
  // the volume mode instead
  registerVolumeCallbacks({ onChange: renderVolumeRow, getModeKeysHint: describeVolumeModeKeysHint });
  safeOn('btnVolumeDown', 'click', () => stepVolume(-1, { source: '螢幕按鈕' }));
  safeOn('btnVolumeUp', 'click', () => stepVolume(1, { source: '螢幕按鈕' }));

  bindSentenceLevelSwipe();
  bindLevelGestureMode();

  bindLandscapeDrivingView();

  // Stage Top Toolbar Buttons
  safeOn('btnAiExplain', 'click', (e) => actionAiExplainCurrentSentence(false, describeUiEvent('點擊 #btnAiExplain', e)));
  safeOn('badgeAiParsed', 'click', (e) => actionAiExplainCurrentSentence(false, describeUiEvent('點擊 #badgeAiParsed', e)));
  safeOn('btnForceReExplain', 'click', (e) => actionAiExplainCurrentSentence(true, describeUiEvent('點擊 #btnForceReExplain', e)));
  safeOn('btnSpeakChineseNote', 'click', speakChineseExplanationAloud);
  safeOn('btnCopyWithPrompt', 'click', actionCopySentenceWithAiPrompt);
  safeOn('btnCloseAiDrawer', 'click', () => {
    stopChineseExplanationAloud();
    document.getElementById('aiExplainDrawer')?.classList.add('hidden');
  });

  safeOn('btnCopySentence', 'click', (e) => triggerCopyCurrentSentence(describeUiEvent('點擊 #btnCopySentence', e)));
  safeOn('btnCaptureBugSnapshot', 'click', (e) => actionCaptureBugSnapshot(describeUiEvent('點擊 #btnCaptureBugSnapshot', e)));
  safeOn('btnToggleHardMark', 'click', actionToggleHardMark);
  safeOn('btnToggleTodoMark', 'click', () => {
    // The button shows the sentence on screen and marks that one (the key goes by what was just heard)
    const pack = state.currentPack;
    const item = pack?.items?.[state.currentIndex];
    if (item) setTodoMarkFor(pack, item, !item.todo);
  });
  safeOn('btnToggleHardOnly', 'click', actionToggleHardOnly);
  safeOn('btnToggleReviewOnly', 'click', actionToggleReviewOnly);

  // Word-by-word practice
  safeOn('btnWordPractice', 'click', (e) => { toggleWordPractice({ trigger: describeUiEvent('點擊 #btnWordPractice', e) }); });
  safeOn('btnWordSetStart', 'click', wordPracticeSetStart);
  safeOn('btnWordSetEnd', 'click', wordPracticeSetEnd);
  safeOn('btnWordReturn', 'click', wordPracticeReturnToStart);
  safeOn('btnWordClear', 'click', wordPracticeClearMarks);
  safeOn('btnWordExit', 'click', () => exitWordPractice());
  safeOn('btnWordDone', 'click', wordPracticeMarkDone);
  safeOn('btnResumePractice', 'click', actionResumeWordPractice);
  safeOn('wordSpeedChips', 'click', (e) => {
    const chip = e.target?.closest?.('[data-word-speed]');
    if (chip) wordPracticeSetSpeed(Number(chip.getAttribute('data-word-speed')));
  });
  safeOn('btnToggleSubMode', 'click', () => {
    const order = ['both', 'en', 'hide'];
    state.subMode = order[(order.indexOf(state.subMode) + 1) % order.length];
    savePrefsSync();
    renderMainStage();
  });

  // "接續練習": back to the sentence whose word-by-word practice was left unfinished, in whatever pack
  // it is, and straight into the practice with the marks and the speed it had. Everything happens
  // inside the tap, which iOS needs before the practice may play.
  function actionResumeWordPractice(e) {
    const target = getResumablePractice();
    if (!target) {
      showGiantHud('ℹ️', '沒有可以接續的逐字練習', '', 'border-sky-400/90');
      renderMainStage();
      return;
    }
    if (getWordPracticeView()) exitWordPractice({ silent: true });
    if (state.isPlaying) pausePlaybackInPlace('接續練習', { trigger: describeUiEvent('點擊 #btnResumePractice', e) });
    if (state.currentPack !== target.pack) {
      setReadyBackup(null);
      state.currentPack = target.pack;
    }
    state.currentIndex = target.index;
    state.repeatCountCurrent = 1;
    state.pausedOffsetSec = 0;
    document.getElementById('aiExplainDrawer')?.classList.add('hidden');
    savePrefsSync();
    enterWordPractice();
  }

  // Course Pack Selector & Delete
  safeOn('selectCoursePack', 'change', (e) => {
    const id = e.target.value;
    const found = state.packs.find(p => p.id === id);
    if (found) {
      // Packs only visited from the "待辦" list get their remembered progress back first
      endTodoVisit(false);
      pausePlaybackInPlace('切換教材', { trigger: describeUiEvent('變更 #selectCoursePack', e) });
      setReadyBackup(null);
      state.currentPack = found;
      state.currentIndex = Number(state.packProgressMap[found.id]) || 0;
      state.repeatCountCurrent = 1;
      state.pausedOffsetSec = 0;
      savePrefsSync();
      renderMainStage();
    }
    focusBtKeyCatcher();
  });

  // Deleting is irreversible, so it takes two taps: the first arms the button, the second (within 4s) deletes
  let deleteArmedPackId = null;
  let deleteArmTimerId = null;
  const disarmDeleteButton = () => {
    deleteArmedPackId = null;
    if (deleteArmTimerId) {
      clearTimeout(deleteArmTimerId);
      deleteArmTimerId = null;
    }
    document.getElementById('btnDeletePack')?.classList.remove('btn-delete-armed');
  };

  safeOn('btnDeletePack', 'click', async (e) => {
    if (!state.currentPack) {
      showGiantHud('ℹ️', '沒有教材可以刪除', '', 'border-sky-400/90');
      return;
    }
    const delId = state.currentPack.id;
    const delName = state.currentPack.name;
    if (deleteArmedPackId !== delId) {
      disarmDeleteButton();
      deleteArmedPackId = delId;
      document.getElementById('btnDeletePack')?.classList.add('btn-delete-armed');
      deleteArmTimerId = setTimeout(disarmDeleteButton, 4000);
      showGiantHud('🗑️', '再按一次確認刪除', `${state.currentPack.name}（刪除後無法復原）`, 'border-rose-400/90');
      return;
    }
    disarmDeleteButton();
    pausePlaybackInPlace('刪除教材', { trigger: describeUiEvent('點擊 #btnDeletePack', e) });
    await deletePackFromDB(delId);
    state.packs = state.packs.filter(p => p.id !== delId);
    delete state.packProgressMap[delId];
    // The last pack may have just gone: the stage then shows that there is none
    state.currentPack = state.packs[0] || null;
    state.currentIndex = state.currentPack ? (Number(state.packProgressMap[state.currentPack.id]) || 0) : 0;
    state.repeatCountCurrent = 1;
    state.pausedOffsetSec = 0;
    savePrefsSync();
    renderMainStage();
    showGiantHud('🗑️', '已刪除教材包', state.currentPack ? `${delName}｜已切換到 ${state.currentPack.name}` : `${delName}｜這台裝置上已經沒有教材`);
  });

  // Export the current pack as a backup ZIP.
  // Desktop and Android save it through a normal download. iOS has no reliable download for a home-screen
  // app, so there the file goes to the system share sheet ("Save to Files", AirDrop). The share sheet may
  // only be opened straight from a tap, and packing a large pack takes longer than iOS allows, so the
  // packed file is kept and the button turns green: the next tap opens the share sheet at once.
  const btnExportPack = document.getElementById('btnExportPack');
  let readyBackup = null;
  let readyBackupTimerId = null;
  let isBuildingBackup = false;

  const setReadyBackup = (backup) => {
    readyBackup = backup;
    if (readyBackupTimerId) clearTimeout(readyBackupTimerId);
    // The packed copy goes stale once notes change, and holds the whole pack in memory: drop it after 2 minutes
    readyBackupTimerId = backup ? setTimeout(() => setReadyBackup(null), 120000) : null;
    btnExportPack?.classList.toggle('btn-export-ready', Boolean(backup));
  };

  const isAppleTouchDevice = () =>
    /iPad|iPhone|iPod/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const canShareBackupFile = (file) => {
    try {
      return typeof File !== 'undefined' && file instanceof File
        && typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
        && navigator.canShare({ files: [file] });
    } catch (e) {
      return false;
    }
  };

  const downloadBackupViaLink = (backup) => {
    const url = URL.createObjectURL(backup.file);
    const a = document.createElement('a');
    a.href = url;
    a.download = backup.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  // Each export button has a slot: where its packed file is kept while waiting for a second tap,
  // and what that button is called in the messages
  const packBackupSlot = { setReady: (backup) => setReadyBackup(backup), buttonName: '綠色匯出鍵' };
  const libraryBackupSlot = { setReady: (backup) => setReadyLibraryBackup(backup), buttonName: '綠色的「儲存備份檔」' };

  // Must start synchronously inside the tap handler: navigator.share() is refused otherwise.
  // Returns 'saved' or 'waiting' (packed, needs one more tap).
  const deliverBackup = async (backup, slot = packBackupSlot) => {
    const sizeText = formatBytes(backup.sizeBytes);
    if (isAppleTouchDevice() && canShareBackupFile(backup.file)) {
      try {
        await navigator.share({ files: [backup.file] });
        slot.setReady(null);
        showGiantHud('📦', '備份已匯出', `${backup.fileName}（${sizeText}）`, 'border-emerald-400/90', 2500);
        return 'saved';
      } catch (err) {
        if (err?.name === 'AbortError') {
          slot.setReady(backup);
          showGiantHud('📦', '尚未儲存備份', `已關閉分享選單；再按一次${slot.buttonName}可重新選擇`, 'border-amber-400/90', 3000);
          return 'waiting';
        }
        if (err?.name === 'NotAllowedError') {
          slot.setReady(backup);
          showGiantHud('📦', '備份已打包好', `再按一次${slot.buttonName}，選「儲存到檔案」（${sizeText}）`, 'border-emerald-400/90', 5000);
          return 'waiting';
        }
        if (typeof window.logDiag === 'function') {
          window.logDiag('WARN', `分享選單無法開啟 (${err?.name || 'Error'})，改用下載連結匯出備份`);
        }
      }
    }
    downloadBackupViaLink(backup);
    slot.setReady(null);
    showGiantHud('⬇️', '已匯出備份 ZIP', `${backup.fileName}（${sizeText}）`, 'border-emerald-400/90', 2500);
    return 'saved';
  };

  safeOn('btnExportPack', 'click', async () => {
    // Keep hardware-key focus on the hidden catcher (iOS only grants it inside a tap)
    focusBtKeyCatcher();
    const pack = state.currentPack;
    if (!pack) {
      showGiantHud('ℹ️', '沒有教材可以匯出', '', 'border-sky-400/90');
      return;
    }
    if (isBuildingBackup) return;
    if (readyBackup && readyBackup.packId === pack.id) {
      await deliverBackup(readyBackup);
      return;
    }
    setReadyBackup(null);
    isBuildingBackup = true;
    if (btnExportPack) btnExportPack.disabled = true;
    showGiantHud('📦', '正在打包備份…', pack.name, 'border-sky-400/90', 60000);
    try {
      const built = await buildPackBackupZip(pack, (percent) => {
        const sub = document.getElementById('giantHudSub');
        if (sub) sub.textContent = `${pack.name}（${percent}%）`;
      });
      if (built.skippedAudioCount > 0 && typeof window.logDiag === 'function') {
        window.logDiag('WARN', `匯出備份時有 ${built.skippedAudioCount} 句的音檔格式無法寫入 ZIP，已略過音檔（文字仍保留）`);
      }
      await deliverBackup({ packId: pack.id, file: built.file, fileName: built.fileName, sizeBytes: built.sizeBytes });
    } catch (err) {
      if (typeof window.logDiag === 'function') {
        window.logDiag('ERROR', `匯出備份失敗：${err?.message || err}`);
      }
      showGiantHud('❌', '匯出備份失敗', err?.message || '請稍後再試', 'border-rose-400/90', 4000);
    } finally {
      isBuildingBackup = false;
      if (btnExportPack) btnExportPack.disabled = false;
    }
  });

  // Backup of the whole library (import workbench, tab B). Same two-step delivery as above on iOS:
  // packing takes longer than a tap allows, so the packed file waits for a second tap on the button.
  const btnExportAllPacks = document.getElementById('btnExportAllPacks');
  const libraryBackupStatusEl = document.getElementById('libraryBackupStatus');
  let readyLibraryBackup = null;
  let readyLibraryBackupTimerId = null;
  let isBuildingLibraryBackup = false;
  const setLibraryBackupStatus = (text) => {
    if (libraryBackupStatusEl) libraryBackupStatusEl.textContent = text;
  };

  const renderLibraryBackupButton = () => {
    if (!btnExportAllPacks) return;
    btnExportAllPacks.classList.toggle('btn-export-ready', Boolean(readyLibraryBackup));
    if (readyLibraryBackup) {
      btnExportAllPacks.textContent = `✅ 儲存備份檔（${formatBytes(readyLibraryBackup.sizeBytes)}）`;
      return;
    }
    const own = listPacksForLibraryBackup(state.packs);
    btnExportAllPacks.textContent = own.length
      ? `📦 備份全部教材（${own.length} 份，音檔約 ${formatBytes(estimateLibraryBackupBytes(state.packs))}）`
      : '📦 備份全部教材（還沒有自己的教材）';
  };

  const setReadyLibraryBackup = (backup) => {
    readyLibraryBackup = backup;
    if (readyLibraryBackupTimerId) clearTimeout(readyLibraryBackupTimerId);
    // The packed copy holds the whole library in memory a second time: drop it after 5 minutes
    readyLibraryBackupTimerId = backup
      ? setTimeout(() => {
        setReadyLibraryBackup(null);
        setLibraryBackupStatus('打包好的備份放太久，已清掉；需要時請再按一次備份。');
      }, 300000)
      : null;
    renderLibraryBackupButton();
  };

  // Called when the import workbench opens: the library may have changed since the last time
  refreshLibraryBackupCard = () => {
    if (isBuildingLibraryBackup) return;
    setReadyLibraryBackup(null);
    setLibraryBackupStatus('');
  };

  safeOn('btnExportAllPacks', 'click', async () => {
    focusBtKeyCatcher();
    if (isBuildingLibraryBackup) return;
    if (readyLibraryBackup) {
      const packed = readyLibraryBackup;
      const outcome = await deliverBackup(packed, libraryBackupSlot);
      if (outcome === 'saved') setLibraryBackupStatus(`✅ 已匯出 ${packed.fileName}`);
      return;
    }
    const own = listPacksForLibraryBackup(state.packs);
    if (!own.length) {
      setLibraryBackupStatus('還沒有教材可以備份。');
      showGiantHud('ℹ️', '還沒有教材', '沒有東西可以備份', 'border-sky-400/90');
      return;
    }
    const includeKeymap = Boolean(document.getElementById('chkBackupKeymap')?.checked);
    const includeLevels = Boolean(document.getElementById('chkBackupLevels')?.checked);
    const includeKeys = Boolean(document.getElementById('chkBackupKeys')?.checked);
    const backupPassword = document.getElementById('inputBackupPassword')?.value || '';
    const hasAnyKey = [state.aiConfig?.geminiKey, state.aiConfig?.groqKey, state.aiConfig?.openaiKey].some(Boolean);
    if (includeKeys && hasAnyKey && backupPassword.length < MIN_BACKUP_PASSWORD_LENGTH) {
      setLibraryBackupStatus(`要備份 AI 金鑰，請先在上面設一組密碼（至少 ${MIN_BACKUP_PASSWORD_LENGTH} 個字）；不想備份金鑰就取消勾選。`);
      showGiantHud('🔑', '請先設備份密碼', 'AI 金鑰要加密後才放進備份', 'border-amber-400/90', 3500);
      document.getElementById('inputBackupPassword')?.focus();
      return;
    }
    isBuildingLibraryBackup = true;
    if (btnExportAllPacks) btnExportAllPacks.disabled = true;
    setLibraryBackupStatus(`正在打包 ${own.length} 份教材，一次處理一份…（請不要關閉畫面）`);
    try {
      const settings = (includeKeymap || includeLevels || (includeKeys && hasAnyKey))
        ? await buildSettingsBackup({ includeKeymap, includeLevels, includeKeys, password: backupPassword })
        : null;
      // The pack being practised saves its position only on certain actions; take the live one
      const progressMap = { ...state.packProgressMap };
      if (state.currentPack) progressMap[state.currentPack.id] = state.currentIndex;
      const built = await buildLibraryBackupZip(state.packs, progressMap, (percent, info) => {
        setLibraryBackupStatus(info.packName
          ? `正在打包 (${info.packIndex}/${info.packCount}) ${info.packName}… 整體 ${percent}%（請不要關閉畫面）`
          : `正在收尾… ${percent}%`);
      }, { settingsText: settings?.text || '' });
      if (built.skippedAudioCount > 0 && typeof window.logDiag === 'function') {
        window.logDiag('WARN', `備份全部教材時有 ${built.skippedAudioCount} 句的音檔格式無法寫入 ZIP，已略過音檔（文字仍保留）`);
      }
      const summary = `${built.packCount} 份教材、共 ${built.itemCount} 句，${formatBytes(built.sizeBytes)}`
        + (settings ? `\n另含：${[settings.hasKeymap ? '按鍵設定' : '', settings.hasLevels ? '逐句等級設定' : '', settings.hasKeys ? 'AI 金鑰（已加密）' : ''].filter(Boolean).join('、')}` : '')
        + (includeKeys && !hasAnyKey ? '\n（這台裝置沒有填 AI 金鑰，所以沒有金鑰可備份）' : '')
        + (built.skippedAudioCount > 0 ? `\n⚠️ 有 ${built.skippedAudioCount} 句的音檔無法寫入，只備份了文字` : '');
      const outcome = await deliverBackup(
        { file: built.file, fileName: built.fileName, sizeBytes: built.sizeBytes },
        libraryBackupSlot
      );
      setLibraryBackupStatus(outcome === 'saved'
        ? `✅ 已匯出 ${built.fileName}\n${summary}`
        : `已打包好：${summary}\n請再按一次綠色的「儲存備份檔」，選「儲存到檔案」。`);
    } catch (err) {
      if (typeof window.logDiag === 'function') {
        window.logDiag('ERROR', `備份全部教材失敗：${err?.message || err}`);
      }
      setLibraryBackupStatus(`❌ 備份失敗：${err?.message || '請稍後再試'}`);
      showGiantHud('❌', '備份全部教材失敗', err?.message || '請稍後再試', 'border-rose-400/90', 4000);
    } finally {
      isBuildingLibraryBackup = false;
      if (btnExportAllPacks) btnExportAllPacks.disabled = false;
      renderLibraryBackupButton();
    }
  });

  // Modal: AI Settings
  const modalAi = document.getElementById('modalAiSettings');
  safeOn('btnOpenAiSettings', 'click', openAiSettingsModal);
  safeOn('btnDrawerOpenAiKey', 'click', openAiSettingsModal);
  safeOn('btnCloseAiSettings', 'click', () => {
    stopZhAudioPlayback('test');
    modalAi?.classList.add('hidden');
  });

  safeOn('selectZhTtsModel', 'change', syncZhTtsVoicePickerEnabled);

  const ZH_TTS_TEST_SAMPLE = '你好，這是 Gemini 中文語音測試，現在即使手機開著靜音鍵也能正常發聲。';
  let zhTtsTestSeq = 0;
  safeOn('btnTestZhTts', 'click', async () => {
    const btn = document.getElementById('btnTestZhTts');
    const st = document.getElementById('zhTtsStatusText');
    const setStatus = (text, tone = 'text-slate-400') => {
      if (!st) return;
      st.textContent = text;
      st.className = `text-[11px] font-bold ${tone}`;
    };
    if (getActiveZhAudioOwner() === 'test') {
      zhTtsTestSeq++;
      stopZhAudioPlayback('test');
      if (btn) btn.textContent = '🔊 試聽中文語音';
      setStatus('已停止試聽', 'text-slate-400');
      return;
    }

    unlockZhTtsAudioForGesture();
    const selectedModel = document.getElementById('selectZhTtsModel')?.value || ZH_TTS_DEFAULT_MODEL;
    const selectedVoice = document.getElementById('selectZhTtsVoice')?.value || ZH_TTS_DEFAULT_VOICE;
    const geminiKey = (document.getElementById('inputGeminiApiKey')?.value || '').trim();

    if (selectedModel === 'builtin') {
      if (!('speechSynthesis' in window) || !window.speechSynthesis) {
        setStatus('❌ 此瀏覽器不支援內建語音', 'text-rose-300');
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(ZH_TTS_TEST_SAMPLE);
        u.lang = 'zh-TW';
        window.speechSynthesis.speak(u);
        setStatus('🔊 已使用手機內建語音試聽（注意：iPhone 喇叭開靜音鍵時會無聲）', 'text-amber-300');
      } catch (e) {
        setStatus(`❌ 內建語音試聽失敗：${e?.message || '未知錯誤'}`, 'text-rose-300');
      }
      return;
    }

    if (!geminiKey) {
      setStatus('⚠️ 請先在下方填入 Google Gemini API Key 再試聽 Gemini 中文語音', 'text-amber-300');
      return;
    }

    const seq = ++zhTtsTestSeq;
    if (btn) btn.textContent = '⏳ 合成中...';
    setStatus(`⏳ 正在用 ${selectedModel}（${selectedVoice}）合成試聽音檔...`, 'text-sky-300');

    const res = await getOrSynthesizeZhTts(ZH_TTS_TEST_SAMPLE, {
      geminiKey,
      model: selectedModel,
      voice: selectedVoice,
      ignoreEngineSetting: true,
      bypassCooldown: true,
      waitTimeoutMs: 20000
    });
    if (seq !== zhTtsTestSeq) return;

    if (!res.ok || !res.wavBytes) {
      if (btn) btn.textContent = '🔊 試聽中文語音';
      setStatus(`❌ Gemini 試聽失敗：${res.reason || '請檢查金鑰或網路'}`, 'text-rose-300');
      return;
    }

    refreshZhTtsCacheStatsUI();
    renderAiSpendCard();
    if (btn) btn.textContent = '⏹️ 停止試聽';
    setStatus(
      `✅ ${res.fromCache ? '快取命中' : `合成成功 (${(res.elapsedMs / 1000).toFixed(2)}s)`}｜${res.model} / ${res.voice}（${res.durationSec.toFixed(1)}s），正在播放...`,
      'text-emerald-300'
    );
    playZhAudioClip(res.wavBytes, {
      owner: 'test',
      durationSec: res.durationSec,
      onEnded: () => {
        if (seq !== zhTtsTestSeq) return;
        if (btn) btn.textContent = '🔊 試聽中文語音';
        setStatus(`✅ 試聽完成（${res.model} / ${res.voice}）`, 'text-emerald-300');
      },
      onStop: () => {
        if (seq !== zhTtsTestSeq) return;
        if (btn) btn.textContent = '🔊 試聽中文語音';
      },
      onError: (errMsg) => {
        if (seq !== zhTtsTestSeq) return;
        if (btn) btn.textContent = '🔊 試聽中文語音';
        setStatus(`❌ 音檔播放失敗：${errMsg || '未知錯誤'}`, 'text-rose-300');
      }
    });
  });

  safeOn('btnClearZhTtsCache', 'click', async () => {
    stopZhAudioPlayback('test');
    await clearZhTtsCache();
    await refreshZhTtsCacheStatsUI();
    const st = document.getElementById('zhTtsStatusText');
    if (st) {
      st.textContent = '🗑️ 已清除本機所有中文語音快取（不影響教材音檔與翻譯文字）';
      st.className = 'text-[11px] font-bold text-slate-300';
    }
  });

  // Price corrections: saved on this device, they win over the table in prices.js
  const applyPriceSettings = (rateText, modelsText, doneText) => {
    const statusEl = document.getElementById('priceOverrideStatus');
    const { errors } = savePriceOverrides({ rateText, modelsText });
    if (errors.length) {
      if (statusEl) statusEl.textContent = `❌ 沒有儲存：\n${errors.join('\n')}`;
      return;
    }
    if (statusEl) statusEl.textContent = doneText;
    const rateInput = document.getElementById('inputUsdToTwd');
    if (rateInput) rateInput.value = describeUsdToTwdOverride();
    const overridesBox = document.getElementById('textareaPriceOverrides');
    if (overridesBox) overridesBox.value = describePriceOverridesText();
    renderAiSpendCard();
    refreshAiModelPickers(); // the prices shown beside each model
  };
  safeOn('btnSavePriceOverrides', 'click', () => {
    applyPriceSettings(
      document.getElementById('inputUsdToTwd')?.value,
      document.getElementById('textareaPriceOverrides')?.value,
      '✅ 已儲存。之後的花費估算會用這些單價（已經記錄的本月累計不會重算）'
    );
  });
  safeOn('btnResetPriceOverrides', 'click', () => {
    applyPriceSettings('', '', '✅ 已恢復程式內建的單價和匯率');
  });
  safeOn('btnToggleShowKey', 'click', () => {
    const g = document.getElementById('inputGeminiApiKey');
    const next = g.type === 'password' ? 'text' : 'password';
    g.type = next;
    document.getElementById('inputGroqApiKey').type = next;
    document.getElementById('inputOpenAiApiKey').type = next;
  });
  safeOn('btnSaveAiSettings', 'click', () => {
    stopZhAudioPlayback('test');
    const geminiKey = document.getElementById('inputGeminiApiKey').value;
    const groqKey = document.getElementById('inputGroqApiKey').value;
    const openaiKey = document.getElementById('inputOpenAiApiKey').value;
    const lookupKeyless = Boolean(document.getElementById('chkAiLookupKeyless')?.checked);
    const selectedZhTts = document.getElementById('selectZhTtsModel')?.value || ZH_TTS_DEFAULT_MODEL;
    const zhTtsEngine = selectedZhTts === 'builtin' ? 'builtin' : 'gemini';
    const zhTtsModel = selectedZhTts === 'builtin'
      ? (state.aiConfig?.zhTtsModel || ZH_TTS_DEFAULT_MODEL)
      : selectedZhTts;
    const zhTtsVoice = document.getElementById('selectZhTtsVoice')?.value || ZH_TTS_DEFAULT_VOICE;
    saveAiConfigSync({ geminiKey, groqKey, openaiKey, lookupKeyless, zhTtsEngine, zhTtsModel, zhTtsVoice });
    resetZhTtsRuntimeState();
    updateAiHeaderBadgeUI();
    // Whether a sentence counts as analysed depends on the keys (a key-less stand-in stops counting once a key is filled)
    renderMainStage();
    // Warm up Chinese TTS cache for current/next sentences if Gemini TTS is ready
    if (isGeminiZhTtsConfigured()) prefetchUpcomingChineseTts();
    // The import workbench may be open underneath (the transcribe button sends the user here for a key)
    if (!document.getElementById('modalImport')?.classList.contains('hidden')) loadAutoTranslateEngines();
    modalAi?.classList.add('hidden');
    showGiantHud('🔑', '已儲存 AI 設定', `中文語音：${describeZhTtsConfig()}`, 'border-violet-400/90');
  });
  safeOn('btnClearAiKeys', 'click', () => {
    stopZhAudioPlayback('test');
    document.getElementById('inputGeminiApiKey').value = '';
    document.getElementById('inputGroqApiKey').value = '';
    document.getElementById('inputOpenAiApiKey').value = '';
    const keylessBox = document.getElementById('chkAiLookupKeyless');
    if (keylessBox) keylessBox.checked = false;
    saveAiConfigSync({ geminiKey: '', groqKey: '', openaiKey: '', lookupKeyless: false });
    resetZhTtsRuntimeState();
    updateAiHeaderBadgeUI();
    renderMainStage();
    loadAutoTranslateEngines();
    document.getElementById('aiTestStatusText').textContent = '已清除金鑰，切換為免金鑰模式';
  });
  safeOn('btnTestAiConnection', 'click', async () => {
    const st = document.getElementById('aiTestStatusText');
    const geminiKey = document.getElementById('inputGeminiApiKey').value.trim();
    const groqKey = document.getElementById('inputGroqApiKey').value.trim();
    const openaiKey = document.getElementById('inputOpenAiApiKey').value.trim();
    st.textContent = '⏳ 測試連線中...';
    // Every filled key is tested (the values in the fields, saved or not); with none, the key-less translation
    const jobs = [];
    const test = (label, run) => jobs.push(run().then(
      (detail) => `✅ ${label}${detail ? ` (${detail})` : ''}`,
      (err) => `❌ ${label}：${String(err?.message || '失敗').slice(0, 90)}`
    ));
    if (geminiKey) test('Gemini', async () => (await callGeminiFlashConciseApi('請回答「連線成功」四個字。', geminiKey)).modelUsed);
    if (groqKey) test('Groq', async () => (await callGroqConciseApi('請回答「連線成功」四個字。', groqKey)).modelUsed);
    if (openaiKey) {
      // Reading the model list checks the key without spending anything
      test('OpenAI', async () => {
        const res = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${openaiKey}` } });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
        return '金鑰有效';
      });
    }
    if (jobs.length === 0) test('免金鑰翻譯', () => fetchFreeGoogleTranslateZhTW('Keep me posted.'));
    st.textContent = (await Promise.all(jobs)).join('｜');
  });

  // Modal: Sentence List
  const modalList = document.getElementById('modalSentenceList');
  // Deleting or merging a sentence takes two taps on its button (like deleting a pack): the first arms it for 4s
  let sentenceDeleteArmed = null; // { item, kind: 'delete' | 'merge', timerId, btn }
  let sentenceMergeBusy = false;
  let editingZhItem = null;
  let zhEditSaving = false;
  const armSentenceAction = (it, kind, btn) => {
    if (sentenceDeleteArmed && sentenceDeleteArmed.item === it && sentenceDeleteArmed.kind === kind) return true;
    disarmSentenceDelete();
    btn.classList.add('btn-delete-armed');
    sentenceDeleteArmed = { item: it, kind, btn, timerId: setTimeout(disarmSentenceDelete, 4000) };
    return false;
  };
  const disarmSentenceDelete = () => {
    if (!sentenceDeleteArmed) return;
    clearTimeout(sentenceDeleteArmed.timerId);
    sentenceDeleteArmed.btn?.classList.remove('btn-delete-armed');
    sentenceDeleteArmed = null;
  };
  const renderSentenceList = () => {
    disarmSentenceDelete();
    const container = document.getElementById('sentenceListContainer');
    if (!container) return;
    const prevScrollTop = container.scrollTop;
    container.innerHTML = '';
    const pack = state.currentPack;
    const items = pack?.items || [];
    const countBadge = document.getElementById('sentenceListCountBadge');
    if (countBadge) {
      if (items.length > 0) {
        countBadge.textContent = `${items.length} 句`;
        countBadge.classList.remove('hidden');
      } else {
        countBadge.textContent = '';
        countBadge.classList.add('hidden');
      }
    }
    let activeEditorInput = null;
    let activeEditorRow = null;
    items.forEach((it, idx) => {
      const active = idx === state.currentIndex;
      const isEditing = editingZhItem === it;
      const manual = isManualZh(it);
      const div = document.createElement('div');
      div.className = `px-3 py-2.5 sm:p-3 rounded-2xl border cursor-pointer transition space-y-2 ${active ? 'bg-sky-500/15 border-sky-400/90 text-white' : 'bg-slate-950/90 border-slate-800/90 hover:border-slate-700 text-slate-200'}`;
      if (active) div.dataset.currentSentence = '1';
      div.innerHTML = `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
          <div class="space-y-1 min-w-0 flex-1">
            <div class="text-[13px] sm:text-xs font-extrabold leading-snug break-words sm:truncate">${escapeHtml(it.en)}</div>
            <div class="text-xs sm:text-[11px] leading-snug flex flex-wrap sm:flex-nowrap items-center gap-1.5 min-w-0">
              <span data-zh-text="1" class="min-w-0 break-words sm:truncate ${it.zh ? 'text-sky-400/95' : 'text-slate-500 italic'}">${escapeHtml(it.zh || '（尚無中譯）')}</span>
              ${manual ? '<span data-zh-manual-badge="1" class="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold shrink-0 leading-none">手動</span>' : ''}
            </div>
          </div>
          <div class="flex items-center justify-between sm:justify-end gap-2 pt-2 border-t ${active ? 'border-sky-400/25' : 'border-slate-800/70'} sm:border-t-0 sm:pt-0 shrink-0">
            <span class="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded-md shrink-0 ${active ? 'bg-sky-400/20 text-sky-200' : 'bg-slate-800/90 text-slate-400'}">#${formatIdx(idx + 1)}</span>
            <div class="flex items-center gap-1.5">
              <button type="button" data-edit-zh="1" title="編輯這一句的中文字幕" class="w-8 h-8 rounded-lg sm:rounded-xl border text-xs shrink-0 flex items-center justify-center transition ${isEditing ? 'bg-sky-500/25 border-sky-400 text-sky-200' : 'bg-slate-900/90 border-slate-700/90 text-slate-400 hover:text-sky-300 hover:border-sky-500/50'}"><i class="fa-solid fa-pen"></i></button>
              <button type="button" data-hard-star="1" title="標記 / 取消難句" class="w-8 h-8 rounded-lg sm:rounded-xl border text-xs shrink-0 flex items-center justify-center transition"></button>
              <button type="button" data-mastered-mark="1" title="標記 / 取消「練好了」（總複習會播放的句子）" class="w-8 h-8 rounded-lg sm:rounded-xl border text-xs shrink-0 flex items-center justify-center transition"></button>
              <span class="w-px h-4 bg-slate-800 mx-0.5" aria-hidden="true"></span>
              ${idx < items.length - 1 ? '<button type="button" data-merge-next="1" title="和下一句合併成一句（聲音和字幕一起接起來，按兩下確認）" class="w-8 h-8 rounded-lg sm:rounded-xl border text-xs shrink-0 flex items-center justify-center transition bg-slate-900/90 border-slate-700/90 text-slate-400 hover:text-sky-300 hover:border-sky-500/50"><i class="fa-solid fa-link"></i></button>' : '<span class="hidden sm:inline-block w-8 h-8 shrink-0"></span>'}
              <button type="button" data-delete-sentence="1" title="刪除這一句（聲音和字幕一起刪，按兩下確認）" class="w-8 h-8 rounded-lg sm:rounded-xl border text-xs shrink-0 flex items-center justify-center transition bg-slate-900/90 border-slate-700/90 text-slate-400 hover:text-rose-300 hover:border-rose-500/50"><i class="fa-regular fa-trash-can"></i></button>
            </div>
          </div>
        </div>
        ${isEditing ? `
        <div data-zh-editor="1" class="pt-2 border-t border-slate-800/90 space-y-2 cursor-default">
          <textarea data-zh-input="1" rows="2" maxlength="1000" placeholder="輸入中文字幕（留空儲存可清除中譯，方便之後重新翻譯）" class="w-full bg-slate-900 border border-sky-500/60 rounded-xl px-2.5 py-1.5 text-base text-white focus:outline-none focus:border-sky-400"></textarea>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-[11px] text-slate-400">存成手動中譯後，AI 簡答與整包重翻預設保留</span>
            <div class="flex items-center gap-1.5 ml-auto shrink-0">
              <button type="button" data-zh-cancel="1" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold">取消</button>
              <button type="button" data-zh-save="1" class="px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black">💾 儲存</button>
            </div>
          </div>
        </div>` : ''}
      `;
      const editBtn = div.querySelector('[data-edit-zh]');
      editBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        disarmSentenceDelete();
        if (editingZhItem === it) {
          editingZhItem = null;
          renderSentenceList();
          focusBtKeyCatcher();
        } else {
          editingZhItem = it;
          renderSentenceList();
        }
      });
      if (isEditing) {
        const editorBox = div.querySelector('[data-zh-editor]');
        const inputEl = div.querySelector('[data-zh-input]');
        const cancelBtn = div.querySelector('[data-zh-cancel]');
        const saveBtn = div.querySelector('[data-zh-save]');
        editorBox?.addEventListener('click', (e) => e.stopPropagation());
        if (inputEl) {
          inputEl.value = it.zh || '';
          activeEditorInput = inputEl;
          activeEditorRow = div;
        }
        const cancelZhEdit = () => {
          editingZhItem = null;
          renderSentenceList();
          focusBtKeyCatcher();
        };
        const saveZhEdit = async () => {
          if (zhEditSaving || !inputEl) return;
          const nextZh = inputEl.value.replace(/\r?\n+/g, ' ').trim();
          const prevZh = String(it.zh || '').trim();
          editingZhItem = null;
          if (nextZh === prevZh) {
            renderSentenceList();
            focusBtKeyCatcher();
            return;
          }
          zhEditSaving = true;
          it.zh = nextZh;
          it.zhSource = nextZh ? MANUAL_ZH_SOURCE : '';
          renderSentenceList();
          if (state.currentPack === pack) renderMainStage();
          focusBtKeyCatcher();
          try {
            if (state.packs.includes(pack)) {
              const saved = await savePackToDB(pack);
              if (!saved) {
                playCueTone('denied');
                showGiantHud('⚠️', '中文字幕沒有存進裝置', '重新整理後會恢復原本內容（詳見診斷紀錄）', 'border-rose-400/90');
              }
            }
          } finally {
            zhEditSaving = false;
          }
        };
        cancelBtn?.addEventListener('click', (e) => { e.stopPropagation(); cancelZhEdit(); });
        saveBtn?.addEventListener('click', (e) => { e.stopPropagation(); saveZhEdit(); });
        inputEl?.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            cancelZhEdit();
          } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            saveZhEdit();
          }
        });
      }
      const mergeBtn = div.querySelector('[data-merge-next]');
      mergeBtn?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!editingZhItem) focusBtKeyCatcher();
        if (sentenceMergeBusy) return;
        if (!armSentenceAction(it, 'merge', mergeBtn)) {
          showGiantHud('🔗', `再按一次合併 #${formatIdx(idx + 1)} 和 #${formatIdx(idx + 2)}`, '聲音和字幕接成一句，AI 解說要重新產生', 'border-sky-400/90');
          return;
        }
        disarmSentenceDelete();
        const at = state.currentPack === pack ? pack.items.indexOf(it) : -1;
        if (at < 0 || at >= pack.items.length - 1) { renderSentenceList(); return; }
        sentenceMergeBusy = true;
        mergeBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
        let result;
        try {
          // A word practice of either half would no longer match the joined clip
          noteSentencesMerged(pack.id, at);
          result = await mergeSentenceWithNext(at);
        } finally {
          sentenceMergeBusy = false;
        }
        editingZhItem = null;
        renderSentenceList();
        renderCoursePackDropdown();
        if (!result.ok) {
          playCueTone('denied');
          const why = result.reason === 'no-audio' ? '其中一句沒有音檔'
            : result.reason === 'audio' ? '音檔無法解碼（詳見診斷紀錄）'
            : '教材在合併時變動了，請再試一次';
          if (result.error) console.warn('[merge sentences]', result.error);
          showGiantHud('⚠️', '沒有合併', why, 'border-rose-400/90');
          return;
        }
        if (result.saved === false) {
          playCueTone('denied');
          showGiantHud('⚠️', '合併沒有存進裝置', '重新整理後會變回兩句（詳見診斷紀錄）', 'border-rose-400/90');
        } else {
          showGiantHud('🔗', `已合併成 #${formatIdx(result.index + 1)}`, `這份教材剩 ${pack.items.length} 句`, 'border-sky-400/90');
        }
      });
      const deleteBtn = div.querySelector('[data-delete-sentence]');
      deleteBtn?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!editingZhItem) focusBtKeyCatcher();
        if (pack.items.length <= 1) {
          playCueTone('denied');
          showGiantHud('ℹ️', '這是最後一句', '要整份刪除請用上方的教材包刪除鈕', 'border-sky-400/90');
          return;
        }
        if (sentenceMergeBusy) return;
        if (!armSentenceAction(it, 'delete', deleteBtn)) {
          showGiantHud('🗑️', `再按一次刪除 #${formatIdx(idx + 1)}`, '聲音和字幕一起刪，刪除後無法復原', 'border-rose-400/90');
          return;
        }
        disarmSentenceDelete();
        // The list may be stale if the pack changed meanwhile: find the sentence by identity
        const at = state.currentPack === pack ? pack.items.indexOf(it) : -1;
        if (at < 0) { renderSentenceList(); return; }
        noteSentenceDeleted(pack.id, at);
        const result = await deleteSentenceAt(at);
        if (editingZhItem === it) editingZhItem = null;
        renderSentenceList();
        renderCoursePackDropdown();
        if (!result.ok) return;
        if (result.saved === false) {
          playCueTone('denied');
          showGiantHud('⚠️', '刪除沒有存進裝置', '重新整理後這一句會回來（詳見診斷紀錄）', 'border-rose-400/90');
        } else {
          showGiantHud('🗑️', `已刪除 #${formatIdx(at + 1)}`, `這份教材剩 ${pack.items.length} 句`, 'border-rose-400/90');
        }
      });
      const starBtn = div.querySelector('[data-hard-star]');
      const paintStar = () => {
        if (!starBtn) return;
        starBtn.innerHTML = it.hard ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star"></i>';
        starBtn.className = `w-8 h-8 rounded-lg sm:rounded-xl border text-xs shrink-0 flex items-center justify-center transition ${it.hard ? 'bg-amber-400/20 border-amber-400/60 text-amber-300' : 'bg-slate-900/90 border-slate-700/90 text-slate-400 hover:text-amber-300 hover:border-amber-500/40'}`;
      };
      paintStar();
      starBtn?.addEventListener('click', (e) => {
        // Marking from the list must not jump to that sentence
        e.stopPropagation();
        if (!editingZhItem) focusBtKeyCatcher();
        toggleHardMarkAt(idx, false);
        paintStar();
      });
      const masteredBtn = div.querySelector('[data-mastered-mark]');
      const paintMastered = () => {
        if (!masteredBtn) return;
        masteredBtn.innerHTML = it.mastered ? '<i class="fa-solid fa-circle-check"></i>' : '<i class="fa-regular fa-circle-check"></i>';
        masteredBtn.className = `w-8 h-8 rounded-lg sm:rounded-xl border text-xs shrink-0 flex items-center justify-center transition ${it.mastered ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300' : 'bg-slate-900/90 border-slate-700/90 text-slate-400 hover:text-emerald-300 hover:border-emerald-500/40'}`;
      };
      paintMastered();
      masteredBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!editingZhItem) focusBtKeyCatcher();
        setMasteredMarkAt(idx, !it.mastered, false);
        paintMastered();
      });
      div.addEventListener('click', () => {
        if (editingZhItem === it) return;
        editingZhItem = null;
        state.currentIndex = idx;
        markManualSentenceJump();
        state.repeatCountCurrent = 1;
        state.pausedOffsetSec = 0;
        savePrefsSync();
        modalList?.classList.add('hidden');
        focusBtKeyCatcher();
        playCurrentSentenceClip(false, 0);
      });
      container.appendChild(div);
    });
    container.scrollTop = prevScrollTop;
    if (activeEditorInput) {
      blurBtKeyCatcher();
      try {
        activeEditorRow?.scrollIntoView({ block: 'nearest' });
        activeEditorInput.focus({ preventScroll: true });
        const len = activeEditorInput.value.length;
        activeEditorInput.setSelectionRange(len, len);
      } catch (e) {
        try { activeEditorInput.focus(); } catch (err) {}
      }
    }
  };
  // Scrolls the list (only the list, not the page) so the sentence being played sits in the middle
  const scrollSentenceListToCurrent = () => {
    const container = document.getElementById('sentenceListContainer');
    const row = container?.querySelector('[data-current-sentence]');
    if (!container || !row) return;
    const offset = row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    container.scrollTop = Math.max(0, offset - (container.clientHeight - row.offsetHeight) / 2);
  };
  // ----- "待辦" list: the sentences set aside while listening, across all packs -----
  const modalTodo = document.getElementById('modalTodoList');
  // Looking into a sentence moves the player to it, which also overwrites the remembered progress of
  // its pack. Where the listener was before the first move, and the progress of every pack touched
  // since, are kept here so that "回原本位置" (or picking a pack by hand) puts all of it back.
  let todoReturnPoint = null; // { pack, index, progress: Map(packId -> progress before the visit) }

  const goToTodoSentence = (pack, item) => {
    const index = pack.items.indexOf(item);
    if (index < 0 || !allPacksForMarks().includes(pack)) return false;
    if (getWordPracticeView()) exitWordPractice({ silent: true });
    if (state.isPlaying) pausePlaybackInPlace('查看待辦句子', { trigger: `待辦清單跳至 #${index + 1}` });
    const moving = state.currentPack !== pack || state.currentIndex !== index;
    if (moving && !todoReturnPoint && state.currentPack) {
      todoReturnPoint = {
        pack: state.currentPack,
        index: state.currentIndex,
        progress: new Map([[state.currentPack.id, state.currentIndex]])
      };
    }
    if (todoReturnPoint && !todoReturnPoint.progress.has(pack.id)) {
      todoReturnPoint.progress.set(pack.id, Number(state.packProgressMap[pack.id]) || 0);
    }
    if (state.currentPack !== pack) {
      setReadyBackup(null);
      state.currentPack = pack;
    }
    state.currentIndex = index;
    markManualSentenceJump();
    state.repeatCountCurrent = 1;
    state.pausedOffsetSec = 0;
    document.getElementById('aiExplainDrawer')?.classList.add('hidden');
    savePrefsSync();
    renderCoursePackDropdown();
    renderMainStage();
    return true;
  };

  // Ends the visit: the remembered progress goes back to what it was; with goBack the player returns
  // to the sentence it was on as well. Returns false when there was nothing to go back to.
  const endTodoVisit = (goBack) => {
    const point = todoReturnPoint;
    todoReturnPoint = null;
    if (!point) return false;
    point.progress.forEach((progress, packId) => {
      if (state.packs.some((p) => p.id === packId)) state.packProgressMap[packId] = progress;
    });
    if (!goBack) return true;
    if (!allPacksForMarks().includes(point.pack) || !point.pack.items.length) {
      savePrefsSync();
      return false;
    }
    if (getWordPracticeView()) exitWordPractice({ silent: true });
    if (state.isPlaying) pausePlaybackInPlace('回到原本位置', { trigger: '待辦清單回原本位置' });
    if (state.currentPack !== point.pack) {
      setReadyBackup(null);
      state.currentPack = point.pack;
    }
    state.currentIndex = Math.min(point.index, point.pack.items.length - 1);
    markManualSentenceJump();
    state.repeatCountCurrent = 1;
    state.pausedOffsetSec = 0;
    document.getElementById('aiExplainDrawer')?.classList.add('hidden');
    savePrefsSync();
    renderCoursePackDropdown();
    renderMainStage();
    return true;
  };

  const TODO_ROW_BTN = 'px-2.5 py-1.5 rounded-xl border font-bold transition';
  const buildTodoRow = (pack, it) => {
    const idx = pack.items.indexOf(it);
    const isHere = pack === state.currentPack && idx === state.currentIndex;
    const row = document.createElement('div');
    row.className = `p-3 rounded-2xl border space-y-2 ${isHere ? 'bg-sky-500/10 border-sky-400/60' : 'bg-slate-950 border-slate-800'}`;
    row.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="text-sm font-extrabold text-white break-words">${escapeHtml(it.en)}</div>
          ${it.zh ? `<div class="text-xs text-sky-400 break-words">${escapeHtml(it.zh)}</div>` : ''}
        </div>
        <span class="font-mono text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">#${formatIdx(idx + 1)}</span>
      </div>
      <textarea data-todo-note="1" rows="2" maxlength="2000" placeholder="想查什麼、想做什麼？（可以留空）" class="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-base text-white focus:outline-none focus:border-fuchsia-400"></textarea>
      <div class="flex flex-wrap items-center gap-1.5 text-xs">
        <button type="button" data-todo-jump="1" title="跳到這一句並播放" class="${TODO_ROW_BTN} bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200">▶️ 跳到這句</button>
        <button type="button" data-todo-ai="1" title="跳到這一句，並開啟 AI 簡答" class="${TODO_ROW_BTN} bg-violet-500/20 hover:bg-violet-500/30 border-violet-400/60 text-violet-200">💡 AI 簡答</button>
        <button type="button" data-todo-live="1" title="跳到這一句，並用 GPT-Live 語音問這一句" class="${TODO_ROW_BTN} bg-cyan-500/20 hover:bg-cyan-500/30 border-cyan-400/60 text-cyan-200">🗣️ Live 問這句</button>
        <button type="button" data-todo-done="1" title="處理完了：移出待辦清單，寫下的內容一併清掉" class="${TODO_ROW_BTN} ml-auto bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/60 text-emerald-200">✅ 完成</button>
      </div>
    `;

    const noteEl = row.querySelector('[data-todo-note]');
    noteEl.value = it.todoNote || '';
    let noteTimerId = null;
    const saveNote = async () => {
      clearTimeout(noteTimerId);
      noteTimerId = null;
      const text = noteEl.value.trim();
      if (text === (it.todoNote || '')) return;
      it.todoNote = text;
      if (!state.packs.includes(pack)) return;
      const saved = await savePackToDB(pack);
      if (!saved) {
        playCueTone('denied');
        showGiantHud('⚠️', '待辦的內容沒有存進裝置', '重新整理後會遺失（詳見診斷紀錄）', 'border-rose-400/90');
      }
    };
    // Stored a moment after the typing stops, and at once when the field is left
    noteEl.addEventListener('input', () => {
      clearTimeout(noteTimerId);
      noteTimerId = setTimeout(saveNote, 900);
    });
    noteEl.addEventListener('change', saveNote);

    const openOnStage = async (then) => {
      await saveNote();
      if (!goToTodoSentence(pack, it)) {
        renderTodoList();
        return;
      }
      modalTodo?.classList.add('hidden');
      then();
    };
    row.querySelector('[data-todo-jump]').addEventListener('click', () => openOnStage(() => playCurrentSentenceClip(false, 0)));
    row.querySelector('[data-todo-ai]').addEventListener('click', () => openOnStage(() => actionAiExplainCurrentSentence(false)));
    row.querySelector('[data-todo-live]').addEventListener('click', () => openOnStage(() => openGptLiveAndExplainCurrentSentence({ forceExplain: true })));

    // "完成" drops what was written too, so with something written it takes a second tap
    const doneBtn = row.querySelector('[data-todo-done]');
    let doneArmedUntil = 0;
    doneBtn.addEventListener('click', async () => {
      if (noteEl.value.trim() && Date.now() > doneArmedUntil) {
        doneArmedUntil = Date.now() + 4000;
        doneBtn.textContent = '再按一次移出';
        setTimeout(() => {
          if (Date.now() >= doneArmedUntil) doneBtn.textContent = '✅ 完成';
        }, 4100);
        return;
      }
      clearTimeout(noteTimerId);
      await setTodoMarkFor(pack, it, false, { showHud: false, clearNote: true });
      renderTodoList();
    });
    return row;
  };

  const renderTodoList = () => {
    const box = document.getElementById('todoListContainer');
    if (!box) return;
    box.innerHTML = '';
    let total = 0;
    allPacksForMarks().forEach((pack) => {
      const marked = (pack.items || []).filter((it) => it && it.todo);
      if (!marked.length) return;
      total += marked.length;
      const head = document.createElement('div');
      head.className = 'pt-1 text-xs font-black text-fuchsia-300 break-words';
      head.textContent = `${pack.name || '未命名教材'}（${marked.length} 句）`;
      box.appendChild(head);
      marked.forEach((it) => box.appendChild(buildTodoRow(pack, it)));
    });
    if (!total) {
      const empty = document.createElement('div');
      empty.className = 'p-4 rounded-2xl bg-slate-950 border border-slate-800 text-xs text-slate-400 leading-relaxed';
      empty.textContent = '目前沒有待辦句子。播放時按「📌 待辦」或你綁定的按鍵，那一句就會收到這裡。';
      box.appendChild(empty);
    }
    const title = document.getElementById('todoListTitle');
    if (title) title.textContent = `🗂️ 待辦句子（${total}）`;
    const point = todoReturnPoint;
    const stillAway = point && (state.currentPack !== point.pack || state.currentIndex !== point.index);
    document.getElementById('btnTodoReturn')?.classList.toggle('hidden', !stillAway);
  };

  safeOn('btnOpenTodoList', 'click', () => {
    renderTodoList();
    modalTodo?.classList.remove('hidden');
  });
  safeOn('btnCloseTodoList', 'click', () => modalTodo?.classList.add('hidden'));
  safeOn('btnTodoReturn', 'click', () => {
    const point = todoReturnPoint;
    const back = endTodoVisit(true);
    modalTodo?.classList.add('hidden');
    if (back) {
      showGiantHud('↩️', '回到原本位置', `${point.pack.name || ''} 第 #${formatIdx(state.currentIndex + 1)} 句`, 'border-sky-400/90');
    }
  });

  const setSentenceListHelpOpen = (open) => {
    const box = document.getElementById('sentenceListHelpBox');
    const btn = document.getElementById('btnSentenceListHelp');
    box?.classList.toggle('hidden', !open);
    if (btn) {
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.classList.toggle('bg-sky-500/20', open);
      btn.classList.toggle('border-sky-400/60', open);
      btn.classList.toggle('text-sky-200', open);
      btn.classList.toggle('bg-slate-800/80', !open);
      btn.classList.toggle('border-slate-700/80', !open);
      btn.classList.toggle('text-slate-400', !open);
    }
  };
  safeOn('btnSentenceListHelp', 'click', () => {
    const box = document.getElementById('sentenceListHelpBox');
    setSentenceListHelpOpen(Boolean(box?.classList.contains('hidden')));
  });
  safeOn('btnOpenSentenceList', 'click', () => {
    editingZhItem = null;
    setSentenceListHelpOpen(false);
    renderSentenceList();
    modalList?.classList.remove('hidden');
    // The rows only have a size once the modal is shown
    scrollSentenceListToCurrent();
  });
  safeOn('btnCloseSentenceList', 'click', () => {
    disarmSentenceDelete();
    editingZhItem = null;
    setSentenceListHelpOpen(false);
    modalList?.classList.add('hidden');
    focusBtKeyCatcher();
  });

  // Modal: Whole-pack Chinese translation
  const modalPackTranslate = document.getElementById('modalPackTranslate');
  let packTranslateEngines = [];
  let packTranslateRunning = false;
  let packTranslateCancelRequested = false;
  let packTranslateOpenToken = 0;

  const packTranslateEl = (id) => document.getElementById(id);

  // Model picker under the "translate after transcription" checkbox. It shows and changes the same
  // remembered choice the pack translation window uses, so the two always agree.
  let autoTranslateEngines = [];
  let autoTranslateLoadToken = 0;

  function renderAutoTranslateModelSelect(emptyText) {
    const selectEl = document.getElementById('selectAutoTranslateModel');
    if (!selectEl) return;
    const engines = autoTranslateEngines;
    if (engines.length === 0) {
      selectEl.innerHTML = `<option value="">${escapeHtml(emptyText || '沒有可用的翻譯模型（需要 OpenAI 或 Gemini 金鑰）')}</option>`;
      selectEl.disabled = true;
      return;
    }
    // The model the translation pass would use right now: the remembered one, otherwise the strongest
    const chosen = pickAutoTranslationEngine(engines);
    // Nothing is picked on the user's behalf when only an open-source model is available
    selectEl.innerHTML = (chosen ? '' : '<option value="" selected>不自動翻譯（只有開源模型可用，中文較弱；要用請自己選）</option>') + engineOptionGroupsHtml(engines, chosen);
    selectEl.disabled = !document.getElementById('chkAutoTranslateAfterTranscribe')?.checked;
  }

  // One block per provider, each strongest first
  function engineOptionGroupsHtml(engines, chosen) {
    const providers = [...new Set(engines.map((e) => e.provider))];
    return providers.map((provider) => {
      const group = engines.filter((e) => e.provider === provider);
      const options = group.map((e) => `<option value="${escapeHtml(e.id)}" ${e === chosen ? 'selected' : ''}>${escapeHtml(`${e.model}｜${e.tierLabel}${e === engines[0] ? '・建議' : ''}`)}</option>`).join('');
      return `<optgroup label="${escapeHtml(group[0].providerLabel)}">${options}</optgroup>`;
    }).join('');
  }

  // The same choice, shown in the AI settings window. It lists the models of the saved keys.
  function renderAiSettingsModelSelect(emptyText) {
    const selectEl = document.getElementById('selectAiChatModel');
    if (!selectEl) return;
    const engines = autoTranslateEngines;
    if (engines.length === 0) {
      selectEl.innerHTML = `<option value="">${escapeHtml(emptyText || '填入金鑰並儲存後，這裡會列出可用的模型')}</option>`;
      selectEl.disabled = true;
      return;
    }
    const chosen = findPreferredEngine(engines);
    selectEl.innerHTML = (chosen ? '' : '<option value="" selected>還沒選過（翻譯用最強的模型，查詢用「品質好、速度快」的模型）</option>') + engineOptionGroupsHtml(engines, chosen);
    selectEl.disabled = false;
  }

  async function loadAutoTranslateEngines() {
    const token = ++autoTranslateLoadToken;
    if (autoTranslateEngines.length === 0) {
      renderAutoTranslateModelSelect(`${getRememberedModelName() || '最強的模型'}（正在查詢可用的模型…）`);
      renderAiSettingsModelSelect(`${getRememberedModelName() || ''}（正在查詢可用的模型…）`);
    }
    const { engines, problems } = await listPackTranslationEngines().catch((err) => ({
      engines: [],
      problems: [`查詢模型清單失敗：${err?.message || '未知錯誤'}`]
    }));
    if (token !== autoTranslateLoadToken) return;
    autoTranslateEngines = engines;
    renderAutoTranslateModelSelect(problems[0] || '');
    renderAiSettingsModelSelect(problems[0] || '');
  }

  safeOn('selectAutoTranslateModel', 'change', (e) => {
    const engine = autoTranslateEngines.find((x) => x.id === e.target.value);
    if (!engine) return;
    rememberPreferredEngine(engine);
    renderAiSettingsModelSelect();
  });
  safeOn('selectAiChatModel', 'change', (e) => {
    const engine = autoTranslateEngines.find((x) => x.id === e.target.value);
    if (!engine) return;
    rememberPreferredEngine(engine);
    renderAutoTranslateModelSelect();
    renderAiSettingsModelSelect();
  });
  refreshAiModelPickers = loadAutoTranslateEngines;
  const selectedPackTranslateEngine = () => {
    const id = document.querySelector('input[name="packTranslateEngine"]:checked')?.value;
    return packTranslateEngines.find((e) => e.id === id) || null;
  };
  const countSentencesWithoutZh = (pack) =>
    (pack?.items || []).filter((it) => cleanSentenceText(it.en) && !(it.zh && it.zh.trim())).length;
  const countTranslatableSentences = (pack) =>
    (pack?.items || []).filter((it) => cleanSentenceText(it.en)).length;
  const countManualZhSentences = (pack) =>
    (pack?.items || []).filter((it) => cleanSentenceText(it.en) && isManualZh(it)).length;

  const refreshPackTranslateControls = () => {
    const pack = state.currentPack;
    const total = pack?.items?.length || 0;
    const translatable = countTranslatableSentences(pack);
    const missing = countSentencesWithoutZh(pack);
    const manual = countManualZhSentences(pack);
    const keepManualRow = packTranslateEl('packTranslateKeepManualRow');
    const keepManualChk = packTranslateEl('chkPackTranslateKeepManual');
    const keepManualLabel = packTranslateEl('packTranslateKeepManualLabel');
    const keepManual = keepManualChk ? keepManualChk.checked : true;
    const retranslateCount = keepManual ? Math.max(0, translatable - manual) : translatable;
    const summary = packTranslateEl('packTranslateSummary');
    if (summary) {
      summary.textContent = pack
        ? `${pack.name}｜共 ${total} 句，${missing} 句還沒有中譯${manual > 0 ? `，${manual} 句手動中譯` : ''}`
        : '';
    }
    const missingLabel = packTranslateEl('packTranslateScopeMissingLabel');
    const allLabel = packTranslateEl('packTranslateScopeAllLabel');
    if (missingLabel) missingLabel.textContent = `只翻譯還沒有中譯的 ${missing} 句`;
    if (allLabel) {
      if (manual > 0 && keepManual) {
        allLabel.textContent = `全部重新翻譯（共 ${retranslateCount} 句；保留 ${manual} 句手動中譯）`;
      } else if (manual > 0) {
        allLabel.textContent = `全部 ${translatable} 句重新翻譯（連同 ${manual} 句手動中譯一併覆蓋）`;
      } else {
        allLabel.textContent = `全部 ${translatable} 句重新翻譯（覆蓋現有中譯）`;
      }
    }
    if (keepManualRow) keepManualRow.classList.toggle('hidden', manual === 0);
    if (keepManualLabel) keepManualLabel.textContent = `保留手動編輯／匯入的中譯（${manual} 句）`;
    if (keepManualChk) keepManualChk.disabled = packTranslateRunning;
    const missingRadio = document.querySelector('input[name="packTranslateScope"][value="missing"]');
    const allRadio = document.querySelector('input[name="packTranslateScope"][value="all"]');
    if (missingRadio && allRadio) {
      missingRadio.disabled = packTranslateRunning || missing === 0;
      allRadio.disabled = packTranslateRunning;
      if (missing === 0 && missingRadio.checked) allRadio.checked = true;
    }
    document.querySelectorAll('input[name="packTranslateEngine"]').forEach((el) => { el.disabled = packTranslateRunning; });
    const scope = allRadio?.checked ? 'all' : 'missing';
    const targetCount = scope === 'all' ? retranslateCount : missing;
    const startBtn = packTranslateEl('btnPackTranslateStart');
    if (startBtn) {
      startBtn.disabled = packTranslateRunning || !selectedPackTranslateEngine() || targetCount === 0;
      startBtn.textContent = packTranslateRunning ? '翻譯中…' : '開始翻譯';
    }
    packTranslateEl('btnPackTranslateCancel')?.classList.toggle('hidden', !packTranslateRunning);
  };

  document.querySelectorAll('input[name="packTranslateScope"]').forEach((el) => {
    el.addEventListener('change', refreshPackTranslateControls);
  });
  safeOn('chkPackTranslateKeepManual', 'change', refreshPackTranslateControls);

  const renderPackTranslateEngines = (engines, problems) => {
    packTranslateEngines = engines;
    const listEl = packTranslateEl('packTranslateEngineList');
    const problemsEl = packTranslateEl('packTranslateProblems');
    // Starts on the model the user ran last time; the best one stays labelled as the suggestion
    const preselected = findPreferredEngine(engines) || engines[0];
    if (listEl) {
      // One block per provider, each listed strongest first. The providers keep the order in which they
      // first appear in the overall ranking, so the block holding the suggested model comes first.
      const providers = [...new Set(engines.map((e) => e.provider))];
      const blockStyle = {
        openai: { border: 'border-emerald-500/40', title: 'text-emerald-300' },
        gemini: { border: 'border-sky-500/40', title: 'text-sky-300' },
        groq: { border: 'border-amber-500/40', title: 'text-amber-300' }
      };
      const renderEngineRow = (e) => `
          <label class="flex items-center gap-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
            <input type="radio" name="packTranslateEngine" value="${escapeHtml(e.id)}" class="accent-violet-400" ${e === preselected ? 'checked' : ''} />
            <span class="min-w-0 flex-1">
              <span class="font-mono font-bold text-white break-all">${escapeHtml(e.model)}</span>
              ${e.priceText ? `<span class="block text-[10px] text-slate-500 font-mono">${escapeHtml(e.priceText)}</span>` : ''}
            </span>
            <span class="px-1.5 py-0.5 rounded-lg text-[10px] font-bold shrink-0 ${e.tier === 1 ? 'bg-emerald-500/20 text-emerald-300' : e.tier === 2 ? 'bg-sky-500/20 text-sky-300' : 'bg-slate-800 text-slate-400'}">${escapeHtml(e.tierLabel)}${e === engines[0] ? '・建議' : ''}</span>
          </label>`;
      listEl.innerHTML = engines.length > 0
        ? providers.map((provider) => {
          const group = engines.filter((e) => e.provider === provider);
          const style = blockStyle[provider] || { border: 'border-slate-700', title: 'text-slate-300' };
          return `
          <div class="rounded-2xl border ${style.border} p-2 space-y-1.5">
            <div class="px-1 text-[11px] font-extrabold ${style.title}">${escapeHtml(group[0].providerLabel)}${group.length > 1 ? '<span class="font-normal text-slate-500">｜由強到弱</span>' : ''}</div>
            ${group.map(renderEngineRow).join('')}
          </div>`;
        }).join('')
        : '<div class="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-400">沒有可用的翻譯模型。整包翻譯需要 OpenAI 或 Google Gemini（也可用 Groq）的 API 金鑰；免金鑰的機器翻譯品質不夠，這裡不提供。</div>';
      listEl.querySelectorAll('input').forEach((el) => el.addEventListener('change', refreshPackTranslateControls));
    }
    if (problemsEl) {
      problemsEl.innerHTML = problems.map((p) => `<div>⚠️ ${escapeHtml(p)}</div>`).join('');
      problemsEl.classList.toggle('hidden', problems.length === 0);
    }
    packTranslateEl('btnPackTranslateOpenAiSettings')?.classList.toggle('hidden', engines.length > 0 && problems.length === 0);
    refreshPackTranslateControls();
  };

  const closePackTranslateModal = () => {
    modalPackTranslate?.classList.add('hidden');
    focusBtKeyCatcher();
  };

  safeOn('btnOpenPackTranslate', 'click', async () => {
    editingZhItem = null;
    modalList?.classList.add('hidden');
    modalPackTranslate?.classList.remove('hidden');
    if (packTranslateRunning) return; // Re-opened while a run is in progress: keep showing that run
    const keepManualChk = packTranslateEl('chkPackTranslateKeepManual');
    if (keepManualChk) keepManualChk.checked = true;
    const missingRadio = document.querySelector('input[name="packTranslateScope"][value="missing"]');
    if (missingRadio && countSentencesWithoutZh(state.currentPack) > 0) missingRadio.checked = true;
    packTranslateEl('packTranslateProgressBox')?.classList.add('hidden');
    packTranslateEl('packTranslateResult')?.classList.add('hidden');
    packTranslateEngines = [];
    const listEl = packTranslateEl('packTranslateEngineList');
    if (listEl) listEl.innerHTML = '<div class="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-400"><i class="fa-solid fa-spinner animate-spin"></i> 正在查詢你的金鑰目前可用的模型…</div>';
    packTranslateEl('packTranslateProblems')?.classList.add('hidden');
    packTranslateEl('btnPackTranslateOpenAiSettings')?.classList.add('hidden');
    refreshPackTranslateControls();
    const token = ++packTranslateOpenToken;
    const { engines, problems } = await listPackTranslationEngines().catch((err) => ({
      engines: [],
      problems: [`查詢模型清單失敗：${err?.message || '未知錯誤'}`]
    }));
    if (token !== packTranslateOpenToken || packTranslateRunning) return;
    renderPackTranslateEngines(engines, problems);
  });

  safeOn('btnClosePackTranslate', 'click', closePackTranslateModal);
  safeOn('btnPackTranslateOpenAiSettings', 'click', () => {
    modalPackTranslate?.classList.add('hidden');
    openAiSettingsModal();
  });
  safeOn('btnPackTranslateCancel', 'click', () => {
    if (!packTranslateRunning) return;
    packTranslateCancelRequested = true;
    const text = packTranslateEl('packTranslateProgressText');
    if (text) text.textContent = '中止中…（等目前這一批回來就停）';
  });

  safeOn('btnPackTranslateStart', 'click', async () => {
    const pack = state.currentPack;
    const engine = selectedPackTranslateEngine();
    if (packTranslateRunning || !pack || !engine) return;
    const scope = document.querySelector('input[name="packTranslateScope"]:checked')?.value === 'all' ? 'all' : 'missing';
    const keepManual = packTranslateEl('chkPackTranslateKeepManual')?.checked !== false;

    packTranslateRunning = true;
    packTranslateCancelRequested = false;
    const progressBox = packTranslateEl('packTranslateProgressBox');
    const progressFill = packTranslateEl('packTranslateProgressFill');
    const progressText = packTranslateEl('packTranslateProgressText');
    const resultEl = packTranslateEl('packTranslateResult');
    progressBox?.classList.remove('hidden');
    resultEl?.classList.add('hidden');
    if (progressFill) progressFill.style.width = '0%';
    if (progressText) progressText.textContent = '準備中…';
    refreshPackTranslateControls();
    // A locked phone suspends the page and the run with it
    setScreenWakeLockHold('pack-translate', true);

    let result;
    try {
      result = await translatePack(pack, engine, scope, {
        keepManual,
        shouldCancel: () => packTranslateCancelRequested,
        onProgress: ({ done, total, note }) => {
          if (progressFill) progressFill.style.width = `${total > 0 ? Math.round((done / total) * 100) : 0}%`;
          if (progressText && !packTranslateCancelRequested) progressText.textContent = `已完成 ${done} / ${total} 句｜${note}`;
        },
        onBatchApplied: () => {
          if (state.currentPack === pack) renderMainStage();
        }
      });
    } catch (err) {
      result = { total: 0, translated: 0, skippedManual: 0, failedIds: [], cancelled: false, saveFailed: false, error: err };
    }
    setScreenWakeLockHold('pack-translate', false);
    packTranslateRunning = false;
    // A model that worked is what the next run (and the translation after transcription) starts from
    if (result.translated > 0 && !result.error) {
      rememberPreferredEngine(engine);
      renderAutoTranslateModelSelect();
    }

    const lines = [];
    if (result.total === 0 && !result.error) {
      lines.push('<div class="text-slate-300">沒有需要翻譯的句子。</div>');
    } else {
      lines.push(`<div class="${result.translated > 0 ? 'text-emerald-300' : 'text-slate-300'} font-bold">${result.translated > 0 ? '✅' : 'ℹ️'} 已用 ${escapeHtml(engine.model)} 翻譯 ${result.translated} / ${result.total} 句${result.translated > 0 ? '，已存入教材' : ''}</div>`);
    }
    if (result.skippedManual > 0) {
      lines.push(`<div class="text-emerald-300">🛡️ 已保留 ${result.skippedManual} 句手動中譯。</div>`);
    }
    if (result.failedIds.length > 0) {
      lines.push(`<div class="text-amber-200">⚠️ 第 ${result.failedIds.join('、')} 句沒有取得合格的翻譯，維持原狀。再按一次「開始翻譯」可以只補這些句子。</div>`);
    }
    if (result.cancelled) {
      lines.push('<div class="text-slate-300">已中止，前面完成的部分已保留。</div>');
    }
    if (result.error) {
      const reason = describeTranslateError(result.error, engine);
      lines.push(`<div class="text-rose-300">❌ ${escapeHtml(reason)}</div>`);
      lines.push('<div class="text-slate-400">已停止，沒有自動改用其他模型；前面完成的部分已保留。你可以稍後重試，或在上方改選另一個模型。</div>');
      if (typeof window.logDiag === 'function') {
        window.logDiag('WARN', `整包翻譯中斷（${engine.model}，完成 ${result.translated}/${result.total}）：${result.error?.message || result.error}`);
      }
    }
    if (result.saveFailed) {
      lines.push('<div class="text-rose-300">⚠️ 翻譯結果未能寫入裝置，重新整理後會遺失（詳見診斷紀錄）。</div>');
    }
    const usageText = describeUsage(engine, result.usage);
    if (usageText) {
      lines.push(`<div class="text-slate-400 font-mono text-[11px]">🧾 ${escapeHtml(usageText)}</div>`);
      if (typeof window.logDiag === 'function') window.logDiag('INFO', `整包翻譯（${engine.model}）${usageText}`);
      const monthText = describeMonthSpendLine();
      if (monthText) lines.push(`<div class="text-slate-400 font-mono text-[11px]">📊 ${escapeHtml(monthText)}</div>`);
    }
    if (resultEl) {
      resultEl.innerHTML = lines.join('');
      resultEl.classList.remove('hidden');
    }
    if (!result.error && !result.cancelled) progressBox?.classList.add('hidden');
    refreshPackTranslateControls();
    if (state.currentPack === pack) renderMainStage();
  });

  // Modal: Changelog
  safeOn('btnOpenChangelog', 'click', () => document.getElementById('modalChangelog')?.classList.remove('hidden'));
  safeOn('btnCloseChangelog', 'click', () => document.getElementById('modalChangelog')?.classList.add('hidden'));

  // Modal: Diagnostic log viewer (opened from the version / changelog modal)
  const modalDiag = document.getElementById('modalDiag');
  const diagCopyBtnIds = ['btnCopyDiagLaunch', 'btnCopyDiagDay', 'btnCopyDiagLog'];
  let diagCopyResetTimerId = null;
  let diagCopyHighlightTimerId = null;
  const clearDiagCopyStatus = () => {
    if (diagCopyResetTimerId) {
      clearTimeout(diagCopyResetTimerId);
      diagCopyResetTimerId = null;
    }
    if (diagCopyHighlightTimerId) {
      clearTimeout(diagCopyHighlightTimerId);
      diagCopyHighlightTimerId = null;
    }
    const statusEl = document.getElementById('diagCopyStatus');
    if (statusEl) {
      statusEl.textContent = '';
      statusEl.classList.add('hidden');
    }
    diagCopyBtnIds.forEach((id) => {
      document.getElementById(id)?.classList.remove('ring-2', 'ring-emerald-400');
    });
  };
  const openDiagModal = () => {
    document.getElementById('modalChangelog')?.classList.add('hidden');
    document.getElementById('modalKeymap')?.classList.add('hidden');
    state.listeningKeyAction = null;
    clearDiagCopyStatus();
    renderDiagLogList();
    modalDiag?.classList.remove('hidden');
    // Same focus state as the main screen after tapping a control, so a remote behaves here as it does there
    focusBtKeyCatcher();
  };
  safeOn('btnOpenDiagLog', 'click', openDiagModal);
  safeOn('btnOpenDiagFromKeymap', 'click', openDiagModal);
  safeOn('btnCloseDiagLog', 'click', () => {
    clearDiagCopyStatus();
    modalDiag?.classList.add('hidden');
    focusBtKeyCatcher();
  });
  safeOn('btnClearDiagLog', 'click', () => {
    if (typeof window.__clearDiagLogs === 'function') {
      window.__clearDiagLogs();
    } else {
      if (Array.isArray(window.__diagLogs)) window.__diagLogs.length = 0;
      window.__persistDiagLogs?.();
    }
    clearKeyEventLogs();
    clearDiagCopyStatus();
    renderDiagLogList();
    focusBtKeyCatcher();
  });
  // Live view: new events show up while the viewer is open
  setKeyEventLogListener(() => {
    if (modalDiag && !modalDiag.classList.contains('hidden')) renderDiagLogList();
  });
  const copyDiagWithScope = (scope, label, btnId) => {
    const { text, counts } = buildDiagReport(scope);
    copyTextSynchronously(text);
    // The giant HUD sits behind modals, so confirm right inside the modal footer
    clearDiagCopyStatus();
    const btn = document.getElementById(btnId);
    btn?.classList.add('ring-2', 'ring-emerald-400');
    diagCopyHighlightTimerId = setTimeout(() => {
      btn?.classList.remove('ring-2', 'ring-emerald-400');
      diagCopyHighlightTimerId = null;
    }, 1500);
    const statusEl = document.getElementById('diagCopyStatus');
    if (!statusEl) return;
    const total = counts.reports + counts.keys + counts.logs;
    let detail;
    if (total === 0) {
      detail = scope === 'launch'
        ? '本次開啟尚無紀錄，若剛重開 App 可改按「一天內」'
        : scope === 'day'
          ? '最近 24 小時無紀錄'
          : '目前無紀錄';
    } else {
      const parts = [];
      if (counts.reports > 0) parts.push(`語音 ${counts.reports} 筆`);
      if (counts.keys > 0) parts.push(`按鍵 ${counts.keys} 筆`);
      if (counts.logs > 0) parts.push(`紀錄 ${counts.logs} 筆`);
      detail = parts.join('、');
    }
    statusEl.textContent = `✓ 已複製「${label}」（${detail}）`;
    statusEl.classList.remove('hidden');
    diagCopyResetTimerId = setTimeout(() => {
      statusEl.classList.add('hidden');
      diagCopyResetTimerId = null;
    }, 4000);
  };
  safeOn('btnCopyDiagLaunch', 'click', () => copyDiagWithScope('launch', '這次開 App', 'btnCopyDiagLaunch'));
  safeOn('btnCopyDiagDay', 'click', () => copyDiagWithScope('day', '一天內', 'btnCopyDiagDay'));
  safeOn('btnCopyDiagLog', 'click', () => copyDiagWithScope('all', '全部', 'btnCopyDiagLog'));

  // Modal: Keymap (Bluetooth Page Turner / Keyboard) + iOS PWA Hidden Input Catcher
  const modalKeymap = document.getElementById('modalKeymap');
  const btCatcher = document.getElementById('btKeyCatcher');
  let keymapNotice = '';
  // When true, the notice is shown inside the volume-mode card so it stays visible near those rows
  let keymapNoticeInVolumeGroup = false;
  // Goes up whenever learning is started or cancelled in the keymap window
  let learnSession = 0;
  // While learning, a signal is not bound at once: a second signal that follows within
  // KEY_SEQUENCE_LEARN_GAP_MS makes the binding a sequence, and the gap between the two is measured
  // so that the wait fits this remote (see keySequenceWaitForGap). This is the first signal, waiting:
  // { binding, lastPressAt, deadlineAt, session, timerId }
  let learnHeld = null;
  const isLearnHeldCurrent = (held) => Boolean(held && state.listeningKeyAction && held.session === learnSession);

  const normalizeKeyCode = (rawCode, rawKey) => {
    if (rawCode && rawCode !== 'Unidentified' && rawCode !== 'Process') {
      return rawCode;
    }
    const k = String(rawKey || '');
    if (!k || k === 'Unidentified' || k === 'Process' || k === 'Dead') return '';
    if (k === ' ') return 'Space';
    if (/^[a-zA-Z]$/.test(k)) return `Key${k.toUpperCase()}`;
    if (/^[0-9]$/.test(k)) return `Digit${k}`;
    return k;
  };

  const VOLUME_GROUP_ROW_META = {
    volMode: {
      displayLabel: '進入音量模式',
      subBadge: '全域鍵・模式內再按＝小聲',
      emptyText: '尚未綁定按鍵'
    },
    volDown: {
      displayLabel: '模式內：小聲一格',
      emptyText: '預設沿用「重聽這句」鍵（可自行學習，不影響原功能）'
    },
    volUp: {
      displayLabel: '模式內：大聲一格',
      emptyText: '預設沿用「下一句」鍵（可自行學習，不影響原功能）'
    }
  };

  const renderKeymapRows = () => {
    const box = document.getElementById('keymapListContainer');
    if (!box) return;
    const prevScrollTop = box.scrollTop;
    box.innerHTML = '';

    const createNoticeEl = () => {
      const note = document.createElement('div');
      note.className = 'p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/40 text-[11px] text-amber-200 font-bold';
      note.textContent = keymapNotice;
      return note;
    };

    const buildKeymapRow = (k, info, { displayLabel = info.label, subBadge = '', emptyText = '尚未綁定按鍵', nested = false } = {}) => {
      const codes = info.codes || [];
      const isListening = state.listeningKeyAction === k;
      const chipsHtml = codes.length > 0
        ? codes.map((code, i) => `<button type="button" data-remove-idx="${i}" title="移除這個按鍵" class="px-1.5 py-0.5 rounded-lg bg-slate-800 hover:bg-rose-950 border border-slate-700 hover:border-rose-500/60 font-mono text-[11px] text-amber-300 hover:text-rose-200 transition">${escapeHtml(describeKeyBindingWithWait(code))} <span class="text-slate-500">✕</span></button>`).join('')
        : `<span class="text-[11px] text-slate-500">${escapeHtml(emptyText)}</span>`;
      const badgeHtml = subBadge
        ? `<span class="text-[10px] font-bold text-slate-400 font-normal">${escapeHtml(subBadge)}</span>`
        : '';
      const row = document.createElement('div');
      row.className = nested
        ? `p-2.5 rounded-xl bg-slate-900/90 border ${isListening ? 'border-sky-400' : 'border-slate-800'} flex items-center justify-between gap-2`
        : `p-3 rounded-2xl bg-slate-950 border ${isListening ? 'border-sky-400' : 'border-slate-800'} flex items-center justify-between gap-2`;
      row.innerHTML = `
        <div class="min-w-0">
          <div class="font-bold text-white flex flex-wrap items-center gap-x-1.5 gap-y-0.5">${escapeHtml(displayLabel)}${badgeHtml}</div>
          <div class="flex flex-wrap gap-1 mt-1">${chipsHtml}</div>
        </div>
        <button type="button" data-k="${k}" class="px-3 py-1.5 rounded-xl ${isListening ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 hover:bg-sky-500 hover:text-slate-950'} font-bold text-xs transition shrink-0">
          ${isListening ? (isLearnHeldCurrent(learnHeld) ? `收到 ${escapeHtml(describeKeyBinding(learnHeld.binding))}，再等一下…(點此取消)` : '按 1～3 下…(點此取消)') : '學習按鍵'}
        </button>
      `;
      row.querySelector('[data-k]').addEventListener('click', () => {
        // Tapping the row that is already listening cancels it
        state.listeningKeyAction = isListening ? null : k;
        // A signal still waiting for a possible second one belongs to the learning that just ended
        learnSession += 1;
        keymapNotice = '';
        keymapNoticeInVolumeGroup = false;
        renderKeymapRows();
        // Must focus synchronously inside user click so iOS PWA grants hardware keyboard focus
        focusBtKeyCatcher();
      });
      row.querySelectorAll('[data-remove-idx]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const removed = codes.splice(Number(chip.dataset.removeIdx), 1)[0];
          state.listeningKeyAction = null;
          const fallbackNote = codes.length === 0
            ? (k === 'volDown' ? '（改回預設沿用「重聽這句」鍵）' : k === 'volUp' ? '（改回預設沿用「下一句」鍵）' : '')
            : '';
          keymapNotice = `已移除「${info.label}」的按鍵 ${describeKeyBinding(removed)}${fallbackNote}`;
          keymapNoticeInVolumeGroup = VOLUME_MODE_GROUP_ACTIONS.includes(k);
          learnSession += 1;
          saveKeymapSync(state.keymap);
          refreshKeyHints();
          renderKeymapRows();
          // The tapped chip is gone after the re-render; hand hardware-key focus back to the catcher
          focusBtKeyCatcher();
        });
      });
      return row;
    };

    if (keymapNotice && !keymapNoticeInVolumeGroup) {
      box.appendChild(createNoticeEl());
    }

    Object.entries(state.keymap).forEach(([k, info]) => {
      if (VOLUME_MODE_GROUP_ACTIONS.includes(k)) return;
      box.appendChild(buildKeymapRow(k, info));
    });

    // Dedicated volume-mode section: groups the entry key with its inner down/up keys so the
    // different conflict rules (inner keys can reuse normal playback keys) are clear at a glance
    const volGroup = document.createElement('div');
    volGroup.id = 'keymapVolumeGroup';
    volGroup.className = 'p-3 rounded-2xl bg-slate-950 border border-sky-500/35 space-y-2.5';
    const volHead = document.createElement('div');
    volHead.className = 'space-y-1';
    volHead.innerHTML = `
      <div class="font-black text-sky-300 text-xs flex flex-wrap items-center gap-1.5">
        <span>🔊 音量模式</span>
        <span class="px-1.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/30 text-[10px] font-bold text-sky-300">專屬子模式</span>
      </div>
      <p class="text-[11px] text-slate-400 leading-snug">
        先按「進入」鍵開啟（3 秒內有效），再按小聲／大聲鍵調音量；按其他鍵離開並照原本功能執行。小聲／大聲鍵可直接共用一般按鍵、不會搶走原本功能；大聲鍵不可與進入鍵相同。
      </p>
    `;
    volGroup.appendChild(volHead);
    if (keymapNotice && keymapNoticeInVolumeGroup) {
      volGroup.appendChild(createNoticeEl());
    }
    const volList = document.createElement('div');
    volList.className = 'space-y-2';
    VOLUME_MODE_GROUP_ACTIONS.forEach((k) => {
      const info = state.keymap[k];
      if (!info) return;
      volList.appendChild(buildKeymapRow(k, info, { ...VOLUME_GROUP_ROW_META[k], nested: true }));
    });
    volGroup.appendChild(volList);
    box.appendChild(volGroup);

    box.scrollTop = prevScrollTop;
  };

  safeOn('btnOpenKeymapModal', 'click', () => {
    state.listeningKeyAction = null;
    keymapNotice = '';
    keymapNoticeInVolumeGroup = false;
    renderKeymapRows();
    const box = document.getElementById('keymapListContainer');
    if (box) box.scrollTop = 0;
    modalKeymap?.classList.remove('hidden');
    focusBtKeyCatcher();
  });
  safeOn('btnCloseKeymapModal', 'click', () => {
    state.listeningKeyAction = null;
    modalKeymap?.classList.add('hidden');
    focusBtKeyCatcher();
  });
  safeOn('btnDoneKeymap', 'click', () => {
    state.listeningKeyAction = null;
    modalKeymap?.classList.add('hidden');
    focusBtKeyCatcher();
  });
  safeOn('btnResetDefaultKeys', 'click', () => {
    state.listeningKeyAction = null;
    keymapNotice = '已恢復預設按鍵';
    keymapNoticeInVolumeGroup = false;
    saveKeymapSync(cloneDefaultKeymap());
    refreshKeyHints();
    renderKeymapRows();
    const box = document.getElementById('keymapListContainer');
    if (box) box.scrollTop = 0;
    focusBtKeyCatcher();
  });

  // Modal: Sentence Level Settings ("逐句自動調整：等級設定")
  const modalLevelSettings = document.getElementById('modalLevelSettings');
  let draftLevels = [];
  let draftDefaultLevel = DEFAULT_SENTENCE_LEVEL;

  const speedOptionsIncluding = (currentSpeed) => {
    const opts = [...SENTENCE_LEVEL_SPEED_OPTIONS];
    const sp = Number(currentSpeed);
    if (Number.isFinite(sp) && !opts.some((v) => Math.abs(v - sp) < 0.001)) {
      opts.push(Math.round(sp * 100) / 100);
      opts.sort((a, b) => a - b);
    }
    return opts;
  };

  const pickNextAddedLevel = () => {
    const last = draftLevels[draftLevels.length - 1] || { speed: 1.0, repeat: 2, zh: 'off' };
    const preferred = Math.round(Math.min(1.5, last.speed + 0.15) * 100) / 100;
    const nextSpeed = SENTENCE_LEVEL_SPEED_OPTIONS.find((v) => v >= preferred - 0.001)
      || SENTENCE_LEVEL_SPEED_OPTIONS.find((v) => v > last.speed + 0.001)
      || last.speed;
    return {
      speed: nextSpeed,
      repeat: Math.max(SENTENCE_LEVEL_REPEAT_MIN, Math.min(last.repeat, 2)),
      zh: 'off'
    };
  };

  const renderLevelSettingsModal = () => {
    const listEl = document.getElementById('levelSettingsList');
    const orderAlert = document.getElementById('levelSettingsOrderAlert');
    const orderAlertText = document.getElementById('levelSettingsOrderAlertText');
    const clampNotice = document.getElementById('levelSettingsClampNotice');
    const addBtn = document.getElementById('btnAddSentenceLevel');
    const sortBtn = document.getElementById('btnSortSentenceLevels');
    const saveBtn = document.getElementById('btnSaveLevelSettings');
    if (!listEl) return;

    const orderIssue = findSentenceLevelSpeedOrderIssue(draftLevels);
    if (orderAlert && orderAlertText) {
      if (orderIssue) {
        orderAlertText.textContent = `⚠️ 語速需由慢到快：第 ${orderIssue.index + 1} 級 (${orderIssue.speed.toFixed(2)}x) 比第 ${orderIssue.nextIndex + 1} 級 (${orderIssue.nextSpeed.toFixed(2)}x) 快。請調整語速或按右側排序。`;
        orderAlert.classList.remove('hidden');
      } else {
        orderAlert.classList.add('hidden');
      }
    }

    const canDelete = draftLevels.length > SENTENCE_LEVELS_MIN;
    const zhLabels = { off: '不唸中文', first: '第一遍唸中文', every: '每遍唸中文' };

    listEl.innerHTML = '';
    draftLevels.forEach((cfg, idx) => {
      const levelNum = idx + 1;
      const isDefault = levelNum === draftDefaultLevel;
      const isReversed = Boolean(
        (idx > 0 && draftLevels[idx - 1].speed > cfg.speed)
        || (idx < draftLevels.length - 1 && cfg.speed > draftLevels[idx + 1].speed)
      );
      const roleHint = idx === 0
        ? '最吃力'
        : (idx === draftLevels.length - 1 ? '最輕鬆' : '');

      const card = document.createElement('div');
      card.className = `p-2.5 sm:p-3 rounded-2xl bg-slate-950/90 border ${isReversed ? 'border-amber-400/70' : (isDefault ? 'border-emerald-500/50' : 'border-slate-800')} space-y-2`;

      const topRow = document.createElement('div');
      topRow.className = 'flex flex-wrap items-center justify-between gap-2';

      const leftGroup = document.createElement('div');
      leftGroup.className = 'flex items-center gap-2 flex-wrap';

      const badge = document.createElement('span');
      badge.className = 'px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-700 font-black text-white';
      badge.textContent = `第 ${levelNum} 級${roleHint ? `・${roleHint}` : ''}`;
      leftGroup.appendChild(badge);

      const defLabel = document.createElement('label');
      defLabel.className = `inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg cursor-pointer transition ${isDefault ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 font-black' : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200 font-bold'}`;
      const defRadio = document.createElement('input');
      defRadio.type = 'radio';
      defRadio.name = 'defaultSentenceLevel';
      defRadio.value = String(levelNum);
      defRadio.checked = isDefault;
      defRadio.className = 'accent-emerald-400';
      defRadio.addEventListener('change', () => {
        draftDefaultLevel = levelNum;
        renderLevelSettingsModal();
      });
      const defText = document.createElement('span');
      defText.textContent = '新句預設';
      defLabel.appendChild(defRadio);
      defLabel.appendChild(defText);
      leftGroup.appendChild(defLabel);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.disabled = !canDelete;
      delBtn.title = canDelete ? `刪除第 ${levelNum} 級` : `至少需保留 ${SENTENCE_LEVELS_MIN} 級`;
      delBtn.className = 'px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-rose-500/25 border border-slate-700 hover:border-rose-400/50 text-slate-400 hover:text-rose-200 text-[11px] font-bold transition disabled:opacity-30 disabled:cursor-not-allowed';
      delBtn.textContent = '刪除';
      delBtn.addEventListener('click', () => {
        if (draftLevels.length <= SENTENCE_LEVELS_MIN) return;
        draftLevels.splice(idx, 1);
        if (draftDefaultLevel > levelNum) draftDefaultLevel -= 1;
        else if (draftDefaultLevel > draftLevels.length) draftDefaultLevel = draftLevels.length;
        renderLevelSettingsModal();
      });

      topRow.appendChild(leftGroup);
      topRow.appendChild(delBtn);
      card.appendChild(topRow);

      const controls = document.createElement('div');
      controls.className = 'grid grid-cols-3 gap-2';

      const speedWrap = document.createElement('label');
      speedWrap.className = 'flex flex-col gap-1';
      const speedCap = document.createElement('span');
      speedCap.className = 'text-[10px] font-bold text-slate-400';
      speedCap.textContent = '播放速度';
      const speedSel = document.createElement('select');
      speedSel.setAttribute('data-level-field', 'speed');
      speedSel.setAttribute('data-level-index', String(idx));
      speedSel.className = `w-full bg-slate-900 border ${isReversed ? 'border-amber-400 text-amber-200' : 'border-slate-700 text-amber-300'} rounded-xl px-2 py-1.5 text-xs font-mono font-bold`;
      speedOptionsIncluding(cfg.speed).forEach((sp) => {
        const opt = document.createElement('option');
        opt.value = String(sp);
        opt.textContent = `${sp.toFixed(2)}x${sp === 1 ? ' (原速)' : ''}`;
        if (Math.abs(sp - cfg.speed) < 0.001) opt.selected = true;
        speedSel.appendChild(opt);
      });
      speedSel.addEventListener('change', () => {
        cfg.speed = Math.round(Number(speedSel.value) * 100) / 100;
        renderLevelSettingsModal();
      });
      speedWrap.appendChild(speedCap);
      speedWrap.appendChild(speedSel);

      const repWrap = document.createElement('label');
      repWrap.className = 'flex flex-col gap-1';
      const repCap = document.createElement('span');
      repCap.className = 'text-[10px] font-bold text-slate-400';
      repCap.textContent = '播放次數';
      const repSel = document.createElement('select');
      repSel.setAttribute('data-level-field', 'repeat');
      repSel.setAttribute('data-level-index', String(idx));
      repSel.className = 'w-full bg-slate-900 border border-slate-700 rounded-xl px-2 py-1.5 text-xs font-bold text-emerald-300';
      for (let r = SENTENCE_LEVEL_REPEAT_MIN; r <= SENTENCE_LEVEL_REPEAT_MAX; r++) {
        const opt = document.createElement('option');
        opt.value = String(r);
        opt.textContent = `${r} 次`;
        if (r === cfg.repeat) opt.selected = true;
        repSel.appendChild(opt);
      }
      repSel.addEventListener('change', () => {
        cfg.repeat = Number(repSel.value);
      });
      repWrap.appendChild(repCap);
      repWrap.appendChild(repSel);

      const zhWrap = document.createElement('label');
      zhWrap.className = 'flex flex-col gap-1';
      const zhCap = document.createElement('span');
      zhCap.className = 'text-[10px] font-bold text-slate-400';
      zhCap.textContent = '留白後唸中文';
      const zhSel = document.createElement('select');
      zhSel.setAttribute('data-level-field', 'zh');
      zhSel.setAttribute('data-level-index', String(idx));
      zhSel.className = 'w-full bg-slate-900 border border-slate-700 rounded-xl px-2 py-1.5 text-xs font-bold text-violet-300';
      Object.entries(zhLabels).forEach(([val, label]) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (val === cfg.zh) opt.selected = true;
        zhSel.appendChild(opt);
      });
      zhSel.addEventListener('change', () => {
        cfg.zh = zhSel.value;
      });
      zhWrap.appendChild(zhCap);
      zhWrap.appendChild(zhSel);

      controls.appendChild(speedWrap);
      controls.appendChild(repWrap);
      controls.appendChild(zhWrap);
      card.appendChild(controls);

      listEl.appendChild(card);
    });

    if (addBtn) {
      const atMax = draftLevels.length >= SENTENCE_LEVELS_MAX;
      addBtn.disabled = atMax;
      addBtn.textContent = atMax
        ? `已達上限（${SENTENCE_LEVELS_MAX} 級）`
        : `＋ 新增一級（目前 ${draftLevels.length} / ${SENTENCE_LEVELS_MAX} 級）`;
    }
    if (sortBtn) {
      sortBtn.className = orderIssue
        ? 'px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 border border-amber-200 text-slate-950 font-black transition'
        : 'px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold transition';
    }
    if (saveBtn) {
      saveBtn.disabled = Boolean(orderIssue);
      saveBtn.title = orderIssue ? '請先讓語速由慢到快排列再儲存' : '';
    }
    if (clampNotice) {
      const aboveCount = countSentencesAboveLevel(draftLevels.length);
      if (aboveCount > 0) {
        clampNotice.textContent = `ℹ️ 目前教材庫有 ${aboveCount} 句原本標在第 ${draftLevels.length + 1} 級以上；套用後播放時會自動套用最高級（第 ${draftLevels.length} 級），原有紀錄會保留不會遺失。`;
        clampNotice.classList.remove('hidden');
      } else {
        clampNotice.classList.add('hidden');
      }
    }
  };

  const openLevelSettingsModal = () => {
    draftLevels = getSentenceLevels().map((cfg) => ({ ...cfg }));
    draftDefaultLevel = getDefaultSentenceLevel();
    renderLevelSettingsModal();
    modalLevelSettings?.classList.remove('hidden');
  };

  const closeLevelSettingsModal = () => {
    modalLevelSettings?.classList.add('hidden');
    focusBtKeyCatcher();
  };

  const sortDraftLevels = () => {
    const sorted = sortSentenceLevelsBySpeed(draftLevels, draftDefaultLevel);
    draftLevels = sorted.levels;
    draftDefaultLevel = sorted.defaultLevel;
    renderLevelSettingsModal();
  };

  safeOn('btnOpenLevelSettings', 'click', openLevelSettingsModal);
  safeOn('btnCloseLevelSettings', 'click', closeLevelSettingsModal);
  safeOn('btnCancelLevelSettings', 'click', closeLevelSettingsModal);
  modalLevelSettings?.addEventListener('click', (e) => {
    if (e.target === modalLevelSettings) closeLevelSettingsModal();
  });
  safeOn('btnAddSentenceLevel', 'click', () => {
    if (draftLevels.length >= SENTENCE_LEVELS_MAX) return;
    draftLevels.push(pickNextAddedLevel());
    renderLevelSettingsModal();
  });
  safeOn('btnSortSentenceLevels', 'click', sortDraftLevels);
  safeOn('btnSortLevelsInline', 'click', sortDraftLevels);
  safeOn('btnResetSentenceLevels', 'click', () => {
    draftLevels = cloneDefaultSentenceLevels();
    draftDefaultLevel = DEFAULT_SENTENCE_LEVEL;
    renderLevelSettingsModal();
  });
  safeOn('btnSaveLevelSettings', 'click', () => {
    if (findSentenceLevelSpeedOrderIssue(draftLevels)) return;
    applySentenceLevelsConfig(draftLevels, draftDefaultLevel);
    closeLevelSettingsModal();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalLevelSettings && !modalLevelSettings.classList.contains('hidden')) {
      closeLevelSettingsModal();
    }
  });

  // Global Keyboard / Bluetooth Page Turner Interceptor (Desktop + iOS PWA)
  const keyActionHandlers = {
    prev: actionPrevSentence,
    restart: actionRestartCurrentSentence,
    next: actionNextSentence,
    speed: actionCycleSpeed,
    loop: actionToggleInfiniteLoop,
    copy: (trigger) => triggerCopyCurrentSentence(trigger),
    ai: (trigger) => actionAiExplainCurrentSentence(false, trigger),
    hard: actionToggleHardMark,
    todo: actionToggleTodoMark,
    hardOnly: actionToggleHardOnly,
    reviewOnly: actionToggleReviewOnly,
    wordMode: (trigger) => { toggleWordPractice({ trigger }); },
    wordStart: wordPracticeSetStart,
    wordEnd: wordPracticeSetEnd,
    wordDone: wordPracticeMarkDone,
    easier: actionSentenceEasier,
    harder: actionSentenceHarder,
    // Keep btKeyCatcher focus intact when triggered from a remote hotkey so hands-free iOS PWA
    // remotes stay responsive after voice hangup ("掰掰" / "通話結束") closes the modal
    liveExplain: (trigger) => openGptLiveAndExplainCurrentSentence({ trigger }),
    bugSnap: (trigger) => actionCaptureBugSnapshot(trigger)
  };

  let lastKeydownHandledCode = '';
  let lastKeydownHandledAt = 0;
  const keyupSwallowCodes = new Set();
  const MULTI_CLICK_WINDOW_MS = 350;

  // `code` is a full binding here: a key code, "code@2" / "code@3" for a double / triple click, or a
  // sequence of two of those ("KeyY > KeyX ~750"). `gapMs` is what was measured between the two
  // signals of a sequence while it was learned.
  const learnBoundKey = (code, { gapMs = null } = {}) => {
    const act = state.listeningKeyAction;
    const target = state.keymap[act];
    if (!act || !target) return;
    const identity = keyBindingIdentity(code);
    const name = describeKeyBinding(code);
    const isInnerVol = isVolumeModeInnerAction(act);
    keymapNoticeInVolumeGroup = VOLUME_MODE_GROUP_ACTIONS.includes(act);

    // Hearing safety: volUp may never share the same gesture as volMode, so mashing the entry key
    // can never turn the volume up by accident
    const volModeHasKey = (state.keymap.volMode?.codes || []).some((c) => keyBindingIdentity(c) === identity);
    if (act === 'volUp' && volModeHasKey) {
      keymapNotice = `按鍵 ${name} 是「${state.keymap.volMode.label}」鍵，為避免連按誤觸變大聲，「${target.label}」不能綁成同一顆鍵`;
      state.listeningKeyAction = null;
      logKeyEvent(`${name} → 拒絕綁定到「${target.label}」（不可與「${state.keymap.volMode.label}」同鍵）`);
      renderKeymapRows();
      showGiantHud('⚠️', '不能綁成同一個鍵', '大聲一格不可與「進入音量模式」同鍵（防誤觸變大聲）', 'border-amber-400/90', 2600);
      return;
    }

    // Normal actions share one scope (one key drives one action). Volume-mode inner actions
    // (volDown / volUp) only deduplicate against each other so they can reuse normal playback keys.
    const scopeActions = isInnerVol ? VOLUME_MODE_INNER_ACTIONS : GLOBAL_KEY_ACTIONS;
    const takenFrom = [];
    scopeActions.forEach((other) => {
      const info = state.keymap[other];
      if (other === act || !Array.isArray(info?.codes)) return;
      const at = info.codes.findIndex((c) => keyBindingIdentity(c) === identity);
      if (at >= 0) {
        info.codes.splice(at, 1);
        takenFrom.push(info.label);
      }
    });
    // Binding volMode to a key that volUp already used clears it from volUp to preserve the safety rule
    let clearedVolUp = false;
    if (act === 'volMode' && Array.isArray(state.keymap.volUp?.codes)) {
      const at = state.keymap.volUp.codes.findIndex((c) => keyBindingIdentity(c) === identity);
      if (at >= 0) {
        state.keymap.volUp.codes.splice(at, 1);
        clearedVolUp = true;
      }
    }

    // Newest binding goes first so the on-screen hint shows the key the user actually uses.
    // A sequence learned again replaces the earlier one: the newly measured wait is the one that counts.
    target.codes = [code, ...(target.codes || []).filter((c) => keyBindingIdentity(c) !== identity)];
    keymapNotice = takenFrom.length > 0
      ? `按鍵 ${name} 原本綁在「${takenFrom.join('、')}」，已改綁到「${target.label}」`
      : `已將按鍵 ${name} 綁定到「${target.label}」`;
    const sharedGlobal = isInnerVol
      ? GLOBAL_KEY_ACTIONS
        .filter((other) => (state.keymap[other]?.codes || []).some((c) => keyBindingIdentity(c) === identity))
        .map((other) => state.keymap[other].label)
      : [];
    if (sharedGlobal.length > 0) {
      keymapNotice += `（只在音量模式內生效，不影響它原本的「${sharedGlobal.join('、')}」功能）`;
    }
    if (clearedVolUp) {
      keymapNotice += `；同時已從「${state.keymap.volUp.label}」移除（大聲鍵不可與進入音量模式同鍵）`;
    }
    const seq = parseKeySequence(code);
    if (seq) {
      const waitText = formatSecondsShort(seq.waitMs);
      const measured = gapMs === null ? '' : `兩個訊號隔了 ${formatSecondsShort(gapMs)} 秒，`;
      keymapNotice += isInnerVol
        ? `。這是連續訊號：${measured}之後最多等 ${waitText} 秒（只在音量模式內生效，平時不影響其他按鍵）`
        : `。這是連續訊號：${measured}之後最多等 ${waitText} 秒。${describeKeyBinding(seq.first)} 單獨來的時候，它自己的功能會晚約 ${waitText} 秒才反應`;
    }
    if ((seq ? [seq.first, seq.second] : [code]).some((step) => parseKeyBinding(step).clicks > 1)) {
      keymapNotice += isInnerVol
        ? '。這顆鍵在音量模式內有連擊（平時不影響反應速度）'
        : `。這顆鍵現在有連擊，它的單擊會晚約 ${MULTI_CLICK_WINDOW_MS / 1000} 秒才反應`;
    }
    state.listeningKeyAction = null;
    saveKeymapSync(state.keymap);
    refreshKeyHints();
    renderKeymapRows();
    // The notice sits inside the modal and may be scrolled out of view: what was measured for a
    // sequence is shown here too
    const hudSub = seq
      ? (isInnerVol
        ? `${gapMs === null ? '' : `兩個訊號隔了 ${formatSecondsShort(gapMs)} 秒，`}之後最多等 ${formatSecondsShort(seq.waitMs)} 秒｜只在音量模式內生效`
        : `${gapMs === null ? '' : `兩個訊號隔了 ${formatSecondsShort(gapMs)} 秒，`}之後最多等 ${formatSecondsShort(seq.waitMs)} 秒｜${describeKeyBinding(seq.first)} 單獨來時也晚這麼久才反應`)
      : (sharedGlobal.length > 0 ? `${target.label}｜不影響原本的「${sharedGlobal.join('、')}」` : target.label);
    showGiantHud('⌨️', `已綁定 ${name}`, hudSub, 'border-emerald-400/90', seq ? 3500 : undefined);
  };

  // --- Multi-click (double / triple click) detection ---
  // Presses of a key that has a multi-click binding are counted until no further press arrives within
  // the window (or the highest bound count is reached); only then does the matching action run.
  // Keys without a multi-click binding skip all of this and act at once.
  let pendingClickCode = null;
  let pendingClickCount = 0;
  let pendingClickTimerId = null;
  let pendingClickIsLearning = false;
  let pendingClickSource = '';
  // When the first and the latest press of the count arrived: a sequence measures its gap with these
  let pendingClickFirstAt = 0;
  let pendingClickLastAt = 0;
  // Which learning the count belongs to (see learnSession)
  let pendingClickSession = 0;

  const findActionForBinding = (binding) =>
    activeKeyActions().find((act) => (state.keymap[act]?.codes || []).includes(binding));

  // `pressedAt`: when the key was pressed, for an action that runs later than that (a press that was
  // counted or held first). The action is then judged by that moment (see runWithKeyPressLag).
  const runKeyAction = (action, trigger = '', pressedAt = 0) => {
    // The volume mode comes first: while it is open, volDown / volUp (or prev / next when unset)
    // and volMode itself change the volume instead, and volume-mode actions never have another meaning (see js/volume.js)
    if (handleVolumeKeyAction(action, trigger)) return;
    runWithKeyPressLag(pressedAt ? Date.now() - pressedAt : 0, () => {
      if (action === 'play') {
        actionTogglePlayPause(trigger);
      } else if (typeof keyActionHandlers[action] === 'function') {
        keyActionHandlers[action](trigger);
      }
    });
  };

  // --- Sequences: two signals in a row as one gesture (see parseKeySequence in state-storage.js) ---
  // What the multi-click count above hands over is a "signal": a key code with its click count.
  // The first signal of a learned sequence cannot act at once, because the second one may still be on
  // its way. It is held back until the sequence's wait is over. The second signal in time makes the
  // gesture; nothing, or any other signal, lets the held one do its own job first.
  // { binding, source, firstPressAt, lastPressAt, deadlineAt, timerId }; timerId is null once the wait
  // is over and only a press that came in time and is still being counted keeps it here
  let heldStep = null;

  const sequencesStartingWith = (binding) => {
    const found = [];
    activeKeyActions().forEach((action) => {
      (state.keymap[action]?.codes || []).forEach((bound) => {
        const seq = parseKeySequence(bound);
        if (seq && seq.first === binding) found.push({ action, bound, second: seq.second, waitMs: seq.waitMs });
      });
    });
    return found;
  };

  // The held signal does its own job after all. `why` goes to the key trace.
  const releaseHeldStep = (why) => {
    const held = heldStep;
    if (!held) return;
    heldStep = null;
    if (held.timerId) clearTimeout(held.timerId);
    const name = describeKeyBinding(held.binding);
    if (state.listeningKeyAction) {
      logKeyEvent(`${name} → 略過（等待期間開始學習按鍵）`);
      return;
    }
    const action = findActionForBinding(held.binding);
    if (!action) {
      logKeyEvent(`${name} → ${why}，它自己沒有綁定動作`);
      return;
    }
    logKeyEvent(`${name} → ${why}，執行它自己的動作：${state.keymap[action]?.label || action}`);
    runKeyAction(action, held.source ? `按鍵 ${name}（${held.source}）` : `按鍵 ${name}`, held.firstPressAt);
  };

  const onHeldStepTimeout = () => {
    const held = heldStep;
    if (!held) return;
    held.timerId = null;
    // A press that came in time is still being counted (double / triple click): its result decides
    if (pendingClickCode !== null && !pendingClickIsLearning && pendingClickFirstAt <= held.deadlineAt) return;
    releaseHeldStep('沒有接著來的訊號');
  };

  // A signal outside learning. `trace` writes to the trace line of the key event that caused it
  // (a signal that was counted first has none and gets a line of its own).
  const dispatchResolvedBinding = (binding, { source = '', firstPressAt = Date.now(), lastPressAt = firstPressAt, trace = null } = {}) => {
    const name = describeKeyBinding(binding);
    const say = trace || ((text) => logKeyEvent(`${name} → ${text}`));

    if (heldStep) {
      const held = heldStep;
      const match = sequencesStartingWith(held.binding)
        .find((seq) => seq.second === binding && firstPressAt <= held.lastPressAt + seq.waitMs);
      if (match) {
        heldStep = null;
        if (held.timerId) clearTimeout(held.timerId);
        const seqName = describeKeyBinding(match.bound);
        const gapText = formatSecondsShort(Math.max(0, firstPressAt - held.lastPressAt));
        say(`接在 ${describeKeyBinding(held.binding)} 之後 ${gapText} 秒，算成連續訊號「${seqName}」→ 執行動作：${state.keymap[match.action]?.label || match.action}`);
        runKeyAction(match.action, source ? `按鍵 ${seqName}（${source}）` : `按鍵 ${seqName}`, held.firstPressAt);
        return;
      }
      releaseHeldStep('接著來的不是連續訊號的第二個訊號');
    }

    const sequences = sequencesStartingWith(binding);
    if (sequences.length > 0) {
      const waitMs = Math.max(...sequences.map((seq) => seq.waitMs));
      const deadlineAt = lastPressAt + waitMs;
      heldStep = {
        binding,
        source,
        firstPressAt,
        lastPressAt,
        deadlineAt,
        timerId: setTimeout(onHeldStepTimeout, Math.max(0, deadlineAt - Date.now()))
      };
      const seconds = [...new Set(sequences.map((seq) => describeKeyBinding(seq.second)))].join('、');
      say(`先等最多 ${formatSecondsShort(waitMs)} 秒：${seconds} 接著來就算連續訊號，沒來才執行它自己的動作`);
      return;
    }

    const action = findActionForBinding(binding);
    if (!action) {
      say('這個按法沒有綁定任何動作');
      return;
    }
    say(`執行動作：${state.keymap[action]?.label || action}`);
    runKeyAction(action, source ? `按鍵 ${name}（${source}）` : `按鍵 ${name}`, firstPressAt);
  };

  // Learning a sequence (see learnHeld above)
  const cancelLearnHeld = () => {
    if (learnHeld?.timerId) clearTimeout(learnHeld.timerId);
    learnHeld = null;
  };

  const onLearnHeldTimeout = () => {
    const held = learnHeld;
    if (!held) return;
    held.timerId = null;
    // A press that came in time is still being counted: it will be the second signal
    if (pendingClickCode !== null && pendingClickIsLearning && pendingClickFirstAt <= held.deadlineAt) return;
    learnHeld = null;
    // Learning was cancelled, or started again for another row, in the meantime
    if (!isLearnHeldCurrent(held)) return;
    logKeyEvent(`${describeKeyBinding(held.binding)} → 沒有接著來的訊號，學習綁定到「${state.keymap[state.listeningKeyAction]?.label || ''}」`);
    learnBoundKey(held.binding);
  };

  // A signal while learning
  const learnResolvedBinding = (binding, firstPressAt, lastPressAt) => {
    const name = describeKeyBinding(binding);
    const label = state.keymap[state.listeningKeyAction]?.label || '';
    const held = learnHeld;
    cancelLearnHeld();
    if (isLearnHeldCurrent(held)) {
      const heldName = describeKeyBinding(held.binding);
      const gapMs = Math.max(0, firstPressAt - held.lastPressAt);
      const sequence = firstPressAt <= held.deadlineAt
        ? makeKeySequence(held.binding, binding, keySequenceWaitForGap(gapMs))
        : '';
      if (sequence) {
        logKeyEvent(`${name} → 接在 ${heldName} 之後 ${formatSecondsShort(gapMs)} 秒，學習綁定連續訊號「${describeKeyBinding(sequence)}」到「${label}」`);
        learnBoundKey(sequence, { gapMs });
        return;
      }
      // Too late (the timer was held up), or a key code that cannot be part of a sequence
      logKeyEvent(`${name} → 不算連續訊號；${heldName} 學習綁定到「${label}」`);
      learnBoundKey(held.binding);
      return;
    }
    const deadlineAt = lastPressAt + KEY_SEQUENCE_LEARN_GAP_MS;
    learnHeld = {
      binding,
      lastPressAt,
      deadlineAt,
      session: learnSession,
      timerId: setTimeout(onLearnHeldTimeout, Math.max(0, deadlineAt - Date.now()))
    };
    logKeyEvent(`${name} → 學習中：收到了，再等 ${KEY_SEQUENCE_LEARN_GAP_MS / 1000} 秒看有沒有接著來的訊號`);
    keymapNotice = `收到 ${name}。再等 ${KEY_SEQUENCE_LEARN_GAP_MS / 1000} 秒：有另一個訊號接著來，就把兩個一起綁成連續訊號；沒有就只綁這一個`;
    keymapNoticeInVolumeGroup = VOLUME_MODE_GROUP_ACTIONS.includes(state.listeningKeyAction);
    renderKeymapRows();
  };

  const resolvePendingClicks = () => {
    if (pendingClickTimerId) {
      clearTimeout(pendingClickTimerId);
      pendingClickTimerId = null;
    }
    const code = pendingClickCode;
    const count = pendingClickCount;
    const wasLearning = pendingClickIsLearning;
    const source = pendingClickSource;
    const firstPressAt = pendingClickFirstAt;
    const lastPressAt = pendingClickLastAt;
    const session = pendingClickSession;
    pendingClickCode = null;
    pendingClickCount = 0;
    pendingClickIsLearning = false;
    pendingClickSource = '';
    if (code === null) return;

    const binding = makeKeyBinding(code, count);
    const name = describeKeyBinding(binding);
    // The keymap window may have been opened, closed or cancelled while the presses were being counted,
    // or learning was cancelled and started again: the press belongs to the learning that ended
    if (wasLearning !== Boolean(state.listeningKeyAction) || (wasLearning && session !== learnSession)) {
      logKeyEvent(`${name} → 略過（學習狀態在連擊計數期間改變了）`);
      // A signal that waited for this press must not stay behind
      if (!isLearnHeldCurrent(learnHeld)) cancelLearnHeld();
      if (heldStep && !heldStep.timerId) releaseHeldStep('學習狀態改變了');
      return;
    }
    if (wasLearning) {
      learnResolvedBinding(binding, firstPressAt, lastPressAt);
      return;
    }
    dispatchResolvedBinding(binding, { source, firstPressAt, lastPressAt });
  };

  const registerKeyClick = (code, maxClicks, isLearning, inputSource = '') => {
    // A press of a different key ends the count for the previous one right away
    if (pendingClickCode !== null && (pendingClickCode !== code || pendingClickIsLearning !== isLearning || pendingClickSession !== learnSession)) {
      resolvePendingClicks();
    }
    if (pendingClickTimerId) clearTimeout(pendingClickTimerId);
    pendingClickTimerId = null;
    const now = Date.now();
    if (pendingClickCount === 0) pendingClickFirstAt = now;
    pendingClickLastAt = now;
    pendingClickCode = code;
    pendingClickCount += 1;
    pendingClickIsLearning = isLearning;
    pendingClickSession = learnSession;
    pendingClickSource = inputSource || pendingClickSource;
    if (pendingClickCount >= maxClicks) {
      resolvePendingClicks();
      return;
    }
    pendingClickTimerId = setTimeout(resolvePendingClicks, MULTI_CLICK_WINDOW_MS);
  };

  // One physical press of a key that is bound, or of any key while learning.
  const handleKeyPress = (code, trace, inputSource = '') => {
    const isLearning = Boolean(state.listeningKeyAction);
    const nth = (pendingClickCode === code && pendingClickIsLearning === isLearning ? pendingClickCount : 0) + 1;

    if (isLearning) {
      const after = isLearnHeldCurrent(learnHeld) ? `接在 ${describeKeyBinding(learnHeld.binding)} 之後，` : '';
      trace(`學習中：${after}第 ${nth} 下（連按可綁雙擊 / 三擊；${KEY_SEQUENCE_LEARN_GAP_MS / 1000} 秒內接著來的另一個訊號會一起綁成連續訊號）`);
      registerKeyClick(code, MAX_KEY_CLICKS, true, inputSource);
      return;
    }

    // An open volume mode stays open while this press is counted, held or carried out
    noteVolumeModeKeyPress();

    const maxClicks = maxClicksBoundToKey(code);
    if (maxClicks > 1) {
      trace(`第 ${nth} 下（這顆鍵設有連擊，停 ${MULTI_CLICK_WINDOW_MS / 1000} 秒後才執行）`);
      registerKeyClick(code, maxClicks, false, inputSource);
      return;
    }

    // Single-click-only key: nothing to count, the signal is complete
    if (pendingClickCode !== null) resolvePendingClicks();
    const now = Date.now();
    dispatchResolvedBinding(code, { source: inputSource, firstPressAt: now, lastPressAt: now, trace });
  };

  // --- Input event trace (shown in the diagnostics viewer) ---
  // Typing in a real text field (API keys, subtitles) is never traced: those keystrokes are private.
  const isTypingInRealField = () => {
    const el = document.activeElement;
    if (!el || el.id === 'btKeyCatcher') return false;
    if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return false;
    return !el.closest('.hidden');
  };
  const describeFocus = () => {
    const el = document.activeElement;
    if (!el || el === document.body) return '頁面';
    if (el.id === 'btKeyCatcher') return '隱藏輸入框';
    return el.id ? `${el.tagName.toLowerCase()}#${el.id}` : el.tagName.toLowerCase();
  };
  const describeKeyEvent = (e) =>
    `${e.type} code="${e.code || ''}" key="${e.key === ' ' ? '(空白)' : (e.key || '')}" keyCode=${e.keyCode || 0} 焦點=${describeFocus()}`;

  window.addEventListener('keydown', (e) => {
    const activeEl = document.activeElement;
    const isCatcher = activeEl?.id === 'btKeyCatcher';
    if (!isCatcher && isTypingInRealField()) return;

    // A held key auto-repeats; trace only the first keydown of each press
    const trace = (result) => {
      if (!e.repeat) logKeyEvent(`${describeKeyEvent(e)} → ${result}`);
    };

    const code = normalizeKeyCode(e.code, e.key);
    if (!code) {
      trace('無法辨識的按鍵，略過');
      return;
    }

    if (!state.listeningKeyAction && maxClicksBoundToKey(code) === 0) {
      trace(`沒有綁定任何動作（可到「按鍵」視窗把 ${code} 學起來）`);
      return;
    }
    e.preventDefault();
    lastKeydownHandledCode = code;
    lastKeydownHandledAt = Date.now();
    keyupSwallowCodes.add(code);
    if (isCatcher && btCatcher) btCatcher.value = '';

    // A held key auto-repeats keydown; one physical press must count only once
    if (e.repeat) return;
    handleKeyPress(code, trace, `${describeKeyEvent(e)} trusted=${e.isTrusted ? 1 : 0}`);
  });

  window.addEventListener('keyup', (e) => {
    const code = normalizeKeyCode(e.code, e.key);
    // The release of a key we acted on must not additionally click whichever button has focus (Space does that on keyup)
    if (keyupSwallowCodes.delete(code)) e.preventDefault();
    if (!isTypingInRealField()) logKeyEvent(`${describeKeyEvent(e)} → 放開（無動作）`);
  });

  // Many phone remotes are not keyboards at all: they fake a finger tap or swipe at a fixed screen position.
  // Tracing pointer presses makes that visible (taps inside the viewer itself are left out).
  window.addEventListener('pointerdown', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('#modalDiag')) return;
    const owner = target?.closest('[id]');
    logKeyEvent(`pointerdown type=${e.pointerType || '?'} 位置=(${Math.round(e.clientX)}, ${Math.round(e.clientY)}) 目標=${owner ? `#${owner.id}` : (target?.tagName.toLowerCase() || '?')}`);
  }, true);

  // Fallback for iOS PWA where Bluetooth HID letters (a, b, c) fire `input` without a usable `keydown`
  if (btCatcher) {
    btCatcher.addEventListener('input', (e) => {
      const val = btCatcher.value;
      btCatcher.value = '';
      if (!val) return;
      const ch = val.slice(-1);
      const code = normalizeKeyCode('', ch);
      const trace = (result) => logKeyEvent(`隱藏輸入框 input 收到 "${ch === ' ' ? '(空白)' : ch}"（視為 ${code || '無法辨識'}） → ${result}`);
      if (!code) {
        trace('略過');
        return;
      }
      if (code === lastKeydownHandledCode && Date.now() - lastKeydownHandledAt < 120) {
        trace('略過：同一下按鍵已由 keydown 處理');
        return;
      }
      if (!state.listeningKeyAction && maxClicksBoundToKey(code) === 0) {
        trace('沒有綁定任何動作');
        return;
      }
      const inputSource = `隱藏輸入框 input "${ch === ' ' ? '(空白)' : ch}" code=${code} inputType=${e?.inputType || '?'} trusted=${e?.isTrusted ? 1 : 0}`;
      handleKeyPress(code, trace, inputSource);
    });
  }

  // Keep Bluetooth HID focus on #btKeyCatcher after any button tap on iOS PWA (e.g. 難句, 待辦, 複製,
  // 字幕, 重複次數, closing a modal…) instead of maintaining a fragile allowlist of button IDs.
  // Modals containing real form inputs are excluded while open so taps there never steal focus.
  const INPUT_MODAL_IDS = ['modalImport', 'modalAiSettings', 'modalGptLive', 'modalTodoList', 'modalPackTranslate', 'modalLevelSettings'];
  const isAnyInputModalOpen = () =>
    INPUT_MODAL_IDS.some((id) => {
      const el = document.getElementById(id);
      return Boolean(el && !el.classList.contains('hidden'));
    });

  const shouldRestoreBtCatcherOnClick = (target) => {
    if (!btCatcher || isAnyInputModalOpen()) return false;
    if (isTypingInRealField()) return false;
    if (target instanceof Element && target.closest('input, textarea, select, label, [contenteditable="true"], a')) {
      return false;
    }
    if (!(target instanceof Element && target.closest('button'))) {
      try {
        if (window.getSelection && window.getSelection().toString()) return false;
      } catch (e) {}
    }
    return true;
  };

  // Interactive controls handle their own click/focus: blank-space pointerup/touchend must not move
  // focus ahead of their upcoming click (on iOS Safari, focusing another element in touchend can
  // interfere with the synthetic click on a button or control)
  const BLANK_TAP_SKIP_SELECTOR = 'button, a, input, textarea, select, label, summary, [contenteditable="true"], [role="button"], .cursor-pointer, .word-token, .word-chip, #levelGestureOverlay';
  const BLANK_TAP_MAX_TRAVEL_PX = 10;
  const BLANK_TAP_MAX_MS = 700;

  const shouldRestoreBtCatcherOnBlankTap = (target) => {
    if (!shouldRestoreBtCatcherOnClick(target)) return false;
    if (target instanceof Element && target.closest(BLANK_TAP_SKIP_SELECTOR)) return false;
    return true;
  };

  document.addEventListener('click', (e) => {
    if (shouldRestoreBtCatcherOnClick(e.target)) focusBtKeyCatcher();
  });

  // iPhone does not send `click` for a tap on an empty part of the page, so tapping blank space
  // after opening the PWA otherwise could not arm #btKeyCatcher. A short, still single-finger tap
  // restores focus via pointerup (with touchend fallback for iOS WebKit versions that only grant
  // focus inside touch events), while scrolls, swipes and long presses stay untouched.
  let blankPointerTap = null;
  document.addEventListener('pointerdown', (e) => {
    blankPointerTap = e.isPrimary ? { id: e.pointerId, x: e.clientX, y: e.clientY, atMs: Date.now() } : null;
  }, { passive: true });
  document.addEventListener('pointercancel', () => { blankPointerTap = null; }, { passive: true });
  document.addEventListener('pointerup', (e) => {
    const press = blankPointerTap;
    blankPointerTap = null;
    if (!press || e.pointerId !== press.id) return;
    if (Date.now() - press.atMs > BLANK_TAP_MAX_MS) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > BLANK_TAP_MAX_TRAVEL_PX) return;
    if (shouldRestoreBtCatcherOnBlankTap(e.target)) focusBtKeyCatcher();
  }, { passive: true });

  let blankTouchTap = null;
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) {
      blankTouchTap = null;
      return;
    }
    const t = e.touches[0];
    blankTouchTap = { id: t.identifier, x: t.clientX, y: t.clientY, atMs: Date.now() };
  }, { passive: true });
  document.addEventListener('touchcancel', () => { blankTouchTap = null; }, { passive: true });
  document.addEventListener('touchend', (e) => {
    const press = blankTouchTap;
    blankTouchTap = null;
    if (!press || e.touches.length > 0) return;
    const t = Array.from(e.changedTouches || []).find((ct) => ct.identifier === press.id);
    if (!t) return;
    if (Date.now() - press.atMs > BLANK_TAP_MAX_MS) return;
    if (Math.hypot(t.clientX - press.x, t.clientY - press.y) > BLANK_TAP_MAX_TRAVEL_PX) return;
    if (document.activeElement !== btCatcher && shouldRestoreBtCatcherOnBlankTap(e.target)) {
      focusBtKeyCatcher();
    }
  }, { passive: true });

  // The control buttons also act on a press that slid a little, and then no click follows
  ['btnControlPrev', 'btnControlPlay', 'btnControlNext', 'btnControlSpeed'].forEach((id) => {
    safeOn(id, 'pointerup', focusBtKeyCatcher);
  });

  // Release hidden catcher when opening modals that contain real text inputs
  safeOn('btnOpenImportModal', 'click', blurBtKeyCatcher);
  safeOn('btnOpenAiSettings', 'click', blurBtKeyCatcher);
  safeOn('btnDrawerOpenAiKey', 'click', blurBtKeyCatcher);
  safeOn('btnOpenTodoList', 'click', blurBtKeyCatcher);

  // Modal: GPT-Live Real-Time Voice Conversation
  initGptLiveModule({
    onOpenAiSettings: openAiSettingsModal,
    onBlurBtCatcher: blurBtKeyCatcher,
    onFocusBtCatcher: focusBtKeyCatcher,
    onCaptureSnapshot: captureDiagnosticSnapshot
  });
  safeOn('btnOpenGptLive', 'click', (e) => {
    blurBtKeyCatcher();
    openGptLiveModal({ trigger: describeUiEvent('點擊 #btnOpenGptLive', e) });
  });
  safeOn('btnGptLiveExplainSentence', 'click', (e) => {
    focusBtKeyCatcher();
    openGptLiveAndExplainCurrentSentence({ trigger: describeUiEvent('點擊 #btnGptLiveExplainSentence', e) });
  });

  // Modal: Import & Smart VAD Splitter Workbench (Tab A + Tab B)
  const modalImport = document.getElementById('modalImport');
  const tabBtnLong = document.getElementById('tabBtnLongAudio');
  const tabBtnZip = document.getElementById('tabBtnZipMulti');

  const setImportTab = (mode) => {
    const isLong = mode === 'long';
    document.getElementById('panelLongAudio')?.classList.toggle('hidden', !isLong);
    document.getElementById('panelZipMulti')?.classList.toggle('hidden', isLong);
    document.getElementById('btnConfirmSaveSplitPack')?.classList.toggle('hidden', !isLong);
    document.getElementById('btnConfirmZipImport')?.classList.toggle('hidden', isLong);

    if (tabBtnLong && tabBtnZip) {
      tabBtnLong.className = isLong
        ? 'flex-1 py-2 px-3 rounded-xl bg-sky-500 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 transition'
        : 'flex-1 py-2 px-3 rounded-xl bg-slate-800 text-slate-300 font-bold text-xs flex items-center justify-center gap-1.5 transition';
      tabBtnZip.className = !isLong
        ? 'flex-1 py-2 px-3 rounded-xl bg-sky-500 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 transition'
        : 'flex-1 py-2 px-3 rounded-xl bg-slate-800 text-slate-300 font-bold text-xs flex items-center justify-center gap-1.5 transition';
    }
  };

  safeOn('btnOpenImportModal', 'click', (e) => {
    pausePlaybackInPlace('開啟匯入工作台', { trigger: describeUiEvent('點擊 #btnOpenImportModal', e) });
    modalImport?.classList.remove('hidden');
    renderStorageStatusLine();
    refreshStorageUsage().then(renderStorageStatusLine);
    refreshLibraryBackupCard();
    // Asked again on every open: the keys or the providers' model lists may have changed since
    loadAutoTranslateEngines();
  });
  safeOn('btnCloseImportModal', 'click', () => modalImport?.classList.add('hidden'));
  safeOn('btnCancelImport', 'click', () => modalImport?.classList.add('hidden'));
  safeOn('tabBtnLongAudio', 'click', () => setImportTab('long'));
  safeOn('tabBtnZipMulti', 'click', () => setImportTab('zip'));

  // Tab A: VAD Long Audio Workbench
  ['sliderVadDb', 'sliderVadSilenceMs', 'sliderVadMinClipMs', 'sliderVadPadMs'].forEach(id => {
    safeOn(id, 'input', refreshVadWorkbenchPreview);
  });
  safeOn('textareaLongSubs', 'input', () => {
    // An undo puts the earlier subtitle text back; after typing, that would discard what was typed
    clearVadEditUndo();
    renderVadChunkListUI();
  });
  safeOn('btnUndoVadEdit', 'click', undoLastVadEdit);
  safeOn('chkKeepLineNumbers', 'change', renderVadChunkListUI);
  safeOn('btnAutoFindDbThreshold', 'click', autoFindMatchingDbThreshold);
  // Translate right after transcription: on unless the user switched it off
  const AUTO_TRANSLATE_AFTER_TRANSCRIBE_LS_KEY = 'car_shadowing_auto_translate_after_transcribe_v1';
  const chkAutoTranslateAfterTranscribe = document.getElementById('chkAutoTranslateAfterTranscribe');
  if (chkAutoTranslateAfterTranscribe) {
    chkAutoTranslateAfterTranscribe.checked = safeStorage.getItem(AUTO_TRANSLATE_AFTER_TRANSCRIBE_LS_KEY) !== '0';
    chkAutoTranslateAfterTranscribe.addEventListener('change', () => {
      safeStorage.setItem(AUTO_TRANSLATE_AFTER_TRANSCRIBE_LS_KEY, chkAutoTranslateAfterTranscribe.checked ? '1' : '0');
    });
  }
  let transcribeTranslateCancelRequested = false;
  safeOn('chkAutoTranslateAfterTranscribe', 'change', () => renderAutoTranslateModelSelect());

  safeOn('btnAiTranscribeLongAudio', 'click', async () => {
    if (!state.vadAudioBuffer) {
      showGiantHud('⚠️', '請先選擇長音檔', '請先在左側載入 .mp3 / .wav / .m4a 後再點聽打', 'border-amber-400/90');
      return;
    }
    const btn = document.getElementById('btnAiTranscribeLongAudio');
    const statusEl = document.getElementById('aiTranscribeStatus');
    const textarea = document.getElementById('textareaLongSubs');
    const cancelTranslateBtn = document.getElementById('btnCancelTranscribeTranslate');
    const keepNumbers = document.getElementById('chkKeepLineNumbers')?.checked;

    if (btn) btn.disabled = true;
    if (statusEl) {
      statusEl.classList.remove('hidden');
      statusEl.textContent = '⏳ 準備開始 AI 自動聽打...';
    }
    // A locked phone suspends the page, and the transcription or translation with it
    setScreenWakeLockHold('transcribe', true);

    try {
      const result = await transcribeLongAudioWithAi(state.vadAudioBuffer, (msg) => {
        if (statusEl) statusEl.textContent = msg;
      });

      state.vadTranslatedZh = null;
      const lines = result.lines.map((item) => ({ en: String(item.en || '').trim(), zh: String(item.zh || '').trim() }));
      // Chinese that came with the transcript itself (Gemini) is machine text; remembered so that it is
      // not later taken for something the user typed
      state.vadTranscribedZhPairs = new Set(lines.filter((line) => line.zh).map((line) => `${line.en}\n${line.zh}`));
      const writeLinesToTextarea = () => {
        if (!textarea) return;
        textarea.value = lines.map((item, idx) => {
          const enPart = keepNumbers ? `${idx + 1}. ${item.en}` : item.en;
          return item.zh ? `${enPart} || ${item.zh}` : enPart;
        }).join('\n');
      };
      writeLinesToTextarea();

      const metaParts = [
        result.trimmedHeadSec > 0.2 ? `已裁切開頭 ${result.trimmedHeadSec.toFixed(1)}s 靜音` : '無開頭靜音',
        `分 ${result.chunkCount || 1} 段`,
        result.resamplerUsed || '16kHz'
      ];
      const metaSummary = metaParts.join('｜');

      const transcribeDoneText = `✅ ${result.modelUsed} 聽打完成：共 ${result.lines.length} 句（${metaSummary}）${result.usageText ? `\n🧾 ${result.usageText}` : ''}`;
      if (result.usageText && typeof window.logDiag === 'function') window.logDiag('INFO', `聽打（${result.modelUsed}）${result.usageText}`);
      // Read when shown, so a translation pass that follows is already counted
      const monthSpendLine = () => {
        const text = describeMonthSpendLine();
        return text ? `\n📊 ${text}` : '';
      };
      if (statusEl) statusEl.textContent = transcribeDoneText + monthSpendLine();
      if (result.segments && result.segments.length > 0) {
        state.vadSegments = result.segments;
        // Whisper's sentence times tend to be a little early: cuts that landed on sound move to the pause
        // next to them ("↩ 復原上一步" puts Whisper's own cuts back)
        alignVadCutsToPauses();
        renderVadChunkListUI();
        drawVadWaveformCanvas();
        // Kept in the diagnostics log too, so that two transcriptions of the same audio can be compared
        const cutSummary = describeVadCutSummaryText();
        if (cutSummary && typeof window.logDiag === 'function') window.logDiag('INFO', `${result.modelUsed} ${cutSummary}`);
        showGiantHud('🎙️', `聽打完成 ${result.lines.length} 句`, `${result.modelUsed}｜已套用精準時間軸`, 'border-emerald-400/90');
      } else {
        autoFindMatchingDbThreshold();
        showGiantHud('🎙️', `聽打完成 ${result.lines.length} 句`, '已寫入英文字幕並對齊切點', 'border-emerald-400/90');
      }

      // Second pass: Chinese from the dedicated translation engine, on the finished English transcript
      if (document.getElementById('chkAutoTranslateAfterTranscribe')?.checked) {
        const setTranslateNote = (text, isFinal = false) => {
          if (statusEl) statusEl.textContent = `${transcribeDoneText}\n${text}${isFinal ? monthSpendLine() : ''}`;
        };
        transcribeTranslateCancelRequested = false;
        cancelTranslateBtn?.classList.remove('hidden');
        // The box is rewritten batch by batch; typing into it meanwhile would be overwritten
        if (textarea) textarea.readOnly = true;
        let outcome;
        try {
          outcome = await translateTranscriptLines(lines, document.getElementById('inputLongPackName')?.value || '', {
            onNote: (text) => setTranslateNote(`🌐 ${transcribeTranslateCancelRequested ? '中止中…（等目前這一批回來就停）' : text}`),
            shouldCancel: () => transcribeTranslateCancelRequested,
            onLinesUpdated: writeLinesToTextarea
          });
        } finally {
          if (textarea) textarea.readOnly = false;
          cancelTranslateBtn?.classList.add('hidden');
        }

        const translatedLines = lines.filter((line) => line.zh && line.zhSource);
        if (translatedLines.length > 0) {
          state.vadTranslatedZh = {
            zhSource: `${PACK_TRANSLATE_ZH_SOURCE_PREFIX}${outcome.engine.model}`,
            pairs: new Set(translatedLines.map((line) => `${line.en}\n${line.zh}`))
          };
        }
        writeLinesToTextarea();
        renderVadChunkListUI();

        const laterHint = '存成教材後，可到「句子清單 → 整包翻譯」處理。';
        if (!outcome.result) {
          setTranslateNote(`🌐 沒有自動翻譯中文：${outcome.noEngineReason}。${laterHint}`, true);
        } else {
          const { engine, skipped, result: tr } = outcome;
          const notes = [];
          if (skipped.length > 0) {
            notes.push(`ℹ️ 這把金鑰無法使用 ${skipped.map((e) => e.model).join('、')}，已改用 ${engine.model}（${engine.tierLabel}）`);
          }
          notes.push(`🌐 已用 ${engine.model} 翻譯 ${tr.translated} / ${tr.total} 句中文`);
          if (tr.failedIds.length > 0) notes.push(`⚠️ 第 ${tr.failedIds.join('、')} 句沒有取得合格的翻譯`);
          if (tr.cancelled) notes.push('已中止翻譯，完成的部分已保留');
          if (tr.error) {
            notes.push(`❌ 翻譯中斷：${describeTranslateError(tr.error, engine)}`);
            notes.push(`英文字幕不受影響。${laterHint}`);
            if (typeof window.logDiag === 'function') {
              window.logDiag('WARN', `聽打後翻譯中斷（${engine.model}，完成 ${tr.translated}/${tr.total}）：${tr.error?.message || tr.error}`);
            }
          }
          const usageText = describeUsage(engine, tr.usage);
          if (usageText) {
            notes.push(`🧾 ${usageText}`);
            if (typeof window.logDiag === 'function') window.logDiag('INFO', `聽打後翻譯（${engine.model}）${usageText}`);
          }
          setTranslateNote(notes.join('\n'), true);
          if (tr.error) {
            showGiantHud('⚠️', '中文翻譯沒有完成', `已翻譯 ${tr.translated} / ${tr.total} 句，英文字幕已完成`, 'border-amber-400/90');
          } else if (tr.translated > 0) {
            showGiantHud('🌐', `中文翻譯完成 ${tr.translated} 句`, engine.model, 'border-emerald-400/90');
          }
        }
      }
    } catch (err) {
      if (err && err.code === 'NO_API_KEY') {
        if (statusEl) {
          statusEl.textContent = '🔑 尚未設定 API Key，請先填入免費 Groq（推薦）或 Gemini 金鑰後重試';
        }
        showGiantHud('🔑', '請先設定免費 AI 金鑰', '填入 Groq 或 Gemini Key 即可一鍵自動聽打', 'border-violet-400/90');
        openAiSettingsModal();
      } else {
        if (statusEl) statusEl.textContent = `❌ 聽打失敗：${err?.message || '未知錯誤'}`;
        showGiantHud('❌', '自動聽打失敗', err?.message || '請確認網路或金鑰額度', 'border-rose-400/90');
      }
    } finally {
      setScreenWakeLockHold('transcribe', false);
      if (btn) btn.disabled = false;
    }
  });
  safeOn('btnCancelTranscribeTranslate', 'click', () => {
    transcribeTranslateCancelRequested = true;
  });

  safeOn('btnScrollToChunks', 'click', () => {
    document.getElementById('vadChunkListSection')?.scrollIntoView({ behavior: 'smooth' });
  });
  safeOn('btnScrollBackSliders', 'click', () => {
    document.getElementById('vadTopControlSection')?.scrollIntoView({ behavior: 'smooth' });
  });

  safeOn('inputLongAudioFile', 'change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    document.getElementById('vadAudioFileMeta').textContent = `解碼中：${file.name}...`;
    try {
      const arrBuf = await file.arrayBuffer();
      const ctx = getAudioContext();
      const audioBuf = await ctx.decodeAudioData(arrBuf);
      document.getElementById('vadAudioFileMeta').textContent = `${file.name} (${audioBuf.duration.toFixed(1)}s)`;
      document.getElementById('inputLongPackName').value = file.name.replace(/\.[^.]+$/, '');
      precomputeAudioEnvelope(audioBuf);
      refreshVadWorkbenchPreview();
    } catch (err) {
      document.getElementById('vadAudioFileMeta').textContent = `❌ 音檔解碼失敗：${err.message}`;
    }
  });

  safeOn('btnConfirmSaveSplitPack', 'click', async () => {
    const packName = document.getElementById('inputLongPackName')?.value || '長音檔切分教材';
    const normMode = document.getElementById('selectVadNormMode')?.value || 'rms';
    const newPack = buildSplitPackFromVad(packName, normMode);
    if (!newPack) {
      showGiantHud('⚠️', '尚未切出音檔段落', '請先載入長音檔', 'border-amber-400/90');
      return;
    }

    const saved = await savePackToDB(newPack);
    state.packs.push(newPack);
    state.currentPack = newPack;
    state.currentIndex = 0;
    state.repeatCountCurrent = 1;
    state.pausedOffsetSec = 0;
    savePrefsSync();
    renderMainStage();
    modalImport?.classList.add('hidden');
    if (saved) {
      showGiantHud('💾', `已儲存 ${newPack.items.length} 句教材`, newPack.name, 'border-emerald-400/90');
      ensureStorageProtection();
    } else {
      showPackSaveFailedHud();
    }
  });

  // Tab B: ZIP / Multi-File Import
  safeOn('inputZipOrMultiFiles', 'change', (e) => {
    const files = Array.from(e.target.files || []);
    const statusEl = document.getElementById('zipImportStatus');
    if (!files.length) {
      if (statusEl) statusEl.textContent = '尚未選擇檔案';
      return;
    }
    const zipFile = files.find(f => f.name.toLowerCase().endsWith('.zip'));
    if (zipFile) {
      const nameInput = document.getElementById('inputZipPackName');
      if (nameInput) nameInput.value = zipFile.name.replace(/\.zip$/i, '');
    }
    const previewNames = files.slice(0, 3).map(f => f.name).join(', ');
    if (statusEl) {
      statusEl.textContent = `已選取 ${files.length} 個檔案：${previewNames}${files.length > 3 ? ' ...' : ''}`;
    }
  });

  safeOn('btnConfirmZipImport', 'click', async () => {
    const fileInput = document.getElementById('inputZipOrMultiFiles');
    const statusEl = document.getElementById('zipImportStatus');
    const btnConfirm = document.getElementById('btnConfirmZipImport');
    const files = fileInput?.files;

    if (!files || !files.length) {
      showGiantHud('⚠️', '尚未選擇檔案', '請先選擇 ZIP 壓縮檔或多個音訊檔', 'border-amber-400/90');
      return;
    }

    if (btnConfirm) btnConfirm.disabled = true;
    // Only used when the file turns out to be a backup of the whole library
    const librarySession = createLibraryRestoreSession();
    try {
      const packName = document.getElementById('inputZipPackName')?.value || 'ZIP_匯入教材';
      const newPack = await importZipOrMultiFiles(files, packName, (msg) => {
        if (statusEl) statusEl.textContent = msg;
      }, { storeLibraryPack: librarySession.storePack });
      if (newPack.restoredLibrary) {
        // A backup of the whole library: its packs were stored one by one while it was read
        librarySession.activate();
        const outcome = librarySession.describe(newPack);
        const settingsNote = await restoreSettingsFromLibraryBackup(newPack.settingsText);
        if (settingsNote.problem) outcome.hasProblem = true;
        if (statusEl) statusEl.textContent = [outcome.statusText, settingsNote.text].filter(Boolean).join('\n');
        if (fileInput) fileInput.value = '';
        if (outcome.restoredCount > 0) {
          renderMainStage();
          refreshLibraryBackupCard();
          ensureStorageProtection();
        }
        if (outcome.restoredCount > 0 && !outcome.hasProblem) modalImport?.classList.add('hidden');
        showGiantHud(outcome.hudIcon, outcome.hudTitle, outcome.hudSub, outcome.hasProblem ? 'border-amber-400/90' : 'border-emerald-400/90', outcome.hasProblem ? 5000 : 2500);
        return;
      }
      const wasRestored = Boolean(newPack.restoredFromBackup);
      delete newPack.restoredFromBackup;
      const saved = await savePackToDB(newPack);
      state.packs.push(newPack);
      state.currentPack = newPack;
      state.currentIndex = 0;
      state.repeatCountCurrent = 1;
      state.pausedOffsetSec = 0;
      savePrefsSync();
      renderMainStage();
      if (statusEl) {
        statusEl.textContent = saved
          ? `✅ 已成功${wasRestored ? '還原備份' : '匯入'} ${newPack.items.length} 句教材！`
          : `⚠️ 已載入 ${newPack.items.length} 句，但未能寫入裝置（重新整理後會遺失）`;
      }
      if (fileInput) fileInput.value = '';
      modalImport?.classList.add('hidden');
      if (saved) {
        showGiantHud(
          wasRestored ? '♻️' : '📦',
          wasRestored ? `已還原備份 ${newPack.items.length} 句` : `已匯入 ${newPack.items.length} 句教材`,
          wasRestored ? `${newPack.name}（含中譯與 AI 筆記）` : newPack.name,
          'border-emerald-400/90'
        );
        ensureStorageProtection();
      } else {
        showPackSaveFailedHud();
      }
    } catch (err) {
      // A library restore that broke off midway keeps the packs it had already stored
      const keptCount = librarySession.storedCount();
      if (keptCount > 0) {
        librarySession.activate();
        renderMainStage();
        refreshLibraryBackupCard();
      }
      if (statusEl) {
        statusEl.textContent = `❌ 匯入失敗：${err.message}`
          + (keptCount > 0 ? `\n中斷前已還原 ${keptCount} 份教材；再匯入同一個備份檔會從中斷的地方接著還原` : '');
      }
      showGiantHud('❌', '匯入失敗', err.message || '請檢查檔案格式', 'border-rose-400/90');
    } finally {
      if (btnConfirm) btnConfirm.disabled = false;
    }
  });
}

function bootstrapApp() {
  // For the loader in index.html: the program files loaded and fit together
  window.__appStarted = true;
  document.getElementById('btnBootRetry')?.remove();
  initApplication();
  bindAllEvents();
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', bootstrapApp);
} else {
  bootstrapApp();
}

// EOF: js/app.js