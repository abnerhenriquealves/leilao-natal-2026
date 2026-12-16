import {
  store,
  USER_ID_STORAGE_KEY,
  mutateState,
  getCurrentParticipant,
  getApprovedFamilyPhrases,
  entryMatchesUser,
  isLotActive
} from "./firebase-store.js?v=20261207";
import {
  loadMediaManifest,
  getFallbackMedia
} from "./media-loader.js?v=20261207";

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
// 2. NOTIFICAÇÕES DISCRETAS (TOASTS ACIMA DO RODAPÉ FIXO)
// =========================================================================
function getOrCreateToastContainer() {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    container.className =
      "fixed bottom-24 left-1/2 -translate-x-1/2 z-[80] flex flex-col items-center gap-2 w-[92vw] max-w-md pointer-events-none transition-all duration-200";
    document.body.appendChild(container);
  }
  const footerRow = document.getElementById("footerDockRow");
  const hasTwoFooterRows = footerRow && !footerRow.classList.contains("hidden");
  container.style.bottom = hasTwoFooterRows ? "112px" : "76px";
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
// 3. PARTÍCULAS DOURADAS & CARROSSEL RETRÁTIL DA CAPA (FOTOS SEMPRE VISÍVEIS)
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

let heroPhotos = getFallbackMedia().photos;
let currentSlide = 0;
let activeHeroSlot = 0; // 0 = heroSlideA, 1 = heroSlideB
let slideTimer = null;
let heroSlideToken = 0;

function getHeroSlideBuffers() {
  return [
    document.getElementById("heroSlideA"),
    document.getElementById("heroSlideB")
  ].filter(Boolean);
}

function preloadHeroImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(false);
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = src;
  });
}

function preloadNextHeroPhoto() {
  if (heroPhotos.length <= 1) return;
  const next = heroPhotos[(currentSlide + 1) % heroPhotos.length];
  if (next && next.src) preloadHeroImage(next.src);
}

function rebuildHeroDots() {
  const dotsWrap = document.getElementById("heroDots");
  if (!dotsWrap) return;
  const total = heroPhotos.length;
  if (total <= 1) {
    dotsWrap.classList.add("hidden");
    return;
  }
  dotsWrap.classList.remove("hidden");

  // Quando há muitas fotos (> 12), mostra contador compacto para não estourar a barra no celular
  if (total > 12) {
    dotsWrap.innerHTML = `
      <span class="px-2 py-0.5 rounded-full bg-black/55 border border-[#e5b94c]/40 text-[10px] font-bold text-[#f5d77f] tabular-nums">
        ${currentSlide + 1} / ${total}
      </span>
    `;
    return;
  }

  dotsWrap.innerHTML = heroPhotos
    .map((_, i) => `
      <button type="button" onclick="goToSlide(${i})" aria-label="Slide ${i + 1}"
        class="hero-dot ${i === currentSlide ? "w-5 bg-[#e5b94c]" : "w-1.5 bg-white/40 hover:bg-white/70"} h-1.5 rounded-full transition-all"></button>
    `)
    .join("");
}

export function handleSlideError(img) {
  if (!img || !img.getAttribute("src")) return;
  const brokenSrc = img.getAttribute("src");
  const idx = heroPhotos.findIndex((p) => p.src === brokenSrc);
  if (idx >= 0 && heroPhotos.length > 1) {
    heroPhotos.splice(idx, 1);
    if (currentSlide >= heroPhotos.length) currentSlide = 0;
    rebuildHeroDots();
    goToSlide(currentSlide);
  }
}

export async function goToSlide(idx, immediate = false) {
  const buffers = getHeroSlideBuffers();
  if (!buffers.length || !heroPhotos.length) return;

  const token = ++heroSlideToken;
  const safeIdx = ((idx % heroPhotos.length) + heroPhotos.length) % heroPhotos.length;
  const photo = heroPhotos[safeIdx];
  if (!photo || !photo.src) return;

  const ok = await preloadHeroImage(photo.src);
  if (token !== heroSlideToken) return;

  if (!ok) {
    if (heroPhotos.length > 1) {
      heroPhotos.splice(safeIdx, 1);
      rebuildHeroDots();
      return goToSlide(safeIdx % heroPhotos.length, immediate);
    }
    return;
  }

  if (immediate || buffers.length === 1) {
    buffers[0].src = photo.src;
    buffers[0].alt = photo.alt || "Natal em Família";
    buffers[0].style.objectPosition = photo.position || "68% 25%";
    buffers[0].classList.add("active");
    if (buffers[1]) buffers[1].classList.remove("active");
    activeHeroSlot = 0;
  } else {
    const nextSlot = activeHeroSlot === 0 ? 1 : 0;
    const incoming = buffers[nextSlot];
    const outgoing = buffers[activeHeroSlot];

    incoming.src = photo.src;
    incoming.alt = photo.alt || "Natal em Família";
    incoming.style.objectPosition = photo.position || "68% 25%";
    incoming.classList.remove("active");
    void incoming.offsetWidth;

    incoming.classList.add("active");
    outgoing.classList.remove("active");
    activeHeroSlot = nextSlot;
  }

  currentSlide = safeIdx;
  rebuildHeroDots();
  preloadNextHeroPhoto();
  resetSlideTimer();
}

function resetSlideTimer() {
  if (slideTimer) clearInterval(slideTimer);
  if (heroPhotos.length <= 1) return;
  slideTimer = setInterval(() => goToSlide(currentSlide + 1), 5000);
}

function updateStickyCssOffsets(isDocked) {
  const topHeader = document.getElementById("siteTopHeader");
  const topBar = document.getElementById("siteTopBar");
  const adminHeader = document.getElementById("adminMasterHeader");
  const hTopBar = (topBar && topBar.offsetHeight) || 50;
  const hHeader = (topHeader && topHeader.offsetHeight) || hTopBar;
  const hAdmin = (adminHeader && adminHeader.offsetHeight) || 104;
  const dockedHeroH = isDocked ? 52 : 0;

  document.body.dataset.heroDocked = isDocked ? "1" : "0";
  document.documentElement.style.setProperty("--admin-sticky-top", `${hTopBar + hAdmin + 16}px`);
  document.documentElement.style.setProperty("--vitrine-filter-top", `${hHeader + dockedHeroH}px`);
}

export function syncHeroDockState() {
  const outerSlot = document.getElementById("heroOuterSlot");
  const carousel = document.getElementById("heroCarousel");
  const topHeader = document.getElementById("siteTopHeader");
  const expTop = document.getElementById("heroExpandedTopBar");
  const expBottom = document.getElementById("heroExpandedBottom");
  const dockedBar = document.getElementById("heroDockedBar");
  const overlayGrad = document.getElementById("heroOverlayGradient");
  if (!outerSlot || !carousel) return;

  const headerBottom = (topHeader && topHeader.offsetHeight) || 50;
  const slotRect = outerSlot.getBoundingClientRect();
  const shouldDock =
    store.currentMainView === "public" && slotRect.bottom <= headerBottom + 52;

  store.isHeroDocked = shouldDock;
  updateStickyCssOffsets(shouldDock);

  if (shouldDock) {
    carousel.style.position = "fixed";
    carousel.style.top = `${headerBottom}px`;
    carousel.style.left = `${slotRect.left}px`;
    carousel.style.width = `${slotRect.width}px`;
    carousel.style.height = "52px";
    carousel.style.zIndex = "25";
    carousel.classList.remove("rounded-2xl");
    carousel.classList.add("rounded-b-xl", "rounded-t-none");

    if (overlayGrad) overlayGrad.style.opacity = "0.25";
    if (expTop) expTop.classList.add("hidden");
    if (expBottom) expBottom.classList.add("hidden");
    if (dockedBar) dockedBar.classList.remove("hidden");
  } else {
    carousel.style.position = "";
    carousel.style.top = "";
    carousel.style.left = "";
    carousel.style.width = "";
    carousel.style.height = "";
    carousel.style.zIndex = "";
    carousel.classList.add("rounded-2xl");
    carousel.classList.remove("rounded-b-xl", "rounded-t-none");

    if (overlayGrad) overlayGrad.style.opacity = "1";
    if (expTop) expTop.classList.remove("hidden");
    if (expBottom) expBottom.classList.remove("hidden");
    if (dockedBar) dockedBar.classList.add("hidden");
  }

  syncFooterDockState();
}

export function syncFooterDockState() {
  const footer = document.getElementById("publicBottomFooter");
  const dockRow = document.getElementById("footerDockRow");
  const cdCard = document.getElementById("countdownCard");
  const idCard = document.getElementById("identityCard");
  const cdPill = document.getElementById("footerCountdownPill");
  const userPill = document.getElementById("footerUserPill");
  const topHeader = document.getElementById("siteTopHeader");
  if (!footer || !dockRow) return;

  const isPublic = store.currentMainView === "public";
  footer.classList.toggle("hidden", !isPublic);
  if (!isPublic) return;

  const topObstacle = ((topHeader && topHeader.offsetHeight) || 50) + (store.isHeroDocked ? 52 : 0);

  let showCdPill = false;
  if (cdCard && cdPill && !cdCard.classList.contains("hidden")) {
    const cdRect = cdCard.getBoundingClientRect();
    showCdPill = cdRect.bottom <= topObstacle + 10;
    cdPill.classList.toggle("hidden", !showCdPill);
  } else if (cdPill) {
    cdPill.classList.add("hidden");
  }

  let showUserPill = false;
  if (idCard && userPill && !idCard.classList.contains("hidden")) {
    const idRect = idCard.getBoundingClientRect();
    showUserPill = idRect.bottom <= topObstacle + 10;
    userPill.classList.toggle("hidden", !showUserPill);
  } else if (userPill) {
    userPill.classList.add("hidden");
  }

  dockRow.classList.toggle("hidden", !(showCdPill || showUserPill));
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

  const handleScrollOrResize = () => {
    syncHeroDockState();
  };

  window.addEventListener("scroll", handleScrollOrResize, { passive: true });
  window.addEventListener("resize", handleScrollOrResize, { passive: true });

  const topHeader = document.getElementById("siteTopHeader");
  if (topHeader && window.ResizeObserver) {
    const ro = new ResizeObserver(handleScrollOrResize);
    ro.observe(topHeader);
  }

  rebuildHeroDots();
  syncHeroDockState();

  loadMediaManifest()
    .then((media) => {
      if (Array.isArray(media.photos) && media.photos.length > 0) {
        heroPhotos = [...media.photos];
      }
      goToSlide(0, true);
    })
    .catch(() => {
      goToSlide(0, true);
    });
}

// =========================================================================
// 4. LETREIRO DE FRASES DA FAMÍLIA (CARROSSEL + MODO TV)
// =========================================================================
let currentPhraseIdx = 0;
let phraseTickerTimer = null;

export function updatePhraseDisplay(animate = false) {
  const approved = getApprovedFamilyPhrases();
  const heroEl = document.getElementById("heroPhraseText");
  const dockedEl = document.getElementById("heroDockedPhraseText");
  const tvEl = document.getElementById("tvPhraseText");
  const targets = [heroEl, dockedEl, tvEl].filter(Boolean);
  if (!targets.length) return;

  const applyText = () => {
    if (approved.length === 0) {
      if (heroEl) heroEl.textContent = "Envie sua frase para aparecer aqui e no telão do leilão!";
      if (dockedEl) dockedEl.textContent = "Leilão de Natal 2026 • Quem dá mais?";
      if (tvEl) tvEl.textContent = "Quem vai arrematar o maior tesouro da noite?";
      return;
    }

    currentPhraseIdx = ((currentPhraseIdx % approved.length) + approved.length) % approved.length;
    const item = approved[currentPhraseIdx];
    const formatted = `“${item.text}” — ${item.authorName}`;
    targets.forEach(el => {
      el.textContent = formatted;
    });
  };

  if (animate && approved.length > 1) {
    targets.forEach(el => el.classList.add("is-changing"));
    setTimeout(() => {
      applyText();
      targets.forEach(el => el.classList.remove("is-changing"));
    }, 220);
  } else {
    applyText();
  }
}

export function initPhraseTicker() {
  updatePhraseDisplay(false);
  if (phraseTickerTimer) clearInterval(phraseTickerTimer);
  phraseTickerTimer = setInterval(() => {
    const approved = getApprovedFamilyPhrases();
    if (approved.length > 1) {
      currentPhraseIdx = (currentPhraseIdx + 1) % approved.length;
      updatePhraseDisplay(true);
    }
  }, 6000);
}

// =========================================================================
// 5. BARRA DE FILTROS HORIZONTAL & BUSCA RETRÁTIL
// =========================================================================
export function toggleSearchBox(forceState) {
  const wrap = document.getElementById("searchBoxWrap");
  const input = document.getElementById("searchInput");
  if (!wrap) return;

  const shouldOpen = typeof forceState === "boolean" ? forceState : wrap.classList.contains("hidden");
  wrap.classList.toggle("hidden", !shouldOpen);

  if (shouldOpen && input) {
    setTimeout(() => input.focus(), 50);
  }
}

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
// 6. RELÓGIO REGRESSIVO DO LEILÃO (CARD DEDICADO + PÍLULA NO RODAPÉ)
// =========================================================================
let countdownInterval = null;

export function updateCountdownDisplay() {
  const cardEl = document.getElementById("countdownCard");
  const boxesEl = document.getElementById("countdownBoxes");
  const liveBadgeEl = document.getElementById("countdownLiveBadge");
  const subtitleEl = document.getElementById("countdownSubtitle");
  const daysEl = document.getElementById("cdDays");
  const hoursEl = document.getElementById("cdHours");
  const minsEl = document.getElementById("cdMins");
  const secsEl = document.getElementById("cdSecs");
  const footerTextEl = document.getElementById("footerCountdownText");
  if (!cardEl && !footerTextEl) return;

  const { revealed, countdownEnabled, auctionDateTime } = store.state;
  if (revealed || !countdownEnabled || !auctionDateTime) {
    if (cardEl) cardEl.classList.add("hidden");
    syncFooterDockState();
    return;
  }

  const target = new Date(auctionDateTime);
  if (Number.isNaN(target.getTime())) {
    if (cardEl) cardEl.classList.add("hidden");
    syncFooterDockState();
    return;
  }

  if (cardEl) cardEl.classList.remove("hidden");

  const diff = target.getTime() - Date.now();
  if (diff <= 0) {
    if (boxesEl) boxesEl.classList.add("hidden");
    if (liveBadgeEl) liveBadgeEl.classList.remove("hidden");
    if (subtitleEl) subtitleEl.textContent = "O martelo já está valendo!";
    if (footerTextEl) footerTextEl.textContent = "🔨 Ao vivo!";
    syncFooterDockState();
    return;
  }

  if (boxesEl) boxesEl.classList.remove("hidden");
  if (liveBadgeEl) liveBadgeEl.classList.add("hidden");
  if (subtitleEl) subtitleEl.textContent = "Para o primeiro martelo";

  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const pad = n => String(n).padStart(2, "0");

  if (daysEl) daysEl.textContent = pad(days);
  if (hoursEl) hoursEl.textContent = pad(hours);
  if (minsEl) minsEl.textContent = pad(mins);
  if (secsEl) secsEl.textContent = pad(secs);

  if (footerTextEl) {
    footerTextEl.textContent =
      days > 0
        ? `${days}d ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`
        : `${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`;
  }

  syncFooterDockState();
}

export function initCountdownTimer() {
  updateCountdownDisplay();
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
    updateCountdownDisplay();
    showToast("Horário do relógio atualizado!", "success", 2200);
  } catch {
    showToast("Erro ao salvar horário do relógio.", "error");
  }
}

// =========================================================================
// 7. CRACHÁ DE IDENTIDADE & MODAL RÁPIDO NA ZONA DO POLEGAR
// =========================================================================
let pendingIdentityAction = null;
let afterIdentityRenderCallback = null;

export function registerIdentityRenderCallback(cb) {
  afterIdentityRenderCallback = cb;
}

export function syncIdentityUI(participants = store.state.participants || []) {
  const pickerEl = document.getElementById("identityPicker");
  const badgeEl = document.getElementById("identityBadge");
  const sel = document.getElementById("currentUserSelect");
  const quickSel = document.getElementById("quickIdentitySelect");
  const footerUserPill = document.getElementById("footerUserPill");
  const footerUserText = document.getElementById("footerUserText");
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

  const optionsHTML =
    `<option value="">-- Escolha seu nome --</option>` +
    participants
      .map(
        p =>
          `<option value="${escapeHTML(p.id)}" ${p.id === store.currentUserId ? "selected" : ""}>${escapeHTML(p.name)}</option>`
      )
      .join("");

  sel.innerHTML = optionsHTML;
  if (quickSel) quickSel.innerHTML = optionsHTML;

  const me = getCurrentParticipant();
  const favCount = me
    ? (store.state.lots || []).filter(
        l => isLotActive(l) && (l.interested || []).some(entry => entryMatchesUser(entry, me))
      ).length
    : 0;

  if (me && !store.isChangingUser) {
    const badgeNameEl = document.getElementById("badgeUserName");
    if (badgeNameEl) badgeNameEl.textContent = me.name;

    const favCountEl = document.getElementById("badgeFavoritesCount");
    if (favCountEl) {
      favCountEl.textContent = `• ⭐ ${favCount}/3 De Olho`;
    }

    pickerEl.classList.add("hidden");
    badgeEl.classList.remove("hidden");
  } else {
    badgeEl.classList.add("hidden");
    pickerEl.classList.remove("hidden");
  }

  if (footerUserText && footerUserPill) {
    if (me) {
      footerUserText.textContent = `${me.name} • ⭐ ${favCount}/3`;
      footerUserPill.classList.remove("border-amber-400", "text-[#f5d77f]", "animate-pulse");
      footerUserPill.classList.add("border-[#e5b94c]/45", "text-amber-100");
    } else {
      footerUserText.textContent = "Escolher nome";
      footerUserPill.classList.add("border-amber-400", "text-[#f5d77f]", "animate-pulse");
      footerUserPill.classList.remove("border-[#e5b94c]/45", "text-amber-100");
    }
  }

  syncFooterDockState();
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
  const cb = typeof onAfterChange === "function" ? onAfterChange : afterIdentityRenderCallback;
  if (typeof cb === "function") {
    cb();
  }
}

export function changeCurrentUser() {
  store.isChangingUser = true;
  syncIdentityUI();
  const sel = document.getElementById("currentUserSelect");
  if (sel) sel.focus();
}

export function openQuickIdentityModal(reasonText = "") {
  const modal = document.getElementById("quickIdentityModal");
  const reasonEl = document.getElementById("quickIdentityReason");
  const quickSel = document.getElementById("quickIdentitySelect");
  if (!modal) return;

  syncIdentityUI();
  if (reasonEl) {
    reasonEl.textContent =
      reasonText || "Selecione ou troque seu nome abaixo para participar:";
  }
  if (quickSel) {
    quickSel.value = store.currentUserId || "";
  }
  modal.classList.remove("hidden");
  setTimeout(() => {
    if (quickSel) quickSel.focus();
  }, 60);
}

export function closeQuickIdentityModal() {
  const modal = document.getElementById("quickIdentityModal");
  if (modal) modal.classList.add("hidden");
  pendingIdentityAction = null;
}

export function confirmQuickIdentity(e) {
  e.preventDefault();
  const quickSel = document.getElementById("quickIdentitySelect");
  const chosenId = quickSel ? quickSel.value : "";
  if (!chosenId) {
    showToast("Selecione seu nome na lista antes de confirmar!", "warning");
    return;
  }

  const actionToRun = pendingIdentityAction;
  pendingIdentityAction = null;

  const modal = document.getElementById("quickIdentityModal");
  if (modal) modal.classList.add("hidden");

  setCurrentUser(chosenId);

  if (typeof actionToRun === "function") {
    setTimeout(() => actionToRun(), 60);
  }
}

export function requireParticipant(reasonText, onConfirmed) {
  const me = getCurrentParticipant();
  if (me) return true;

  pendingIdentityAction = typeof onConfirmed === "function" ? onConfirmed : null;
  openQuickIdentityModal(reasonText);
  return false;
}