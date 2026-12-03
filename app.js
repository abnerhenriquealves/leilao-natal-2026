import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, setDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { generateAccountabilityPDF } from "./pdf-report.js?v=20261203";
import {
  playJingle,
  playCoinSound,
  playTreasureSound,
  playTrapSound,
  playGavelSound,
  playFanfareSound,
  playPopSound,
  toggleMute,
  isAudioMuted,
  launchConfetti
} from "./sounds.js?v=20261204";

// =========================================================================
// 1. CONFIGURAÇÃO DO FIREBASE & FOTOS DA GALERIA RECORDAÇÕES
// =========================================================================
const firebaseConfig = {
  apiKey: "AIzaSyCIaciPOv2PQRsfzHA7B5nsEhW3R7i-p2U",
  authDomain: "leilao-natal-2026.firebaseapp.com",
  projectId: "leilao-natal-2026",
  storageBucket: "leilao-natal-2026.firebasestorage.app",
  messagingSenderId: "600599199729",
  appId: "1:600599199729:web:1cd50e5b40a5b3e7c30e50"
};

// Edite aqui os nomes dos arquivos das fotos da família e suas legendas:
const MEMORIES_GALLERY = [
  { src: "recordacao1.jpg", caption: "🔥 Disputa acirrada pelos lances!" },
  { src: "recordacao2.jpg", caption: "🔨 A leiloeira comandando o martelo" },
  { src: "recordacao3.jpg", caption: "🎁 A hora mais esperada: abrindo as caixas!" },
  { src: "recordacao4.jpg", caption: "😂 Risada garantida em família" },
  { src: "recordacao5.jpg", caption: "💸 Contando as notas antes do próximo lote" },
  { src: "recordacao6.jpg", caption: "🎄 Natal inesquecível juntos!" }
];

const isFirebaseConfigured = firebaseConfig.apiKey && !firebaseConfig.apiKey.includes("COLE_SUA");
let db = null;
let auctionDocRef = null;

if (isFirebaseConfigured) {
  const app = initializeApp(firebaseConfig);
  db = getFirestore(app);
  auctionDocRef = doc(db, "eventos", "leilao_natal_2026");
} else {
  document.getElementById("configWarning").classList.remove("hidden");
}

// =========================================================================
// 2. ÁUDIO DE ABERTURA, PARTÍCULAS, CARROSSEL, GALERIA & BARRA DE FILTROS
// =========================================================================
function syncMuteButtonUI() {
  const btn = document.getElementById("btnMuteToggle");
  if (!btn) return;
  const muted = isAudioMuted();
  btn.textContent = muted ? "🔇" : "🔊";
  btn.title = muted ? "Som silenciado (clique para ativar)" : "Som ativado (clique para silenciar)";
}
syncMuteButtonUI();

window.handleToggleMute = function() {
  toggleMute();
  syncMuteButtonUI();
};

window.triggerJingleManual = function() {
  playJingle(true);
  syncMuteButtonUI();
};

// Toca o jingle uma vez na primeira interação da pessoa com a página
(function initFirstTapJingle() {
  const triggerOnce = () => {
    window.removeEventListener("pointerdown", triggerOnce);
    window.removeEventListener("keydown", triggerOnce);
    if (!sessionStorage.getItem("leilao_jingle_played")) {
      sessionStorage.setItem("leilao_jingle_played", "1");
      playJingle(false);
    }
  };
  window.addEventListener("pointerdown", triggerOnce, { passive: true });
  window.addEventListener("keydown", triggerOnce, { passive: true });
})();

(function initSparkles() {
  const layer = document.getElementById("sparklesLayer");
  if (!layer) return;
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
})();

let currentSlide = 0;
let slideTimer = null;

window.handleSlideError = function(img) {
  if (!img.dataset.fallbackUsed) {
    img.dataset.fallbackUsed = "1";
    img.src = "capa1.jpeg";
  }
};

window.goToSlide = function(idx) {
  const slides = document.querySelectorAll(".hero-slide");
  const dots = document.querySelectorAll(".hero-dot");
  if (!slides.length) return;
  currentSlide = (idx + slides.length) % slides.length;
  slides.forEach((s, i) => s.classList.toggle("active", i === currentSlide));
  dots.forEach((d, i) => {
    d.className = i === currentSlide
      ? "hero-dot w-5 h-1.5 rounded-full bg-[#e5b94c] transition-all"
      : "hero-dot w-1.5 h-1.5 rounded-full bg-white/40 hover:bg-white/70 transition-all";
  });
  resetSlideTimer();
};

function resetSlideTimer() {
  if (slideTimer) clearInterval(slideTimer);
  slideTimer = setInterval(() => window.goToSlide(currentSlide + 1), 5000);
}

(function initHeroSwipe() {
  const el = document.getElementById("heroCarousel");
  if (!el) return;
  let startX = 0;
  el.addEventListener("touchstart", e => { startX = e.touches[0].clientX; }, { passive: true });
  el.addEventListener("touchend", e => {
    const diff = e.changedTouches[0].clientX - startX;
    if (Math.abs(diff) > 40) {
      window.goToSlide(diff < 0 ? currentSlide + 1 : currentSlide - 1);
    }
  }, { passive: true });
  resetSlideTimer();
})();

// Galeria Recordações + Lightbox
let loadedMemories = [];
let currentLightboxIdx = 0;

function initMemoriesGallery() {
  const container = document.getElementById("memoriesCarousel");
  if (!container) return;

  loadedMemories = [...MEMORIES_GALLERY];
  container.innerHTML = loadedMemories.map((item, idx) => `
    <div onclick="openMemoryLightbox(${idx})"
      class="memory-card shrink-0 w-56 sm:w-64 snap-start rounded-xl overflow-hidden bg-black/45 border border-[#e5b94c]/30 cursor-pointer group">
      <div class="w-full h-36 sm:h-40 overflow-hidden bg-[#1f0305]">
        <img src="${item.src}" alt="${escapeHTML(item.caption)}" onerror="handleMemoryImgError(this, '${item.src}')"
          class="w-full h-full object-cover" />
      </div>
      <div class="p-2.5">
        <p class="text-[11px] text-amber-100/90 font-medium line-clamp-2">${escapeHTML(item.caption)}</p>
      </div>
    </div>
  `).join("");
}

window.handleMemoryImgError = function(img, src) {
  const card = img.closest(".memory-card");
  if (card) card.remove();
  loadedMemories = loadedMemories.filter(m => m.src !== src);

  const container = document.getElementById("memoriesCarousel");
  if (container && container.children.length === 0) {
    container.innerHTML = `
      <div class="w-full bg-black/35 border border-dashed border-[#e5b94c]/35 rounded-xl p-4 text-center text-xs text-amber-200/75 space-y-1">
        <p class="font-semibold text-[#f5d77f]">📸 Álbum aguardando as fotos da família!</p>
        <p>Suba as fotos <code>recordacao1.jpg</code>, <code>recordacao2.jpg</code>... na pasta principal do site para elas aparecerem automaticamente aqui.</p>
      </div>
    `;
  }
};

window.scrollMemories = function(delta) {
  const el = document.getElementById("memoriesCarousel");
  if (el) el.scrollBy({ left: delta, behavior: "smooth" });
};

window.openMemoryLightbox = function(idx) {
  if (!loadedMemories.length) return;
  currentLightboxIdx = (idx + loadedMemories.length) % loadedMemories.length;
  const item = loadedMemories[currentLightboxIdx];
  document.getElementById("lightboxImg").src = item.src;
  document.getElementById("lightboxCaption").textContent = item.caption;
  document.getElementById("memoryLightbox").classList.remove("hidden");
};

window.stepLightbox = function(delta) {
  window.openMemoryLightbox(currentLightboxIdx + delta);
};

window.closeMemoryLightbox = function() {
  document.getElementById("memoryLightbox").classList.add("hidden");
};

initMemoriesGallery();

// Controles da Barra de Filtros (1 linha com setas, degradê, roda do mouse e arraste)
function updateFilterScrollUI() {
  const bar = document.getElementById("filterBar");
  const arrowL = document.getElementById("filterArrowLeft");
  const arrowR = document.getElementById("filterArrowRight");
  const fadeL = document.getElementById("filterFadeLeft");
  const fadeR = document.getElementById("filterFadeRight");
  if (!bar || !arrowL || !arrowR) return;

  const canLeft = bar.scrollLeft > 6;
  const canRight = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 6;

  arrowL.classList.toggle("hidden", !canLeft);
  fadeL.classList.toggle("hidden", !canLeft);
  arrowR.classList.toggle("hidden", !canRight);
  fadeR.classList.toggle("hidden", !canRight);
}

window.scrollFilters = function(delta) {
  const bar = document.getElementById("filterBar");
  if (!bar) return;
  bar.scrollBy({ left: delta, behavior: "smooth" });
};

(function initFilterBarControls() {
  const bar = document.getElementById("filterBar");
  if (!bar) return;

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
  window.addEventListener("mouseup", () => { isDown = false; });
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
})();

// =========================================================================
// 3. CRIPTOGRAFIA REAL NO NAVEGADOR (Web Crypto API - AES-GCM)
// =========================================================================
const SALT = new TextEncoder().encode("LeilaoNatal2026_AbnerLucelia_Prod");

async function deriveKey(password) {
  const baseKey = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: SALT, iterations: 100000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptSecret(plainText, password) {
  const key = await deriveKey(password);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plainText);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(cipher), iv.length);
  return btoa(String.fromCharCode(...combined));
}

async function decryptSecret(cipherBase64, password) {
  const key = await deriveKey(password);
  const combined = Uint8Array.from(atob(cipherBase64), c => c.charCodeAt(0));
  const iv = combined.slice(0, 12);
  const data = combined.slice(12);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return new TextDecoder().decode(decrypted);
}

// =========================================================================
// 4. ESTADO, CATEGORIAS PADRÃO E SINCRONIZAÇÃO EM TEMPO REAL
// =========================================================================
const LOCAL_FALLBACK_KEY = "leilao_natal_2026_prod_fallback";
const USER_STORAGE_KEY = "leilao_current_user_v1";

const DEFAULT_IDEA_CATEGORIES = [
  { id: "cat_menina", name: "👩 Menina", isDisguise: false, core: true },
  { id: "cat_menino", name: "👨 Menino", isDisguise: false, core: true },
  { id: "cat_unissex", name: "🤝 Unissex", isDisguise: false, core: true },
  { id: "cat_divertido", name: "😂 Divertidos", isDisguise: false, core: true },
  { id: "cat_disfarce", name: "🎭 Disfarce de Enquete", isDisguise: true, core: true }
];

const AUDIENCE_LABELS = {
  menina: "👩 Menina",
  menino: "👨 Menino",
  unissex: "🤝 Unissex",
  divertido: "😂 Divertido"
};

const defaultState = {
  fee: 50,
  passwordCanary: null,
  revealed: false,
  financialSummary: null,
  countdownEnabled: true,
  auctionDateTime: "2026-12-24T22:00",
  ideaCategories: structuredClone(DEFAULT_IDEA_CATEGORIES),
  encryptedIdeas: null,
  activePoll: null,
  participants: [],
  lots: []
};

let state = structuredClone(defaultState);
let adminPassword = null;
let activeAdminTab = "caixa";
let decryptedCache = {};
let ideasCache = [];
let pollMetaCache = {};
let editingLotId = null;
let editingIdeaId = null;
let ideaLinksDraft = [];
let pollExtraDrafts = [];
let isChangingUser = false;
let filterMode = "recent";
let searchQuery = "";
let expandedComments = {};
let latestGuessLotId = null;
let autoPollShownForId = null;

const urlParams = new URLSearchParams(window.location.search);
const urlUserParam = (urlParams.get("eu") || "").trim();
let currentUser = localStorage.getItem(USER_STORAGE_KEY) || localStorage.getItem("leilao_current_user") || "";
if (urlUserParam) {
  currentUser = urlUserParam;
  localStorage.setItem(USER_STORAGE_KEY, currentUser);
}

async function saveState() {
  if (isFirebaseConfigured && auctionDocRef) {
    try {
      await setDoc(auctionDocRef, state);
    } catch (err) {
      console.error("Erro ao salvar no Firestore:", err);
      alert("Erro de conexão ao salvar. Verifique sua internet.");
    }
  } else {
    localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(state));
    renderAll();
  }
}

function startSync() {
  if (isFirebaseConfigured && auctionDocRef) {
    onSnapshot(auctionDocRef, async (snap) => {
      if (snap.exists()) {
        state = { ...structuredClone(defaultState), ...snap.data() };
      } else {
        state = structuredClone(defaultState);
        await setDoc(auctionDocRef, state);
      }
      if (!state.ideaCategories || state.ideaCategories.length === 0) {
        state.ideaCategories = structuredClone(DEFAULT_IDEA_CATEGORIES);
      }
      if (adminPassword) {
        await refreshDecryptedCaches(adminPassword);
      }
      renderAll();
      checkAutoOpenPollModal();
    }, (err) => {
      console.error("Erro no listener do Firestore:", err);
    });
  } else {
    const saved = localStorage.getItem(LOCAL_FALLBACK_KEY);
    if (saved) {
      state = { ...structuredClone(defaultState), ...JSON.parse(saved) };
    }
    renderAll();
    checkAutoOpenPollModal();
  }
}

async function refreshDecryptedCaches(pass) {
  const tempLots = {};
  for (const lot of (state.lots || [])) {
    try {
      const jsonStr = await decryptSecret(lot.encryptedPayload, pass);
      tempLots[lot.id] = JSON.parse(jsonStr);
    } catch (e) {
      console.warn("Falha ao descriptografar lote:", lot.id);
    }
  }
  decryptedCache = tempLots;

  if (state.encryptedIdeas) {
    try {
      const ideasJson = await decryptSecret(state.encryptedIdeas, pass);
      ideasCache = JSON.parse(ideasJson);
    } catch (e) {
      ideasCache = [];
    }
  } else {
    ideasCache = [];
  }

  if (state.activePoll && state.activePoll.encryptedMeta) {
    try {
      const metaJson = await decryptSecret(state.activePoll.encryptedMeta, pass);
      pollMetaCache = JSON.parse(metaJson);
    } catch (e) {
      pollMetaCache = {};
    }
  } else {
    pollMetaCache = {};
  }
}

// =========================================================================
// 5. RELÓGIO REGRESSIVO DO LEILÃO
// =========================================================================
function updateCountdownDisplay() {
  const sec = document.getElementById("countdownSection");
  if (!sec) return;

  if (state.revealed || !state.countdownEnabled || !state.auctionDateTime) {
    sec.classList.add("hidden");
    return;
  }

  const target = new Date(state.auctionDateTime);
  if (isNaN(target.getTime())) {
    sec.classList.add("hidden");
    return;
  }

  sec.classList.remove("hidden");
  const diff = target.getTime() - Date.now();

  const dateLabel = target.toLocaleDateString("pt-BR", {
    weekday: "long", day: "2-digit", month: "long"
  }) + " às " + target.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  document.getElementById("countdownDateLabel").textContent = `📅 Previsto para ${dateLabel}`;

  if (diff <= 0) {
    document.getElementById("countdownHeader").classList.add("hidden");
    document.getElementById("countdownGrid").classList.add("hidden");
    document.getElementById("countdownLiveMsg").classList.remove("hidden");
  } else {
    document.getElementById("countdownHeader").classList.remove("hidden");
    document.getElementById("countdownGrid").classList.remove("hidden");
    document.getElementById("countdownLiveMsg").classList.add("hidden");

    const totalSec = Math.floor(diff / 1000);
    document.getElementById("cdDays").textContent = String(Math.floor(totalSec / 86400)).padStart(2, "0");
    document.getElementById("cdHours").textContent = String(Math.floor((totalSec % 86400) / 3600)).padStart(2, "0");
    document.getElementById("cdMinutes").textContent = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
    document.getElementById("cdSeconds").textContent = String(totalSec % 60).padStart(2, "0");
  }
}
setInterval(updateCountdownDisplay, 1000);

window.saveCountdownSettings = async function() {
  if (!adminPassword) return;
  state.countdownEnabled = document.getElementById("countdownEnabledInput").checked;
  state.auctionDateTime = document.getElementById("auctionDateTimeInput").value || "2026-12-24T22:00";
  updateCountdownDisplay();
  await saveState();
};

// =========================================================================
// 6. AUTENTICAÇÃO & SUB-ABAS DA LEILOEIRA
// =========================================================================
window.switchAdminTab = function(tab) {
  activeAdminTab = tab;
  ["caixa", "participantes", "ideias", "presentes"].forEach(t => {
    document.getElementById("admView-" + t).classList.toggle("hidden", t !== tab);
    const btn = document.getElementById("admTab-" + t);
    btn.className = (t === tab)
      ? "py-2 px-2 rounded-lg text-xs font-bold gold-btn transition"
      : "py-2 px-2 rounded-lg text-xs font-semibold text-amber-100/80 hover:bg-white/5 transition";
  });
};

window.openAdminModal = function() {
  if (adminPassword) {
    document.getElementById("adminPanel").scrollIntoView({ behavior: "smooth" });
    return;
  }
  const errEl = document.getElementById("passError");
  const passInput = document.getElementById("adminPassInput");
  const confirmInput = document.getElementById("adminPassConfirm");
  errEl.classList.add("hidden");
  passInput.value = "";
  confirmInput.value = "";

  const isFirstSetup = !state.passwordCanary;
  if (isFirstSetup) {
    document.getElementById("modalTitle").textContent = "Criar Senha da Leiloeira";
    document.getElementById("modalDesc").textContent = "Primeiro acesso! Escolha uma senha secreta só sua para proteger os presentes.";
    confirmInput.classList.remove("hidden");
    confirmInput.required = true;
    document.getElementById("modalSubmitBtn").textContent = "Salvar Senha";
  } else {
    document.getElementById("modalTitle").textContent = "Acesso Exclusivo da Leiloeira";
    document.getElementById("modalDesc").textContent = "Digite sua senha para descriptografar os presentes e gerenciar o caixa.";
    confirmInput.classList.add("hidden");
    confirmInput.required = false;
    document.getElementById("modalSubmitBtn").textContent = "Entrar";
  }

  document.getElementById("adminModal").classList.remove("hidden");
  setTimeout(() => passInput.focus(), 100);
};

window.closeAdminModal = function() {
  document.getElementById("adminModal").classList.add("hidden");
};

window.handleAdminAuth = async function(e) {
  e.preventDefault();
  const pass = document.getElementById("adminPassInput").value;
  const confirmPass = document.getElementById("adminPassConfirm").value;
  const errEl = document.getElementById("passError");

  try {
    if (!state.passwordCanary) {
      if (pass.length < 4) {
        errEl.textContent = "Escolha uma senha com pelo menos 4 caracteres.";
        errEl.classList.remove("hidden");
        return;
      }
      if (pass !== confirmPass) {
        errEl.textContent = "As duas senhas não conferem.";
        errEl.classList.remove("hidden");
        return;
      }
      state.passwordCanary = await encryptSecret("LEILOEIRA_OK_2026", pass);
      adminPassword = pass;
      decryptedCache = {};
      ideasCache = [];
      await saveState();
    } else {
      const check = await decryptSecret(state.passwordCanary, pass);
      if (check !== "LEILOEIRA_OK_2026") throw new Error("Senha inválida");
      await refreshDecryptedCaches(pass);
      adminPassword = pass;
    }

    closeAdminModal();
    document.getElementById("adminPanel").classList.remove("hidden");
    document.getElementById("btnAdminToggle").textContent = "👑 Modo Leiloeira Ativo";
    switchAdminTab(activeAdminTab);
    renderAll();
  } catch (err) {
    errEl.textContent = "Senha incorreta. Tente novamente.";
    errEl.classList.remove("hidden");
  }
};

window.lockAdmin = function() {
  adminPassword = null;
  decryptedCache = {};
  ideasCache = [];
  pollMetaCache = {};
  cancelEditLot();
  cancelEditIdea();
  document.getElementById("adminPanel").classList.add("hidden");
  document.getElementById("btnAdminToggle").textContent = "🔒 Área da Leiloeira";
};

// =========================================================================
// 7. CAIXA, PARTICIPANTES, EQUILÍBRIO E PDF
// =========================================================================
window.updateFee = async function(val) {
  state.fee = Math.max(0, parseFloat(val) || 0);
  await saveState();
};

window.addParticipant = async function(e) {
  e.preventDefault();
  const input = document.getElementById("newPartName");
  const genderSel = document.getElementById("newPartGender");
  const name = input.value.trim();
  if (!name) return;
  state.participants.push({
    id: "p_" + Date.now(),
    name,
    paid: false,
    gender: genderSel.value || ""
  });
  input.value = "";
  await saveState();
};

window.togglePaid = async function(id) {
  const p = state.participants.find(x => x.id === id);
  if (p) {
    p.paid = !p.paid;
    await saveState();
  }
};

window.cycleParticipantGender = async function(id) {
  const p = state.participants.find(x => x.id === id);
  if (!p) return;
  if (!p.gender) p.gender = "F";
  else if (p.gender === "F") p.gender = "M";
  else p.gender = "F";
  await saveState();
};

window.removeParticipant = async function(id) {
  if (!confirm("Remover este participante?")) return;
  state.participants = state.participants.filter(x => x.id !== id);
  await saveState();
};

function renderBalanceThermometer() {
  const participants = state.participants || [];
  const lots = state.lots || [];

  const women = participants.filter(p => p.gender === "F").length;
  const men = participants.filter(p => p.gender === "M").length;
  const unsetP = participants.filter(p => !p.gender).length;
  const totalP = participants.length || 1;

  document.getElementById("pubGenderSummary").textContent =
    `Público: ${women} Mulher(es) (${Math.round((women / totalP) * 100)}%) • ${men} Homem(ns) (${Math.round((men / totalP) * 100)}%)${unsetP > 0 ? ` • ${unsetP} sem definir` : ""}`;

  document.getElementById("barWomen").style.width = `${(women / totalP) * 100}%`;
  document.getElementById("barMen").style.width = `${(men / totalP) * 100}%`;
  document.getElementById("barUnsetGender").style.width = `${(unsetP / totalP) * 100}%`;

  let cMenina = 0, cMenino = 0, cUnissex = 0, cDivertido = 0, cUnset = 0;
  lots.forEach(l => {
    const dec = decryptedCache[l.id] || {};
    const cat = dec.audienceCat || "";
    if (cat === "menina") cMenina++;
    else if (cat === "menino") cMenino++;
    else if (cat === "unissex") cUnissex++;
    else if (cat === "divertido") cDivertido++;
    else cUnset++;
  });

  const totalL = lots.length || 1;
  document.getElementById("giftDistSummary").textContent =
    `Presentes: ${cMenina} Menina • ${cMenino} Menino • ${cUnissex} Unissex • ${cDivertido} Divertido${cUnset > 0 ? ` • ${cUnset} sem cat.` : ""}`;

  document.getElementById("barGiftMenina").style.width = `${(cMenina / totalL) * 100}%`;
  document.getElementById("barGiftMenino").style.width = `${(cMenino / totalL) * 100}%`;
  document.getElementById("barGiftUnissex").style.width = `${(cUnissex / totalL) * 100}%`;
  document.getElementById("barGiftDivertido").style.width = `${(cDivertido / totalL) * 100}%`;
  document.getElementById("barGiftUnset").style.width = `${(cUnset / totalL) * 100}%`;

  const badge = document.getElementById("balanceBadge");
  const advice = document.getElementById("balanceAdviceBox");

  if (participants.length === 0 || lots.length === 0) {
    badge.textContent = "Aguardando dados";
    advice.textContent = "Cadastre o perfil dos participantes e os presentes para receber recomendações de equilíbrio.";
    return;
  }

  if (women > men && cMenino > cMenina) {
    badge.textContent = "⚠️ Atenção ao Público";
    badge.className = "text-[10px] px-2 py-0.5 rounded-full bg-amber-500/25 text-amber-200 font-bold";
    advice.innerHTML = `⚖️ <strong>Dica de equilíbrio:</strong> Há mais mulheres (<strong>${women}</strong>) que homens (<strong>${men}</strong>), mas você comprou mais presentes masculinos (${cMenino}) que femininos (${cMenina}). Priorize itens <strong>👩 Menina</strong> ou <strong>🤝 Unissex</strong> nas próximas compras!`;
  } else if (men > women && cMenina > cMenino) {
    badge.textContent = "⚠️ Atenção ao Público";
    badge.className = "text-[10px] px-2 py-0.5 rounded-full bg-amber-500/25 text-amber-200 font-bold";
    advice.innerHTML = `⚖️ <strong>Dica de equilíbrio:</strong> Há mais homens (<strong>${men}</strong>) que mulheres (<strong>${women}</strong>), mas há mais presentes femininos (${cMenina}) que masculinos (${cMenino}). Que tal incluir mais opções <strong>👨 Menino</strong> ou <strong>🤝 Unissex</strong>?`;
  } else if (cUnset > 0 || unsetP > 0) {
    badge.textContent = "⏳ Classificação parcial";
    badge.className = "text-[10px] px-2 py-0.5 rounded-full bg-white/15 text-amber-100 font-semibold";
    advice.innerHTML = `Finalize a classificação dos registros pendentes para ter o diagnóstico completo. Até agora, a cesta está bem encaminhada!`;
  } else {
    badge.textContent = "✅ Bem Equilibrado";
    badge.className = "text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 font-bold";
    advice.innerHTML = `🎯 <strong>Ótimo equilíbrio!</strong> A proporção entre presentes específicos (${cMenina} Menina / ${cMenino} Menino) e coringas (${cUnissex} Unissex / ${cDivertido} Divertido) está bem alinhada com o grupo.`;
  }
}

window.exportAccountabilityPDF = function() {
  if (!adminPassword) return;
  generateAccountabilityPDF({ state, decryptedCache, fmtBRL });
};

// =========================================================================
// 8. CADERNO SECRETO DE IDEIAS, CATEGORIAS & MÚLTIPLOS LINKS DE COMPRA
// =========================================================================
function normalizePurchaseUrl(raw) {
  let trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^(www\.|[a-z0-9-]+\.[a-z]{2,})/i.test(trimmed)) {
      trimmed = "https://" + trimmed;
    } else {
      return null;
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function getStoreDisplayInfo(url, customLabel = "") {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    host = "";
  }

  let icon = "🔗";
  let autoName = host || "Site de Compra";

  if (host.includes("mercadolivre") || host.includes("mercadolibre")) {
    icon = "🛒"; autoName = "Mercado Livre";
  } else if (host.includes("shopee")) {
    icon = "🛍️"; autoName = "Shopee";
  } else if (host.includes("amazon")) {
    icon = "📦"; autoName = "Amazon";
  } else if (host.includes("magazineluiza") || host.includes("magalu")) {
    icon = "💙"; autoName = "Magalu";
  } else if (host.includes("aliexpress")) {
    icon = "🌏"; autoName = "AliExpress";
  } else if (host.includes("shein")) {
    icon = "👗"; autoName = "Shein";
  } else if (host.includes("kabum")) {
    icon = "⚡"; autoName = "KaBuM!";
  } else if (host.includes("americanas")) {
    icon = "❤️"; autoName = "Americanas";
  } else if (host.includes("casasbahia")) {
    icon = "🏠"; autoName = "Casas Bahia";
  } else if (host.includes("boticario")) {
    icon = "✨"; autoName = "O Boticário";
  } else if (host.includes("natura")) {
    icon = "🌿"; autoName = "Natura";
  }

  const label = String(customLabel || "").trim() || autoName;
  return { icon, label, host };
}

function extractLegacyLinksFromNotes(notes) {
  const text = String(notes || "");
  const urlRegex = /https?:\/\/[^\s<>"']+/gi;
  const matches = text.match(urlRegex) || [];
  const extractedLinks = [];
  const seen = new Set();

  matches.forEach(raw => {
    const cleanHref = normalizePurchaseUrl(raw.replace(/[.,;!?)]+$/, ""));
    if (cleanHref && !seen.has(cleanHref)) {
      seen.add(cleanHref);
      extractedLinks.push({ url: cleanHref, label: "" });
    }
  });

  const cleanNotes = text
    .replace(urlRegex, "")
    .replace(/^[\s\-–—:|,]+|[\s\-–—:|,]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  return { cleanNotes, extractedLinks };
}

function getResolvedIdeaLinks(idea) {
  const savedLinks = Array.isArray(idea.links) ? idea.links : [];
  const { cleanNotes, extractedLinks } = extractLegacyLinksFromNotes(idea.notes);

  const merged = [];
  const seen = new Set();

  [...savedLinks, ...extractedLinks].forEach(item => {
    const href = normalizePurchaseUrl(item && item.url);
    if (!href || seen.has(href)) return;
    seen.add(href);
    const info = getStoreDisplayInfo(href, item.label || "");
    merged.push({ url: href, label: item.label || "", ...info });
  });

  // Se houver 2+ links da mesma loja sem rótulo diferente, numera (#1, #2) para diferenciar
  const labelCounts = {};
  merged.forEach(m => { labelCounts[m.label] = (labelCounts[m.label] || 0) + 1; });
  const labelSeen = {};
  merged.forEach(m => {
    if (labelCounts[m.label] > 1) {
      labelSeen[m.label] = (labelSeen[m.label] || 0) + 1;
      m.displayLabel = `${m.label} #${labelSeen[m.label]}`;
    } else {
      m.displayLabel = m.label;
    }
  });

  return { links: merged, cleanNotes };
}

function renderIdeaLinksDraftList() {
  const container = document.getElementById("ideaLinksDraftList");
  if (!container) return;

  if (ideaLinksDraft.length === 0) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = ideaLinksDraft.map((item, idx) => {
    const info = getStoreDisplayInfo(item.url, item.label);
    return `
      <div class="flex items-center justify-between gap-2 bg-black/50 border border-[#e5b94c]/30 rounded-lg px-2.5 py-1.5 text-xs">
        <div class="min-w-0 flex-1">
          <p class="font-semibold text-[#f5d77f] truncate">${info.icon} ${escapeHTML(info.label)}</p>
          <p class="text-[10px] text-amber-200/65 truncate">${escapeHTML(item.url)}</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer" title="Testar link em nova aba"
            class="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-amber-100 text-[11px] font-semibold">
            ↗
          </a>
          <button type="button" onclick="removeIdeaLinkDraft(${idx})" title="Remover link"
            class="px-2 py-1 rounded bg-rose-950/80 hover:bg-rose-900 text-rose-300 text-[11px] font-bold">
            ✕
          </button>
        </div>
      </div>
    `;
  }).join("");
}

window.addIdeaLinkDraft = function() {
  const urlInput = document.getElementById("ideaLinkUrlInput");
  const labelInput = document.getElementById("ideaLinkLabelInput");
  const normalized = normalizePurchaseUrl(urlInput.value);

  if (!normalized) {
    alert("Cole um link válido começando com http:// ou https://");
    urlInput.focus();
    return;
  }

  if (ideaLinksDraft.some(x => x.url === normalized)) {
    alert("Este link já foi adicionado nesta ideia!");
    urlInput.value = "";
    return;
  }

  ideaLinksDraft.push({
    url: normalized,
    label: labelInput.value.trim()
  });

  urlInput.value = "";
  labelInput.value = "";
  renderIdeaLinksDraftList();
};

window.removeIdeaLinkDraft = function(idx) {
  ideaLinksDraft.splice(idx, 1);
  renderIdeaLinksDraftList();
};

async function persistEncryptedIdeas() {
  if (!adminPassword) return;
  state.encryptedIdeas = await encryptSecret(JSON.stringify(ideasCache), adminPassword);
  await saveState();
}

window.addIdeaCategory = async function(e) {
  e.preventDefault();
  const nameInput = document.getElementById("newCategoryName");
  const isDisguiseCb = document.getElementById("newCategoryIsDisguise");
  const name = nameInput.value.trim();
  if (!name) return;

  state.ideaCategories.push({
    id: "cat_" + Date.now(),
    name,
    isDisguise: isDisguiseCb.checked,
    core: false
  });
  nameInput.value = "";
  isDisguiseCb.checked = false;
  await saveState();
};

window.removeIdeaCategory = async function(catId) {
  const cat = (state.ideaCategories || []).find(c => c.id === catId);
  if (!cat || cat.core) return;
  if (!confirm(`Remover a categoria "${cat.name}"?`)) return;
  state.ideaCategories = state.ideaCategories.filter(c => c.id !== catId);
  await saveState();
};

window.saveIdea = async function(e) {
  e.preventDefault();
  if (!adminPassword) return;

  // Se houver um link ainda digitado no campo que não foi clicado em "+ Link", inclui automaticamente
  const pendingUrlEl = document.getElementById("ideaLinkUrlInput");
  const pendingLabelEl = document.getElementById("ideaLinkLabelInput");
  if (pendingUrlEl && pendingUrlEl.value.trim()) {
    const autoUrl = normalizePurchaseUrl(pendingUrlEl.value);
    if (!autoUrl) {
      alert("O link digitado no campo de URL não é válido. Corrija ou limpe o campo antes de salvar.");
      pendingUrlEl.focus();
      return;
    }
    if (!ideaLinksDraft.some(x => x.url === autoUrl)) {
      ideaLinksDraft.push({ url: autoUrl, label: pendingLabelEl ? pendingLabelEl.value.trim() : "" });
    }
    pendingUrlEl.value = "";
    if (pendingLabelEl) pendingLabelEl.value = "";
  }

  const title = document.getElementById("ideaTitleInput").value.trim();
  const categoryId = document.getElementById("ideaCategorySelect").value;
  const estPrice = parseFloat(document.getElementById("ideaPriceInput").value) || 0;
  const notes = document.getElementById("ideaNotesInput").value.trim();
  const links = ideaLinksDraft.map(x => ({ url: x.url, label: x.label || "" }));

  if (!title) return;

  if (editingIdeaId) {
    const idx = ideasCache.findIndex(x => x.id === editingIdeaId);
    if (idx >= 0) {
      ideasCache[idx] = { ...ideasCache[idx], title, categoryId, estPrice, notes, links };
    }
    cancelEditIdea();
  } else {
    ideasCache.unshift({
      id: "idea_" + Date.now(),
      title,
      categoryId,
      estPrice,
      notes,
      links,
      purchased: false,
      createdAt: Date.now()
    });
    e.target.reset();
    ideaLinksDraft = [];
    renderIdeaLinksDraftList();
  }

  await persistEncryptedIdeas();
};

window.editIdea = function(id) {
  const idea = ideasCache.find(x => x.id === id);
  if (!idea) return;
  editingIdeaId = id;

  // Migra automaticamente links antigos que estavam na anotação para a lista gerenciável
  const { links, cleanNotes } = getResolvedIdeaLinks(idea);
  ideaLinksDraft = links.map(l => ({ url: l.url, label: l.label || "" }));

  document.getElementById("ideaTitleInput").value = idea.title || "";
  document.getElementById("ideaCategorySelect").value = idea.categoryId || "cat_unissex";
  document.getElementById("ideaPriceInput").value = idea.estPrice || "";
  document.getElementById("ideaNotesInput").value = cleanNotes;
  document.getElementById("ideaLinkLabelInput").value = "";
  document.getElementById("ideaLinkUrlInput").value = "";
  renderIdeaLinksDraftList();

  document.getElementById("ideaFormTitle").textContent = `✏️ Editando Ideia: ${idea.title}`;
  document.getElementById("ideaSubmitBtn").textContent = "💾 Atualizar Ideia";
  document.getElementById("btnCancelEditIdea").classList.remove("hidden");
  document.getElementById("ideaTitleInput").focus();
};

window.cancelEditIdea = function() {
  editingIdeaId = null;
  ideaLinksDraft = [];
  const form = document.getElementById("ideaForm");
  if (form) form.reset();
  renderIdeaLinksDraftList();
  document.getElementById("ideaFormTitle").textContent = "💡 Anotar Ideia de Presente (Secreto)";
  document.getElementById("ideaSubmitBtn").textContent = "🔐 Salvar Ideia no Caderno";
  document.getElementById("btnCancelEditIdea").classList.add("hidden");
};

window.deleteIdea = async function(id) {
  if (!confirm("Excluir esta ideia do caderno?")) return;
  if (editingIdeaId === id) cancelEditIdea();
  ideasCache = ideasCache.filter(x => x.id !== id);
  await persistEncryptedIdeas();
};

window.convertIdeaToPurchase = async function(id) {
  const idea = ideasCache.find(x => x.id === id);
  if (!idea) return;

  idea.purchased = true;
  await persistEncryptedIdeas();

  switchAdminTab("presentes");
  cancelEditLot();

  const nextNum = String((state.lots || []).length + 1).padStart(2, "0");
  document.getElementById("lotCode").value = `Presente #${nextNum}`;
  document.getElementById("lotRealName").value = idea.title;
  if (idea.estPrice > 0) {
    document.getElementById("lotRealPrice").value = idea.estPrice;
    window.autoSelectTier(idea.estPrice);
  }

  const mapCat = {
    cat_menina: "menina",
    cat_menino: "menino",
    cat_unissex: "unissex",
    cat_divertido: "divertido"
  };
  document.getElementById("lotAudienceCat").value = mapCat[idea.categoryId] || "unissex";
  document.getElementById("lotRealPrice").focus();
};

window.renderAdminIdeas = function() {
  const cats = state.ideaCategories || DEFAULT_IDEA_CATEGORIES;
  const catMap = Object.fromEntries(cats.map(c => [c.id, c]));

  document.getElementById("ideaCategoriesTags").innerHTML = cats.map(c => `
    <span class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border ${c.isDisguise ? 'bg-purple-950/60 border-purple-400/40 text-purple-200' : 'bg-black/40 border-white/15 text-amber-100'}">
      ${escapeHTML(c.name)}
      ${!c.core ? `<button type="button" onclick="removeIdeaCategory('${c.id}')" class="text-rose-400 hover:text-rose-200 font-bold">✕</button>` : ""}
    </span>
  `).join("");

  const prevCatVal = document.getElementById("ideaCategorySelect").value;
  document.getElementById("ideaCategorySelect").innerHTML = cats.map(c =>
    `<option value="${c.id}">${escapeHTML(c.name)}</option>`
  ).join("");
  if (prevCatVal && catMap[prevCatVal]) {
    document.getElementById("ideaCategorySelect").value = prevCatVal;
  }

  const filterSel = document.getElementById("filterIdeasCat");
  const prevFilter = filterSel.value || "all";
  filterSel.innerHTML = `<option value="all">Todas as categorias (${ideasCache.length})</option>` +
    cats.map(c => `<option value="${c.id}">${escapeHTML(c.name)}</option>`).join("");
  filterSel.value = prevFilter;

  const checklistEl = document.getElementById("pollIdeaChecklist");
  if (ideasCache.length === 0) {
    checklistEl.innerHTML = `<p class="text-amber-200/50">Cadastre ideias abaixo primeiro para marcá-las aqui.</p>`;
  } else {
    checklistEl.innerHTML = ideasCache.map(idea => {
      const cat = catMap[idea.categoryId] || { name: "Geral", isDisguise: false };
      return `
        <label class="flex items-center justify-between gap-2 px-2 py-1.5 rounded hover:bg-white/5 cursor-pointer">
          <span class="flex items-center gap-2 min-w-0">
            <input type="checkbox" value="${idea.id}" class="poll-idea-cb accent-[#e5b94c] shrink-0">
            <span class="truncate text-white font-medium">${escapeHTML(idea.title)}</span>
          </span>
          <span class="shrink-0 text-[10px] px-2 py-0.5 rounded-full ${cat.isDisguise ? 'bg-purple-500/20 text-purple-200' : 'bg-white/10 text-amber-200'}">
            ${escapeHTML(cat.name)}
          </span>
        </label>
      `;
    }).join("");
  }

  const filtered = prevFilter === "all"
    ? ideasCache
    : ideasCache.filter(i => i.categoryId === prevFilter);

  const listEl = document.getElementById("admIdeasList");
  if (filtered.length === 0) {
    listEl.innerHTML = `<p class="text-xs text-amber-200/50">Nenhuma ideia anotada nesta categoria.</p>`;
    return;
  }

  listEl.innerHTML = filtered.map(idea => {
    const cat = catMap[idea.categoryId] || { name: "Sem categoria", isDisguise: false };
    const { links, cleanNotes } = getResolvedIdeaLinks(idea);

    const linksHTML = links.length > 0 ? `
      <div class="flex flex-wrap gap-1.5 pt-1.5">
        ${links.map(lnk => `
          <a href="${escapeHTML(lnk.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHTML(lnk.url)}"
            class="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-lg bg-[#e5b94c]/15 hover:bg-[#e5b94c]/25 border border-[#e5b94c]/45 text-[#f5d77f] text-[11px] font-semibold transition">
            <span class="shrink-0">${lnk.icon}</span>
            <span class="truncate">${escapeHTML(lnk.displayLabel)}</span>
            <span class="shrink-0 text-[10px] opacity-80">↗</span>
          </a>
        `).join("")}
      </div>
    ` : "";

    return `
      <div class="bg-black/40 p-3 rounded-xl border ${idea.purchased ? 'border-emerald-500/40 opacity-85' : 'border-white/10'} space-y-1.5 text-xs overflow-hidden">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-bold text-white text-sm break-words">${escapeHTML(idea.title)}</span>
              <span class="text-[10px] px-2 py-0.5 rounded-full ${cat.isDisguise ? 'bg-purple-500/20 text-purple-200' : 'bg-[#e5b94c]/20 text-[#f5d77f]'}">
                ${escapeHTML(cat.name)}
              </span>
              ${idea.purchased ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">✅ Já Comprado</span>` : ""}
            </div>
            ${idea.estPrice > 0 ? `<p class="text-emerald-300/90 font-semibold mt-0.5">Estimativa: ${fmtBRL(idea.estPrice)}</p>` : ""}
            ${cleanNotes ? `<p class="text-amber-100/75 italic mt-1 break-words">📝 ${escapeHTML(cleanNotes)}</p>` : ""}
            ${linksHTML}
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" onclick="editIdea('${idea.id}')" title="Editar ideia e links" class="px-2 py-1 rounded bg-white/10 text-amber-200 hover:bg-white/20">✏️</button>
            <button type="button" onclick="deleteIdea('${idea.id}')" title="Excluir ideia" class="px-2 py-1 rounded bg-rose-950/70 text-rose-300 hover:bg-rose-900">✕</button>
          </div>
        </div>
        ${!cat.isDisguise && !idea.purchased ? `
          <div class="pt-1">
            <button type="button" onclick="convertIdeaToPurchase('${idea.id}')" class="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-600/25 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/40 font-semibold">
              🛍️ Virou Compra Real →
            </button>
          </div>
        ` : ""}
      </div>
    `;
  }).join("");
};

// =========================================================================
// 9. ENQUETE CAMUFLADA (ADMIN + MODAL FLUTUANTE PÚBLICO)
// =========================================================================
window.addPollExtraDraft = function() {
  const input = document.getElementById("pollExtraOptionInput");
  const isDisguise = document.getElementById("pollExtraIsDisguise").checked;
  const label = input.value.trim();
  if (!label) return;
  pollExtraDrafts.push({
    id: "opt_ext_" + Date.now() + "_" + Math.floor(Math.random() * 999),
    label,
    isDisguise,
    categoryName: isDisguise ? "🎭 Disfarce Rápido" : "⭐ Opção Direta"
  });
  input.value = "";
  renderPollExtraDrafts();
};

window.removePollExtraDraft = function(idx) {
  pollExtraDrafts.splice(idx, 1);
  renderPollExtraDrafts();
};

function renderPollExtraDrafts() {
  const el = document.getElementById("pollExtraDraftList");
  if (!el) return;
  el.innerHTML = pollExtraDrafts.map((item, idx) => `
    <span class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-black/50 border border-[#e5b94c]/30 text-amber-100 max-w-full">
      <span class="truncate">${escapeHTML(item.label)}</span>
      <span class="text-[10px] text-amber-300/70 shrink-0">(${item.isDisguise ? "Disfarce" : "Real"})</span>
      <button type="button" onclick="removePollExtraDraft(${idx})" class="text-rose-400 font-bold shrink-0">✕</button>
    </span>
  `).join("");
}

window.launchPoll = async function() {
  if (!adminPassword) return;
  if (state.activePoll && !confirm("Já existe uma enquete ativa. Deseja substituir pela nova?")) return;

  const question = document.getElementById("pollQuestionInput").value.trim() || "🎯 Qual destes você escolheria?";
  const cats = state.ideaCategories || DEFAULT_IDEA_CATEGORIES;
  const catMap = Object.fromEntries(cats.map(c => [c.id, c]));

  const selectedIdeaIds = Array.from(document.querySelectorAll(".poll-idea-cb:checked")).map(cb => cb.value);
  const publicOptions = [];
  const metaMap = {};

  selectedIdeaIds.forEach((ideaId, idx) => {
    const idea = ideasCache.find(i => i.id === ideaId);
    if (!idea) return;
    const cat = catMap[idea.categoryId] || { name: "Geral", isDisguise: false };
    const optId = "opt_" + Date.now() + "_" + idx;
    publicOptions.push({ id: optId, label: idea.title });
    metaMap[optId] = {
      isDisguise: !!cat.isDisguise,
      categoryName: cat.name,
      ideaId: idea.id
    };
  });

  pollExtraDrafts.forEach(ext => {
    publicOptions.push({ id: ext.id, label: ext.label });
    metaMap[ext.id] = {
      isDisguise: ext.isDisguise,
      categoryName: ext.categoryName,
      ideaId: null
    };
  });

  if (publicOptions.length < 2) {
    alert("Selecione ou adicione pelo menos 2 opções para lançar a enquete.");
    return;
  }

  for (let i = publicOptions.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [publicOptions[i], publicOptions[j]] = [publicOptions[j], publicOptions[i]];
  }

  const encryptedMeta = await encryptSecret(JSON.stringify(metaMap), adminPassword);
  pollMetaCache = metaMap;
  pollExtraDrafts = [];
  renderPollExtraDrafts();

  state.activePoll = {
    id: "poll_" + Date.now(),
    question,
    createdAt: Date.now(),
    options: publicOptions,
    votes: {},
    encryptedMeta
  };

  await saveState();
  alert("🚀 Enquete lançada! Ela já está aparecendo como janela flutuante para quem abrir o site.");
};

window.closeActivePoll = async function() {
  if (!adminPassword) return;
  if (!confirm("Encerrar e remover a enquete atual da tela dos participantes?")) return;
  state.activePoll = null;
  pollMetaCache = {};
  await saveState();
};

function renderAdminPollSection() {
  const badge = document.getElementById("pollStatusBadge");
  const activeBox = document.getElementById("activePollAdminBox");
  const poll = state.activePoll;

  if (!poll) {
    badge.textContent = "Nenhuma ativa";
    badge.className = "text-[10px] px-2.5 py-1 rounded-full bg-white/10 text-amber-200 font-semibold shrink-0";
    activeBox.classList.add("hidden");
    return;
  }

  badge.textContent = "🟢 Ativa no site";
  badge.className = "text-[10px] px-2.5 py-1 rounded-full bg-emerald-500/25 text-emerald-300 font-bold shrink-0";
  activeBox.classList.remove("hidden");

  document.getElementById("admPollQuestion").textContent = poll.question;

  const votesObj = poll.votes || {};
  const voters = Object.keys(votesObj);
  const totalParticipants = (state.participants || []).length;
  document.getElementById("admPollParticipation").textContent =
    `${voters.length} de ${totalParticipants} participante(s) já responderam`;

  const partGenderMap = Object.fromEntries((state.participants || []).map(p => [p.name, p.gender || ""]));

  const scored = (poll.options || []).map(opt => {
    let total = 0, wVotes = 0, mVotes = 0;
    const voterNames = [];
    voters.forEach(vName => {
      const chosen = votesObj[vName] || [];
      if (chosen.includes(opt.id)) {
        total++;
        voterNames.push(vName);
        const g = partGenderMap[vName];
        if (g === "F") wVotes++;
        else if (g === "M") mVotes++;
      }
    });
    const meta = pollMetaCache[opt.id] || { isDisguise: false, categoryName: "" };
    const approvalPct = voters.length > 0 ? Math.round((total / voters.length) * 100) : 0;
    return { ...opt, total, wVotes, mVotes, voterNames, approvalPct, meta };
  }).sort((a, b) => b.total - a.total);

  document.getElementById("admPollResultsList").innerHTML = scored.map((item, rank) => {
    const isTopReal = rank === 0 && !item.meta.isDisguise && item.total > 0;
    return `
      <div class="bg-black/45 p-2.5 rounded-lg border ${item.meta.isDisguise ? 'border-purple-500/30 opacity-75' : (isTopReal ? 'border-[#e5b94c]' : 'border-white/10')} text-xs space-y-1">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5 flex-wrap min-w-0">
            <span class="font-bold text-white break-words">${escapeHTML(item.label)}</span>
            <span class="text-[10px] px-1.5 py-0.5 rounded ${item.meta.isDisguise ? 'bg-purple-500/25 text-purple-200' : 'bg-emerald-500/20 text-emerald-300'}">
              ${item.meta.isDisguise ? '🎭 Disfarce (Ignorar)' : `⭐ ${escapeHTML(item.meta.categoryName || 'Candidato')}`}
            </span>
          </div>
          <span class="shrink-0 font-bold text-[#f5d77f]">${item.total} voto(s) (${item.approvalPct}%)</span>
        </div>
        <div class="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div style="width: ${item.approvalPct}%" class="h-full ${item.meta.isDisguise ? 'bg-purple-400' : 'bg-[#e5b94c]'}"></div>
        </div>
        <p class="text-[11px] text-amber-200/75 break-words">
          👩 ${item.wVotes} Mulher(es) • 👨 ${item.mVotes} Homem(ns)
          ${item.voterNames.length > 0 ? ` — <em>${item.voterNames.map(escapeHTML).join(", ")}</em>` : ""}
        </p>
      </div>
    `;
  }).join("");
}

function updatePublicPollUI() {
  const pill = document.getElementById("floatingPollPill");
  const poll = state.activePoll;

  if (!poll || state.revealed) {
    pill.classList.add("hidden");
    document.getElementById("pollModal").classList.add("hidden");
    return;
  }

  pill.classList.remove("hidden");
  const votesObj = poll.votes || {};
  const hasVoted = currentUser && Array.isArray(votesObj[currentUser]);
  document.getElementById("floatingPollPillText").textContent = hasVoted
    ? "Enquete • Voto registrado ✓"
    : "Enquete Ativa • Vote agora!";
}

function checkAutoOpenPollModal() {
  const poll = state.activePoll;
  if (!poll || state.revealed || adminPassword) return;
  if (autoPollShownForId === poll.id) return;

  const votesObj = poll.votes || {};
  const hasVoted = currentUser && Array.isArray(votesObj[currentUser]);
  if (!hasVoted) {
    autoPollShownForId = poll.id;
    window.openPollModal(false);
  }
}

window.openPollModal = function(force) {
  const poll = state.activePoll;
  if (!poll) return;

  document.getElementById("pollModalQuestion").textContent = poll.question;

  const quickPick = document.getElementById("pollUserQuickPick");
  const quickSel = document.getElementById("pollModalUserSelect");
  const participants = state.participants || [];

  if (!currentUser) {
    quickPick.classList.remove("hidden");
    quickSel.innerHTML = `<option value="">-- Escolha seu nome --</option>` +
      participants.map(p => `<option value="${escapeHTML(p.name)}">${escapeHTML(p.name)}</option>`).join("");
  } else {
    quickPick.classList.add("hidden");
  }

  const previousChoices = (currentUser && (poll.votes || {})[currentUser]) || [];
  document.getElementById("pollModalOptions").innerHTML = (poll.options || []).map(opt => {
    const checked = previousChoices.includes(opt.id) ? "checked" : "";
    return `
      <label class="flex items-center gap-3 bg-black/40 hover:bg-black/60 border border-[#e5b94c]/30 rounded-xl p-3 cursor-pointer transition">
        <input type="checkbox" value="${opt.id}" ${checked} class="poll-vote-cb w-4 h-4 accent-[#e5b94c] shrink-0">
        <span class="text-xs sm:text-sm text-white font-medium">${escapeHTML(opt.label)}</span>
      </label>
    `;
  }).join("");

  document.getElementById("pollModal").classList.remove("hidden");
};

window.closePollModal = function() {
  document.getElementById("pollModal").classList.add("hidden");
};

window.submitPollVote = async function(e) {
  e.preventDefault();
  if (!currentUser) {
    alert("Escolha seu nome na caixinha acima primeiro para registrar seu voto!");
    return;
  }
  const poll = state.activePoll;
  if (!poll) return;

  const selected = Array.from(document.querySelectorAll(".poll-vote-cb:checked")).map(cb => cb.value);
  if (selected.length === 0) {
    alert("Marque pelo menos uma opção antes de enviar!");
    return;
  }

  if (!poll.votes) poll.votes = {};
  poll.votes[currentUser] = selected;
  closePollModal();
  playFanfareSound();
  launchConfetti();
  await saveState();
};

// =========================================================================
// 10. PRESENTES COMPRADOS (CADASTRO, EDIÇÃO E RETROCOMPATIBILIDADE)
// =========================================================================
window.autoSelectTier = function(val) {
  const price = parseFloat(val);
  const tierSelect = document.getElementById("lotTier");
  if (isNaN(price) || price <= 0) return;

  if (price <= 35) tierSelect.value = "$";
  else if (price <= 75) tierSelect.value = "$$";
  else tierSelect.value = "$$$";
};

window.editLot = function(id) {
  if (!adminPassword) return;
  const lot = state.lots.find(x => x.id === id);
  const dec = decryptedCache[id];
  if (!lot || !dec) return;

  editingLotId = id;
  document.getElementById("lotCode").value = lot.code || "";
  document.getElementById("lotRealName").value = dec.realName || "";
  document.getElementById("lotRealPrice").value = dec.realPrice || "";
  document.getElementById("lotAudienceCat").value = dec.audienceCat || "unissex";
  document.getElementById("lotTier").value = lot.tier || "$$";
  document.getElementById("lotHint").value = lot.hint || "";

  const clues = lot.clues || [];
  document.querySelectorAll(".clue-cb").forEach(cb => {
    cb.checked = clues.includes(cb.value);
  });

  document.getElementById("lotFormTitle").textContent = `✏️ Editando: ${lot.code}`;
  document.getElementById("lotSubmitBtn").textContent = "💾 Salvar Alterações";
  document.getElementById("btnCancelEdit").classList.remove("hidden");
  document.getElementById("lotFormSection").scrollIntoView({ behavior: "smooth" });
};

window.cancelEditLot = function() {
  editingLotId = null;
  const form = document.getElementById("lotForm");
  if (form) form.reset();
  document.getElementById("lotFormTitle").textContent = "🎁 Registrar Nova Compra (Presente Secreto)";
  document.getElementById("lotSubmitBtn").textContent = "🔐 Salvar Presente Criptografado";
  document.getElementById("btnCancelEdit").classList.add("hidden");
};

window.quickSetLotAudience = async function(lotId, audienceCat) {
  if (!adminPassword || !audienceCat) return;
  const lot = state.lots.find(x => x.id === lotId);
  const dec = decryptedCache[lotId];
  if (!lot || !dec) return;

  const updatedSecret = { ...dec, audienceCat };
  lot.encryptedPayload = await encryptSecret(JSON.stringify(updatedSecret), adminPassword);
  if (state.revealed && lot.revealedData) {
    lot.revealedData = updatedSecret;
  }
  decryptedCache[lotId] = updatedSecret;
  await saveState();
};

window.saveLot = async function(e) {
  e.preventDefault();
  if (!adminPassword) return;
  const code = document.getElementById("lotCode").value.trim();
  const realName = document.getElementById("lotRealName").value.trim();
  const realPrice = parseFloat(document.getElementById("lotRealPrice").value) || 0;
  const audienceCat = document.getElementById("lotAudienceCat").value || "unissex";
  const tier = document.getElementById("lotTier").value;
  const hint = document.getElementById("lotHint").value.trim();
  const clues = Array.from(document.querySelectorAll(".clue-cb:checked")).map(cb => cb.value);

  const secretObj = { realName, realPrice, audienceCat };
  const encryptedPayload = await encryptSecret(JSON.stringify(secretObj), adminPassword);

  if (editingLotId) {
    const idx = state.lots.findIndex(x => x.id === editingLotId);
    if (idx >= 0) {
      state.lots[idx] = {
        ...state.lots[idx],
        code,
        tier,
        clues,
        hint,
        encryptedPayload,
        revealedData: state.revealed ? secretObj : null
      };
      decryptedCache[editingLotId] = secretObj;
    }
    cancelEditLot();
  } else {
    const now = Date.now();
    const id = "l_" + now;
    decryptedCache[id] = secretObj;
    state.lots.push({
      id, code, tier, clues, hint, encryptedPayload,
      createdAt: now,
      lastActivityAt: now,
      revealedData: state.revealed ? secretObj : null,
      interested: [], votes: {}, guesses: []
    });
    e.target.reset();
  }

  await saveState();
};

window.removeLot = async function(id) {
  if (!confirm("Excluir este presente?")) return;
  if (editingLotId === id) cancelEditLot();
  state.lots = state.lots.filter(x => x.id !== id);
  delete decryptedCache[id];
  await saveState();
};

window.toggleRevealAuction = async function() {
  if (!adminPassword) return;
  if (!state.revealed) {
    const ok = confirm("Tem certeza que deseja encerrar a brincadeira e revelar TODOS os presentes e preços reais para a família?");
    if (!ok) return;

    let totalSpent = 0;
    state.lots.forEach(lot => {
      const data = decryptedCache[lot.id];
      lot.revealedData = data || null;
      if (data) totalSpent += data.realPrice;
    });

    const paidCount = state.participants.filter(p => p.paid).length;
    const collected = paidCount * state.fee;

    state.revealed = true;
    state.financialSummary = {
      collected,
      spent: totalSpent,
      balance: collected - totalSpent
    };
    playFanfareSound();
    launchConfetti();
  } else {
    state.revealed = false;
    state.financialSummary = null;
    state.lots.forEach(lot => lot.revealedData = null);
  }
  await saveState();
};

// =========================================================================
// 11. IDENTIDADE, PÓDIO TOP 3, FILTROS E INTERAÇÕES PÚBLICAS
// =========================================================================
function syncIdentityUI(participants) {
  const pickerEl = document.getElementById("identityPicker");
  const badgeEl = document.getElementById("identityBadge");
  const sel = document.getElementById("currentUserSelect");

  if (currentUser && participants.length > 0) {
    const exact = participants.find(p => p.name.toLowerCase() === currentUser.toLowerCase());
    if (exact && exact.name !== currentUser) {
      currentUser = exact.name;
      localStorage.setItem(USER_STORAGE_KEY, currentUser);
    }
  }

  sel.innerHTML = `<option value="">-- Escolha seu nome --</option>` +
    participants.map(p => `<option value="${escapeHTML(p.name)}" ${p.name === currentUser ? "selected" : ""}>${escapeHTML(p.name)}</option>`).join("");

  if (currentUser && !isChangingUser) {
    document.getElementById("badgeUserName").textContent = currentUser;
    pickerEl.classList.add("hidden");
    badgeEl.classList.remove("hidden");
  } else {
    badgeEl.classList.add("hidden");
    pickerEl.classList.remove("hidden");
  }
}

window.setCurrentUser = function(name) {
  currentUser = name;
  isChangingUser = false;
  if (name) {
    localStorage.setItem(USER_STORAGE_KEY, name);
  } else {
    localStorage.removeItem(USER_STORAGE_KEY);
  }
  syncIdentityUI(state.participants || []);
  updatePublicPollUI();
  renderLots();

  if (!document.getElementById("pollModal").classList.contains("hidden")) {
    window.openPollModal(true);
  }
};

window.changeCurrentUser = function() {
  isChangingUser = true;
  syncIdentityUI(state.participants || []);
  const sel = document.getElementById("currentUserSelect");
  if (sel) sel.focus();
};

window.setFilterMode = function(mode) {
  filterMode = mode;
  document.querySelectorAll(".filter-pill").forEach(btn => {
    const isActive = btn.dataset.filter === mode;
    btn.className = isActive
      ? "filter-pill shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold gold-btn transition"
      : "filter-pill shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold bg-black/40 border border-white/15 text-amber-100/85 hover:bg-white/10 transition";
  });
  renderLots();
};

window.setSearchQuery = function(q) {
  searchQuery = (q || "").trim().toLowerCase();
  renderLots();
};

window.toggleComments = function(lotId) {
  expandedComments[lotId] = !expandedComments[lotId];
  renderLots();
};

window.focusLotCard = function(lotId) {
  window.switchTab("lots");
  searchQuery = "";
  document.getElementById("searchInput").value = "";
  window.setFilterMode("recent");
  setTimeout(() => {
    const el = document.getElementById("card_" + lotId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("highlight-card");
    }
  }, 100);
};

window.jumpToLatestGuess = function() {
  if (!latestGuessLotId) return;
  window.switchTab("lots");
  searchQuery = "";
  document.getElementById("searchInput").value = "";
  window.setFilterMode("discussed");
  expandedComments[latestGuessLotId] = true;
  renderLots();
  setTimeout(() => {
    const el = document.getElementById("card_" + latestGuessLotId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("highlight-card");
    }
  }, 100);
};

window.toggleInterest = async function(lotId) {
  if (!currentUser) return alert("Escolha seu nome lá em cima primeiro para marcar seus favoritos!");
  const lot = state.lots.find(l => l.id === lotId);
  if (!lot.interested) lot.interested = [];
  const idx = lot.interested.indexOf(currentUser);
  if (idx >= 0) {
    lot.interested.splice(idx, 1);
  } else {
    const totalMyInterests = state.lots.filter(l => (l.interested || []).includes(currentUser)).length;
    if (totalMyInterests >= 3) {
      return alert("Você já marcou 3 presentes em 'De Olho'! Desmarque um para escolher outro.");
    }
    lot.interested.push(currentUser);
    playCoinSound();
  }
  await saveState();
};

window.voteRadar = async function(lotId, type) {
  if (!currentUser) return alert("Escolha seu nome lá em cima primeiro para votar!");
  const lot = state.lots.find(l => l.id === lotId);
  if (!lot.votes) lot.votes = {};
  if (lot.votes[currentUser] === type) {
    delete lot.votes[currentUser];
  } else {
    lot.votes[currentUser] = type;
    if (type === "treasure") playTreasureSound();
    else if (type === "trap") playTrapSound();
  }
  await saveState();
};

window.addGuess = async function(e, lotId) {
  e.preventDefault();
  if (!currentUser) return alert("Escolha seu nome lá em cima primeiro para dar um palpite!");
  const input = document.getElementById("guessInput_" + lotId);
  const text = input.value.trim();
  if (!text) return;
  const lot = state.lots.find(l => l.id === lotId);
  if (!lot.guesses) lot.guesses = [];
  const now = Date.now();
  lot.guesses.push({ author: currentUser, text, at: now, reactions: { laugh: [], target: [] } });
  lot.lastActivityAt = now;
  expandedComments[lotId] = true;
  input.value = "";
  playGavelSound();
  await saveState();
};

window.toggleGuessReaction = async function(lotId, guessIdx, type) {
  if (!currentUser) return alert("Escolha seu nome lá em cima primeiro para reagir!");
  const lot = state.lots.find(l => l.id === lotId);
  if (!lot || !lot.guesses || !lot.guesses[guessIdx]) return;

  const guess = lot.guesses[guessIdx];
  if (!guess.reactions) guess.reactions = { laugh: [], target: [] };
  if (!Array.isArray(guess.reactions[type])) guess.reactions[type] = [];

  const arr = guess.reactions[type];
  const idx = arr.indexOf(currentUser);
  if (idx >= 0) {
    arr.splice(idx, 1);
  } else {
    arr.push(currentUser);
    playPopSound();
  }
  await saveState();
};

window.switchTab = function(tab) {
  ["lots", "participants", "rules"].forEach(t => {
    document.getElementById("view-" + t).classList.toggle("hidden", t !== tab);
    const btn = document.getElementById("tab-" + t);
    btn.className = (t === tab)
      ? "py-2 rounded-lg text-xs sm:text-sm font-semibold gold-btn shimmer-effect transition"
      : "py-2 rounded-lg text-xs sm:text-sm font-semibold text-amber-100/80 hover:bg-white/5 transition";
  });
  if (tab === "lots") setTimeout(updateFilterScrollUI, 50);
};

// =========================================================================
// 12. RENDERIZAÇÃO GERAL & PÓDIO TOP 3
// =========================================================================
function fmtBRL(v) {
  return (v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function escapeHTML(str) {
  return String(str || "").replace(/[&<>"']/g, m => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}

function getLotTimestamp(lot, fallbackIndex) {
  if (lot.createdAt) return lot.createdAt;
  const num = parseInt(String(lot.id || "").replace(/\D/g, ""), 10);
  return isNaN(num) ? fallbackIndex : num;
}

function renderPodium(lots) {
  const sec = document.getElementById("podiumSection");
  const grid = document.getElementById("podiumGrid");
  if (!sec || !grid) return;

  if (state.revealed || !lots || lots.length === 0) {
    sec.classList.add("hidden");
    return;
  }

  const ranked = lots
    .map(l => {
      const interestedCount = (l.interested || []).length;
      const treasures = Object.values(l.votes || {}).filter(v => v === "treasure").length;
      const score = interestedCount * 2 + treasures;
      return { id: l.id, code: l.code, interestedCount, treasures, score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (ranked.length === 0) {
    sec.classList.add("hidden");
    return;
  }

  const medals = ["🥇", "🥈", "🥉"];
  sec.classList.remove("hidden");
  grid.innerHTML = ranked.map((item, idx) => `
    <button type="button" onclick="focusLotCard('${item.id}')"
      class="text-left bg-black/40 hover:bg-black/60 border ${idx === 0 ? 'border-[#e5b94c]/70' : 'border-white/15'} rounded-xl px-3 py-2 transition flex items-center gap-2.5">
      <span class="text-lg shrink-0">${medals[idx]}</span>
      <div class="min-w-0">
        <p class="text-xs font-bold text-white truncate">${escapeHTML(item.code)}</p>
        <p class="text-[10px] text-amber-200/80">🔥 ${item.interestedCount} de olho • 💎 ${item.treasures}</p>
      </div>
    </button>
  `).join("");
}

function updateLatestActivityBanner(lots) {
  let latest = null;
  lots.forEach((lot, idx) => {
    const guesses = lot.guesses || [];
    if (guesses.length === 0) return;
    const lastG = guesses[guesses.length - 1];
    const ts = lastG.at || lot.lastActivityAt || (idx + 1);
    if (!latest || ts >= latest.ts) {
      latest = { ts, lotId: lot.id, code: lot.code, author: lastG.author, text: lastG.text };
    }
  });

  const banner = document.getElementById("latestActivityBanner");
  if (latest) {
    latestGuessLotId = latest.lotId;
    document.getElementById("latestActivityText").innerHTML =
      `<strong>${escapeHTML(latest.author)}</strong> em <strong>${escapeHTML(latest.code)}</strong>: "${escapeHTML(latest.text)}"`;
    banner.classList.remove("hidden");
  } else {
    latestGuessLotId = null;
    banner.classList.add("hidden");
  }
}

function renderAll() {
  const participants = state.participants || [];
  const lots = state.lots || [];

  syncIdentityUI(participants);
  updateCountdownDisplay();
  updatePublicPollUI();
  renderPodium(lots);

  const paidCount = participants.filter(p => p.paid).length;
  document.getElementById("countLots").textContent = lots.length;
  document.getElementById("admCountLots").textContent = lots.length;
  document.getElementById("countPaid").textContent = `${paidCount}/${participants.length}`;
  document.getElementById("participantsBadge").textContent = `${paidCount} confirmados`;

  updateLatestActivityBanner(lots);

  const revBanner = document.getElementById("revealedBanner");
  if (state.revealed && state.financialSummary) {
    revBanner.classList.remove("hidden");
    document.getElementById("revCollected").textContent = fmtBRL(state.financialSummary.collected);
    document.getElementById("revSpent").textContent = fmtBRL(state.financialSummary.spent);
    document.getElementById("revBalance").textContent = fmtBRL(state.financialSummary.balance);
  } else {
    revBanner.classList.add("hidden");
  }

  if (adminPassword) {
    document.getElementById("countdownEnabledInput").checked = state.countdownEnabled !== false;
    document.getElementById("auctionDateTimeInput").value = state.auctionDateTime || "2026-12-24T22:00";

    document.getElementById("feeInput").value = state.fee;
    const cash = paidCount * state.fee;
    const projected = participants.length * state.fee;
    const spent = Object.values(decryptedCache).reduce((acc, item) => acc + (item.realPrice || 0), 0);
    const available = cash - spent;

    document.getElementById("admCash").textContent = fmtBRL(cash);
    document.getElementById("admProjected").textContent = fmtBRL(projected);
    document.getElementById("admSpent").textContent = fmtBRL(spent);
    document.getElementById("admAvailable").textContent = fmtBRL(available);

    const btnRev = document.getElementById("btnRevealAll");
    btnRev.textContent = state.revealed
      ? "🔒 Ocultar Novamente (Voltar ao Modo Misterioso)"
      : "🎉 Encerrar Brincadeira e Revelar Prestação de Contas";

    renderBalanceThermometer();
    const unsetPCount = participants.filter(p => !p.gender).length;
    const unsetPAlert = document.getElementById("unsetGenderAlert");
    if (unsetPCount > 0) {
      document.getElementById("unsetGenderCount").textContent = unsetPCount;
      unsetPAlert.classList.remove("hidden");
    } else {
      unsetPAlert.classList.add("hidden");
    }

    document.getElementById("admParticipantsList").innerHTML = participants.length
      ? participants.map(p => {
          const gLabel = p.gender === "F" ? "👩 Fem" : (p.gender === "M" ? "👨 Masc" : "⚪ Definir");
          const gClass = p.gender === "F"
            ? "bg-pink-500/20 text-pink-200 border-pink-400/40"
            : (p.gender === "M"
              ? "bg-sky-500/20 text-sky-200 border-sky-400/40"
              : "bg-white/10 text-amber-200 border-amber-400/40 animate-pulse");

          return `
            <div class="flex items-center justify-between gap-2 bg-black/40 px-3 py-2 rounded-lg border border-white/10 text-xs">
              <span class="font-medium truncate min-w-0">${escapeHTML(p.name)}</span>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" onclick="cycleParticipantGender('${p.id}')" title="Toque para alternar sexo" class="px-2 py-1 rounded border font-semibold whitespace-nowrap ${gClass}">
                  ${gLabel}
                </button>
                <button type="button" onclick="togglePaid('${p.id}')" class="px-2 py-1 rounded font-semibold whitespace-nowrap ${p.paid ? 'bg-emerald-600/30 text-emerald-300 border border-emerald-500/40' : 'bg-amber-600/20 text-amber-300 border border-amber-500/40'}">
                  ${p.paid ? '✅ Pago' : '⏳ Pendente'}
                </button>
                <button type="button" onclick="removeParticipant('${p.id}')" class="text-rose-400 hover:text-rose-300 px-1">✕</button>
              </div>
            </div>
          `;
        }).join("")
      : `<p class="text-xs text-amber-200/50">Nenhum participante cadastrado ainda.</p>`;

    window.renderAdminIdeas();
    renderAdminPollSection();

    const unsetLotsCount = lots.filter(l => !(decryptedCache[l.id] || {}).audienceCat).length;
    const unsetLotAlert = document.getElementById("unsetLotCatAlert");
    if (unsetLotsCount > 0) {
      document.getElementById("unsetLotCatCount").textContent = unsetLotsCount;
      unsetLotAlert.classList.remove("hidden");
    } else {
      unsetLotAlert.classList.add("hidden");
    }

    document.getElementById("admLotsList").innerHTML = lots.length
      ? [...lots].reverse().map(l => {
          const dec = decryptedCache[l.id] || { realName: "Erro ao abrir", realPrice: 0, audienceCat: "" };
          const catBadge = dec.audienceCat
            ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-amber-100">${AUDIENCE_LABELS[dec.audienceCat] || dec.audienceCat}</span>`
            : `<select onchange="quickSetLotAudience('${l.id}', this.value)" class="text-[10px] bg-amber-950 border border-amber-400/60 text-amber-200 rounded px-1.5 py-0.5">
                <option value="">🏷️ Classificar...</option>
                <option value="menina">👩 Menina</option>
                <option value="menino">👨 Menino</option>
                <option value="unissex">🤝 Unissex</option>
                <option value="divertido">😂 Divertido</option>
              </select>`;

          return `
            <div class="flex items-center justify-between gap-2 bg-black/40 px-3 py-2.5 rounded-xl border border-emerald-500/30 text-xs">
              <div class="min-w-0 space-y-0.5">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <p class="font-bold text-[#f5d77f] truncate">${escapeHTML(l.code)} <span class="text-[10px] font-normal text-amber-200/70">(${escapeHTML(l.tier)})</span></p>
                  ${catBadge}
                </div>
                <p class="text-emerald-300 font-semibold truncate">🔓 ${escapeHTML(dec.realName)} — ${fmtBRL(dec.realPrice)}</p>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" onclick="editLot('${l.id}')" class="text-amber-300 hover:text-amber-200 bg-amber-500/10 border border-amber-500/30 px-2 py-1 rounded-lg whitespace-nowrap">✏️ Editar</button>
                <button type="button" onclick="removeLot('${l.id}')" class="text-rose-400 hover:text-rose-300 px-1.5 py-1">Excluir</button>
              </div>
            </div>
          `;
        }).join("")
      : `<p class="text-xs text-amber-200/50">Nenhum presente cadastrado ainda.</p>`;
  }

  document.getElementById("publicParticipantsList").innerHTML = participants.length
    ? participants.map(p => `
        <div class="py-2.5 flex items-center justify-between text-sm gap-2">
          <span class="font-medium truncate">${escapeHTML(p.name)}</span>
          <span class="shrink-0 text-xs px-2.5 py-1 rounded-full ${p.paid ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-amber-200/60'}">
            ${p.paid ? '✅ Confirmado' : '⏳ Aguardando'}
          </span>
        </div>
      `).join("")
    : `<p class="text-xs text-amber-200/60 py-4 text-center">A leiloeira ainda está montando a lista de participantes.</p>`;

  renderLots();
  setTimeout(updateFilterScrollUI, 50);
}

function renderLots() {
  const container = document.getElementById("lotsContainer");
  const rawLots = state.lots || [];
  if (rawLots.length === 0) {
    container.innerHTML = `<p class="text-center text-sm text-amber-200/60 py-8">Nenhum presente cadastrado ainda. Aguarde a leiloeira preparar as caixas!</p>`;
    return;
  }

  const newestIds = new Set(
    [...rawLots]
      .map((l, idx) => ({ id: l.id, ts: getLotTimestamp(l, idx) }))
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 3)
      .map(x => x.id)
  );

  let list = rawLots.map((lot, idx) => {
    const interested = lot.interested || [];
    const votes = lot.votes || {};
    const guesses = lot.guesses || [];
    const clues = lot.clues || [];
    const treasures = Object.values(votes).filter(v => v === "treasure").length;
    const traps = Object.values(votes).filter(v => v === "trap").length;
    const ts = getLotTimestamp(lot, idx);
    const lastGuessTs = guesses.length > 0
      ? (guesses[guesses.length - 1].at || lot.lastActivityAt || ts)
      : 0;

    return { lot, idx, ts, lastGuessTs, interested, votes, guesses, clues, treasures, traps };
  });

  if (searchQuery) {
    list = list.filter(({ lot, clues }) => {
      const hay = [lot.code, lot.hint, lot.tier, ...clues].join(" ").toLowerCase();
      return hay.includes(searchQuery);
    });
  }

  if (filterMode === "favorites") {
    if (!currentUser) {
      container.innerHTML = `<p class="text-center text-xs text-amber-200/75 py-8">Selecione seu nome lá em cima para ver seus presentes favoritos!</p>`;
      return;
    }
    list = list.filter(x => x.interested.includes(currentUser));
  } else if (filterMode === "forgotten") {
    list = list.filter(x => x.interested.length === 0 && x.guesses.length === 0 && x.treasures === 0 && x.traps === 0);
  } else if (filterMode === "discussed") {
    list = list.filter(x => x.guesses.length > 0).sort((a, b) => b.lastGuessTs - a.lastGuessTs);
  } else if (filterMode === "coveted") {
    list.sort((a, b) => ((b.interested.length * 2 + b.treasures) - (a.interested.length * 2 + a.treasures)) || (b.ts - a.ts));
  } else if (filterMode === "traps") {
    list.sort((a, b) => (b.traps - a.traps) || (b.ts - a.ts));
  } else {
    list.sort((a, b) => b.ts - a.ts);
  }

  if (list.length === 0) {
    container.innerHTML = `<p class="text-center text-xs text-amber-200/70 py-8">Nenhum presente encontrado nesse filtro.</p>`;
    return;
  }

  container.innerHTML = list.map(({ lot, interested, votes, guesses, clues, treasures, traps }) => {
    const isInterested = currentUser && interested.includes(currentUser);
    const myVote = currentUser ? votes[currentUser] : null;
    const isNew = newestIds.has(lot.id) && !state.revealed;
    const isCommentsOpen = !!expandedComments[lot.id] || state.revealed;

    const revealedBox = (state.revealed && lot.revealedData) ? `
      <div class="bg-emerald-950/80 border border-emerald-400/60 rounded-xl p-3 space-y-1">
        <p class="text-[11px] uppercase tracking-wider text-emerald-300 font-bold">🎉 Conteúdo Revelado</p>
        <div class="flex items-center justify-between gap-2">
          <p class="text-sm sm:text-base font-bold text-white">${escapeHTML(lot.revealedData.realName)}</p>
          <span class="text-sm sm:text-base font-bold text-emerald-300 shrink-0">${fmtBRL(lot.revealedData.realPrice)}</span>
        </div>
      </div>
    ` : "";

    const lastGuessPreview = (!isCommentsOpen && guesses.length > 0) ? `
      <p class="text-[11px] text-amber-200/75 truncate">
        💬 <strong>${escapeHTML(guesses[guesses.length - 1].author)}:</strong> "${escapeHTML(guesses[guesses.length - 1].text)}"
      </p>
    ` : "";

    return `
      <article id="card_${lot.id}" class="card-bg rounded-2xl p-4 gold-border shadow-lg space-y-3 transition">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="font-serif-gold text-lg sm:text-xl font-bold">${escapeHTML(lot.code)}</h3>
              ${isNew ? `<span class="relative overflow-hidden shimmer-effect text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#e5b94c] text-[#240406] font-extrabold">Novo</span>` : ""}
            </div>
            ${clues.length > 0 ? `
              <div class="flex flex-wrap gap-1.5 mt-1">
                ${clues.map(c => `<span class="text-[11px] bg-white/10 px-2 py-0.5 rounded-md text-amber-100">${escapeHTML(c)}</span>`).join("")}
              </div>
            ` : ""}
          </div>
          <span class="shrink-0 px-3 py-1 rounded-full text-xs font-bold bg-[#e5b94c]/20 text-[#f5d77f] border border-[#e5b94c]/40">
            ${state.revealed && lot.revealedData ? fmtBRL(lot.revealedData.realPrice) : escapeHTML(lot.tier)}
          </span>
        </div>

        ${revealedBox}

        ${lot.hint ? `
          <div class="bg-black/30 border-l-2 border-[#e5b94c] px-3 py-1.5 rounded-r-lg">
            <p class="text-xs text-amber-100/90 italic break-words">"${escapeHTML(lot.hint)}"</p>
          </div>
        ` : ""}

        <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
          <button onclick="toggleInterest('${lot.id}')" class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${isInterested ? 'bg-orange-500/30 border-orange-400 text-orange-200' : 'bg-black/30 border-white/15 text-amber-100/80 hover:bg-white/10'}">
            🔥 De Olho (${interested.length})
          </button>

          <button onclick="voteRadar('${lot.id}', 'treasure')" class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${myVote === 'treasure' ? 'bg-cyan-500/30 border-cyan-400 text-cyan-200' : 'bg-black/30 border-white/15 text-amber-100/80 hover:bg-white/10'}">
            💎 Tesouro (${treasures})
          </button>

          <button onclick="voteRadar('${lot.id}', 'trap')" class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${myVote === 'trap' ? 'bg-rose-500/30 border-rose-400 text-rose-200' : 'bg-black/30 border-white/15 text-amber-100/80 hover:bg-white/10'}">
            💣 Cilada (${traps})
          </button>

          <button onclick="toggleComments('${lot.id}')" class="ml-auto px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${isCommentsOpen ? 'bg-[#e5b94c]/25 border-[#e5b94c] text-[#f5d77f]' : 'bg-black/30 border-white/15 text-amber-100/85 hover:bg-white/10'}">
            💬 Palpites (${guesses.length}) ${isCommentsOpen ? '▲' : '▼'}
          </button>
        </div>

        ${interested.length > 0 ? `
          <p class="text-[11px] text-orange-300/90">👀 De olho: <strong>${interested.map(escapeHTML).join(", ")}</strong></p>
        ` : ""}

        ${lastGuessPreview}

        ${isCommentsOpen ? `
          <div class="border-t border-white/10 pt-2.5 space-y-2">
            <div class="space-y-1.5 max-h-44 overflow-y-auto">
              ${guesses.length > 0
                ? guesses.map((g, gIdx) => {
                    const rx = g.reactions || {};
                    const laughArr = Array.isArray(rx.laugh) ? rx.laugh : [];
                    const targetArr = Array.isArray(rx.target) ? rx.target : [];
                    const myLaugh = currentUser && laughArr.includes(currentUser);
                    const myTarget = currentUser && targetArr.includes(currentUser);

                    return `
                      <div class="text-xs bg-black/25 px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2">
                        <div class="min-w-0 break-words">
                          <strong class="text-amber-300">${escapeHTML(g.author)}:</strong> <span class="text-amber-100/85">${escapeHTML(g.text)}</span>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                          <button type="button" onclick="toggleGuessReaction('${lot.id}', ${gIdx}, 'laugh')"
                            class="px-1.5 py-0.5 rounded text-[11px] border transition ${myLaugh ? 'bg-amber-500/30 border-amber-400 text-amber-200' : 'bg-black/30 border-white/10 text-amber-100/70 hover:bg-white/10'}">
                            😂${laughArr.length > 0 ? ` ${laughArr.length}` : ""}
                          </button>
                          <button type="button" onclick="toggleGuessReaction('${lot.id}', ${gIdx}, 'target')"
                            class="px-1.5 py-0.5 rounded text-[11px] border transition ${myTarget ? 'bg-emerald-500/30 border-emerald-400 text-emerald-200' : 'bg-black/30 border-white/10 text-amber-100/70 hover:bg-white/10'}">
                            🎯${targetArr.length > 0 ? ` ${targetArr.length}` : ""}
                          </button>
                        </div>
                      </div>
                    `;
                  }).join("")
                : `<p class="text-[11px] text-amber-200/50">Nenhum palpite ainda. Seja o primeiro a chutar!</p>`
              }
            </div>
            ${!state.revealed ? `
              <form onsubmit="addGuess(event, '${lot.id}')" class="flex gap-2 pt-1">
                <input id="guessInput_${lot.id}" type="text" placeholder="O que você acha que tem aqui?" class="flex-1 min-w-0 bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-amber-200/40" />
                <button type="submit" class="shrink-0 px-3 py-1.5 rounded-lg bg-[#e5b94c]/20 border border-[#e5b94c]/40 text-[#f5d77f] text-xs font-semibold hover:bg-[#e5b94c]/30">Chutar</button>
              </form>
            ` : ""}
          </div>
        ` : ""}
      </article>
    `;
  }).join("");
}

startSync();