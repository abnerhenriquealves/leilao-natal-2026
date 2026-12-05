import {
  playJingle,
  playDrumrollSound,
  playCoinSound,
  playTreasureSound,
  playTrapSound,
  playGavelSound,
  playFanfareSound,
  isAudioMuted,
  syncMuteButtonUI,
  getBgmVolume,
  setBgmVolume,
  getAudioState,
  toggleJinglePlayPause,
  nextJingleTrack,
  launchConfetti
} from "./sounds.js?v=20261207";
import { updatePhraseDisplay } from "./ui-helpers.js?v=20261207";

// =========================================================================
// VISÃO "MOMENTO DO LEILÃO" — MODO TV EM TELA CHEIA (100% ÀS CEGAS)
// =========================================================================
let tvCurrentSlide = 0;
let tvSlideTimer = null;
let tvRoundNumber = 1;
let tvImpactResetTimer = null;

function getValidTvSlides() {
  return Array.from(document.querySelectorAll(".tv-slide")).filter(
    img => img.dataset.missing !== "1"
  );
}

export function handleTvSlideError(img) {
  img.dataset.missing = "1";
  img.classList.add("hidden");
  img.classList.remove("active");

  const valid = getValidTvSlides();
  if (valid.length > 0) {
    tvCurrentSlide = 0;
    valid.forEach((s, i) => s.classList.toggle("active", i === 0));
  }
}

function stepTvSlide() {
  const valid = getValidTvSlides();
  if (valid.length <= 1) return;
  tvCurrentSlide = (tvCurrentSlide + 1) % valid.length;
  valid.forEach((s, i) => s.classList.toggle("active", i === tvCurrentSlide));
}

function startTvSlideshow() {
  if (tvSlideTimer) clearInterval(tvSlideTimer);
  const valid = getValidTvSlides();
  if (valid.length <= 1) return;
  tvSlideTimer = setInterval(stepTvSlide, 6000);
}

function stopTvSlideshow() {
  if (tvSlideTimer) {
    clearInterval(tvSlideTimer);
    tvSlideTimer = null;
  }
}

export function syncTvAudioControls() {
  const audioState = getAudioState();
  const slider = document.getElementById("tvBgmVolumeSlider");
  const pctLabel = document.getElementById("tvBgmVolumePct");
  const pct = Math.round((audioState.bgmVolume ?? getBgmVolume()) * 100);
  if (slider) slider.value = String(pct);
  if (pctLabel) pctLabel.textContent = `${pct}%`;
  syncMuteButtonUI(audioState.muted);
}

export function openTvMode() {
  const tvEl = document.getElementById("tvAuctionView");
  if (!tvEl) return;

  tvEl.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  startTvSlideshow();
  syncTvAudioControls();
  updatePhraseDisplay(false);

  if (!isAudioMuted()) {
    playJingle(false);
    syncTvAudioControls();
  }
}

export function closeTvMode() {
  const tvEl = document.getElementById("tvAuctionView");
  if (!tvEl) return;

  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
  tvEl.classList.add("hidden");
  document.body.style.overflow = "";
  stopTvSlideshow();
}

export function toggleTvFullscreen() {
  const tvEl = document.getElementById("tvAuctionView");
  if (!tvEl) return;

  if (!document.fullscreenElement) {
    if (tvEl.requestFullscreen) {
      tvEl.requestFullscreen().catch(() => {});
    }
  } else if (document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

export function initTvModeListeners() {
  if (document.body.dataset.tvFullscreenBound === "1") return;
  document.body.dataset.tvFullscreenBound = "1";

  document.addEventListener("fullscreenchange", () => {
    const btn = document.getElementById("tvFullscreenBtn");
    if (!btn) return;
    btn.textContent = document.fullscreenElement ? "⛶ Sair Tela Cheia" : "⛶ Tela Cheia";
  });
}

export function tvTogglePlayPause() {
  toggleJinglePlayPause();
  syncTvAudioControls();
}

export function tvNextTrack() {
  nextJingleTrack();
  syncTvAudioControls();
}

export function tvChangeVolume(sliderVal) {
  const normalized = Math.max(0, Math.min(100, parseFloat(sliderVal) || 0)) / 100;
  setBgmVolume(normalized);
  const pctLabel = document.getElementById("tvBgmVolumePct");
  if (pctLabel) pctLabel.textContent = `${Math.round(normalized * 100)}%`;
}

export function stepTvRound(delta) {
  tvRoundNumber = Math.max(1, tvRoundNumber + delta);
  const counterEl = document.getElementById("tvRoundCounter");
  if (counterEl) counterEl.textContent = `Caixa #${tvRoundNumber}`;
}

function setTvImpactDisplay(emoji, text, statusBadge, shake = false, resetAfterMs = 4500) {
  const emojiEl = document.getElementById("tvImpactEmoji");
  const textEl = document.getElementById("tvImpactText");
  const badgeEl = document.getElementById("tvStageStatusBadge");
  const stageEl = document.getElementById("tvStageArea");

  if (emojiEl) emojiEl.textContent = emoji;
  if (textEl) textEl.textContent = text;
  if (badgeEl) badgeEl.textContent = statusBadge;

  if (shake && stageEl) {
    stageEl.classList.remove("tv-stage-impact");
    void stageEl.offsetWidth;
    stageEl.classList.add("tv-stage-impact");
  }

  if (tvImpactResetTimer) clearTimeout(tvImpactResetTimer);
  if (resetAfterMs > 0) {
    tvImpactResetTimer = setTimeout(() => {
      if (emojiEl) emojiEl.textContent = "🔨";
      if (textEl) textEl.textContent = "Façam seus lances!";
      if (badgeEl) badgeEl.textContent = "🔨 Lances Abertos";
    }, resetAfterMs);
  }
}

export function tvTriggerEffect(type) {
  switch (type) {
    case "drumroll":
      playDrumrollSound(2.4);
      setTvImpactDisplay("🥁", "Rufem os tambores...", "🥁 Suspense na Mesa!", false, 3600);
      break;
    case "gavel":
      playGavelSound();
      setTvImpactDisplay("🔨", "Dou-lhe uma... Dou-lhe duas...", "🔨 Batendo o Martelo!", true, 3600);
      break;
    case "sold":
      playFanfareSound();
      launchConfetti();
      setTvImpactDisplay("🎉", "VENDIDO! Parabéns pelo arremate!", "🏆 Caixa Arrematada!", true, 5500);
      break;
    case "coin":
      playCoinSound();
      setTvImpactDisplay("🔥", "Subiu o lance! Quem dá mais?", "🔥 Disputa Esquenta!", false, 3200);
      break;
    case "treasure":
      playTreasureSound();
      setTvImpactDisplay("💎", "Briga boa por esta caixa!", "💎 Clima de Tesouro!", false, 3200);
      break;
    case "trap":
      playTrapSound();
      setTvImpactDisplay("💣", "Uó-uó-uóóó... Ninguém arrisca?", "💣 Silêncio na Plateia!", false, 3500);
      break;
  }
}