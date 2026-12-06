import {
  store,
  mutateState
} from "./firebase-store.js?v=20261207";
import {
  playJingle,
  pauseJingle,
  resumeJingle,
  nextJingleTrack,
  playDrumrollSound,
  playCoinSound,
  playTreasureSound,
  playTrapSound,
  playGavelSound,
  playFanfareSound,
  isAudioMuted,
  toggleMute,
  syncMuteButtonUI,
  getBgmVolume,
  setBgmVolume,
  getAudioState
} from "./sounds.js?v=20261207";
import { showToast } from "./ui-helpers.js?v=20261207";

// =========================================================================
// MESA DE CONTROLE REMOTA DO PALCO DA TV (ENVIA COMANDOS PARA tv.html)
// =========================================================================
const TV_CHANNEL_NAME = "leilao_natal_tv_channel_v1";
const TV_SETTINGS_STORAGE_KEY = "leilao_tv_settings_v1";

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

  return {
    audioOutputMode: saved.audioOutputMode === "controller" ? "controller" : "tv",
    showQrCode: saved.showQrCode !== false,
    bgmMuted: isAudioMuted(),
    bgmVolume: typeof saved.bgmVolume === "number" ? saved.bgmVolume : getBgmVolume()
  };
}

let controllerTvSettings = loadSavedTvSettings();
let controllerBgmPlaying = false;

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
    settings: { ...controllerTvSettings },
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
        docState.tvSettings = { ...controllerTvSettings };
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
      statusEl.textContent = "🔨 Palco pronto — aguardando comando";
    }, resetAfterMs);
  }
}

// -------------------------------------------------------------------------
// SINCRONIZAÇÃO VISUAL DA MESA DE CONTROLE NA PÁGINA RAIZ
// -------------------------------------------------------------------------
export function syncTvControllerUI() {
  const isTvAudio = controllerTvSettings.audioOutputMode === "tv";
  const isQrVisible = controllerTvSettings.showQrCode !== false;
  const muted = Boolean(controllerTvSettings.bgmMuted);
  const pct = Math.round((controllerTvSettings.bgmVolume ?? 0.30) * 100);

  // Botões de Saída de Áudio ("Som na TV" vs "Som neste aparelho")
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

  // Botão Mostrar / Ocultar QR Code na TV
  const qrBtn = document.getElementById("tvQrToggleBtn");
  if (qrBtn) {
    qrBtn.innerHTML = isQrVisible
      ? `<span>📱</span><span>QR Code: Visível na TV</span>`
      : `<span>🙈</span><span>QR Code: Oculto na TV</span>`;
    qrBtn.className = isQrVisible
      ? "w-full py-2 px-3 rounded-xl bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-400/45 text-xs font-bold text-emerald-200 transition flex items-center justify-center gap-1.5"
      : "w-full py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-semibold text-amber-100/80 transition flex items-center justify-center gap-1.5";
  }

  // Slider de volume e botões de música
  const slider = document.getElementById("tvBgmVolumeSlider");
  const pctLabel = document.getElementById("tvBgmVolumePct");
  if (slider) slider.value = String(pct);
  if (pctLabel) pctLabel.textContent = `${pct}%`;

  const muteBtn = document.getElementById("tvMuteToggleBtn");
  if (muteBtn) {
    muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
    muteBtn.innerHTML = muted
      ? `<span>🔇</span><span>Som Mudo</span>`
      : `<span>🔊</span><span>Som Ativo</span>`;
  }

  const playPauseBtn = document.getElementById("tvPlayPauseBtn");
  if (playPauseBtn) {
    const localState = getAudioState();
    const activePlaying = isTvAudio ? controllerBgmPlaying && !muted : localState.playing && !muted;
    playPauseBtn.innerHTML = activePlaying
      ? `<span>⏸️</span><span>Pausar Música</span>`
      : `<span>▶️</span><span>Tocar Música</span>`;
  }

  const trackLabel = document.getElementById("tvTrackLabel");
  if (trackLabel) {
    trackLabel.textContent = isTvAudio
      ? "Saída: Caixas da TV"
      : "Saída: Este Aparelho";
  }
}

export function syncTvAudioControls() {
  if (store.state && store.state.tvSettings) {
    controllerTvSettings = {
      ...controllerTvSettings,
      ...store.state.tvSettings
    };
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
  dispatchTvCommand("settings", { settings: { ...controllerTvSettings } }, true);
}

export function closeTvMode() {
  if (tvWindowRef && !tvWindowRef.closed) {
    tvWindowRef.close();
  }
}

export function toggleTvFullscreen() {
  openTvMode();
}

export function initTvModeListeners() {
  getTvChannel();
  syncTvControllerUI();
}

// -------------------------------------------------------------------------
// CONTROLES DA MESA DE SOM, SAÍDA DE ÁUDIO & QR CODE
// -------------------------------------------------------------------------
export function setTvAudioOutputMode(mode) {
  const nextMode = mode === "controller" ? "controller" : "tv";
  controllerTvSettings.audioOutputMode = nextMode;
  saveTvSettingsLocally();

  if (nextMode === "tv") {
    // Pausa música local para tocar apenas na TV
    pauseJingle();
    showToast("Áudio direcionado para a TV 📺", "info", 2200);
  } else {
    // Inicia música neste aparelho se não estiver mudo
    if (!controllerTvSettings.bgmMuted) {
      setBgmVolume(controllerTvSettings.bgmVolume);
      resumeJingle();
    }
    showToast("Áudio direcionado para este aparelho 📱💻", "info", 2200);
  }

  syncTvControllerUI();
  dispatchTvCommand("settings", { settings: { ...controllerTvSettings } }, true);
}

export function toggleTvQrCode() {
  controllerTvSettings.showQrCode = !(controllerTvSettings.showQrCode !== false);
  saveTvSettingsLocally();
  syncTvControllerUI();
  dispatchTvCommand("settings", { settings: { ...controllerTvSettings } }, true);
  showToast(
    controllerTvSettings.showQrCode ? "QR Code exibido na TV 📱" : "QR Code ocultado na TV 🙈",
    "info",
    2000
  );
}

export function tvToggleMute() {
  if (controllerTvSettings.audioOutputMode === "controller") {
    const nextMuted = toggleMute();
    controllerTvSettings.bgmMuted = nextMuted;
    controllerBgmPlaying = !nextMuted;
  } else {
    const nextMuted = !controllerTvSettings.bgmMuted;
    controllerTvSettings.bgmMuted = nextMuted;
    controllerBgmPlaying = !nextMuted;
    syncMuteButtonUI(nextMuted);
  }

  saveTvSettingsLocally();
  syncTvControllerUI();
  dispatchTvCommand("bgm_mute", { muted: controllerTvSettings.bgmMuted }, true);
}

export function tvTogglePlayPause() {
  if (controllerTvSettings.audioOutputMode === "controller") {
    const current = getAudioState();
    if (current.playing) {
      pauseJingle();
      controllerBgmPlaying = false;
    } else {
      if (isAudioMuted()) {
        toggleMute();
      }
      resumeJingle();
      controllerBgmPlaying = true;
    }
    controllerTvSettings.bgmMuted = isAudioMuted();
    saveTvSettingsLocally();
    syncTvControllerUI();
    dispatchTvCommand("settings", { settings: { ...controllerTvSettings } }, false);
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

export function tvChangeVolume(sliderVal) {
  const normalized = Math.max(0, Math.min(100, parseFloat(sliderVal) || 0)) / 100;
  controllerTvSettings.bgmVolume = normalized;
  saveTvSettingsLocally();

  const pctLabel = document.getElementById("tvBgmVolumePct");
  if (pctLabel) pctLabel.textContent = `${Math.round(normalized * 100)}%`;

  if (controllerTvSettings.audioOutputMode === "controller") {
    setBgmVolume(normalized);
  }

  // Envia instantaneamente via BroadcastChannel e agrupa gravação na nuvem
  dispatchTvCommand("bgm_volume", { volume: normalized }, false);
  if (volumeSyncDebounce) clearTimeout(volumeSyncDebounce);
  volumeSyncDebounce = setTimeout(() => {
    dispatchTvCommand("bgm_volume", { volume: normalized }, true);
  }, 350);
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

export function tvSpotlightPhrase(phraseObj) {
  if (!phraseObj || !phraseObj.text) return;
  setControllerStageFeedback(`💬 Frase exibida na TV: “${phraseObj.text.slice(0, 32)}...”`, 4000);
  dispatchTvCommand("spotlight_phrase", { phrase: phraseObj }, true);
}