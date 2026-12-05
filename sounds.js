// Módulo de Áudio Estilo Videogame & Mesa de Som ao Vivo (Modo TV)
// Trilha Rotativa + Memória de Mudo/Volume + Auto-Ducking + Efeitos Web Audio

const MUTE_STORAGE_KEY = "leilao_audio_muted_v1";
const LAST_TRACK_KEY = "leilao_last_track_idx_v1";
const BGM_VOL_STORAGE_KEY = "leilao_bgm_volume_v1";

// Volume ambiente padrão (30%) e proporção reduzida durante efeitos (ducking)
const DEFAULT_BGM_VOLUME = 0.30;
const BGM_DUCK_RATIO = 0.16;

// Slots de músicas rotativas (aceita .mp3, .mp4 e o nome antigo jingle.mp3/.mp4/.wav)
const PLAYLIST_SLOTS = [
  ["jingle1.mp3", "jingle1.mp4", "jingle.mp3", "jingle.mp4", "jingle.wav"],
  ["jingle2.mp3", "jingle2.mp4"],
  ["jingle3.mp3", "jingle3.mp4"]
];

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

function loadSavedBgmVolume() {
  try {
    const raw = localStorage.getItem(BGM_VOL_STORAGE_KEY);
    if (raw !== null) {
      const parsed = parseFloat(raw);
      if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 1) {
        return parsed;
      }
    }
  } catch {}
  return DEFAULT_BGM_VOLUME;
}

let baseBgmVolume = loadSavedBgmVolume();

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
      sfxMasterGain.gain.setValueAtTime(1.65, audioCtx.currentTime);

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

// Sincroniza visualmente os botões de mudo no topo da página e no Modo TV
export function syncMuteButtonUI(muted = isAudioMuted()) {
  const topBtn = document.getElementById("btnMuteToggle");
  if (topBtn) {
    topBtn.setAttribute("aria-pressed", muted ? "true" : "false");
    topBtn.textContent = muted ? "🔇" : "🔊";
    topBtn.title = muted ? "Som silenciado (clique para ativar)" : "Som ativado (clique para silenciar)";
  }

  const tvBtn = document.getElementById("tvMuteToggleBtn");
  if (tvBtn) {
    tvBtn.setAttribute("aria-pressed", muted ? "true" : "false");
    tvBtn.innerHTML = muted
      ? `<span>🔇</span><span>Som Mudo</span>`
      : `<span>🔊</span><span>Som Ativo</span>`;
  }
}

function updateTrackLabelsUI(slotIdx, isPlaying = true) {
  const labelText = slotIdx >= 0
    ? (isPlaying ? `Trilha ${slotIdx + 1} • Trocar` : `Trilha ${slotIdx + 1} (Pausada)`)
    : "Ouvir Jingle";

  const coverLabel = document.getElementById("jingleBtnLabel");
  if (coverLabel) {
    coverLabel.textContent = labelText;
  }

  const tvLabel = document.getElementById("tvTrackLabel");
  if (tvLabel) {
    tvLabel.textContent = slotIdx >= 0
      ? `Trilha ${slotIdx + 1} de ${PLAYLIST_SLOTS.length}${isPlaying ? "" : " (Pausada)"}`
      : "Pronta para tocar";
  }

  const tvPlayPauseBtn = document.getElementById("tvPlayPauseBtn");
  if (tvPlayPauseBtn) {
    tvPlayPauseBtn.innerHTML = isPlaying
      ? `<span>⏸️</span><span>Pausar Música</span>`
      : `<span>▶️</span><span>Tocar Música</span>`;
  }
}

// Transição suave de volume para o auto-ducking
function fadeBackgroundTo(targetVol, durationMs = 250) {
  if (!currentJingleAudio) return;
  if (fadeInterval) {
    clearInterval(fadeInterval);
    fadeInterval = null;
  }

  const clampedTarget = Math.max(0, Math.min(1, targetVol));
  const startVol = currentJingleAudio.volume;
  const diff = clampedTarget - startVol;
  if (Math.abs(diff) < 0.01 || durationMs <= 0) {
    currentJingleAudio.volume = clampedTarget;
    return;
  }

  const steps = 10;
  const stepMs = durationMs / steps;
  let currentStep = 0;

  fadeInterval = setInterval(() => {
    currentStep++;
    if (!currentJingleAudio || isAudioMuted()) {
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
  if (!currentJingleAudio || currentJingleAudio.paused || isAudioMuted()) return;

  if (fadeInterval) {
    clearInterval(fadeInterval);
    fadeInterval = null;
  }
  currentJingleAudio.volume = getDuckedVolume();

  if (duckTimeout) clearTimeout(duckTimeout);
  duckTimeout = setTimeout(() => {
    duckTimeout = null;
    if (currentJingleAudio && !isAudioMuted()) {
      fadeBackgroundTo(baseBgmVolume, 350);
    }
  }, durationMs);
}

export function isAudioMuted() {
  try {
    return localStorage.getItem(MUTE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function getBgmVolume() {
  return baseBgmVolume;
}

export function setBgmVolume(vol) {
  const numeric = parseFloat(vol);
  if (Number.isNaN(numeric)) return baseBgmVolume;
  baseBgmVolume = Math.max(0, Math.min(1, numeric));
  try {
    localStorage.setItem(BGM_VOL_STORAGE_KEY, String(baseBgmVolume));
  } catch {}

  if (duckTimeout) {
    clearTimeout(duckTimeout);
    duckTimeout = null;
  }
  if (fadeInterval) {
    clearInterval(fadeInterval);
    fadeInterval = null;
  }
  if (currentJingleAudio && !isAudioMuted()) {
    currentJingleAudio.volume = baseBgmVolume;
  }
  return baseBgmVolume;
}

export function getAudioState() {
  return {
    muted: isAudioMuted(),
    playing: Boolean(currentJingleAudio && !currentJingleAudio.paused),
    trackIndex: currentSlotIndex,
    totalTracks: PLAYLIST_SLOTS.length,
    bgmVolume: baseBgmVolume
  };
}

export function toggleMute() {
  const nextMuted = !isAudioMuted();
  try {
    localStorage.setItem(MUTE_STORAGE_KEY, nextMuted ? "1" : "0");
  } catch {}
  syncMuteButtonUI(nextMuted);

  if (nextMuted) {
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
  return nextMuted;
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
  if (isAudioMuted()) {
    try {
      localStorage.setItem(MUTE_STORAGE_KEY, "0");
    } catch {}
    syncMuteButtonUI(false);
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
  if (currentJingleAudio && !currentJingleAudio.paused && !isAudioMuted()) {
    return pauseJingle();
  }
  return resumeJingle();
}

export function nextJingleTrack() {
  playJingle(true);
  return getAudioState();
}

function pickInitialSlot() {
  let lastIdx = -1;
  try {
    const lastRaw = localStorage.getItem(LAST_TRACK_KEY);
    lastIdx = lastRaw !== null ? parseInt(lastRaw, 10) : -1;
  } catch {}
  const candidates = PLAYLIST_SLOTS.map((_, i) => i).filter(i => i !== lastIdx);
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
    if (isAudioMuted()) {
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
  if (token !== playRequestToken || isAudioMuted()) {
    isLoadingTrack = false;
    return;
  }

  if (slotsTried >= PLAYLIST_SLOTS.length) {
    isLoadingTrack = false;
    playSynthJingle();
    return;
  }

  isLoadingTrack = true;
  const slotIdx = (startSlot + slotsTried) % PLAYLIST_SLOTS.length;
  const files = PLAYLIST_SLOTS[slotIdx];
  let fileIdx = 0;

  const tryFile = () => {
    if (token !== playRequestToken || isAudioMuted()) {
      isLoadingTrack = false;
      return;
    }

    if (fileIdx >= files.length) {
      playSlot(startSlot, token, slotsTried + 1);
      return;
    }

    const src = files[fileIdx++];
    const audio = new Audio(src);
    audio.volume = baseBgmVolume;
    audio.preload = "auto";

    let failed = false;
    const handleMissing = () => {
      if (failed || token !== playRequestToken) return;
      failed = true;
      tryFile();
    };

    audio.addEventListener("error", handleMissing, { once: true });

    audio.addEventListener("ended", () => {
      if (token !== playRequestToken || isAudioMuted()) return;
      playSlot((slotIdx + 1) % PLAYLIST_SLOTS.length, ++playRequestToken, 0);
    }, { once: true });

    audio.play().then(() => {
      if (token !== playRequestToken || isAudioMuted()) {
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
  };

  tryFile();
}

// Inicia a trilha (force=false na abertura automática; force=true ao clicar para tocar/trocar)
export function playJingle(force = false) {
  syncMuteButtonUI();

  if (isAudioMuted() && !force) return;

  if (force) {
    clearAutoUnlockListeners();
    if (isAudioMuted()) {
      try {
        localStorage.setItem(MUTE_STORAGE_KEY, "0");
      } catch {}
      syncMuteButtonUI(false);
    }
  } else if (awaitingUserGesture) {
    return;
  }

  getAudioCtx();

  // Se já está tocando e o usuário pediu troca manual, avança para a próxima música
  if (force && currentJingleAudio && !currentJingleAudio.paused && currentSlotIndex >= 0) {
    const nextSlot = (currentSlotIndex + 1) % PLAYLIST_SLOTS.length;
    playSlot(nextSlot, ++playRequestToken, 0);
    return;
  }

  // Evita chamadas concorrentes na abertura automática
  if (!force && ((currentJingleAudio && !currentJingleAudio.paused) || isLoadingTrack)) {
    return;
  }

  const targetSlot = currentSlotIndex >= 0 ? currentSlotIndex : pickInitialSlot();
  playSlot(targetSlot, ++playRequestToken, 0);
}

// Sincroniza o botão de mudo e tenta iniciar a música automaticamente ao abrir o site raiz
function bootDefaultAudio() {
  // Na aba limpa da TV (tv.html), o tv-stage.js controla o desbloqueio e a saída de áudio
  if (document.getElementById("tvStageRoot")) return;
  syncMuteButtonUI();
  if (!isAudioMuted()) {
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

function playSynthJingle() {
  if (isAudioMuted()) return;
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
  if (isAudioMuted()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic((durationSec + 0.45) * 1000);

  const now = ctx.currentTime;
  const noiseBuf = getWhiteNoiseBuffer(ctx);

  // Batidas rápidas de caixa/tarol em crescendo até o clímax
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

  // Impacto final no fechamento do rufar ("TUM!")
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
  if (isAudioMuted()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(650);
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
  if (isAudioMuted()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(800);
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
  if (isAudioMuted()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(1400);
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
  if (isAudioMuted()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(550);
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
  if (isAudioMuted()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(350);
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
  if (isAudioMuted()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
  duckBackgroundMusic(1200);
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