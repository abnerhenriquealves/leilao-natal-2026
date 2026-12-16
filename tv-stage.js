// =========================================================================
// CONTROLADOR DO PALCO DA TV (2 ATOS + RECUO ESQUERDO + FRASES + QR DIRETO)
// =========================================================================
import {
  store,
  startSync,
  getApprovedFamilyPhrases,
  getTvRotatingPhrases,
  PHRASE_MOODS,
  countPhraseReactions,
  getTopHitPhraseId
} from "./firebase-store.js?v=20261207";
import {
  loadMediaManifest,
  getFallbackMedia
} from "./media-loader.js?v=20261207";
import {
  initTvEffectsCanvas,
  triggerTvVisualEffect,
  renderQrCodeToCanvas
} from "./tv-effects.js?v=20261207";
import {
  playJingle,
  pauseJingle,
  resumeJingle,
  nextJingleTrack,
  setBgmVolume,
  setSfxVolume,
  setChimeVolume,
  setBgmMuted,
  setSfxMuted,
  setChimeMuted,
  isBgmMuted,
  applyAudioScene,
  saveAudioScenePreset,
  playDrumrollSound,
  playCoinSound,
  playTreasureSound,
  playTrapSound,
  playGavelSound,
  playFanfareSound,
  playPhraseChimeSound
} from "./sounds.js?v=20261207";

const TV_CHANNEL_NAME = "leilao_natal_tv_channel_v1";

let broadcastChannel = null;
let photoPlaylist = getFallbackMedia().photos;
let currentSlideIndex = 0;
let activeSlideSlot = 0; // 0 = tvSlideA, 1 = tvSlideB
let slideInterval = null;
let isAdvancingSlide = false;
let preloadedPhotoSrc = "";
let impactResetTimer = null;
let idleControlsTimer = null;
let crowdPulseTimer = null;
let countdownInterval = null;
let musicBadgeTimer = null;
let lastAnnouncedTrackKey = "";
let screenWakeLock = null;

// Controle de deduplicação para não repetir comando recebido via BroadcastChannel + Firebase
const processedCommandIds = new Set();
let lastSpotlightTimestamp = 0;
let bootTimestamp = Date.now();

// Estado sincronizado vindo da Mesa de Controle da Leiloeira
let tvSettings = {
  stageAct: "pre",       // "pre" (Pré-Leilão) | "auction" (Palco do Leilão)
  leftOffsetPct: 0,      // Compensação da borda esquerda defeituosa (0 a 35%)
  audioOutputMode: "tv", // "tv" | "controller"
  showQrCode: true,
  bgmMuted: false,
  sfxMuted: false,
  chimeMuted: false,
  bgmVolume: 0.30,
  sfxVolume: 0.85,
  chimeVolume: 0.55
};

let tvAudioUnlocked = false;

// Fila e temporizador das frases da família
let phraseRotationIndex = 0;
let phraseShowTimer = null;
let phraseGapTimer = null;
let isPhraseShowing = false;
let currentDisplayedPhraseId = null;
let knownApprovedIds = new Set();
let initialPhrasesLoaded = false;

// Métricas anônimas da vitrine para pulso discreto de atividade
let crowdBaseline = null;

// -------------------------------------------------------------------------
// 1. COMPENSAÇÃO DA ÁREA MORTA ESQUERDA & DOIS ATOS (PRÉ-LEILÃO VS. PALCO)
// -------------------------------------------------------------------------
function applyLeftOffsetPct(pct) {
  const numeric = Math.max(0, Math.min(35, Math.round(Number(pct) || 0)));
  tvSettings.leftOffsetPct = numeric;
  const viewport = document.getElementById("tvUsableViewport");
  if (!viewport) return;

  viewport.style.left = `${numeric}%`;

  // Recalcula a largura do canvas de efeitos após o ajuste da área útil
  window.dispatchEvent(new Event("resize"));
  setTimeout(() => {
    window.dispatchEvent(new Event("resize"));
  }, 380);
}

function applyStageAct(act, playTransitionCue = false) {
  const nextAct = act === "auction" ? "auction" : "pre";
  const prevAct = tvSettings.stageAct;
  tvSettings.stageAct = nextAct;

  const viewport = document.getElementById("tvUsableViewport");
  const badgeEl = document.getElementById("tvStageStatusBadge");

  if (viewport) {
    viewport.classList.toggle("is-pre-act", nextAct === "pre");
    viewport.classList.toggle("is-auction-act", nextAct === "auction");
  }

  if (badgeEl) {
    badgeEl.textContent =
      nextAct === "pre"
        ? "📸 Pré-Leilão • Aquecimento"
        : "🔨 Lances Abertos";
  }

  updateCountdownVisibility();

  // Ao entrar no Palco do Leilão vindo do Pré-Leilão, faz uma chamada visual e sonora de abertura
  if (playTransitionCue && prevAct !== "auction" && nextAct === "auction") {
    triggerTvVisualEffect("gavel");
    if (tvSettings.audioOutputMode === "tv" && !tvSettings.sfxMuted && tvAudioUnlocked) {
      playGavelSound();
    }
    setStageHero("🔨", "O Leilão vai começar!", "🔨 Palco Aberto!", {
      emojiAnim: "tv-emoji-pop",
      shake: true,
      haloColor: "rgba(245, 215, 127, 0.42)",
      resetAfterMs: 3600
    });
  }
}

// -------------------------------------------------------------------------
// 2. SLIDESHOW DINÂMICO EM BUFFER DUPLO (ILIMITADAS FOTOS DE fotos/)
// -------------------------------------------------------------------------
function getSlideElements() {
  return [
    document.getElementById("tvSlideA"),
    document.getElementById("tvSlideB")
  ].filter(Boolean);
}

function preloadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(false);
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = src;
  });
}

function preloadNextSlidePhoto() {
  if (photoPlaylist.length <= 1) return;
  const nextIdx = (currentSlideIndex + 1) % photoPlaylist.length;
  const nextPhoto = photoPlaylist[nextIdx];
  if (nextPhoto && nextPhoto.src && nextPhoto.src !== preloadedPhotoSrc) {
    preloadedPhotoSrc = nextPhoto.src;
    preloadImage(nextPhoto.src);
  }
}

async function displaySlideAt(targetIndex, immediate = false) {
  const slides = getSlideElements();
  if (slides.length === 0 || photoPlaylist.length === 0) return;

  const safeIndex = ((targetIndex % photoPlaylist.length) + photoPlaylist.length) % photoPlaylist.length;
  const photo = photoPlaylist[safeIndex];
  if (!photo || !photo.src) return;

  if (immediate || slides.length === 1) {
    const ok = await preloadImage(photo.src);
    if (!ok) {
      photoPlaylist.splice(safeIndex, 1);
      if (photoPlaylist.length > 0) {
        return displaySlideAt(safeIndex % photoPlaylist.length, true);
      }
      return;
    }
    const primary = slides[0];
    primary.src = photo.src;
    primary.style.objectPosition = photo.position || "68% 25%";
    primary.classList.add("active");
    if (slides[1]) slides[1].classList.remove("active");
    activeSlideSlot = 0;
    currentSlideIndex = safeIndex;
    preloadNextSlidePhoto();
    return;
  }

  if (isAdvancingSlide) return;
  isAdvancingSlide = true;

  try {
    const ok = await preloadImage(photo.src);
    if (!ok) {
      photoPlaylist.splice(safeIndex, 1);
      isAdvancingSlide = false;
      if (photoPlaylist.length > 0) {
        await displaySlideAt(safeIndex % photoPlaylist.length, false);
      }
      return;
    }

    const nextSlot = activeSlideSlot === 0 ? 1 : 0;
    const incoming = slides[nextSlot];
    const outgoing = slides[activeSlideSlot];

    incoming.src = photo.src;
    incoming.style.objectPosition = photo.position || "68% 25%";
    incoming.classList.remove("active");
    void incoming.offsetWidth;

    incoming.classList.add("active");
    outgoing.classList.remove("active");

    activeSlideSlot = nextSlot;
    currentSlideIndex = safeIndex;
    preloadNextSlidePhoto();
  } finally {
    isAdvancingSlide = false;
  }
}

async function setupSlideshow() {
  try {
    const media = await loadMediaManifest();
    if (Array.isArray(media.photos) && media.photos.length > 0) {
      photoPlaylist = [...media.photos];
    }
  } catch {}

  await displaySlideAt(0, true);

  if (slideInterval) clearInterval(slideInterval);
  slideInterval = setInterval(() => {
    if (photoPlaylist.length <= 1) return;
    displaySlideAt((currentSlideIndex + 1) % photoPlaylist.length, false);
  }, 7500);
}

// -------------------------------------------------------------------------
// 3. CONTAGEM REGRESSIVA DISCRETA NO PRÉ-LEILÃO
// -------------------------------------------------------------------------
function updateCountdownVisibility() {
  const badge = document.getElementById("tvPreCountdownBadge");
  const valEl = document.getElementById("tvPreCountdownValue");
  if (!badge || !valEl) return;

  const state = store.state || {};
  const enabled = state.countdownEnabled !== false;
  const targetStr = state.auctionDateTime;

  if (tvSettings.stageAct !== "pre" || !enabled || !targetStr) {
    badge.classList.add("hidden");
    badge.classList.remove("inline-flex");
    return;
  }

  const targetMs = new Date(targetStr).getTime();
  if (Number.isNaN(targetMs)) {
    badge.classList.add("hidden");
    badge.classList.remove("inline-flex");
    return;
  }

  const diff = targetMs - Date.now();
  if (diff <= 0) {
    badge.classList.add("hidden");
    badge.classList.remove("inline-flex");
    return;
  }

  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, "0");

  valEl.textContent =
    days > 0
      ? `${days}d ${pad(hours)}h ${pad(mins)}m`
      : `${pad(hours)}:${pad(mins)}:${pad(secs)}`;

  badge.classList.remove("hidden");
  badge.classList.add("inline-flex");
}

function setupCountdownTicker() {
  if (countdownInterval) clearInterval(countdownInterval);
  countdownInterval = setInterval(updateCountdownVisibility, 1000);
}

// -------------------------------------------------------------------------
// 4. QR CODE DINÂMICO DIRETO PARA O MODAL DE ENVIAR FRASE (?acao=frase)
// -------------------------------------------------------------------------
function getDirectPhraseUrl() {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/tv\.html$/i, "");
  if (!url.pathname.endsWith("/")) {
    url.pathname += "/";
  }
  url.searchParams.set("acao", "frase");
  return url.toString();
}

function initQrCode() {
  const qrCanvas = document.getElementById("tvQrCanvas");
  if (!qrCanvas) return;
  try {
    renderQrCodeToCanvas(qrCanvas, getDirectPhraseUrl(), {
      sizePx: 112,
      quietZone: 3,
      darkColor: "#240406",
      lightColor: "#fffdf7"
    });
  } catch (err) {
    console.warn("Não foi possível gerar o QR Code local:", err);
  }
}

function applyQrVisibility(visible) {
  const qrCard = document.getElementById("tvQrCard");
  if (!qrCard) return;
  qrCard.classList.toggle("is-hidden", visible === false);
}

// -------------------------------------------------------------------------
// 5. CONTROLES LOCAIS (TELA CHEIA, DESBLOQUEIO DE ÁUDIO E AUTO-OCULTAR)
// -------------------------------------------------------------------------
function revealLocalControlsTemporarily() {
  const bar = document.getElementById("tvLocalControls");
  if (!bar) return;
  bar.classList.remove("is-idle");
  if (idleControlsTimer) clearTimeout(idleControlsTimer);
  idleControlsTimer = setTimeout(() => {
    bar.classList.add("is-idle");
  }, 4200);
}

function updateAudioUnlockButtonUI() {
  const btn = document.getElementById("tvAudioUnlockBtn");
  const label = document.getElementById("tvAudioUnlockLabel");
  if (!btn || !label) return;

  if (tvSettings.audioOutputMode === "controller") {
    label.textContent = "Áudio no Aparelho da Leiloeira";
    btn.classList.remove("border-[#e5b94c]/70", "bg-amber-500/25");
    btn.classList.add("border-white/20", "bg-black/65");
    return;
  }

  if (tvAudioUnlocked && !isBgmMuted()) {
    label.textContent = "Som Ativo na TV";
    btn.classList.remove("border-[#e5b94c]/70", "bg-amber-500/25");
    btn.classList.add("border-emerald-400/50", "bg-emerald-950/75");
  } else {
    label.textContent = "Ativar Som na TV";
    btn.classList.add("border-[#e5b94c]/70", "bg-amber-500/25");
    btn.classList.remove("border-emerald-400/50", "bg-emerald-950/75");
  }
}

function unlockTvAudio() {
  tvAudioUnlocked = true;
  if (tvSettings.audioOutputMode === "tv") {
    setBgmVolume(tvSettings.bgmVolume ?? 0.30);
    setSfxVolume(tvSettings.sfxVolume ?? 0.85);
    setBgmMuted(Boolean(tvSettings.bgmMuted));
    setSfxMuted(Boolean(tvSettings.sfxMuted));
    if (!tvSettings.bgmMuted) {
      playJingle(true);
    }
  }
  updateAudioUnlockButtonUI();
}

function setupLocalControls() {
  const unlockBtn = document.getElementById("tvAudioUnlockBtn");
  const fsBtn = document.getElementById("tvFullscreenBtn");
  const stageRoot = document.getElementById("tvStageRoot");

  if (unlockBtn) {
    unlockBtn.addEventListener("click", () => {
      unlockTvAudio();
      revealLocalControlsTemporarily();
    });
  }

  if (fsBtn && stageRoot) {
    fsBtn.addEventListener("click", () => {
      if (!document.fullscreenElement) {
        if (stageRoot.requestFullscreen) {
          stageRoot.requestFullscreen().catch(() => {});
        }
      } else if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
      if (!tvAudioUnlocked) {
        unlockTvAudio();
      }
      revealLocalControlsTemporarily();
    });
  }

  document.addEventListener("fullscreenchange", () => {
    if (!fsBtn) return;
    fsBtn.textContent = document.fullscreenElement ? "⛶ Sair Tela Cheia" : "⛶ Tela Cheia";
  });

  ["mousemove", "pointerdown", "keydown", "touchstart"].forEach((evt) => {
    document.addEventListener(evt, revealLocalControlsTemporarily, { passive: true });
  });

  revealLocalControlsTemporarily();
}

// -------------------------------------------------------------------------
// 5B. SCREEN WAKE LOCK (IMPEDE A TV / NOTEBOOK DE ENTRAR EM DESCANSO)
//     & SELO DISCRETO DA MÚSICA TOCANDO
// -------------------------------------------------------------------------
async function requestScreenWakeLock() {
  if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
  if (screenWakeLock && !screenWakeLock.released) return;
  try {
    screenWakeLock = await navigator.wakeLock.request("screen");
    screenWakeLock.addEventListener("release", () => {
      screenWakeLock = null;
    });
  } catch {}
}

function setupWakeLock() {
  requestScreenWakeLock();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      requestScreenWakeLock();
    }
  });
  document.addEventListener("pointerdown", () => {
    requestScreenWakeLock();
  }, { passive: true });
}

function showTvMusicBadge(title, slotIdx, total) {
  const badge = document.getElementById("tvMusicBadge");
  const textEl = document.getElementById("tvMusicBadgeText");
  if (!badge || !textEl || !title) return;

  const counter = total > 1 && slotIdx >= 0 ? ` (${slotIdx + 1}/${total})` : "";
  textEl.textContent = `${title}${counter}`;
  badge.classList.add("is-visible");

  if (musicBadgeTimer) clearTimeout(musicBadgeTimer);
  musicBadgeTimer = setTimeout(() => {
    badge.classList.remove("is-visible");
  }, 5400);
}

function setupMusicTrackBadge() {
  window.addEventListener("leilao:track-change", (event) => {
    const detail = event && event.detail;
    if (!detail || !detail.isPlaying || !detail.title) return;
    if (tvSettings.audioOutputMode !== "tv") return;

    const trackKey = `${detail.slotIdx}:${detail.title}`;
    if (trackKey === lastAnnouncedTrackKey) return;
    lastAnnouncedTrackKey = trackKey;
    showTvMusicBadge(detail.title, detail.slotIdx, detail.total);
  });
}

// -------------------------------------------------------------------------
// 6. COREOGRAFIA CENTRAL DO PALCO & EXECUÇÃO DE COMANDOS
// -------------------------------------------------------------------------
function setStageHero(emoji, text, statusBadge, options = {}) {
  const {
    emojiAnim = "tv-emoji-idle",
    shake = false,
    haloColor = "rgba(229, 185, 76, 0.16)",
    resetAfterMs = 4500
  } = options;

  const emojiEl = document.getElementById("tvImpactEmoji");
  const textEl = document.getElementById("tvImpactText");
  const badgeEl = document.getElementById("tvStageStatusBadge");
  const stageEl = document.getElementById("tvStageArea");
  const haloEl = document.getElementById("tvImpactHalo");

  if (emojiEl) {
    emojiEl.className = `relative text-7xl sm:text-9xl lg:text-[10rem] leading-none drop-shadow-[0_12px_28px_rgba(0,0,0,0.85)] ${emojiAnim}`;
    emojiEl.textContent = emoji;
  }

  if (textEl) {
    textEl.textContent = text;
  }

  if (badgeEl) {
    badgeEl.textContent = statusBadge;
  }

  if (haloEl) {
    haloEl.style.backgroundColor = haloColor;
  }

  if (shake && stageEl) {
    stageEl.classList.remove("tv-stage-shake");
    void stageEl.offsetWidth;
    stageEl.classList.add("tv-stage-shake");
  }

  if (impactResetTimer) clearTimeout(impactResetTimer);
  if (resetAfterMs > 0) {
    impactResetTimer = setTimeout(() => {
      if (emojiEl) {
        emojiEl.className = "tv-emoji-idle relative text-7xl sm:text-9xl lg:text-[10rem] leading-none drop-shadow-[0_12px_28px_rgba(0,0,0,0.85)]";
        emojiEl.textContent = "🔨";
      }
      if (textEl) textEl.textContent = "Façam seus lances!";
      if (badgeEl) {
        badgeEl.textContent =
          tvSettings.stageAct === "pre"
            ? "📸 Pré-Leilão • Aquecimento"
            : "🔨 Lances Abertos";
      }
      if (haloEl) haloEl.style.backgroundColor = "rgba(229, 185, 76, 0.16)";
    }, resetAfterMs);
  }
}

function executeStageEffect(effectType) {
  // Se estiver no Pré-Leilão e a Leiloeira disparar um efeito, entra automaticamente no Palco
  if (tvSettings.stageAct !== "auction") {
    applyStageAct("auction", false);
  }

  const playSfxOnTv = tvSettings.audioOutputMode === "tv" && !tvSettings.sfxMuted;
  triggerTvVisualEffect(effectType);

  switch (effectType) {
    case "drumroll":
      if (playSfxOnTv) playDrumrollSound(2.4);
      setStageHero("🥁", "Rufem os tambores...", "🥁 Suspense na Mesa!", {
        emojiAnim: "tv-emoji-drum",
        haloColor: "rgba(245, 215, 127, 0.35)",
        resetAfterMs: 3600
      });
      break;

    case "gavel":
      if (playSfxOnTv) playGavelSound();
      setStageHero("🔨", "Dou-lhe uma... Dou-lhe duas...", "🔨 Batendo o Martelo!", {
        emojiAnim: "tv-emoji-pop",
        shake: true,
        haloColor: "rgba(245, 215, 127, 0.42)",
        resetAfterMs: 3600
      });
      break;

    case "sold":
      if (playSfxOnTv) playFanfareSound();
      setStageHero("🎉", "VENDIDO! Parabéns pelo arremate!", "🏆 Caixa Arrematada!", {
        emojiAnim: "tv-emoji-pop",
        shake: true,
        haloColor: "rgba(16, 185, 129, 0.36)",
        resetAfterMs: 5600
      });
      break;

    case "coin":
      if (playSfxOnTv) playCoinSound();
      setStageHero("🔥", "Subiu o lance! Quem dá mais?", "🔥 Disputa Esquenta!", {
        emojiAnim: "tv-emoji-pop",
        haloColor: "rgba(249, 115, 22, 0.38)",
        resetAfterMs: 3400
      });
      break;

    case "treasure":
      if (playSfxOnTv) playTreasureSound();
      setStageHero("💎", "Briga boa por esta caixa!", "💎 Clima de Tesouro!", {
        emojiAnim: "tv-emoji-pop",
        haloColor: "rgba(34, 211, 238, 0.36)",
        resetAfterMs: 3400
      });
      break;

    case "trap":
      if (playSfxOnTv) playTrapSound();
      setStageHero("💣", "Uó-uó-uóóó... Ninguém arrisca?", "💣 Silêncio na Plateia!", {
        emojiAnim: "tv-emoji-wobble",
        haloColor: "rgba(56, 189, 248, 0.28)",
        resetAfterMs: 3600
      });
      break;
  }
}

function applyTvSettings(incoming) {
  if (!incoming || typeof incoming !== "object") return;
  const prevOutput = tvSettings.audioOutputMode;
  tvSettings = { ...tvSettings, ...incoming };

  if (incoming.stageAct === "pre" || incoming.stageAct === "auction") {
    applyStageAct(incoming.stageAct, false);
  }
  if (typeof incoming.leftOffsetPct === "number") {
    applyLeftOffsetPct(incoming.leftOffsetPct);
  }

  applyQrVisibility(tvSettings.showQrCode !== false);

  if (typeof tvSettings.bgmVolume === "number") {
    setBgmVolume(tvSettings.bgmVolume);
  }
  if (typeof tvSettings.sfxVolume === "number") {
    setSfxVolume(tvSettings.sfxVolume);
  }
  setSfxMuted(Boolean(tvSettings.sfxMuted));
  if (typeof tvSettings.chimeVolume === "number") {
    setChimeVolume(tvSettings.chimeVolume);
  }
  setChimeMuted(Boolean(tvSettings.chimeMuted));

  if (tvSettings.audioOutputMode === "controller") {
    pauseJingle();
  } else if (prevOutput === "controller" && tvSettings.audioOutputMode === "tv") {
    setBgmMuted(Boolean(tvSettings.bgmMuted));
    if (tvAudioUnlocked && !tvSettings.bgmMuted) {
      resumeJingle();
    }
  }

  updateAudioUnlockButtonUI();
}

function handleIncomingCommand(cmd) {
  if (!cmd || !cmd.id) return;
  if (processedCommandIds.has(cmd.id)) return;
  processedCommandIds.add(cmd.id);

  // Evita disparar comandos antigos gravados antes de a TV abrir
  if (cmd.ts && cmd.ts < bootTimestamp - 4000) return;

  if (cmd.settings) {
    applyTvSettings(cmd.settings);
  }

  const playOnTv = tvSettings.audioOutputMode === "tv";

  switch (cmd.type) {
    case "stage_act":
      applyStageAct(cmd.stageAct, true);
      break;

    case "left_offset":
      applyLeftOffsetPct(cmd.leftOffsetPct);
      break;

    case "effect":
      executeStageEffect(cmd.effect);
      break;

    case "bgm_play":
      if (playOnTv) {
        tvSettings.bgmMuted = false;
        setBgmMuted(false);
        resumeJingle();
        updateAudioUnlockButtonUI();
      }
      break;

    case "bgm_pause":
      pauseJingle();
      break;

    case "bgm_next":
      if (playOnTv) {
        nextJingleTrack();
      }
      break;

    case "bgm_volume":
      if (typeof cmd.volume === "number") {
        tvSettings.bgmVolume = cmd.volume;
        setBgmVolume(cmd.volume, 120);
      }
      break;

    case "sfx_volume":
      if (typeof cmd.volume === "number") {
        tvSettings.sfxVolume = cmd.volume;
        setSfxVolume(cmd.volume);
      }
      break;

    case "chime_volume":
      if (typeof cmd.volume === "number") {
        tvSettings.chimeVolume = cmd.volume;
        setChimeVolume(cmd.volume);
      }
      break;

    case "bgm_mute":
      tvSettings.bgmMuted = Boolean(cmd.muted);
      setBgmMuted(tvSettings.bgmMuted);
      if (tvSettings.bgmMuted || !playOnTv) {
        pauseJingle();
      } else if (tvAudioUnlocked) {
        resumeJingle();
      }
      updateAudioUnlockButtonUI();
      break;

    case "sfx_mute":
      tvSettings.sfxMuted = Boolean(cmd.muted);
      setSfxMuted(tvSettings.sfxMuted);
      updateAudioUnlockButtonUI();
      break;

    case "chime_mute":
      tvSettings.chimeMuted = Boolean(cmd.muted);
      setChimeMuted(tvSettings.chimeMuted);
      break;

    case "chime_test":
      if (typeof cmd.volume === "number") {
        tvSettings.chimeVolume = cmd.volume;
        setChimeVolume(cmd.volume);
      }
      if (playOnTv && !tvSettings.chimeMuted && tvAudioUnlocked) {
        playPhraseChimeSound({ force: true });
      }
      break;

    case "audio_scene":
      if (typeof cmd.bgmVolume === "number") tvSettings.bgmVolume = cmd.bgmVolume;
      if (typeof cmd.sfxVolume === "number") tvSettings.sfxVolume = cmd.sfxVolume;
      if (typeof cmd.chimeVolume === "number") tvSettings.chimeVolume = cmd.chimeVolume;
      if (cmd.scene === "auction" || cmd.scene === "party") {
        saveAudioScenePreset(cmd.scene, tvSettings.bgmVolume, tvSettings.sfxVolume, tvSettings.chimeVolume);
        if (playOnTv) {
          applyAudioScene(cmd.scene, cmd.fadeMs || 950);
        } else {
          setBgmVolume(tvSettings.bgmVolume);
          setSfxVolume(tvSettings.sfxVolume);
          setChimeVolume(tvSettings.chimeVolume);
        }
      }
      break;

    case "settings":
      applyTvSettings(cmd.settings);
      break;

    case "spotlight_phrase":
      if (cmd.phrase) {
        showPhraseImmediately(cmd.phrase);
      }
      break;
  }
}

// -------------------------------------------------------------------------
// 7. FRASES TEMPORIZADAS DA FAMÍLIA (COM ENTRADA IMEDIATA AO APROVAR)
// -------------------------------------------------------------------------
function getPhraseTiming() {
  if (tvSettings.stageAct === "pre") {
    return { displayMs: 8500, gapMs: 2400 };
  }
  return { displayMs: 7500, gapMs: 5000 };
}

function hidePhraseCard() {
  const card = document.getElementById("tvPhraseCard");
  const tagEl = document.getElementById("tvPhraseSpotlightTag");
  const crownEl = document.getElementById("tvPhraseCrownTag");
  if (card) {
    card.classList.remove(
      "is-visible",
      "is-spotlight",
      "is-top-hit",
      "mood-resenha",
      "mood-provocacao",
      "mood-cilada",
      "mood-natal"
    );
  }
  if (tagEl) {
    tagEl.classList.add("hidden");
  }
  if (crownEl) {
    crownEl.classList.add("hidden");
  }
  isPhraseShowing = false;
  currentDisplayedPhraseId = null;
}

function showPhraseCard(phraseObj, isSpotlight = false) {
  const card = document.getElementById("tvPhraseCard");
  const textEl = document.getElementById("tvPhraseText");
  const authorEl = document.getElementById("tvPhraseAuthor");
  const tagEl = document.getElementById("tvPhraseSpotlightTag");
  const crownEl = document.getElementById("tvPhraseCrownTag");
  const emojiEl = document.getElementById("tvPhraseMoodEmoji");
  const rxEl = document.getElementById("tvPhraseReactionsRow");
  if (!card || !textEl || !authorEl || !phraseObj) return;

  // Enriquece com os dados mais recentes da lista (reações e clima)
  const storedMatch = phraseObj.id
    ? (store.state?.familyPhrases || []).find(p => p && p.id === phraseObj.id)
    : null;
  const fullPhrase = storedMatch ? { ...phraseObj, ...storedMatch } : phraseObj;

  const moodId = PHRASE_MOODS[fullPhrase.mood] ? fullPhrase.mood : "resenha";
  const moodMeta = PHRASE_MOODS[moodId];
  const topHitId = getTopHitPhraseId(store.state?.familyPhrases || []);
  const isTopHit = Boolean(topHitId && fullPhrase.id && fullPhrase.id === topHitId);
  const rx = countPhraseReactions(fullPhrase);

  textEl.textContent = `“${fullPhrase.text}”`;
  authorEl.textContent = fullPhrase.authorName ? `— ${fullPhrase.authorName}` : "— Família";

  if (emojiEl) {
    emojiEl.textContent = moodMeta.emoji;
  }

  card.classList.remove("mood-resenha", "mood-provocacao", "mood-cilada", "mood-natal");
  card.classList.add(`mood-${moodId}`);
  card.classList.toggle("is-spotlight", Boolean(isSpotlight));
  card.classList.toggle("is-top-hit", isTopHit);

  if (tagEl) {
    tagEl.classList.toggle("hidden", !isSpotlight);
  }
  if (crownEl) {
    crownEl.classList.toggle("hidden", !isTopHit);
  }
  if (rxEl) {
    if (rx.total > 0) {
      rxEl.textContent = [
        rx.laugh ? `😂 ${rx.laugh}` : "",
        rx.fire ? `🔥 ${rx.fire}` : "",
        rx.heart ? `❤️ ${rx.heart}` : ""
      ]
        .filter(Boolean)
        .join(" · ");
      rxEl.classList.remove("hidden");
    } else {
      rxEl.classList.add("hidden");
    }
  }

  card.classList.add("is-visible");
  isPhraseShowing = true;
  currentDisplayedPhraseId = fullPhrase.id || phraseObj.id || null;

  const { displayMs, gapMs } = getPhraseTiming();

  if (phraseShowTimer) clearTimeout(phraseShowTimer);
  if (phraseGapTimer) clearTimeout(phraseGapTimer);

  phraseShowTimer = setTimeout(() => {
    hidePhraseCard();
    phraseGapTimer = setTimeout(() => {
      phraseGapTimer = null;
      scheduleNextApprovedPhrase();
    }, gapMs);
  }, isSpotlight ? Math.max(displayMs, 9500) : displayMs);
}

function showPhraseImmediately(phraseObj) {
  if (!phraseObj || !phraseObj.text) return;
  if (phraseShowTimer) clearTimeout(phraseShowTimer);
  if (phraseGapTimer) {
    clearTimeout(phraseGapTimer);
    phraseGapTimer = null;
  }
  if (tvSettings.audioOutputMode === "tv" && !tvSettings.chimeMuted && tvAudioUnlocked) {
    playPhraseChimeSound();
  }
  showPhraseCard(phraseObj, true);
}

function syncTvQrPrompter(state) {
  const isAuto = Boolean(state && state.autoApprovePhrases);
  const theme = String((state && state.phrasePromptTheme) || "").trim();

  const livePill = document.getElementById("tvQrLivePill");
  const subtitleEl = document.getElementById("tvQrSubtitle");
  const themeBox = document.getElementById("tvQrThemeBox");
  const themeText = document.getElementById("tvQrThemeText");

  if (livePill) {
    livePill.classList.toggle("hidden", !isAuto);
  }
  if (subtitleEl) {
    subtitleEl.textContent = isAuto
      ? "Ao vivo: seu recado aparece na TV na hora!"
      : "e mande sua frase ao vivo para o telão!";
  }
  if (themeBox && themeText) {
    if (theme) {
      themeText.textContent = theme;
      themeBox.classList.remove("hidden");
    } else {
      themeBox.classList.add("hidden");
    }
  }
}

function scheduleNextApprovedPhrase() {
  if (isPhraseShowing) return;
  const rotating = getTvRotatingPhrases(store.state);
  if (rotating.length === 0) return;

  const phrase = rotating[phraseRotationIndex % rotating.length];
  phraseRotationIndex = (phraseRotationIndex + 1) % rotating.length;
  showPhraseCard(phrase, false);
}

function syncApprovedPhrases(state) {
  const approved = getApprovedFamilyPhrases(state);
  const currentIds = new Set(approved.map((p) => p.id));

  // Remoção instantânea: se a frase atualmente na tela foi apagada pela Leiloeira, oculta imediatamente
  if (isPhraseShowing && currentDisplayedPhraseId && !currentIds.has(currentDisplayedPhraseId)) {
    if (phraseShowTimer) {
      clearTimeout(phraseShowTimer);
      phraseShowTimer = null;
    }
    if (phraseGapTimer) {
      clearTimeout(phraseGapTimer);
      phraseGapTimer = null;
    }
    hidePhraseCard();
    knownApprovedIds = currentIds;
    if (approved.length > 0) {
      phraseGapTimer = setTimeout(() => {
        phraseGapTimer = null;
        scheduleNextApprovedPhrase();
      }, 300);
    }
    return;
  }

  const spot = state.tvSpotlightPhrase;
  const spotStillValid = Boolean(spot && (!spot.id || currentIds.has(spot.id)));
  if (
    spotStillValid &&
    spot.triggeredAt &&
    spot.triggeredAt > lastSpotlightTimestamp &&
    spot.triggeredAt >= bootTimestamp - 5000
  ) {
    lastSpotlightTimestamp = spot.triggeredAt;
    knownApprovedIds = currentIds;
    initialPhrasesLoaded = true;
    showPhraseImmediately(spot);
    return;
  }

  if (!initialPhrasesLoaded) {
    knownApprovedIds = currentIds;
    initialPhrasesLoaded = true;
    if (approved.length > 0 && !isPhraseShowing) {
      setTimeout(scheduleNextApprovedPhrase, 1400);
    }
    return;
  }

  const newlyApproved = approved.find((p) => !knownApprovedIds.has(p.id));
  knownApprovedIds = currentIds;

  if (newlyApproved) {
    showPhraseImmediately(newlyApproved);
  } else if (approved.length > 0 && !isPhraseShowing && !phraseGapTimer) {
    scheduleNextApprovedPhrase();
  }
}

// -------------------------------------------------------------------------
// 8. PULSO DISCRETO DE ATIVIDADE DA PLATEIA (SEM REVELAR CAIXAS)
// -------------------------------------------------------------------------
function showCrowdPulse(message) {
  const pill = document.getElementById("tvCrowdPulsePill");
  const textEl = document.getElementById("tvCrowdPulseText");
  if (!pill || !textEl) return;

  textEl.textContent = message;
  pill.classList.add("is-visible");

  if (crowdPulseTimer) clearTimeout(crowdPulseTimer);
  crowdPulseTimer = setTimeout(() => {
    pill.classList.remove("is-visible");
  }, 3600);
}

function checkCrowdActivity(state) {
  const lots = state.lots || [];
  let favs = 0;
  let guesses = 0;
  let radarVotes = 0;

  for (const lot of lots) {
    const interestList = Array.isArray(lot.interested)
      ? lot.interested
      : (Array.isArray(lot.favorites) ? lot.favorites : []);
    favs += interestList.length;
    guesses += Array.isArray(lot.guesses) ? lot.guesses.length : 0;
    radarVotes += lot.votes && typeof lot.votes === "object" ? Object.keys(lot.votes).length : 0;
  }

  const pollVotes =
    state.activePoll && state.activePoll.votes && typeof state.activePoll.votes === "object"
      ? Object.keys(state.activePoll.votes).length
      : 0;

  if (!crowdBaseline) {
    crowdBaseline = { favs, guesses, radarVotes, pollVotes };
    return;
  }

  if (guesses > crowdBaseline.guesses) {
    showCrowdPulse("💬 Novo palpite enviado na vitrine!");
  } else if (favs > crowdBaseline.favs) {
    showCrowdPulse("⭐ Alguém marcou um favorito na vitrine!");
  } else if (radarVotes > crowdBaseline.radarVotes) {
    showCrowdPulse("⚖️ Novo voto no Radar Tesouro ou Cilada!");
  } else if (pollVotes > crowdBaseline.pollVotes) {
    showCrowdPulse("📊 Novo voto registrado na enquete!");
  }

  crowdBaseline = { favs, guesses, radarVotes, pollVotes };
}

// -------------------------------------------------------------------------
// 9. INICIALIZAÇÃO DO CANAL LOCAL + SINCRONIZAÇÃO FIREBASE
// -------------------------------------------------------------------------
function setupChannels() {
  if ("BroadcastChannel" in window) {
    broadcastChannel = new BroadcastChannel(TV_CHANNEL_NAME);
    broadcastChannel.onmessage = (event) => {
      if (event && event.data) {
        handleIncomingCommand(event.data);
      }
    };
  }

  startSync(() => {
    const state = store.state || {};
    if (state.tvSettings) {
      applyTvSettings(state.tvSettings);
    }
    if (state.tvStageAct === "pre" || state.tvStageAct === "auction") {
      applyStageAct(state.tvStageAct, false);
    }
    if (typeof state.tvLeftOffsetPct === "number") {
      applyLeftOffsetPct(state.tvLeftOffsetPct);
    }
    if (state.tvCommand) {
      handleIncomingCommand(state.tvCommand);
    }
    updateCountdownVisibility();
    syncTvQrPrompter(state);
    syncApprovedPhrases(state);
    checkCrowdActivity(state);
  });
}

function boot() {
  const canvas = document.getElementById("tvEffectsCanvas");
  initTvEffectsCanvas(canvas);
  setupSlideshow();
  setupCountdownTicker();
  initQrCode();
  setupLocalControls();
  setupWakeLock();
  setupMusicTrackBadge();
  updateAudioUnlockButtonUI();
  setupChannels();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}