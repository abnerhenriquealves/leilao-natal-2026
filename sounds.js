// Módulo de Áudio Estilo Videogame: Trilha Rotativa + Memória de Mudo + Auto-Ducking + Efeitos Web Audio

const MUTE_STORAGE_KEY = "leilao_audio_muted_v1";
const LAST_TRACK_KEY = "leilao_last_track_idx_v1";

// Volume ambiente (30%) e volume reduzido durante efeitos de botão (5%)
const BGM_VOLUME = 0.30;
const BGM_DUCK_VOLUME = 0.05;

// Slots de músicas rotativas (aceita .mp3, .mp4 e o nome antigo jingle.mp3/.mp4/.wav)
const PLAYLIST_SLOTS = [
  ["jingle1.mp3", "jingle1.mp4", "jingle.mp3", "jingle.mp4", "jingle.wav"],
  ["jingle2.mp3", "jingle2.mp4"],
  ["jingle3.mp3", "jingle3.mp4"]
];

let audioCtx = null;
let sfxMasterGain = null;
let currentJingleAudio = null;
let currentSlotIndex = -1;
let duckTimeout = null;
let fadeInterval = null;
let playRequestToken = 0;
let autoUnlockBound = false;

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

// Atualiza visualmente o botão #muteToggleBtn no topo da página sempre que o estado mudar
export function syncMuteButtonUI(muted = isAudioMuted()) {
  const btn = document.getElementById("muteToggleBtn");
  if (!btn) return;
  btn.setAttribute("aria-pressed", muted ? "true" : "false");
  btn.title = muted ? "Ativar som e música" : "Silenciar som e música";
  btn.innerHTML = muted
    ? `<span>🔇</span><span class="hidden sm:inline">Mudo</span>`
    : `<span>🔊</span><span class="hidden sm:inline">Som</span>`;
}

// Transição suave de volume para o auto-ducking
function fadeBackgroundTo(targetVol, durationMs = 250) {
  if (!currentJingleAudio) return;
  if (fadeInterval) {
    clearInterval(fadeInterval);
    fadeInterval = null;
  }

  const startVol = currentJingleAudio.volume;
  const diff = targetVol - startVol;
  if (Math.abs(diff) < 0.01 || durationMs <= 0) {
    currentJingleAudio.volume = Math.max(0, Math.min(1, targetVol));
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
    const nextVol = startVol + (diff * (currentStep / steps));
    currentJingleAudio.volume = Math.max(0, Math.min(1, nextVol));
    if (currentStep >= steps) {
      clearInterval(fadeInterval);
      fadeInterval = null;
    }
  }, stepMs);
}

// Abaixa a música de fundo durante um efeito sonoro de botão e restaura suavemente depois
function duckBackgroundMusic(durationMs = 800) {
  if (!currentJingleAudio || currentJingleAudio.paused || isAudioMuted()) return;

  if (fadeInterval) {
    clearInterval(fadeInterval);
    fadeInterval = null;
  }
  currentJingleAudio.volume = BGM_DUCK_VOLUME;

  if (duckTimeout) clearTimeout(duckTimeout);
  duckTimeout = setTimeout(() => {
    if (currentJingleAudio && !isAudioMuted()) {
      fadeBackgroundTo(BGM_VOLUME, 350);
    }
  }, durationMs);
}

export function isAudioMuted() {
  return localStorage.getItem(MUTE_STORAGE_KEY) === "1";
}

export function toggleMute() {
  const nextMuted = !isAudioMuted();
  localStorage.setItem(MUTE_STORAGE_KEY, nextMuted ? "1" : "0");
  syncMuteButtonUI(nextMuted);

  if (nextMuted) {
    // Cancela qualquer tentativa pendente de iniciar música
    playRequestToken++;
    if (duckTimeout) clearTimeout(duckTimeout);
    if (fadeInterval) clearInterval(fadeInterval);
    if (currentJingleAudio) {
      currentJingleAudio.pause();
    }
  } else {
    getAudioCtx();
    if (currentJingleAudio) {
      currentJingleAudio.volume = BGM_VOLUME;
      currentJingleAudio.play().catch(() => {
        playJingle(true);
      });
    } else {
      playJingle(true);
    }
  }
  return nextMuted;
}

function pickInitialSlot() {
  const lastRaw = localStorage.getItem(LAST_TRACK_KEY);
  const lastIdx = lastRaw !== null ? parseInt(lastRaw, 10) : -1;
  const candidates = PLAYLIST_SLOTS.map((_, i) => i).filter(i => i !== lastIdx);
  return candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
}

function updateJingleButtonLabel(slotIdx) {
  const labelEl = document.getElementById("jingleBtnLabel");
  if (labelEl) {
    labelEl.textContent = `Trilha ${slotIdx + 1} • Trocar`;
  }
}

// Se o usuário NÃO mutou o site, mas o navegador bloqueou autoplay antes do primeiro toque,
// destrava a música automaticamente na primeira interação na tela
function bindAutoUnlockOnFirstGesture() {
  if (autoUnlockBound) return;
  autoUnlockBound = true;

  const unlockHandler = () => {
    document.removeEventListener("pointerdown", unlockHandler);
    document.removeEventListener("keydown", unlockHandler);
    autoUnlockBound = false;

    if (!isAudioMuted()) {
      getAudioCtx();
      if (!currentJingleAudio || currentJingleAudio.paused) {
        playJingle(false);
      }
    }
  };

  document.addEventListener("pointerdown", unlockHandler, { once: true, passive: true });
  document.addEventListener("keydown", unlockHandler, { once: true, passive: true });
}

function playSlot(startSlot, token, slotsTried = 0) {
  if (token !== playRequestToken || isAudioMuted()) return;

  if (slotsTried >= PLAYLIST_SLOTS.length) {
    playSynthJingle();
    return;
  }

  const slotIdx = (startSlot + slotsTried) % PLAYLIST_SLOTS.length;
  const files = PLAYLIST_SLOTS[slotIdx];
  let fileIdx = 0;

  const tryFile = () => {
    if (token !== playRequestToken || isAudioMuted()) return;

    if (fileIdx >= files.length) {
      playSlot(startSlot, token, slotsTried + 1);
      return;
    }

    const src = files[fileIdx++];
    const audio = new Audio(src);
    audio.volume = BGM_VOLUME;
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
      // Se o usuário mutou enquanto o arquivo carregava, interrompe imediatamente
      if (token !== playRequestToken || isAudioMuted()) {
        audio.pause();
        return;
      }
      if (currentJingleAudio && currentJingleAudio !== audio) {
        currentJingleAudio.pause();
        currentJingleAudio.currentTime = 0;
      }
      currentJingleAudio = audio;
      currentSlotIndex = slotIdx;
      localStorage.setItem(LAST_TRACK_KEY, String(slotIdx));
      updateJingleButtonLabel(slotIdx);
    }).catch((err) => {
      if (err && err.name === "NotAllowedError") {
        // Bloqueado por política de autoplay: aguarda primeiro toque (se não estiver mudo)
        bindAutoUnlockOnFirstGesture();
        return;
      }
      handleMissing();
    });
  };

  tryFile();
}

// Inicia a trilha (force=false na abertura automática; force=true ao clicar no botão da capa)
export function playJingle(force = false) {
  syncMuteButtonUI();

  if (isAudioMuted() && !force) return;

  if (force && isAudioMuted()) {
    localStorage.setItem(MUTE_STORAGE_KEY, "0");
    syncMuteButtonUI(false);
  }

  getAudioCtx();

  // Se já está tocando e o usuário clicou no botão da capa, pula para a próxima música
  if (force && currentJingleAudio && !currentJingleAudio.paused && currentSlotIndex >= 0) {
    const nextSlot = (currentSlotIndex + 1) % PLAYLIST_SLOTS.length;
    playSlot(nextSlot, ++playRequestToken, 0);
    return;
  }

  // Se já está tocando automaticamente, não reinicia
  if (!force && currentJingleAudio && !currentJingleAudio.paused) return;

  const targetSlot = currentSlotIndex >= 0 ? currentSlotIndex : pickInitialSlot();
  playSlot(targetSlot, ++playRequestToken, 0);
}

// Sincroniza o botão de mudo assim que o DOM estiver pronto
if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => syncMuteButtonUI());
  } else {
    syncMuteButtonUI();
  }
}

function playSynthJingle() {
  if (isAudioMuted()) return;
  const ctx = getAudioCtx();
  const out = getSfxOutput();
  if (!ctx || !out) return;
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

// 💬 Palpite: batida dupla de martelo de leiloeiro ("TOC-TOC!")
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

// Fanfarra de comemoração (Enquete votada ou Revelação final)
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

// Chuva de confetes dourados e natalinos
export function launchConfetti() {
  const canvas = document.createElement("canvas");
  canvas.style.position = "fixed";
  canvas.style.inset = "0";
  canvas.style.width = "100vw";
  canvas.style.height = "100vh";
  canvas.style.pointerEvents = "none";
  canvas.style.zIndex = "9999";
  document.body.appendChild(canvas);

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