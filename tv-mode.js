import {
  store,
  mutateState
} from "./firebase-store.js?v=20261207";
import {
  pauseJingle,
  resumeJingle,
  nextJingleTrack,
  playDrumrollSound,
  playCoinSound,
  playTreasureSound,
  playTrapSound,
  playGavelSound,
  playFanfareSound,
  playPhraseChimeSound,
  isAudioMuted,
  isBgmMuted,
  isSfxMuted,
  isChimeMuted,
  toggleMute,
  toggleBgmMute,
  toggleSfxMute,
  toggleChimeMute,
  syncMuteButtonUI,
  getBgmVolume,
  setBgmVolume,
  getSfxVolume,
  setSfxVolume,
  getChimeVolume,
  setChimeVolume,
  getAudioScenes,
  applyAudioScene,
  saveAudioScenePreset,
  getAudioState
} from "./sounds.js?v=20261207";
import { showToast, isAnyAppModalOpen } from "./ui-helpers.js?v=20261207";

// =========================================================================
// MESA DE CONTROLE REMOTA DO PALCO DA TV (ENVIA COMANDOS PARA tv.html)
// =========================================================================
const TV_CHANNEL_NAME = "leilao_natal_tv_channel_v1";
const TV_SETTINGS_STORAGE_KEY = "leilao_tv_settings_v3";

let broadcastChannel = null;
let tvWindowRef = null;
let volumeSyncDebounce = null;
let controllerStatusResetTimer = null;

function loadSavedTvSettings() {
  let saved = {};
  try {
    const raw = localStorage.getItem(TV_SETTINGS_STORAGE_KEY);
    if (raw) saved = JSON.parse(raw) || {};
  } catch {}

  const soundScenes = getAudioScenes();
  const mergedScenes = {
    auction: {
      bgmVolume: saved.scenes?.auction?.bgmVolume ?? soundScenes.auction.bgmVolume,
      sfxVolume: saved.scenes?.auction?.sfxVolume ?? soundScenes.auction.sfxVolume,
      chimeVolume: saved.scenes?.auction?.chimeVolume ?? soundScenes.auction.chimeVolume
    },
    party: {
      bgmVolume: saved.scenes?.party?.bgmVolume ?? soundScenes.party.bgmVolume,
      sfxVolume: saved.scenes?.party?.sfxVolume ?? soundScenes.party.sfxVolume,
      chimeVolume: saved.scenes?.party?.chimeVolume ?? soundScenes.party.chimeVolume
    }
  };

  const parsedOffset = Number(saved.leftOffsetPct);

  return {
    stageAct: saved.stageAct === "auction" ? "auction" : "pre",
    leftOffsetPct: Number.isFinite(parsedOffset) && parsedOffset >= 0 && parsedOffset <= 35
      ? Math.round(parsedOffset)
      : 0,
    audioOutputMode: saved.audioOutputMode === "controller" ? "controller" : "tv",
    showQrCode: saved.showQrCode !== false,
    bgmMuted: typeof saved.bgmMuted === "boolean" ? saved.bgmMuted : isBgmMuted(),
    sfxMuted: typeof saved.sfxMuted === "boolean" ? saved.sfxMuted : isSfxMuted(),
    chimeMuted: typeof saved.chimeMuted === "boolean" ? saved.chimeMuted : isChimeMuted(),
    bgmVolume: typeof saved.bgmVolume === "number" ? saved.bgmVolume : getBgmVolume(),
    sfxVolume: typeof saved.sfxVolume === "number" ? saved.sfxVolume : getSfxVolume(),
    chimeVolume: typeof saved.chimeVolume === "number" ? saved.chimeVolume : getChimeVolume(),
    activeScene: saved.activeScene === "auction" || saved.activeScene === "party"
      ? saved.activeScene
      : soundScenes.activeScene,
    scenes: mergedScenes
  };
}

let controllerTvSettings = loadSavedTvSettings();
let controllerBgmPlaying = false;
let lastSelectedScene = controllerTvSettings.activeScene === "party" ? "party" : "auction";

function saveTvSettingsLocally() {
  try {
    localStorage.setItem(TV_SETTINGS_STORAGE_KEY, JSON.stringify(controllerTvSettings));
  } catch {}
}

function getTvChannel() {
  if (!broadcastChannel && "BroadcastChannel" in window) {
    broadcastChannel = new BroadcastChannel(TV_CHANNEL_NAME);
  }
  return broadcastChannel;
}

function buildCommandPayload(type, extra = {}) {
  return {
    id: "cmd_" + Date.now() + "_" + Math.floor(Math.random() * 99999),
    ts: Date.now(),
    type,
    settings: structuredClone(controllerTvSettings),
    ...extra
  };
}

async function dispatchTvCommand(type, extra = {}, persistToCloud = true) {
  const cmd = buildCommandPayload(type, extra);

  // 1. Envio instantâneo (0ms) para aba no mesmo navegador / HDMI
  const ch = getTvChannel();
  if (ch) {
    try {
      ch.postMessage(cmd);
    } catch {}
  }

  // 2. Sincronização via Firestore para Smart TV / outro dispositivo Wi-Fi
  if (persistToCloud) {
    try {
      await mutateState((docState) => {
        docState.tvStageAct = controllerTvSettings.stageAct;
        docState.tvLeftOffsetPct = controllerTvSettings.leftOffsetPct;
        docState.tvSettings = structuredClone(controllerTvSettings);
        docState.tvCommand = cmd;
      });
    } catch (err) {
      console.warn("Falha ao sincronizar comando da TV na nuvem:", err);
    }
  }
}

function setControllerStageFeedback(labelText, resetAfterMs = 3600) {
  const statusEl = document.getElementById("tvControllerLastAction");
  if (!statusEl) return;
  statusEl.textContent = labelText;

  if (controllerStatusResetTimer) clearTimeout(controllerStatusResetTimer);
  if (resetAfterMs > 0) {
    controllerStatusResetTimer = setTimeout(() => {
      const isPre = controllerTvSettings.stageAct === "pre";
      statusEl.textContent = isPre
        ? "📸 Pré-Leilão ativo — fotos e frases no telão"
        : "🔨 Palco do Leilão ativo — pronto para lances";
    }, resetAfterMs);
  }
}

// -------------------------------------------------------------------------
// SINCRONIZAÇÃO VISUAL DA MESA DE CONTROLE NA PÁGINA RAIZ
// -------------------------------------------------------------------------
export function syncTvControllerUI() {
  const isPreAct = controllerTvSettings.stageAct !== "auction";
  const leftOffset = Number(controllerTvSettings.leftOffsetPct) || 0;
  const isTvAudio = controllerTvSettings.audioOutputMode === "tv";
  const isQrVisible = controllerTvSettings.showQrCode !== false;
  const bgmMuted = Boolean(controllerTvSettings.bgmMuted);
  const sfxMuted = Boolean(controllerTvSettings.sfxMuted);
  const chimeMuted = Boolean(controllerTvSettings.chimeMuted);
  const bgmPct = Math.round((controllerTvSettings.bgmVolume ?? 0.30) * 100);
  const sfxPct = Math.round((controllerTvSettings.sfxVolume ?? 0.85) * 100);
  const chimePct = Math.round((controllerTvSettings.chimeVolume ?? 0.55) * 100);

  // 1. Seletor dos Dois Atos ("📸 Pré-Leilão" vs "🔨 Palco do Leilão")
  const btnActPre = document.getElementById("tvActPreBtn");
  const btnActAuction = document.getElementById("tvActAuctionBtn");
  if (btnActPre) {
    btnActPre.className = isPreAct
      ? "flex-1 py-2.5 px-3 rounded-xl text-xs font-extrabold gold-btn transition flex items-center justify-center gap-1.5 shadow-md"
      : "flex-1 py-2.5 px-3 rounded-xl text-xs font-semibold bg-white/5 hover:bg-white/10 text-amber-100/80 border border-white/15 transition flex items-center justify-center gap-1.5";
  }
  if (btnActAuction) {
    btnActAuction.className = !isPreAct
      ? "flex-1 py-2.5 px-3 rounded-xl text-xs font-extrabold gold-btn transition flex items-center justify-center gap-1.5 shadow-md"
      : "flex-1 py-2.5 px-3 rounded-xl text-xs font-semibold bg-white/5 hover:bg-white/10 text-amber-100/80 border border-white/15 transition flex items-center justify-center gap-1.5";
  }

  // 2. Compensação da Borda Esquerda da TV (0%, 15%, 18%, 20% + slider 0–35%)
  const offsetLabel =
    document.getElementById("tvLeftOffsetPct") ||
    document.getElementById("tvLeftOffsetPctLabel");
  if (offsetLabel) {
    offsetLabel.textContent = `${leftOffset}%`;
  }
  const offsetSlider = document.getElementById("tvLeftOffsetSlider");
  if (offsetSlider && document.activeElement !== offsetSlider) {
    offsetSlider.value = String(leftOffset);
  }
  document.querySelectorAll("[data-offset], [data-tv-offset]").forEach((btn) => {
    const rawAttr = btn.getAttribute("data-offset") ?? btn.getAttribute("data-tv-offset");
    const val = Number(rawAttr);
    const isActive = val === leftOffset;
    btn.className = isActive
      ? "tv-offset-preset py-1.5 rounded-lg text-[11px] font-extrabold gold-btn transition"
      : "tv-offset-preset py-1.5 rounded-lg text-[11px] font-semibold bg-white/5 hover:bg-white/10 text-amber-100/85 border border-white/15 transition";
  });

  // 3. Botões de Saída de Áudio ("Som na TV" vs "Som neste aparelho")
  const btnModeTv = document.getElementById("tvAudioModeTvBtn");
  const btnModeCtrl = document.getElementById("tvAudioModeControllerBtn");
  if (btnModeTv) {
    btnModeTv.className = isTvAudio
      ? "flex-1 py-2 px-2.5 rounded-lg text-xs font-extrabold gold-btn transition"
      : "flex-1 py-2 px-2.5 rounded-lg text-xs font-semibold bg-white/5 hover:bg-white/10 text-amber-100/80 border border-white/15 transition";
  }
  if (btnModeCtrl) {
    btnModeCtrl.className = !isTvAudio
      ? "flex-1 py-2 px-2.5 rounded-lg text-xs font-extrabold gold-btn transition"
      : "flex-1 py-2 px-2.5 rounded-lg text-xs font-semibold bg-white/5 hover:bg-white/10 text-amber-100/80 border border-white/15 transition";
  }

  // 4. Botão Mostrar / Ocultar QR Code na TV + atalho Liberação Automática
  const qrBtn = document.getElementById("tvQrToggleBtn");
  if (qrBtn) {
    qrBtn.innerHTML = isQrVisible
      ? `<span>📱</span><span>QR Code: Visível</span>`
      : `<span>🙈</span><span>QR Code: Oculto</span>`;
    qrBtn.className = isQrVisible
      ? "w-full py-2 px-2.5 rounded-xl bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-400/45 text-xs font-bold text-emerald-200 transition flex items-center justify-center gap-1.5"
      : "w-full py-2 px-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-semibold text-amber-100/80 transition flex items-center justify-center gap-1.5";
  }

  const autoApproveBtn = document.getElementById("tvAutoApproveBtn");
  if (autoApproveBtn && store.state) {
    const isAuto = Boolean(store.state.autoApprovePhrases);
    autoApproveBtn.innerHTML = isAuto
      ? `<span>⚡</span><span>Frases: Automáticas</span>`
      : `<span>🛡️</span><span>Frases: Moderação</span>`;
    autoApproveBtn.className = isAuto
      ? "w-full py-2 px-2.5 rounded-xl bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-400/50 text-xs font-bold text-emerald-200 transition flex items-center justify-center gap-1.5"
      : "w-full py-2 px-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-amber-100 transition flex items-center justify-center gap-1.5";
  }

  // 5. Sliders e botões independentes de Música, Efeitos do Leilão e Avisos do Telão
  const bgmSlider = document.getElementById("tvBgmVolumeSlider");
  const bgmPctLabel = document.getElementById("tvBgmVolumePct");
  if (bgmSlider) bgmSlider.value = String(bgmPct);
  if (bgmPctLabel) bgmPctLabel.textContent = `${bgmPct}%`;

  const sfxSlider = document.getElementById("tvSfxVolumeSlider");
  const sfxPctLabel = document.getElementById("tvSfxVolumePct");
  if (sfxSlider) sfxSlider.value = String(sfxPct);
  if (sfxPctLabel) sfxPctLabel.textContent = `${sfxPct}%`;

  const chimeSlider = document.getElementById("tvChimeVolumeSlider");
  const chimePctLabel = document.getElementById("tvChimeVolumePct");
  if (chimeSlider) chimeSlider.value = String(chimePct);
  if (chimePctLabel) chimePctLabel.textContent = `${chimePct}%`;

  const bgmMuteBtn = document.getElementById("tvBgmMuteBtn");
  if (bgmMuteBtn) {
    bgmMuteBtn.setAttribute("aria-pressed", bgmMuted ? "true" : "false");
    bgmMuteBtn.innerHTML = bgmMuted
      ? `<span>🔇</span><span>Muda</span>`
      : `<span>🔊</span><span>Música</span>`;
    bgmMuteBtn.title = bgmMuted ? "Ativar música" : "Silenciar música";
  }

  const sfxMuteBtn = document.getElementById("tvSfxMuteBtn");
  if (sfxMuteBtn) {
    sfxMuteBtn.setAttribute("aria-pressed", sfxMuted ? "true" : "false");
    sfxMuteBtn.innerHTML = sfxMuted
      ? `<span>🔇</span><span>Efeitos Mudos</span>`
      : `<span>🔔</span><span>Efeitos Ativos</span>`;
    sfxMuteBtn.title = sfxMuted ? "Ativar efeitos" : "Silenciar efeitos";
  }

  const chimeMuteBtn = document.getElementById("tvChimeMuteBtn");
  if (chimeMuteBtn) {
    chimeMuteBtn.setAttribute("aria-pressed", chimeMuted ? "true" : "false");
    chimeMuteBtn.innerHTML = chimeMuted
      ? `<span>🔇</span><span>Mudo</span>`
      : `<span>💬</span><span>Ativo</span>`;
    chimeMuteBtn.title = chimeMuted ? "Ativar aviso de mensagens" : "Silenciar aviso de mensagens";
  }

  const muteBtn = document.getElementById("tvMuteToggleBtn");
  if (muteBtn) {
    muteBtn.setAttribute("aria-pressed", bgmMuted ? "true" : "false");
    muteBtn.innerHTML = bgmMuted
      ? `<span>🔇</span><span>Música Muda</span>`
      : `<span>🔊</span><span>Música Ativa</span>`;
  }

  const localState = getAudioState();
  const playPauseBtn = document.getElementById("tvPlayPauseBtn");
  if (playPauseBtn) {
    const activePlaying = isTvAudio ? controllerBgmPlaying && !bgmMuted : localState.playing && !bgmMuted;
    playPauseBtn.innerHTML = activePlaying
      ? `<span>⏸️</span><span>Pausar</span>`
      : `<span>▶️</span><span>Tocar</span>`;
  }

  // 6. Cenas Sonoras Salváveis em 3 canais ("Modo Leilão" e "Modo Festa")
  const defaultScenes = getAudioScenes();
  const scenes = controllerTvSettings.scenes || defaultScenes;
  const activeScene = controllerTvSettings.activeScene;

  ["auction", "party"].forEach((sceneKey) => {
    const applyBtn = document.getElementById(
      sceneKey === "auction" ? "tvSceneAuctionBtn" : "tvScenePartyBtn"
    );
    const metaEl = document.getElementById(
      sceneKey === "auction" ? "tvSceneAuctionMeta" : "tvScenePartyMeta"
    );
    const fallback = defaultScenes[sceneKey];
    const preset = scenes[sceneKey] || fallback;
    const bPct = Math.round((preset.bgmVolume ?? fallback.bgmVolume) * 100);
    const sPct = Math.round((preset.sfxVolume ?? fallback.sfxVolume) * 100);
    const cPct = Math.round((preset.chimeVolume ?? fallback.chimeVolume) * 100);

    if (metaEl) {
      metaEl.textContent = `🎵 ${bPct}% • 🔔 ${sPct}% • 💬 ${cPct}%`;
    }
    if (applyBtn) {
      const isSelected = activeScene === sceneKey;
      applyBtn.className = isSelected
        ? "w-full py-2 px-2.5 rounded-xl text-xs font-extrabold text-left transition border border-[#e5b94c] bg-amber-500/25 text-[#fff3c4] shadow-md"
        : "w-full py-2 px-2.5 rounded-xl text-xs font-semibold text-left transition border border-white/15 bg-white/5 hover:bg-white/10 text-amber-100/90";
    }
  });

  const trackLabel = document.getElementById("tvTrackLabel");
  if (trackLabel) {
    trackLabel.textContent = isTvAudio
      ? "Saída: Caixas da TV"
      : "Saída: Este Aparelho";
  }

  const playingBadge = document.getElementById("tvPlayingTrackBadge");
  if (playingBadge && localState.totalTracks > 0) {
    playingBadge.textContent = isTvAudio
      ? `🎵 ${localState.totalTracks} faixa${localState.totalTracks > 1 ? "s" : ""} na playlist`
      : `🎵 ${localState.trackTitle} (${localState.trackIndex + 1}/${localState.totalTracks})`;
  }
}

export function syncTvAudioControls() {
  if (store.state) {
    if (store.state.tvSettings && !volumeSyncDebounce) {
      const cloud = store.state.tvSettings;
      const cloudHasChimeScenes =
        typeof cloud.scenes?.auction?.chimeVolume === "number" &&
        typeof cloud.scenes?.party?.chimeVolume === "number";

      controllerTvSettings = {
        ...controllerTvSettings,
        ...cloud,
        chimeVolume:
          typeof cloud.chimeVolume === "number"
            ? cloud.chimeVolume
            : controllerTvSettings.chimeVolume,
        chimeMuted:
          typeof cloud.chimeMuted === "boolean"
            ? cloud.chimeMuted
            : controllerTvSettings.chimeMuted,
        scenes: cloudHasChimeScenes
          ? {
              auction: { ...controllerTvSettings.scenes.auction, ...cloud.scenes.auction },
              party: { ...controllerTvSettings.scenes.party, ...cloud.scenes.party }
            }
          : controllerTvSettings.scenes
      };
    }
    if (store.state.tvStageAct === "pre" || store.state.tvStageAct === "auction") {
      controllerTvSettings.stageAct = store.state.tvStageAct;
    }
    if (typeof store.state.tvLeftOffsetPct === "number") {
      controllerTvSettings.leftOffsetPct = store.state.tvLeftOffsetPct;
    }
    if (
      controllerTvSettings.activeScene === "auction" ||
      controllerTvSettings.activeScene === "party"
    ) {
      lastSelectedScene = controllerTvSettings.activeScene;
    }
    saveTvSettingsLocally();
  }
  syncTvControllerUI();
}

// -------------------------------------------------------------------------
// ABRIR NOVA ABA LIMPA DA TV (tv.html)
// -------------------------------------------------------------------------
export function openTvMode() {
  const tvUrl = new URL("./tv.html", window.location.href).toString();
  tvWindowRef = window.open(tvUrl, "leilao_natal_tv_stage");

  if (!tvWindowRef) {
    showToast("Permita pop-ups no navegador ou abra tv.html em uma nova aba.", "warning", 4000);
  } else {
    tvWindowRef.focus();
    showToast("Tela da TV aberta em nova aba! Arraste para a TV e clique em Tela Cheia.", "success", 3600);
  }

  // Se o som estiver direcionado para a TV, pausa a trilha na aba de controle para evitar eco
  if (controllerTvSettings.audioOutputMode === "tv") {
    pauseJingle();
  }

  saveTvSettingsLocally();
  syncTvControllerUI();
  dispatchTvCommand("settings", { settings: structuredClone(controllerTvSettings) }, true);
}

export function closeTvMode() {
  if (tvWindowRef && !tvWindowRef.closed) {
    tvWindowRef.close();
  }
}

export function toggleTvFullscreen() {
  openTvMode();
}

let tvKeyboardShortcutsBound = false;

function isTypingElement(el) {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(el.isContentEditable);
}

function handleTvRemoteKeydown(e) {
  if (!store.adminPassword || store.currentMainView !== "admin") return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (isAnyAppModalOpen() || isTypingElement(document.activeElement)) return;

  const telaoView = document.getElementById("admView-telao");
  if (!telaoView || telaoView.classList.contains("hidden")) return;

  const effectByKey = {
    "1": "drumroll",
    "2": "gavel",
    "3": "sold",
    "4": "coin",
    "5": "treasure",
    "6": "trap"
  };

  if (effectByKey[e.key]) {
    e.preventDefault();
    tvTriggerEffect(effectByKey[e.key]);
    return;
  }

  if (e.code === "Space") {
    e.preventDefault();
    tvTogglePlayPause();
    return;
  }

  const lower = String(e.key || "").toLowerCase();
  if (lower === "n") {
    e.preventDefault();
    tvNextTrack();
  } else if (lower === "m") {
    e.preventDefault();
    tvToggleBgmMute();
  }
}

export function initTvModeListeners() {
  getTvChannel();
  syncTvControllerUI();
  if (!tvKeyboardShortcutsBound) {
    tvKeyboardShortcutsBound = true;
    document.addEventListener("keydown", handleTvRemoteKeydown);
  }
}

// -------------------------------------------------------------------------
// CONTROLE DOS DOIS ATOS & COMPENSAÇÃO DA ÁREA MORTA (15% ESQUERDA)
// -------------------------------------------------------------------------
export function setTvStageAct(act) {
  const nextAct = act === "auction" ? "auction" : "pre";
  controllerTvSettings.stageAct = nextAct;
  saveTvSettingsLocally();
  syncTvControllerUI();

  if (nextAct === "auction") {
    setControllerStageFeedback("🔨 Palco do Leilão ativado na TV!", 3800);
    showToast("Telão mudou para: 🔨 Palco do Leilão", "success", 2200);
  } else {
    setControllerStageFeedback("📸 Modo Pré-Leilão ativado na TV!", 3800);
    showToast("Telão mudou para: 📸 Pré-Leilão (Fotos & Frases)", "info", 2200);
  }

  dispatchTvCommand("stage_act", { stageAct: nextAct }, true);
}

export function setTvLeftOffset(pct) {
  const numeric = Math.max(0, Math.min(35, Math.round(Number(pct) || 0)));
  controllerTvSettings.leftOffsetPct = numeric;
  saveTvSettingsLocally();
  syncTvControllerUI();

  dispatchTvCommand("left_offset", { leftOffsetPct: numeric }, true);
  showToast(
    numeric > 0
      ? `Recuo esquerdo da TV ajustado para ${numeric}% 📐`
      : "Recuo esquerdo desativado (0%) 📐",
    "info",
    2000
  );
}

// -------------------------------------------------------------------------
// CONTROLES DA MESA DE SOM EM 2 CANAIS, CENAS, SAÍDA DE ÁUDIO & QR CODE
// -------------------------------------------------------------------------
export function setTvAudioOutputMode(mode) {
  const nextMode = mode === "controller" ? "controller" : "tv";
  controllerTvSettings.audioOutputMode = nextMode;
  saveTvSettingsLocally();

  if (nextMode === "tv") {
    pauseJingle();
    showToast("Áudio direcionado para a TV 📺", "info", 2200);
  } else {
    setBgmVolume(controllerTvSettings.bgmVolume);
    setSfxVolume(controllerTvSettings.sfxVolume);
    setChimeVolume(controllerTvSettings.chimeVolume);
    if (!controllerTvSettings.bgmMuted) {
      resumeJingle();
    }
    showToast("Áudio direcionado para este aparelho 📱💻", "info", 2200);
  }

  syncTvControllerUI();
  dispatchTvCommand("settings", { settings: structuredClone(controllerTvSettings) }, true);
}

export function toggleTvQrCode() {
  controllerTvSettings.showQrCode = !(controllerTvSettings.showQrCode !== false);
  saveTvSettingsLocally();
  syncTvControllerUI();
  dispatchTvCommand("settings", { settings: structuredClone(controllerTvSettings) }, true);
  showToast(
    controllerTvSettings.showQrCode ? "QR Code de frases exibido na TV 📱" : "QR Code ocultado na TV 🙈",
    "info",
    2000
  );
}

export function tvToggleBgmMute() {
  if (controllerTvSettings.audioOutputMode === "controller") {
    const nextMuted = toggleBgmMute();
    controllerTvSettings.bgmMuted = nextMuted;
    controllerBgmPlaying = !nextMuted;
  } else {
    const nextMuted = !controllerTvSettings.bgmMuted;
    controllerTvSettings.bgmMuted = nextMuted;
    controllerBgmPlaying = !nextMuted;
    syncMuteButtonUI(nextMuted && controllerTvSettings.sfxMuted);
  }

  saveTvSettingsLocally();
  syncTvControllerUI();
  dispatchTvCommand("bgm_mute", { muted: controllerTvSettings.bgmMuted }, true);
}

export function tvToggleSfxMute() {
  if (controllerTvSettings.audioOutputMode === "controller") {
    const nextMuted = toggleSfxMute();
    controllerTvSettings.sfxMuted = nextMuted;
  } else {
    controllerTvSettings.sfxMuted = !controllerTvSettings.sfxMuted;
    syncMuteButtonUI(controllerTvSettings.bgmMuted && controllerTvSettings.sfxMuted);
  }

  saveTvSettingsLocally();
  syncTvControllerUI();
  dispatchTvCommand("sfx_mute", { muted: controllerTvSettings.sfxMuted }, true);
}

export function tvToggleChimeMute() {
  if (controllerTvSettings.audioOutputMode === "controller") {
    const nextMuted = toggleChimeMute();
    controllerTvSettings.chimeMuted = nextMuted;
  } else {
    controllerTvSettings.chimeMuted = !controllerTvSettings.chimeMuted;
  }

  saveTvSettingsLocally();
  syncTvControllerUI();
  dispatchTvCommand("chime_mute", { muted: controllerTvSettings.chimeMuted }, true);
}

export function tvToggleMute() {
  tvToggleBgmMute();
}

export function tvTogglePlayPause() {
  if (controllerTvSettings.audioOutputMode === "controller") {
    const current = getAudioState();
    if (current.playing) {
      pauseJingle();
      controllerBgmPlaying = false;
    } else {
      if (isBgmMuted()) {
        toggleBgmMute();
      }
      resumeJingle();
      controllerBgmPlaying = true;
    }
    controllerTvSettings.bgmMuted = isBgmMuted();
    saveTvSettingsLocally();
    syncTvControllerUI();
    dispatchTvCommand("settings", { settings: structuredClone(controllerTvSettings) }, false);
    return;
  }

  controllerBgmPlaying = !controllerBgmPlaying;
  if (controllerBgmPlaying) {
    controllerTvSettings.bgmMuted = false;
  }
  saveTvSettingsLocally();
  syncTvControllerUI();
  dispatchTvCommand(controllerBgmPlaying ? "bgm_play" : "bgm_pause", {}, true);
}

export function tvNextTrack() {
  if (controllerTvSettings.audioOutputMode === "controller") {
    const state = nextJingleTrack();
    controllerBgmPlaying = state.playing;
    syncTvControllerUI();
    return;
  }

  controllerBgmPlaying = true;
  controllerTvSettings.bgmMuted = false;
  saveTvSettingsLocally();
  syncTvControllerUI();
  dispatchTvCommand("bgm_next", {}, true);
}

export function tvChangeBgmVolume(sliderVal) {
  const normalized = Math.max(0, Math.min(100, parseFloat(sliderVal) || 0)) / 100;
  controllerTvSettings.bgmVolume = normalized;
  controllerTvSettings.activeScene = null;
  saveTvSettingsLocally();

  const pctLabel = document.getElementById("tvBgmVolumePct");
  if (pctLabel) pctLabel.textContent = `${Math.round(normalized * 100)}%`;

  if (controllerTvSettings.audioOutputMode === "controller") {
    setBgmVolume(normalized);
  }

  syncTvControllerUI();
  dispatchTvCommand("bgm_volume", { volume: normalized }, false);
  if (volumeSyncDebounce) clearTimeout(volumeSyncDebounce);
  volumeSyncDebounce = setTimeout(() => {
    volumeSyncDebounce = null;
    dispatchTvCommand("bgm_volume", { volume: normalized }, true);
  }, 350);
}

export function tvChangeVolume(sliderVal) {
  tvChangeBgmVolume(sliderVal);
}

export function tvChangeSfxVolume(sliderVal) {
  const normalized = Math.max(0, Math.min(100, parseFloat(sliderVal) || 0)) / 100;
  controllerTvSettings.sfxVolume = normalized;
  controllerTvSettings.activeScene = null;
  saveTvSettingsLocally();

  const pctLabel = document.getElementById("tvSfxVolumePct");
  if (pctLabel) pctLabel.textContent = `${Math.round(normalized * 100)}%`;

  if (controllerTvSettings.audioOutputMode === "controller") {
    setSfxVolume(normalized);
  }

  syncTvControllerUI();
  dispatchTvCommand("sfx_volume", { volume: normalized }, false);
  if (volumeSyncDebounce) clearTimeout(volumeSyncDebounce);
  volumeSyncDebounce = setTimeout(() => {
    volumeSyncDebounce = null;
    dispatchTvCommand("sfx_volume", { volume: normalized }, true);
  }, 350);
}

export function tvChangeChimeVolume(sliderVal) {
  const normalized = Math.max(0, Math.min(100, parseFloat(sliderVal) || 0)) / 100;
  controllerTvSettings.chimeVolume = normalized;
  controllerTvSettings.activeScene = null;
  saveTvSettingsLocally();

  const pctLabel = document.getElementById("tvChimeVolumePct");
  if (pctLabel) pctLabel.textContent = `${Math.round(normalized * 100)}%`;

  if (controllerTvSettings.audioOutputMode === "controller") {
    setChimeVolume(normalized);
  }

  syncTvControllerUI();
  dispatchTvCommand("chime_volume", { volume: normalized }, false);
  if (volumeSyncDebounce) clearTimeout(volumeSyncDebounce);
  volumeSyncDebounce = setTimeout(() => {
    volumeSyncDebounce = null;
    dispatchTvCommand("chime_volume", { volume: normalized }, true);
  }, 350);
}

export function tvTestPhraseChime() {
  if (controllerTvSettings.chimeMuted || (controllerTvSettings.chimeVolume ?? 0) <= 0.005) {
    showToast("O Canal 3 (Avisos do Telão) está mudo ou em 0%. Aumente o volume para testar.", "warning", 2800);
    return;
  }

  if (controllerTvSettings.audioOutputMode === "controller") {
    setChimeVolume(controllerTvSettings.chimeVolume);
    playPhraseChimeSound({ force: true });
    setControllerStageFeedback("🔔 Testando sininho de mensagem neste aparelho...", 2600);
  } else {
    setControllerStageFeedback("🔔 Disparando sininho de teste na TV...", 2600);
    dispatchTvCommand("chime_test", { volume: controllerTvSettings.chimeVolume }, true);
  }
}

export function tvApplyAudioScene(sceneKey) {
  if (sceneKey !== "auction" && sceneKey !== "party") return;
  const fallback = getAudioScenes()[sceneKey];
  const preset = controllerTvSettings.scenes?.[sceneKey] || fallback;
  if (!preset) return;

  const chimeVol = preset.chimeVolume ?? fallback.chimeVolume;
  controllerTvSettings.bgmVolume = preset.bgmVolume;
  controllerTvSettings.sfxVolume = preset.sfxVolume;
  controllerTvSettings.chimeVolume = chimeVol;
  controllerTvSettings.activeScene = sceneKey;
  lastSelectedScene = sceneKey;
  saveTvSettingsLocally();

  if (controllerTvSettings.audioOutputMode === "controller") {
    saveAudioScenePreset(sceneKey, preset.bgmVolume, preset.sfxVolume, chimeVol);
    applyAudioScene(sceneKey, 950);
  }

  syncTvControllerUI();
  dispatchTvCommand(
    "audio_scene",
    {
      scene: sceneKey,
      bgmVolume: preset.bgmVolume,
      sfxVolume: preset.sfxVolume,
      chimeVolume: chimeVol,
      fadeMs: 950
    },
    true
  );

  const label = sceneKey === "auction" ? "🔨 Modo Leilão" : "🎉 Modo Festa";
  showToast(
    `${label}: 🎵 ${Math.round(preset.bgmVolume * 100)}% • 🔔 ${Math.round(preset.sfxVolume * 100)}% • 💬 ${Math.round(chimeVol * 100)}%`,
    "success",
    2600
  );
}

export function tvSaveAudioScene(sceneKey) {
  const targetScene =
    sceneKey === "auction" || sceneKey === "party"
      ? sceneKey
      : controllerTvSettings.activeScene === "auction" || controllerTvSettings.activeScene === "party"
        ? controllerTvSettings.activeScene
        : lastSelectedScene || "auction";

  const bgmVol = controllerTvSettings.bgmVolume;
  const sfxVol = controllerTvSettings.sfxVolume;
  const chimeVol = controllerTvSettings.chimeVolume ?? 0.55;

  if (!controllerTvSettings.scenes) {
    controllerTvSettings.scenes = getAudioScenes();
  }
  controllerTvSettings.scenes[targetScene] = {
    bgmVolume: bgmVol,
    sfxVolume: sfxVol,
    chimeVolume: chimeVol
  };
  controllerTvSettings.activeScene = targetScene;
  lastSelectedScene = targetScene;
  saveAudioScenePreset(targetScene, bgmVol, sfxVol, chimeVol);
  saveTvSettingsLocally();
  syncTvControllerUI();

  dispatchTvCommand("settings", { settings: structuredClone(controllerTvSettings) }, true);

  const label = targetScene === "auction" ? "🔨 Modo Leilão" : "🎉 Modo Festa";
  showToast(
    `Os 3 volumes salvos em ${label}: 🎵 ${Math.round(bgmVol * 100)}% • 🔔 ${Math.round(sfxVol * 100)}% • 💬 ${Math.round(chimeVol * 100)}% 💾`,
    "success",
    3000
  );
}

export function stepTvRound() {
  // Mantido por compatibilidade; as caixas na TV são 100% sem identificação
}

// -------------------------------------------------------------------------
// GATILHOS DE EFEITOS (ÁUDIO NA SAÍDA ESCOLHIDA + ANIMAÇÃO NA TV)
// -------------------------------------------------------------------------
export function tvTriggerEffect(type) {
  const playLocally = controllerTvSettings.audioOutputMode === "controller";

  switch (type) {
    case "drumroll":
      if (playLocally) playDrumrollSound(2.4);
      setControllerStageFeedback("🥁 Rufando tambores na TV...", 3600);
      break;
    case "gavel":
      if (playLocally) playGavelSound();
      setControllerStageFeedback("🔨 Batendo o martelo na TV...", 3600);
      break;
    case "sold":
      if (playLocally) playFanfareSound();
      setControllerStageFeedback("🎉 VENDIDO! Confetes disparados na TV!", 5500);
      break;
    case "coin":
      if (playLocally) playCoinSound();
      setControllerStageFeedback("🔥 Chamas de lance disparadas na TV!", 3400);
      break;
    case "treasure":
      if (playLocally) playTreasureSound();
      setControllerStageFeedback("💎 Brilho de Tesouro disparado na TV!", 3400);
      break;
    case "trap":
      if (playLocally) playTrapSound();
      setControllerStageFeedback("💣 Efeito Cilada disparado na TV!", 3600);
      break;
    default:
      return;
  }

  dispatchTvCommand("effect", { effect: type }, true);
}

export async function tvSpotlightPhrase(phraseObj) {
  if (!phraseObj || !phraseObj.text) return;
  const payload = {
    id: phraseObj.id || "spot_" + Date.now(),
    authorName: phraseObj.authorName || "Família Reunida",
    text: String(phraseObj.text).trim(),
    mood: phraseObj.mood || "resenha",
    triggeredAt: Date.now()
  };

  setControllerStageFeedback(`💬 Frase no telão: “${payload.text.slice(0, 32)}...”`, 4500);

  // Envio imediato via BroadcastChannel (0ms)
  dispatchTvCommand("spotlight_phrase", { phrase: payload }, false);

  // Persistência dedicada no Firestore para o telão exibir imediatamente
  try {
    await mutateState((docState) => {
      docState.tvSpotlightPhrase = payload;
    });
  } catch (err) {
    console.warn("Falha ao enviar frase destaque para a TV:", err);
  }
}