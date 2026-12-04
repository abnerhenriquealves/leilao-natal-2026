import {
  store,
  USER_ID_STORAGE_KEY,
  mutateState,
  getCurrentParticipant
} from "./firebase-store.js?v=20261206";

// =========================================================================
// 1. FORMATAÇÃO, SEGURANÇA HTML & UTILITÁRIOS DE DATA
// =========================================================================
export function fmtBRL(v) {
  return (Number(v) || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}

export function escapeHTML(str) {
  return String(str || "").replace(/[&<>"']/g, m => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[m]));
}

export function getLotTimestamp(lot, fallbackIndex = 0) {
  if (lot && lot.createdAt) return lot.createdAt;
  const num = parseInt(String((lot && lot.id) || "").replace(/\D/g, ""), 10);
  return Number.isNaN(num) ? fallbackIndex : num;
}

// =========================================================================
// 2. NOTIFICAÇÕES DISCRETAS (TOASTS NO LUGAR DE ALERT)
// =========================================================================
function getOrCreateToastContainer() {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    container.className =
      "fixed bottom-4 left-1/2 -translate-x-1/2 z-[80] flex flex-col items-center gap-2 w-[92vw] max-w-md pointer-events-none";
    document.body.appendChild(container);
  }
  return container;
}

export function showToast(message, type = "info", durationMs = 3400) {
  const container = getOrCreateToastContainer();

  const stylesByType = {
    info: "bg-[#2b0608]/95 border-[#e5b94c] text-[#fff3c4]",
    success: "bg-emerald-950/95 border-emerald-400 text-emerald-100",
    warning: "bg-amber-950/95 border-amber-400 text-amber-100",
    error: "bg-rose-950/95 border-rose-400 text-rose-100"
  };

  const iconsByType = {
    info: "✨",
    success: "✅",
    warning: "⚠️",
    error: "🚨"
  };

  const toast = document.createElement("div");
  toast.className = `pointer-events-auto w-full px-4 py-2.5 rounded-xl border shadow-2xl backdrop-blur-md text-xs sm:text-sm font-medium flex items-center gap-2.5 transition-all duration-300 opacity-0 translate-y-2 ${stylesByType[type] || stylesByType.info}`;
  toast.innerHTML = `
    <span class="text-base shrink-0">${iconsByType[type] || "✨"}</span>
    <span class="flex-1 leading-snug">${escapeHTML(message)}</span>
  `;

  container.appendChild(toast);
  requestAnimationFrame(() => {
    toast.classList.remove("opacity-0", "translate-y-2");
  });

  setTimeout(() => {
    toast.classList.add("opacity-0", "translate-y-2");
    setTimeout(() => toast.remove(), 300);
  }, durationMs);
}

// =========================================================================
// 3. PARTÍCULAS DOURADAS & CARROSSEL DA CAPA
// =========================================================================
export function initSparkles() {
  const layer = document.getElementById("sparklesLayer");
  if (!layer || layer.dataset.initialized === "1") return;
  layer.dataset.initialized = "1";

  for (let i = 0; i < 18; i++) {
    const dot = document.createElement("span");
    dot.className = "sparkle";
    const size = (Math.random() * 3.5 + 2).toFixed(1);
    dot.style.width = `${size}px`;
    dot.style.height = `${size}px`;
    dot.style.left = `${(Math.random() * 100).toFixed(1)}%`;
    dot.style.animationDuration = `${(Math.random() * 10 + 10).toFixed(1)}s`;
    dot.style.animationDelay = `${(Math.random() * 12).toFixed(1)}s`;
    layer.appendChild(dot);
  }
}

let currentSlide = 0;
let slideTimer = null;

function getValidHeroSlides() {
  return Array.from(document.querySelectorAll(".hero-slide")).filter(
    img => img.dataset.missing !== "1"
  );
}

function rebuildHeroDots() {
  const dotsWrap = document.getElementById("heroDots");
  if (!dotsWrap) return;
  const validSlides = getValidHeroSlides();
  if (validSlides.length <= 1) {
    dotsWrap.classList.add("hidden");
    return;
  }
  dotsWrap.classList.remove("hidden");
  dotsWrap.innerHTML = validSlides
    .map((_, i) => `
      <button type="button" onclick="goToSlide(${i})" aria-label="Slide ${i + 1}"
        class="hero-dot ${i === currentSlide ? "w-5 bg-[#e5b94c]" : "w-1.5 bg-white/40 hover:bg-white/70"} h-1.5 rounded-full transition-all"></button>
    `)
    .join("");
}

export function handleSlideError(img) {
  img.dataset.missing = "1";
  img.classList.add("hidden");
  img.classList.remove("active");

  const validSlides = getValidHeroSlides();
  if (validSlides.length > 0) {
    currentSlide = 0;
    validSlides.forEach((s, i) => s.classList.toggle("active", i === 0));
  }
  rebuildHeroDots();
}

export function goToSlide(idx) {
  const validSlides = getValidHeroSlides();
  if (!validSlides.length) return;
  currentSlide = ((idx % validSlides.length) + validSlides.length) % validSlides.length;
  validSlides.forEach((s, i) => s.classList.toggle("active", i === currentSlide));
  rebuildHeroDots();
  resetSlideTimer();
}

function resetSlideTimer() {
  if (slideTimer) clearInterval(slideTimer);
  const validSlides = getValidHeroSlides();
  if (validSlides.length <= 1) return;
  slideTimer = setInterval(() => goToSlide(currentSlide + 1), 5000);
}

export function initHeroCarousel() {
  const el = document.getElementById("heroCarousel");
  if (!el || el.dataset.initialized === "1") return;
  el.dataset.initialized = "1";

  let startX = 0;
  el.addEventListener("touchstart", e => {
    startX = e.touches[0].clientX;
  }, { passive: true });

  el.addEventListener("touchend", e => {
    const diff = e.changedTouches[0].clientX - startX;
    if (Math.abs(diff) > 40) {
      goToSlide(diff < 0 ? currentSlide + 1 : currentSlide - 1);
    }
  }, { passive: true });

  resetSlideTimer();
}

// =========================================================================
// 4. BARRA DE FILTROS HORIZONTAL (SETAS, DEGRADÊ, RODA E ARRASTE)
// =========================================================================
export function updateFilterScrollUI() {
  const bar = document.getElementById("filterBar");
  const arrowL = document.getElementById("filterArrowLeft");
  const arrowR = document.getElementById("filterArrowRight");
  const fadeL = document.getElementById("filterFadeLeft");
  const fadeR = document.getElementById("filterFadeRight");
  if (!bar || !arrowL || !arrowR) return;

  const canLeft = bar.scrollLeft > 6;
  const canRight = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 6;

  arrowL.classList.toggle("hidden", !canLeft);
  if (fadeL) fadeL.classList.toggle("hidden", !canLeft);
  arrowR.classList.toggle("hidden", !canRight);
  if (fadeR) fadeR.classList.toggle("hidden", !canRight);
}

export function scrollFilters(delta) {
  const bar = document.getElementById("filterBar");
  if (!bar) return;
  bar.scrollBy({ left: delta, behavior: "smooth" });
}

export function initFilterBarControls() {
  const bar = document.getElementById("filterBar");
  if (!bar || bar.dataset.initialized === "1") return;
  bar.dataset.initialized = "1";

  bar.addEventListener("scroll", updateFilterScrollUI, { passive: true });
  window.addEventListener("resize", updateFilterScrollUI, { passive: true });

  bar.addEventListener("wheel", (e) => {
    if (bar.scrollWidth > bar.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      bar.scrollLeft += e.deltaY;
    }
  }, { passive: false });

  let isDown = false;
  let startX = 0;
  let startScrollLeft = 0;
  let moved = false;

  bar.addEventListener("mousedown", (e) => {
    isDown = true;
    moved = false;
    startX = e.pageX - bar.offsetLeft;
    startScrollLeft = bar.scrollLeft;
  });

  window.addEventListener("mouseup", () => {
    isDown = false;
  });

  bar.addEventListener("mousemove", (e) => {
    if (!isDown) return;
    const x = e.pageX - bar.offsetLeft;
    const walk = x - startX;
    if (Math.abs(walk) > 5) moved = true;
    bar.scrollLeft = startScrollLeft - walk;
  });

  bar.addEventListener("click", (e) => {
    if (moved) {
      e.stopPropagation();
      e.preventDefault();
      moved = false;
    }
  }, true);

  setTimeout(() => {
    updateFilterScrollUI();
    if (!sessionStorage.getItem("filter_peek_done") && bar.scrollWidth > bar.clientWidth) {
      sessionStorage.setItem("filter_peek_done", "1");
      bar.scrollBy({ left: 36, behavior: "smooth" });
      setTimeout(() => bar.scrollBy({ left: -36, behavior: "smooth" }), 550);
    }
  }, 400);
}

// =========================================================================
// 5. RELÓGIO REGRESSIVO DO LEILÃO
// =========================================================================
let countdownInterval = null;

export function updateCountdownDisplay() {
  const sec = document.getElementById("countdownSection");
  if (!sec) return;

  const { revealed, countdownEnabled, auctionDateTime } = store.state;
  if (revealed || !countdownEnabled || !auctionDateTime) {
    sec.classList.add("hidden");
    return;
  }

  const target = new Date(auctionDateTime);
  if (Number.isNaN(target.getTime())) {
    sec.classList.add("hidden");
    return;
  }

  sec.classList.remove("hidden");
  const diff = target.getTime() - Date.now();

  const dateLabel =
    target.toLocaleDateString("pt-BR", {
      weekday: "long",
      day: "2-digit",
      month: "long"
    }) +
    " às " +
    target.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

  const labelEl = document.getElementById("countdownDateLabel");
  if (labelEl) labelEl.textContent = `📅 Previsto para ${dateLabel}`;

  const headerEl = document.getElementById("countdownHeader");
  const gridEl = document.getElementById("countdownGrid");
  const liveEl = document.getElementById("countdownLiveMsg");

  if (diff <= 0) {
    if (headerEl) headerEl.classList.add("hidden");
    if (gridEl) gridEl.classList.add("hidden");
    if (liveEl) liveEl.classList.remove("hidden");
  } else {
    if (headerEl) headerEl.classList.remove("hidden");
    if (gridEl) gridEl.classList.remove("hidden");
    if (liveEl) liveEl.classList.add("hidden");

    const totalSec = Math.floor(diff / 1000);
    document.getElementById("cdDays").textContent = String(Math.floor(totalSec / 86400)).padStart(2, "0");
    document.getElementById("cdHours").textContent = String(Math.floor((totalSec % 86400) / 3600)).padStart(2, "0");
    document.getElementById("cdMinutes").textContent = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
    document.getElementById("cdSeconds").textContent = String(totalSec % 60).padStart(2, "0");
  }
}

export function initCountdownTimer() {
  if (countdownInterval) clearInterval(countdownInterval);
  countdownInterval = setInterval(updateCountdownDisplay, 1000);
}

export async function saveCountdownSettings() {
  if (!store.adminPassword) return;
  const enabledEl = document.getElementById("countdownEnabledInput");
  const dtEl = document.getElementById("auctionDateTimeInput");
  const enabled = enabledEl ? enabledEl.checked : true;
  const dt = (dtEl && dtEl.value) || "2026-12-24T22:00";

  try {
    await mutateState((docState) => {
      docState.countdownEnabled = enabled;
      docState.auctionDateTime = dt;
    });
    showToast("Horário do relógio atualizado!", "success", 2200);
  } catch {
    showToast("Erro ao salvar horário do relógio.", "error");
  }
}

// =========================================================================
// 6. CRACHÁ DE IDENTIDADE DO PARTICIPANTE
// =========================================================================
export function syncIdentityUI(participants = store.state.participants || []) {
  const pickerEl = document.getElementById("identityPicker");
  const badgeEl = document.getElementById("identityBadge");
  const sel = document.getElementById("currentUserSelect");
  if (!pickerEl || !badgeEl || !sel) return;

  if (!store.currentUserId && store.pendingLegacyUserName && participants.length > 0) {
    const matched = participants.find(
      p => p.name.toLowerCase() === store.pendingLegacyUserName.toLowerCase()
    );
    if (matched) {
      store.currentUserId = matched.id;
      localStorage.setItem(USER_ID_STORAGE_KEY, matched.id);
      store.pendingLegacyUserName = "";
    }
  }

  sel.innerHTML =
    `<option value="">-- Escolha seu nome --</option>` +
    participants
      .map(
        p =>
          `<option value="${escapeHTML(p.id)}" ${p.id === store.currentUserId ? "selected" : ""}>${escapeHTML(p.name)}</option>`
      )
      .join("");

  const me = getCurrentParticipant();
  if (me && !store.isChangingUser) {
    const badgeNameEl = document.getElementById("badgeUserName");
    if (badgeNameEl) badgeNameEl.textContent = me.name;
    pickerEl.classList.add("hidden");
    badgeEl.classList.remove("hidden");
  } else {
    badgeEl.classList.add("hidden");
    pickerEl.classList.remove("hidden");
  }
}

export function setCurrentUser(participantId, onAfterChange) {
  store.currentUserId = participantId || "";
  store.isChangingUser = false;

  if (store.currentUserId) {
    localStorage.setItem(USER_ID_STORAGE_KEY, store.currentUserId);
  } else {
    localStorage.removeItem(USER_ID_STORAGE_KEY);
  }

  syncIdentityUI();
  if (typeof onAfterChange === "function") {
    onAfterChange();
  }
}

export function changeCurrentUser() {
  store.isChangingUser = true;
  syncIdentityUI();
  const sel = document.getElementById("currentUserSelect");
  if (sel) sel.focus();
}