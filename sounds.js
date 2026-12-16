// Módulo de Áudio Estilo Videogame & Mesa de Som ao Vivo em 2 Canais (Modo TV)
// Canais Independentes (Música + Efeitos) + Cenas Salváveis com Fade + Auto-Ducking + Playlist Dinâmica
import {
  loadMediaManifest,
  getFallbackMedia
} from "./media-loader.js?v=20261207";

const MUTE_STORAGE_KEY = "leilao_audio_muted_v1";
const BGM_MUTE_STORAGE_KEY = "leilao_bgm_muted_v2";
const SFX_MUTE_STORAGE_KEY = "leilao_sfx_muted_v2";
const LAST_TRACK_KEY = "leilao_last_track_idx_v1";
const BGM_VOL_STORAGE_KEY = "leilao_bgm_volume_v1";
const SFX_VOL_STORAGE_KEY = "leilao_sfx_volume_v2";
const AUDIO_SCENES_STORAGE_KEY = "leilao_audio_scenes_v1";

// Volumes padrão e proporção de recuo automático (ducking)
const DEFAULT_BGM_VOLUME = 0.30;
const DEFAULT_SFX_VOLUME = 0.85;
const SFX_GAIN_MULTIPLIER = 1.85;
const BGM_DUCK_RATIO = 0.15;

// Cenas padrão da Mesa TV (customizáveis pela Leiloeira)
const DEFAULT_AUDIO_SCENES = {
  auction: { bgmVolume: 0.14, sfxVolume: 0.95 }, // 🎙️ Lance / Voz
  party: { bgmVolume: 0.65, sfxVolume: 0.75 }    // 🥂 Festa / Intervalo
};

// Playlist dinâmica carregada da pasta musicas/ via media-loader.js
let playlistTracks = getFallbackMedia().music;
let playlistLoadedPromise = null;

function ensurePlaylistLoaded() {
  if (!playlistLoadedPromise) {
    playlistLoadedPromise = loadMediaManifest()
      .then((media) => {
        if (Array.isArray(media.music) && media.music.length > 0) {
          playlistTracks = [...media.music];
        }
        return playlistTracks;
      })
      .catch(() => playlistTracks);
  }
  return playlistLoadedPromise;
}

let audioCtx = null;
let sfxMasterGain = null;
let noiseBufferCache = null;
let currentJingleAudio = null;
let currentSlotIndex = -1;
let isLoadingTrack = false;
let awaitingUserGesture = false;
let duckTimeout = null;
let fadeInterval = null;
let playRequestToken = 0;
let autoUnlockHandlerRef = null;

function loadSavedFloat(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const parsed = parseFloat(raw);
      if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 1) {
        return parsed;
      }
    }
  } catch {}
  return fallback;
}

function loadSavedBool(key, legacyKey = null) {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) return raw === "1";
    if (legacyKey) {
      const legacy = localStorage.getItem(legacyKey);
      if (legacy !== null) return legacy === "1";
    }
  } catch {}
  return false;
}

function loadSavedScenes() {
  const base = structuredClone(DEFAULT_AUDIO_SCENES);
  try {
    const raw = localStorage.getItem(AUDIO_SCENES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      ["auction", "party"].forEach(k => {
        if (parsed && parsed[k]) {
          const b = parseFloat(parsed[k].bgmVolume);
          const s = parseFloat(parsed[k].sfxVolume);
          if (!Number.isNaN(b) && b >= 0 && b <= 1) base[k].bgmVolume = b;
          if (!Number.isNaN(s) && s >= 0 && s <= 1) base[k].sfxVolume = s;
        }
      });
    }
  } catch {}
  return base;
}

let baseBgmVolume = loadSavedFloat(BGM_VOL_STORAGE_KEY, DEFAULT_BGM_VOLUME);
let baseSfxVolume = loadSavedFloat(SFX_VOL_STORAGE_KEY, DEFAULT_SFX_VOLUME);
let bgmMutedState = loadSavedBool(BGM_MUTE_STORAGE_KEY, MUTE_STORAGE_KEY);
let sfxMutedState = loadSavedBool(SFX_MUTE_STORAGE_KEY, MUTE_STORAGE_KEY);
let audioScenesState = loadSavedScenes();
let activeSceneKey = null;

function detectMatchingScene() {
  for (const key of ["auction", "party"]) {
    const preset = audioScenesState[key];
    if (
      Math.abs(preset.bgmVolume - baseBgmVolume) <= 0.015 &&
      Math.abs(preset.sfxVolume - baseSfxVolume) <= 0.015
    ) {
      return key;
    }
  }
  return null;
}
activeSceneKey = detectMatchingScene();

function getDuckedVolume() {
  return Math.max(0.01, Math.min(baseBgmVolume, baseBgmVolume * BGM_DUCK_RATIO));
}

function getAudioCtx() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) {
      audioCtx = new Ctx();
      const compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-18, audioCtx.currentTime);
      compressor.knee.setValueAtTime(12, audioCtx.currentTime);
      compressor.ratio.setValueAtTime(6, audioCtx.currentTime);
      compressor.attack.setValueAtTime(0.003, audioCtx.currentTime);
      compressor.release.setValueAtTime(0.15, audioCtx.currentTime);

      sfxMasterGain = audioCtx.createGain();
      sfxMasterGain.gain.setValueAtTime(baseSfxVolume * SFX_GAIN_MULTIPLIER, audioCtx.currentTime);

      sfxMasterGain.connect(compressor);
      compressor.connect(audioCtx.destination);
    }
  }
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function getSfxOutput() {
  const ctx = getAudioCtx();
  return ctx ? (sfxMasterGain || ctx.destination) : null;
}

function getWhiteNoiseBuffer(ctx) {
  if (noiseBufferCache && noiseBufferCache.sampleRate === ctx.sampleRate) {
    return noiseBufferCache;
  }
  const length = ctx.sampleRate * 1.0;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBufferCache = buffer;
  return buffer;
}

function persistMuteFlags() {
  try {
    localStorage.setItem(BGM_MUTE_STORAGE_KEY, bgmMutedState ? "1" : "0");
    localStorage.setItem(SFX_MUTE_STORAGE_KEY, sfxMutedState ? "1" : "0");
    localStorage.setItem(MUTE_STORAGE_KEY, bgmMutedState && sfxMutedState ? "1" : "0");
  } catch {}
}

// Sincroniza visualmente os botões de mudo no topo da página e na Mesa TV
export function syncMuteButtonUI(muted = isAudioMuted()) {
  const topBtn = document.getElementById("btnMuteToggle");
  if (topBtn) {
    topBtn.setAttribute("aria-pressed", muted ? "true" : "false");
    topBtn.textContent = muted ? "🔇" : "🔊";
    topBtn.title = muted ? "Som silenciado (clique para ativar)" : "Som ativado (clique para silenciar)";
  }

  const tvBtn = document.getElementById("tvMuteToggleBtn");
  if (tvBtn) {
    tvBtn.setAttribute("aria-pressed", bgmMutedState ? "true" : "false");
    tvBtn.innerHTML = bgmMutedState
      ? `<span>🔇</span><span>Música Muda</span>`
      : `<span>🔊</span><span>Música Ativa</span>`;
  }

  const tvBgmMuteBtn = document.getElementById("tvBgmMuteBtn");
  if (tvBgmMuteBtn) {
    tvBgmMuteBtn.setAttribute("aria-pressed", bgmMutedState ? "true" : "false");
    tvBgmMuteBtn.innerHTML = bgmMutedState
      ? `<span>🔇</span><span>Muda</span>`
      : `<span>🔊</span><span>Música</span>`;
    tvBgmMuteBtn.title = bgmMutedState ? "Ativar música" : "Silenciar música";
  }

  const tvSfxMuteBtn = document.getElementById("tvSfxMuteBtn");
  if (tvSfxMuteBtn) {
    tvSfxMuteBtn.setAttribute("aria-pressed", sfxMutedState ? "true" : "false");
    tvSfxMuteBtn.innerHTML = sfxMutedState
      ? `<span>🔇</span><span>Efeitos Mudos</span>`
      : `<span>🔔</span><span>Efeitos Ativos</span>`;
    tvSfxMuteBtn.title = sfxMutedState ? "Ativar efeitos" : "Silenciar efeitos";
  }
}

function updateTrackLabelsUI(slotIdx, isPlaying = true) {
  const track = slotIdx >= 0 ? playlistTracks[slotIdx] : null;
  const trackTitle = track?.title || (slotIdx >= 0 ? `Trilha ${slotIdx + 1}` : "");

  const labelText = slotIdx >= 0
    ? (isPlaying ? `${trackTitle} • Trocar` : `${trackTitle} (Pausada)`)
    : "Ouvir Jingle";

  const coverLabel = document.getElementById("jingleBtnLabel");
  if (coverLabel) {
    coverLabel.textContent = labelText;
  }

  const playingBadge = document.getElementById("tvPlayingTrackBadge");
  if (playingBadge) {
    playingBadge.textContent = slotIdx >= 0
      ? `🎵 ${trackTitle} (${slotIdx + 1}/${playlistTracks.length})${isPlaying ? "" : " • Pausada"}`
      : `🎵 ${playlistTracks.length} faixa(s) pronta(s)`;
  }

  const tvPlayPauseBtn = document.getElementById("tvPlayPauseBtn");
  if (tvPlayPauseBtn) {
    tvPlayPauseBtn.innerHTML = isPlaying
      ? `<span>⏸️</span><span>Pausar</span>`
      : `<span>▶️</span><span>Tocar</span>`;
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("leilao:track-change", {
        detail: {
          slotIdx,
          title: trackTitle,
          total: playlistTracks.length,
          isPlaying: Boolean(isPlaying)
        }
      })
    );
  }
}

// Transição suave de volume para cenas e auto-ducking
function fadeBackgroundTo(targetVol, durationMs = 300) {
  if (!currentJingleAudio) return;
  if (fadeInterval) {
    clearInterval(fadeInterval);
    fadeInterval = null;
  }

  const clampedTarget = Math.max(0, Math.min(1, targetVol));
  const startVol = currentJingleAudio.volume;
  const diff = clampedTarget - startVol;
  if (Math.abs(diff) < 0.008 || durationMs <= 0) {
    currentJingleAudio.volume = clampedTarget;
    return;
  }

  const steps = Math.max(8, Math.round(durationMs / 35));
  const stepMs = durationMs / steps;
  let currentStep = 0;

  fadeInterval = setInterval(() => {
    currentStep++;
    if (!currentJingleAudio || bgmMutedState) {
      clearInterval(fadeInterval);
      fadeInterval = null;
      return;
    }
    const nextVol = startVol + diff * (currentStep / steps);
    currentJingleAudio.volume = Math.max(0, Math.min(1, nextVol));
    if (currentStep >= steps) {
      clearInterval(fadeInterval);
      fadeInterval = null;
    }
  }, stepMs);
}

// Abaixa a música de fundo durante um efeito sonoro e restaura suavemente depois
function duckBackgroundMusic(durationMs = 800) {
  if (!currentJingleAudio || currentJingleAudio.paused || bgmMutedState || baseBgmVolume <= 0.02) {
    return;
  }

  if (fadeInterval) {
    clearInterval(fadeInterval);
    fadeInterval = null;
  }
  currentJingleAudio.volume = getDuckedVolume();

  if (duckTimeout) clearTimeout(duckTimeout);
  duckTimeout = setTimeout(() => {
    duckTimeout = null;
    if (currentJingleAudio && !bgmMutedState) {
      fadeBackgroundTo(baseBgmVolume, 480);
    }
  }, durationMs);
}

export function isBgmMuted() {
  return bgmMutedState;
}

export function isSfxMuted() {
  return sfxMutedState;
}

export function isAudioMuted() {
  return bgmMutedState && sfxMutedState;
}

export function getBgmVolume() {
  return baseBgmVolume;
}

export function getSfxVolume() {
  return baseSfxVolume;
}

export function setBgmVolume(vol, fadeDurationMs = 0) {
  const numeric = parseFloat(vol);
  if (Number.isNaN(numeric)) return baseBgmVolume;
  baseBgmVolume = Math.max(0, Math.min(1, numeric));
  activeSceneKey = detectMatchingScene();

  try {
    localStorage.setItem(BGM_VOL_STORAGE_KEY, String(baseBgmVolume));
  } catch {}

  if (duckTimeout) {
    clearTimeout(duckTimeout);
    duckTimeout = null;
  }

  if (currentJingleAudio && !bgmMutedState) {
    if (fadeDurationMs > 0 && !currentJingleAudio.paused) {
      fadeBackgroundTo(baseBgmVolume, fadeDurationMs);
    } else {
      if (fadeInterval) {
        clearInterval(fadeInterval);
        fadeInterval = null;
      }
      currentJingleAudio.volume = baseBgmVolume;
    }
  }
  return baseBgmVolume;
}

export function setSfxVolume(vol) {
  const numeric = parseFloat(vol);
  if (Number.isNaN(numeric)) return baseSfxVolume;
  baseSfxVolume = Math.max(0, Math.min(1, numeric));
  activeSceneKey = detectMatchingScene();

  try {
    localStorage.setItem(SFX_VOL_STORAGE_KEY, String(baseSfxVolume));
  } catch {}

  if (sfxMasterGain && audioCtx) {
    sfxMasterGain.gain.setTargetAtTime(
      baseSfxVolume * SFX_GAIN_MULTIPLIER,
      audioCtx.currentTime,
      0.02
    );
  }
  return baseSfxVolume;
}

export function getAudioScenes() {
  return {
    auction: { ...audioScenesState.auction },
    party: { ...audioScenesState.party },
    activeScene: activeSceneKey
  };
}

export function applyAudioScene(sceneKey, fadeDurationMs = 800) {
  if (sceneKey !== "auction" && sceneKey !== "party") return getAudioState();
  const preset = audioScenesState[sceneKey] || DEFAULT_AUDIO_SCENES[sceneKey];
  setBgmVolume(preset.bgmVolume, fadeDurationMs);
  setSfxVolume(preset.sfxVolume);
  activeSceneKey = sceneKey;
  return getAudioState();
}

export function saveAudioScenePreset(
  sceneKey,
  bgmVol = baseBgmVolume,
  sfxVol = baseSfxVolume
) {
  if (sceneKey !== "auction" && sceneKey !== "party") return getAudioScenes();
  const b = Math.max(0, Math.min(1, Number(bgmVol) || 0));
  const s = Math.max(0, Math.min(1, Number(sfxVol) || 0));
  audioScenesState[sceneKey] = { bgmVolume: b, sfxVolume: s };
  activeSceneKey = sceneKey;
  try {
    localStorage.setItem(AUDIO_SCENES_STORAGE_KEY, JSON.stringify(audioScenesState));
  } catch {}
  return getAudioScenes();
}

export function setBgmMuted(nextMuted) {
  bgmMutedState = Boolean(nextMuted);
  persistMuteFlags();
  syncMuteButtonUI();

  if (bgmMutedState) {
    clearAutoUnlockListeners();
    playRequestToken++;
    isLoadingTrack = false;
    if (duckTimeout) {
      clearTimeout(duckTimeout);
      duckTimeout = null;
    }
    if (fadeInterval) {
      clearInterval(fadeInterval);
      fadeInterval = null;
    }
    if (currentJingleAudio) {
      currentJingleAudio.pause();
    }
    updateTrackLabelsUI(currentSlotIndex, false);
  } else {
    clearAutoUnlockListeners();
    getAudioCtx();
    if (currentJingleAudio) {
      currentJingleAudio.volume = baseBgmVolume;
      currentJingleAudio.play().then(() => {
        updateTrackLabelsUI(currentSlotIndex, true);
      }).catch(() => {
        playJingle(true);
      });
    } else {
      playJingle(true);
    }
  }
  return bgmMutedState;
}

export function setSfxMuted(nextMuted) {
  sfxMutedState = Boolean(nextMuted);
  persistMuteFlags();
  syncMuteButtonUI();
  return sfxMutedState;
}

export function toggleBgmMute() {
  return setBgmMuted(!bgmMutedState);
}

export function toggleSfxMute() {
  return setSfxMuted(!sfxMutedState);
}

// Mudo mestre (silencia ou reativa ambos os canais de uma vez)
export function toggleMute() {
  const shouldMute = !(bgmMutedState && sfxMutedState);
  setSfxMuted(shouldMute);
  setBgmMuted(shouldMute);
  return shouldMute;
}

export function getAudioState() {
  const currentTrack = currentSlotIndex >= 0 ? playlistTracks[currentSlotIndex] : null;
  return {
    muted: isAudioMuted(),
    bgmMuted: bgmMutedState,
    sfxMuted: sfxMutedState,
    playing: Boolean(currentJingleAudio && !currentJingleAudio.paused && !bgmMutedState),
    trackIndex: currentSlotIndex,
    trackTitle: currentTrack ? currentTrack.title : "",
    totalTracks: playlistTracks.length,
    bgmVolume: baseBgmVolume,
    sfxVolume: baseSfxVolume,
    scenes: getAudioScenes()
  };
}

export function pauseJingle() {
  clearAutoUnlockListeners();
  playRequestToken++;
  isLoadingTrack = false;
  if (duckTimeout) {
    clearTimeout(duckTimeout);
    duckTimeout = null;
  }
  if (fadeInterval) {
    clearInterval(fadeInterval);
    fadeInterval = null;
  }
  if (currentJingleAudio && !currentJingleAudio.paused) {
    currentJingleAudio.pause();
  }
  updateTrackLabelsUI(currentSlotIndex, false);
  return getAudioState();
}

export function resumeJingle() {
  clearAutoUnlockListeners();
  if (bgmMutedState) {
    bgmMutedState = false;
    persistMuteFlags();
    syncMuteButtonUI();
  }
  getAudioCtx();
  if (currentJingleAudio) {
    currentJingleAudio.volume = baseBgmVolume;
    currentJingleAudio.play().then(() => {
      updateTrackLabelsUI(currentSlotIndex, true);
    }).catch(() => {
      playJingle(true);
    });
  } else {
    playJingle(true);
  }
  return getAudioState();
}

export function toggleJinglePlayPause() {
  if (currentJingleAudio && !currentJingleAudio.paused && !bgmMutedState) {
    return pauseJingle();
  }
  return resumeJingle();
}

export function nextJingleTrack() {
  playJingle(true);
  return getAudioState();
}

function pickInitialSlot() {
  if (playlistTracks.length <= 1) return 0;
  let lastIdx = -1;
  try {
    const lastRaw = localStorage.getItem(LAST_TRACK_KEY);
    lastIdx = lastRaw !== null ? parseInt(lastRaw, 10) : -1;
  } catch {}
  const candidates = playlistTracks.map((_, i) => i).filter(i => i !== lastIdx);
  return candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
}

function clearAutoUnlockListeners() {
  awaitingUserGesture = false;
  if (!autoUnlockHandlerRef) return;
  const handler = autoUnlockHandlerRef;
  autoUnlockHandlerRef = null;
  document.removeEventListener("pointerdown", handler);
  document.removeEventListener("touchstart", handler);
  document.removeEventListener("click", handler);
  document.removeEventListener("keydown", handler);
}

// Destrava a música automaticamente na primeira interação válida na tela (caso autoplay tenha sido bloqueado)
function bindAutoUnlockOnFirstGesture() {
  awaitingUserGesture = true;
  if (autoUnlockHandlerRef) return;

  const unlockHandler = () => {
    if (bgmMutedState) {
      clearAutoUnlockListeners();
      return;
    }
    if ((currentJingleAudio && !currentJingleAudio.paused) || isLoadingTrack) {
      return;
    }
    awaitingUserGesture = false;
    getAudioCtx();
    playJingle(false);
  };

  autoUnlockHandlerRef = unlockHandler;
  document.addEventListener("pointerdown", unlockHandler, { passive: true });
  document.addEventListener("touchstart", unlockHandler, { passive: true });
  document.addEventListener("click", unlockHandler, { passive: true });
  document.addEventListener("keydown", unlockHandler, { passive: true });
}

function playSlot(startSlot, token, slotsTried = 0) {
  if (token !== playRequestToken || bgmMutedState) {
    isLoadingTrack = false;
    return;
  }

  if (!playlistTracks.length || slotsTried >= playlistTracks.length) {
    isLoadingTrack = false;
    playSynthJingle();
    return;
  }

  isLoadingTrack = true;
  const slotIdx = (startSlot + slotsTried) % playlistTracks.length;
  const track = playlistTracks[slotIdx];
  const src = track && track.src ? track.src : "";

  if (!src) {
    playSlot(startSlot, token, slotsTried + 1);
    return;
  }

  const audio = new Audio(src);
  audio.volume = baseBgmVolume;
  audio.preload = "auto";

  let failed = false;
  const handleMissing = () => {
    if (failed || token !== playRequestToken) return;
    failed = true;
    playSlot(startSlot, token, slotsTried + 1);
  };

  audio.addEventListener("error", handleMissing, { once: true });

  audio.addEventListener("ended", () => {
    if (token !== playRequestToken || bgmMutedState) return;
    playSlot((slotIdx + 1) % playlistTracks.length, ++playRequestToken, 0);
  }, { once: true });

  audio.play().then(() => {
    if (token !== playRequestToken || bgmMutedState) {
      audio.pause();
      isLoadingTrack = false;
      return;
    }
    clearAutoUnlockListeners();
    isLoadingTrack = false;
    if (currentJingleAudio && currentJingleAudio !== audio) {
      currentJingleAudio.pause();
      currentJingleAudio.currentTime = 0;
    }
    audio.volume = baseBgmVolume;
    currentJingleAudio = audio;
    currentSlotIndex = slotIdx;
    try {
      localStorage.setItem(LAST_TRACK_KEY, String(slotIdx));
    } catch {}
    updateTrackLabelsUI(slotIdx, true);
  }).catch((err) => {
    isLoadingTrack = false;
    if (err && err.name === "NotAllowedError") {
      bindAutoUnlockOnFirstGesture();
      return;
    }
    handleMissing();
  });
}

// Inicia a trilha (force=false na abertura automática; force=true ao clicar para tocar/trocar)
export function playJingle(force = false) {
  syncMuteButtonUI();

  if (bgmMutedState && !force) return;

  if (force) {
    clearAutoUnlockListeners();
    if (bgmMutedState) {
      bgmMutedState = false;
      persistMuteFlags();
      syncMuteButtonUI();
    }
  } else if (awaitingUserGesture) {
    return;
  }

  getAudioCtx();

  const requestToken = ++playRequestToken;

  ensurePlaylistLoaded().then(() => {
    if (requestToken !== playRequestToken || bgmMutedState) return;

    // Se já está tocando e o usuário pediu troca manual, avança para a próxima música
    if (force && currentJingleAudio && !currentJingleAudio.paused && currentSlotIndex >= 0) {
      const nextSlot = (currentSlotIndex + 1) % playlistTracks.length;
      playSlot(nextSlot, requestToken, 0);
      return;
    }

    // Evita chamadas concorrentes na abertura automática
    if (!force && ((currentJingleAudio && !currentJingleAudio.paused) || isLoadingTrack)) {
      return;
    }

    const targetSlot =
      currentSlotIndex >= 0 && currentSlotIndex < playlistTracks.length
        ? currentSlotIndex
        : pickInitialSlot();
    playSlot(targetSlot, requestToken, 0);
  });
}

// Sincroniza o botão de mudo e tenta iniciar a música automaticamente ao abrir o site raiz
function bootDefaultAudio() {
  // Na aba limpa da TV (tv.html), o tv-stage.js controla o desbloqueio e a saída de áudio
  if (document.getElementById("tvStageRoot")) return;
  syncMuteButtonUI();
  if (!bgmMutedState) {
    playJingle(false);
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootDefaultAudio, { once: true });
  } else {
    bootDefaultAudio();
  }
}

function canPlaySfx() {
  return !sfxMutedState && baseSfxVolume > 0.005;
}

function playSynthJingle() {
  if (bgmMutedState) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  if (ctx.state === "suspended") {
    bindAutoUnlockOnFirstGesture();
    return;
  }
  clearAutoUnlockListeners();
  const now = ctx.currentTime;
  const notes = [
    { f: 523.25, t: 0.0, d: 0.12 },
    { f: 659.25, t: 0.13, d: 0.12 },
    { f: 783.99, t: 0.26, d: 0.12 },
    { f: 1046.5, t: 0.40, d: 0.35 }
  ];
  notes.forEach(n => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(n.f, now + n.t);
    gain.gain.setValueAtTime(0.001, now + n.t);
    gain.gain.exponentialRampToValueAtTime(0.32, now + n.t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now + n.t);
    osc.stop(now + n.t + n.d + 0.02);
  });
}

// 🥁 Rufar de Tambores (Suspense para o Momento do Leilão na TV)
export function playDrumrollSound(durationSec = 2.4) {
  if (!canPlaySfx()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic((durationSec + 0.6) * 1000);

  const now = ctx.currentTime;
  const noiseBuf = getWhiteNoiseBuffer(ctx);

  let t = 0;
  let hitIndex = 0;
  while (t < durationSec) {
    const progress = t / durationSec;
    const interval = 0.048 - progress * 0.016;
    const intensity = 0.08 + Math.pow(progress, 1.7) * 0.48;
    const hitStart = now + t;

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1050 + (hitIndex % 2) * 140, hitStart);
    filter.Q.setValueAtTime(1.1, hitStart);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, hitStart);
    gain.gain.exponentialRampToValueAtTime(intensity, hitStart + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, hitStart + 0.055);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    noise.start(hitStart, (hitIndex * 0.07) % 0.85, 0.06);
    t += interval;
    hitIndex++;
  }

  const endAt = now + durationSec;
  const impactOsc = ctx.createOscillator();
  const impactGain = ctx.createGain();
  impactOsc.type = "triangle";
  impactOsc.frequency.setValueAtTime(190, endAt);
  impactOsc.frequency.exponentialRampToValueAtTime(65, endAt + 0.22);

  impactGain.gain.setValueAtTime(0.001, endAt);
  impactGain.gain.exponentialRampToValueAtTime(0.65, endAt + 0.01);
  impactGain.gain.exponentialRampToValueAtTime(0.001, endAt + 0.26);

  impactOsc.connect(impactGain);
  impactGain.connect(out);
  impactOsc.start(endAt);
  impactOsc.stop(endAt + 0.28);
}

// 🔥 De Olho: moedinha estilo videogame ("cha-ching!")
export function playCoinSound() {
  if (!canPlaySfx()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(750);
  const now = ctx.currentTime;

  [987.77, 1318.51].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const shimmer = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now + i * 0.08);

    shimmer.type = "sine";
    shimmer.frequency.setValueAtTime(freq * 2, now + i * 0.08);

    gain.gain.setValueAtTime(0.001, now + i * 0.08);
    gain.gain.exponentialRampToValueAtTime(0.42, now + i * 0.08 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.36);

    osc.connect(gain);
    shimmer.connect(gain);
    gain.connect(out);

    osc.start(now + i * 0.08);
    shimmer.start(now + i * 0.08);
    osc.stop(now + i * 0.08 + 0.38);
    shimmer.stop(now + i * 0.08 + 0.38);
  });
}

// 💎 Tesouro: arpejo brilhante de item raro
export function playTreasureSound() {
  if (!canPlaySfx()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(950);
  const now = ctx.currentTime;

  [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now + i * 0.05);
    gain.gain.setValueAtTime(0.001, now + i * 0.05);
    gain.gain.exponentialRampToValueAtTime(0.36, now + i * 0.05 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.05 + 0.45);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now + i * 0.05);
    osc.stop(now + i * 0.05 + 0.48);
  });
}

// 💣 Cilada: trombone triste cômico ("uó-uó-uó-uóóó")
export function playTrapSound() {
  if (!canPlaySfx()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(1550);
  const now = ctx.currentTime;

  const steps = [
    { f: 311.13, t: 0.00, d: 0.22, slide: false },
    { f: 293.66, t: 0.24, d: 0.22, slide: false },
    { f: 277.18, t: 0.48, d: 0.22, slide: false },
    { f: 261.63, t: 0.72, d: 0.62, slide: true }
  ];

  steps.forEach(s => {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(s.f, now + s.t);
    if (s.slide) {
      osc.frequency.linearRampToValueAtTime(215.0, now + s.t + s.d);
    }

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1150, now + s.t);

    gain.gain.setValueAtTime(0.001, now + s.t);
    gain.gain.exponentialRampToValueAtTime(0.38, now + s.t + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + s.t + s.d);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(now + s.t);
    osc.stop(now + s.t + s.d + 0.03);
  });
}

// 💬 Palpite / Lance: batida dupla de martelo de leiloeiro ("TOC-TOC!")
export function playGavelSound() {
  if (!canPlaySfx()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(650);
  const now = ctx.currentTime;

  [0, 0.14].forEach(offset => {
    const body = ctx.createOscillator();
    const snap = ctx.createOscillator();
    const gain = ctx.createGain();

    body.type = "triangle";
    body.frequency.setValueAtTime(320, now + offset);
    body.frequency.exponentialRampToValueAtTime(105, now + offset + 0.09);

    snap.type = "square";
    snap.frequency.setValueAtTime(760, now + offset);
    snap.frequency.exponentialRampToValueAtTime(180, now + offset + 0.035);

    gain.gain.setValueAtTime(0.001, now + offset);
    gain.gain.exponentialRampToValueAtTime(0.65, now + offset + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.11);

    body.connect(gain);
    snap.connect(gain);
    gain.connect(out);

    body.start(now + offset);
    snap.start(now + offset);
    body.stop(now + offset + 0.12);
    snap.stop(now + offset + 0.12);
  });
}

// Bolha rápida para reações nos palpites (😂 / 🎯)
export function playPopSound() {
  if (!canPlaySfx()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(380);
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(440, now);
  osc.frequency.exponentialRampToValueAtTime(860, now + 0.075);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(0.36, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

  osc.connect(gain);
  gain.connect(out);
  osc.start(now);
  osc.stop(now + 0.095);
}

// Fanfarra de comemoração (Vendido! / Enquete votada / Revelação final)
export function playFanfareSound() {
  if (!canPlaySfx()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(2800);
  const now = ctx.currentTime;

  const chord = [
    { f: 523.25, t: 0.00, d: 0.14 },
    { f: 659.25, t: 0.14, d: 0.14 },
    { f: 783.99, t: 0.28, d: 0.14 },
    { f: 1046.5, t: 0.44, d: 0.65 },
    { f: 783.99, t: 0.44, d: 0.65 },
    { f: 659.25, t: 0.44, d: 0.65 }
  ];

  chord.forEach(n => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(n.f, now + n.t);
    gain.gain.setValueAtTime(0.001, now + n.t);
    gain.gain.exponentialRampToValueAtTime(0.38, now + n.t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now + n.t);
    osc.stop(now + n.t + n.d + 0.03);
  });
}

// Chuva de confetes dourados e natalinos (compatível com modo normal e Tela Cheia)
export function launchConfetti() {
  const host = document.fullscreenElement || document.body;
  const existing = host.querySelectorAll("canvas[data-leilao-confetti='1']");
  if (existing.length >= 3) {
    existing[0].remove();
  }

  const canvas = document.createElement("canvas");
  canvas.dataset.leilaoConfetti = "1";
  canvas.style.position = "fixed";
  canvas.style.inset = "0";
  canvas.style.width = "100vw";
  canvas.style.height = "100vh";
  canvas.style.pointerEvents = "none";
  canvas.style.zIndex = "9999";
  host.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const colors = ["#e5b94c", "#fff3c4", "#dc2626", "#10b981", "#f59e0b", "#ffffff"];
  const pieces = Array.from({ length: 110 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * canvas.height * 0.4,
    w: 6 + Math.random() * 6,
    h: 8 + Math.random() * 8,
    vx: (Math.random() - 0.5) * 4,
    vy: 2.5 + Math.random() * 4.5,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.18,
    color: colors[Math.floor(Math.random() * colors.length)]
  }));

  const start = performance.now();
  function frame(now) {
    const elapsed = now - start;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    pieces.forEach(p => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.06;
      p.rot += p.vrot;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });

    if (elapsed < 3200) {
      requestAnimationFrame(frame);
    } else {
      canvas.remove();
    }
  }
  requestAnimationFrame(frame);
}