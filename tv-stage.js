// =========================================================================
// CONTROLADOR DO PALCO DA TV (RECEBE COMANDOS EM TEMPO REAL + FRASES + QR)
// =========================================================================
import {
  store,
  startSync,
  getApprovedFamilyPhrases
} from "./firebase-store.js?v=20261207";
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
  isAudioMuted,
  playDrumrollSound,
  playCoinSound,
  playTreasureSound,
  playTrapSound,
  playGavelSound,
  playFanfareSound
} from "./sounds.js?v=20261207";

const TV_CHANNEL_NAME = "leilao_natal_tv_channel_v1";
const PHRASE_DISPLAY_MS = 7500; // Tempo que cada frase fica visível na TV
const PHRASE_GAP_MS = 5000;     // Pausa limpa entre uma frase e outra

let broadcastChannel = null;
let currentSlideIndex = 0;
let slideInterval = null;
let impactResetTimer = null;
let idleControlsTimer = null;
let crowdPulseTimer = null;

// Controle de deduplicação para não repetir comando recebido via BroadcastChannel + Firebase
const processedCommandIds = new Set();
let bootTimestamp = Date.now();

// Estado sincronizado vindo da Mesa de Controle da Leiloeira
let tvSettings = {
  audioOutputMode: "tv", // "tv" | "controller"
  showQrCode: true,
  bgmMuted: false,
  bgmVolume: 0.30
};

let tvAudioUnlocked = false;

// Fila e temporizador das frases da família
let phraseRotationIndex = 0;
let phraseShowTimer = null;
let phraseGapTimer = null;
let isPhraseShowing = false;
let knownApprovedIds = new Set();
let initialPhrasesLoaded = false;

// Métricas anônimas da vitrine para pulso discreto de atividade
let crowdBaseline = null;

// -------------------------------------------------------------------------
// 1. SLIDESHOW DE FOTOS DA FAMÍLIA
// -------------------------------------------------------------------------
function getValidSlides() {
  return Array.from(document.querySelectorAll(".tv-slide")).filter(
    (img) => img.dataset.missing !== "1"
  );
}

function setupSlideshow() {
  const slides = Array.from(document.querySelectorAll(".tv-slide"));
  slides.forEach((img) => {
    img.addEventListener("error", () => {
      img.dataset.missing = "1";
      img.classList.add("hidden");
      img.classList.remove("active");
      const valid = getValidSlides();
      if (valid.length > 0) {
        currentSlideIndex = 0;
        valid.forEach((s, i) => s.classList.toggle("active", i === 0));
      }
    });
  });

  if (slideInterval) clearInterval(slideInterval);
  slideInterval = setInterval(() => {
    const valid = getValidSlides();
    if (valid.length <= 1) return;
    currentSlideIndex = (currentSlideIndex + 1) % valid.length;
    valid.forEach((s, i) => s.classList.toggle("active", i === currentSlideIndex));
  }, 7500);
}

// -------------------------------------------------------------------------
// 2. QR CODE DINÂMICO PARA O SITE RAIZ
// -------------------------------------------------------------------------
function getPublicSiteUrl() {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/tv\.html$/i, "");
  if (!url.pathname.endsWith("/")) {
    url.pathname += "/";
  }
  return url.toString();
}

function initQrCode() {
  const qrCanvas = document.getElementById("tvQrCanvas");
  if (!qrCanvas) return;
  try {
    renderQrCodeToCanvas(qrCanvas, getPublicSiteUrl(), {
      sizePx: 132,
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
// 3. CONTROLES LOCAIS (TELA CHEIA, DESBLOQUEIO DE ÁUDIO E AUTO-OCULTAR)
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
    btn.classList.add("border-white/20", "bg-black/60");
    return;
  }

  if (tvAudioUnlocked && !isAudioMuted()) {
    label.textContent = "Som Ativo na TV";
    btn.classList.remove("border-[#e5b94c]/70", "bg-amber-500/25");
    btn.classList.add("border-emerald-400/50", "bg-emerald-950/70");
  } else {
    label.textContent = "Ativar Som na TV";
    btn.classList.add("border-[#e5b94c]/70", "bg-amber-500/25");
    btn.classList.remove("border-emerald-400/50", "bg-emerald-950/70");
  }
}

function unlockTvAudio() {
  tvAudioUnlocked = true;
  if (tvSettings.audioOutputMode === "tv") {
    setBgmVolume(tvSettings.bgmVolume ?? 0.30);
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
      // Aproveita o clique do usuário para já destravar o áudio da TV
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
// 4. COREOGRAFIA CENTRAL DO PALCO & EXECUÇÃO DE COMANDOS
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
      if (badgeEl) badgeEl.textContent = "🔨 Lances Abertos";
      if (haloEl) haloEl.style.backgroundColor = "rgba(229, 185, 76, 0.16)";
    }, resetAfterMs);
  }
}

function executeStageEffect(effectType) {
  const playOnTv = tvSettings.audioOutputMode === "tv" && !tvSettings.bgmMuted;
  triggerTvVisualEffect(effectType);

  switch (effectType) {
    case "drumroll":
      if (playOnTv) playDrumrollSound(2.4);
      setStageHero("🥁", "Rufem os tambores...", "🥁 Suspense na Mesa!", {
        emojiAnim: "tv-emoji-drum",
        haloColor: "rgba(245, 215, 127, 0.35)",
        resetAfterMs: 3600
      });
      break;

    case "gavel":
      if (playOnTv) playGavelSound();
      setStageHero("🔨", "Dou-lhe uma... Dou-lhe duas...", "🔨 Batendo o Martelo!", {
        emojiAnim: "tv-emoji-pop",
        shake: true,
        haloColor: "rgba(245, 215, 127, 0.42)",
        resetAfterMs: 3600
      });
      break;

    case "sold":
      if (playOnTv) playFanfareSound();
      setStageHero("🎉", "VENDIDO! Parabéns pelo arremate!", "🏆 Caixa Arrematada!", {
        emojiAnim: "tv-emoji-pop",
        shake: true,
        haloColor: "rgba(16, 185, 129, 0.36)",
        resetAfterMs: 5600
      });
      break;

    case "coin":
      if (playOnTv) playCoinSound();
      setStageHero("🔥", "Subiu o lance! Quem dá mais?", "🔥 Disputa Esquenta!", {
        emojiAnim: "tv-emoji-pop",
        haloColor: "rgba(249, 115, 22, 0.38)",
        resetAfterMs: 3400
      });
      break;

    case "treasure":
      if (playOnTv) playTreasureSound();
      setStageHero("💎", "Briga boa por esta caixa!", "💎 Clima de Tesouro!", {
        emojiAnim: "tv-emoji-pop",
        haloColor: "rgba(34, 211, 238, 0.36)",
        resetAfterMs: 3400
      });
      break;

    case "trap":
      if (playOnTv) playTrapSound();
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

  applyQrVisibility(tvSettings.showQrCode !== false);

  if (typeof tvSettings.bgmVolume === "number") {
    setBgmVolume(tvSettings.bgmVolume);
  }

  if (tvSettings.audioOutputMode === "controller") {
    pauseJingle();
  } else if (prevOutput === "controller" && tvSettings.audioOutputMode === "tv") {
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
    case "effect":
      executeStageEffect(cmd.effect);
      break;

    case "bgm_play":
      if (playOnTv) {
        tvSettings.bgmMuted = false;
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
        setBgmVolume(cmd.volume);
      }
      break;

    case "bgm_mute":
      tvSettings.bgmMuted = Boolean(cmd.muted);
      if (tvSettings.bgmMuted || !playOnTv) {
        pauseJingle();
      } else if (tvAudioUnlocked) {
        resumeJingle();
      }
      updateAudioUnlockButtonUI();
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
// 5. FRASES TEMPORIZADAS DA FAMÍLIA (APARECEM, FICAM E SOMEM SOZINHAS)
// -------------------------------------------------------------------------
function hidePhraseCard() {
  const card = document.getElementById("tvPhraseCard");
  if (card) card.classList.remove("is-visible");
  isPhraseShowing = false;
}

function showPhraseCard(phraseObj) {
  const card = document.getElementById("tvPhraseCard");
  const textEl = document.getElementById("tvPhraseText");
  const authorEl = document.getElementById("tvPhraseAuthor");
  if (!card || !textEl || !authorEl || !phraseObj) return;

  textEl.textContent = `“${phraseObj.text}”`;
  authorEl.textContent = phraseObj.authorName ? `— ${phraseObj.authorName}` : "— Família";

  card.classList.add("is-visible");
  isPhraseShowing = true;

  if (phraseShowTimer) clearTimeout(phraseShowTimer);
  if (phraseGapTimer) clearTimeout(phraseGapTimer);

  phraseShowTimer = setTimeout(() => {
    hidePhraseCard();
    phraseGapTimer = setTimeout(() => {
      scheduleNextApprovedPhrase();
    }, PHRASE_GAP_MS);
  }, PHRASE_DISPLAY_MS);
}

function showPhraseImmediately(phraseObj) {
  if (phraseShowTimer) clearTimeout(phraseShowTimer);
  if (phraseGapTimer) clearTimeout(phraseGapTimer);
  showPhraseCard(phraseObj);
}

function scheduleNextApprovedPhrase() {
  if (isPhraseShowing) return;
  const approved = getApprovedFamilyPhrases(store.state);
  if (approved.length === 0) return;

  const phrase = approved[phraseRotationIndex % approved.length];
  phraseRotationIndex = (phraseRotationIndex + 1) % approved.length;
  showPhraseCard(phrase);
}

function syncApprovedPhrases(state) {
  const approved = getApprovedFamilyPhrases(state);
  const currentIds = new Set(approved.map((p) => p.id));

  if (!initialPhrasesLoaded) {
    knownApprovedIds = currentIds;
    initialPhrasesLoaded = true;
    if (approved.length > 0 && !isPhraseShowing) {
      setTimeout(scheduleNextApprovedPhrase, 1800);
    }
    return;
  }

  // Se uma frase acabou de ser aprovada ou publicada pela Leiloeira, exibe na hora!
  const newlyApproved = approved.find((p) => !knownApprovedIds.has(p.id));
  knownApprovedIds = currentIds;

  if (newlyApproved) {
    showPhraseImmediately(newlyApproved);
  } else if (approved.length > 0 && !isPhraseShowing && !phraseGapTimer) {
    scheduleNextApprovedPhrase();
  }
}

// -------------------------------------------------------------------------
// 6. PULSO DISCRETO DE ATIVIDADE DA PLATEIA (SEM REVELAR CAIXAS)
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
    favs += Array.isArray(lot.favorites) ? lot.favorites.length : 0;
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
// 7. INICIALIZAÇÃO DO CANAL LOCAL + SINCRONIZAÇÃO FIREBASE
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
    if (state.tvCommand) {
      handleIncomingCommand(state.tvCommand);
    }
    syncApprovedPhrases(state);
    checkCrowdActivity(state);
  });
}

function boot() {
  const canvas = document.getElementById("tvEffectsCanvas");
  initTvEffectsCanvas(canvas);
  setupSlideshow();
  initQrCode();
  setupLocalControls();
  updateAudioUnlockButtonUI();
  setupChannels();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}