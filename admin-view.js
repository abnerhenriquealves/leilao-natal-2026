// =========================================================================
// COORDENADOR DO PAINEL DA LEILOEIRA (NAVEGAÇÃO, AUTENTICAÇÃO & ORQUESTRAÇÃO)
// Módulos por aba: admin-cash.js, admin-participants.js, admin-ideas.js, admin-lots.js
// =========================================================================
import {
  store,
  ensureWebCryptoAvailable,
  clearDerivedKeyCache,
  encryptSecret,
  decryptSecret,
  mutateState,
  refreshDecryptedCaches,
  computeFinancialStats,
  splitLotsByStatus
} from "./firebase-store.js?v=20261207";
import {
  updateFilterScrollUI,
  syncHeroDockState
} from "./ui-helpers.js?v=20261207";
import {
  registerAdminRenderCallback,
  triggerFullRender,
  registerAdminTabSwitcher
} from "./admin-context.js?v=20261207";
import {
  updateFee,
  addDonation,
  removeDonation,
  toggleRevealAuction,
  exportAccountabilityPDF,
  renderAdminCashTab
} from "./admin-cash.js?v=20261207";
import {
  addParticipant,
  togglePaid,
  toggleAuctioneer,
  cycleParticipantGender,
  removeParticipant,
  confirmParticipantRemoval,
  closeParticipantRemovalModal,
  approveFamilyPhrase,
  spotlightApprovedPhrase,
  rejectFamilyPhrase,
  addAdminApprovedPhrase,
  toggleAutoApprovePhrases,
  savePhrasePromptTheme,
  setPhrasePromptTheme,
  clearPhrasePromptTheme,
  setAdminPhraseAuthorFilter,
  setAdminPhraseSearch,
  setTvPhraseRotationLimit,
  toggleProfanityFilter,
  addCustomBlockedWord,
  removeCustomBlockedWord,
  clearAllCustomBlockedWords,
  toggleDefaultBlockedWord,
  restoreAllDefaultBlockedWords,
  openProfanityManagerModal,
  closeProfanityManagerModal,
  switchProfanityModalTab,
  setProfanityModalSearch,
  updateProfanityTestResult,
  deleteAllPhrasesByFilteredAuthor,
  renderAdminPhrasesSection,
  renderAdminParticipantsTab
} from "./admin-participants.js?v=20261207";
import { syncTvControllerUI } from "./tv-mode.js?v=20261207";
import {
  switchIdeasSubSection,
  renderIdeaSimulator,
  toggleIdeaSimulation,
  clearIdeaSimulation,
  addIdeaLinkDraft,
  removeIdeaLinkDraft,
  addIdeaCategory,
  removeIdeaCategory,
  saveIdea,
  editIdea,
  cancelEditIdea,
  deleteIdea,
  convertIdeaToPurchase,
  addPollExtraDraft,
  removePollExtraDraft,
  launchPoll,
  closeActivePoll,
  renderAdminIdeas,
  renderAdminPollSection
} from "./admin-ideas.js?v=20261207";
import {
  syncBuyFormCollapseUI,
  toggleBuyForm,
  autoSelectTier,
  editLot,
  cancelEditLot,
  quickSetLotAudience,
  saveLot,
  cancelLot,
  restoreLot,
  removeLot,
  renderAdminLotsTab
} from "./admin-lots.js?v=20261207";

// =========================================================================
// 1. NAVEGAÇÃO PRINCIPAL & ABAS DO PAINEL
// =========================================================================
let mobileTelaoSubTab = "palco";
let telaoCalibrationOpen = false;
let mobileRemoteFocusMode = false;
let remoteWakeLock = null;
let remoteWakeLockListenerBound = false;

async function acquireRemoteWakeLock() {
  const labelEl = document.getElementById("remoteWakeLockLabel");
  if (!("wakeLock" in navigator) || document.visibilityState !== "visible") {
    if (labelEl) labelEl.textContent = "⚡ Modo Controle Ativo";
    return;
  }
  if (remoteWakeLock && !remoteWakeLock.released) {
    if (labelEl) labelEl.textContent = "🔒 Tela sempre acesa";
    return;
  }
  try {
    remoteWakeLock = await navigator.wakeLock.request("screen");
    if (labelEl) labelEl.textContent = "🔒 Tela sempre acesa";
    remoteWakeLock.addEventListener("release", () => {
      remoteWakeLock = null;
    });
  } catch {
    if (labelEl) labelEl.textContent = "⚡ Modo Controle Ativo";
  }
}

async function releaseRemoteWakeLock() {
  if (remoteWakeLock) {
    try {
      await remoteWakeLock.release();
    } catch {}
    remoteWakeLock = null;
  }
}

export function switchTelaoMobileSubTab(subTab = "palco") {
  mobileTelaoSubTab = subTab === "frases" ? "frases" : "palco";
  const palcoCol = document.getElementById("telaoCol-palco");
  const frasesCol = document.getElementById("telaoCol-frases");
  const palcoBtn = document.getElementById("telaoSubBtn-palco");
  const frasesBtn = document.getElementById("telaoSubBtn-frases");

  if (palcoCol) {
    palcoCol.classList.toggle("hidden", mobileTelaoSubTab !== "palco");
    palcoCol.classList.add("lg:block");
  }
  if (frasesCol) {
    frasesCol.classList.toggle("hidden", mobileTelaoSubTab !== "frases");
    frasesCol.classList.add("lg:block");
  }
  if (palcoBtn) {
    palcoBtn.className =
      mobileTelaoSubTab === "palco"
        ? "min-h-[42px] py-2 px-2 rounded-lg text-xs font-extrabold gold-btn transition"
        : "min-h-[42px] py-2 px-2 rounded-lg text-xs font-semibold text-amber-100/85 hover:bg-white/5 transition";
  }
  if (frasesBtn) {
    frasesBtn.className =
      mobileTelaoSubTab === "frases"
        ? "min-h-[42px] py-2 px-2 rounded-lg text-xs font-extrabold gold-btn transition flex items-center justify-center gap-1.5"
        : "min-h-[42px] py-2 px-2 rounded-lg text-xs font-semibold text-amber-100/85 hover:bg-white/5 transition flex items-center justify-center gap-1.5";
  }
}

export function toggleTelaoCalibration(forceOpen) {
  telaoCalibrationOpen = typeof forceOpen === "boolean" ? forceOpen : !telaoCalibrationOpen;
  const body = document.getElementById("telaoCalibrationBody");
  const btn = document.getElementById("telaoCalibrationToggleBtn");
  if (body) {
    body.classList.toggle("hidden", !telaoCalibrationOpen);
    body.classList.add("lg:block");
  }
  if (btn) {
    btn.textContent = telaoCalibrationOpen ? "▲ Recolher ajustes" : "▼ Abrir ajustes";
  }
}

export function toggleMobileRemoteMode(enable) {
  const next = typeof enable === "boolean" ? enable : !mobileRemoteFocusMode;
  if (next && !store.adminPassword) return;
  mobileRemoteFocusMode = next;

  const topHeader = document.getElementById("siteTopHeader");
  const adminHeader = document.getElementById("adminMasterHeader");
  const remoteHeader = document.getElementById("remoteFocusHeader");

  if (next) {
    if (store.currentMainView !== "admin") {
      switchMainView("admin");
    }
    switchAdminTab("telao");
    if (topHeader) topHeader.classList.add("hidden");
    if (adminHeader) adminHeader.classList.add("hidden");
    if (remoteHeader) remoteHeader.classList.remove("hidden");

    if (!remoteWakeLockListenerBound) {
      remoteWakeLockListenerBound = true;
      document.addEventListener("visibilitychange", () => {
        if (mobileRemoteFocusMode && document.visibilityState === "visible") {
          acquireRemoteWakeLock();
        }
      });
    }
    acquireRemoteWakeLock();
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else {
    if (topHeader) topHeader.classList.remove("hidden");
    if (adminHeader) adminHeader.classList.remove("hidden");
    if (remoteHeader) remoteHeader.classList.add("hidden");
    releaseRemoteWakeLock();
  }
}

export function switchMainView(view) {
  const nextView = view === "admin" && store.adminPassword ? "admin" : "public";
  if (nextView !== "admin" && mobileRemoteFocusMode) {
    toggleMobileRemoteMode(false);
  }
  store.currentMainView = nextView;
  const adminPanel = document.getElementById("adminPanel");
  const publicView = document.getElementById("publicMainView");
  const adminBtn = document.getElementById("btnAdminToggle");
  const headerUserChip = document.getElementById("headerUserChip");
  const btnRulesQuick = document.getElementById("btnRulesQuick");
  const groupAdminLinkBtn = document.getElementById("groupAdminLinkBtn");
  const mainContainer = document.getElementById("mainContainer");

  if (store.currentMainView === "admin") {
    if (adminPanel) adminPanel.classList.remove("hidden");
    if (publicView) publicView.classList.add("hidden");
    if (headerUserChip) headerUserChip.classList.add("hidden");
    if (btnRulesQuick) btnRulesQuick.classList.add("hidden");
    if (adminBtn) {
      adminBtn.textContent = "👑 Painel Ativo";
      adminBtn.className =
        "inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 rounded-xl text-[11px] sm:text-xs font-bold bg-[#e5b94c]/20 hover:bg-[#e5b94c]/30 border border-[#e5b94c]/55 text-[#f5d77f] transition shrink-0";
    }
    if (mainContainer) {
      mainContainer.classList.remove("max-w-2xl");
      mainContainer.classList.add("max-w-6xl");
    }
    syncHeroDockState();
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else {
    if (adminPanel) adminPanel.classList.add("hidden");
    if (publicView) publicView.classList.remove("hidden");
    if (headerUserChip) headerUserChip.classList.remove("hidden");
    if (btnRulesQuick) btnRulesQuick.classList.remove("hidden");
    if (adminBtn) {
      if (store.adminPassword) {
        adminBtn.textContent = "👑 Painel";
        adminBtn.className =
          "inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 rounded-xl text-[11px] sm:text-xs font-bold bg-[#e5b94c]/20 hover:bg-[#e5b94c]/30 border border-[#e5b94c]/55 text-[#f5d77f] transition shrink-0";
      } else {
        adminBtn.textContent = "🔒 Leiloeira";
        adminBtn.className =
          "hidden sm:inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 rounded-xl text-[11px] sm:text-xs font-semibold bg-white/5 hover:bg-white/15 border border-white/15 text-amber-200/80 transition shrink-0";
      }
    }
    if (groupAdminLinkBtn) {
      groupAdminLinkBtn.textContent = store.adminPassword
        ? "👑 Voltar ao Painel da Leiloeira"
        : "🔒 Acesso restrito da Leiloeira";
    }
    if (mainContainer) {
      mainContainer.classList.remove("max-w-6xl");
      mainContainer.classList.add("max-w-2xl");
    }
    syncHeroDockState();
    setTimeout(updateFilterScrollUI, 50);
  }
}

export function switchAdminTab(tab) {
  const validTabs = ["caixa", "participantes", "ideias", "presentes", "telao"];
  const normalized = validTabs.includes(tab) ? tab : "caixa";
  store.activeAdminTab = normalized;
  validTabs.forEach(t => {
    const viewEl = document.getElementById("admView-" + t);
    const btn = document.getElementById("admTab-" + t);
    if (viewEl) viewEl.classList.toggle("hidden", t !== normalized);
    if (btn) {
      btn.className =
        t === normalized
          ? "py-1.5 px-1 sm:px-2 rounded-lg text-[11px] sm:text-xs font-bold gold-btn transition truncate"
          : "py-1.5 px-1 sm:px-2 rounded-lg text-[11px] sm:text-xs font-semibold text-amber-100/80 hover:bg-white/5 transition truncate";
    }
  });
  if (normalized === "ideias") {
    renderIdeaSimulator();
  }
  if (normalized === "presentes") {
    syncBuyFormCollapseUI();
  }
  if (normalized === "telao") {
    switchTelaoMobileSubTab(mobileTelaoSubTab);
    renderAdminPhrasesSection();
    syncTvControllerUI();
  }
}

registerAdminTabSwitcher(switchAdminTab);

// =========================================================================
// 2. AUTENTICAÇÃO DA LEILOEIRA
// =========================================================================
export function openAdminModal() {
  if (store.adminPassword) {
    switchMainView("admin");
    return;
  }
  const errEl = document.getElementById("passError");
  const passInput = document.getElementById("adminPassInput");
  const confirmInput = document.getElementById("adminPassConfirm");
  if (errEl) errEl.classList.add("hidden");
  if (passInput) passInput.value = "";
  if (confirmInput) confirmInput.value = "";

  const isFirstSetup = !store.state.passwordCanary;
  if (isFirstSetup) {
    document.getElementById("modalTitle").textContent = "Criar Senha da Leiloeira";
    document.getElementById("modalDesc").textContent =
      "Primeiro acesso! Escolha uma senha secreta só sua para proteger os presentes.";
    confirmInput.classList.remove("hidden");
    confirmInput.required = true;
    document.getElementById("modalSubmitBtn").textContent = "Salvar Senha";
  } else {
    document.getElementById("modalTitle").textContent = "Acesso Exclusivo da Leiloeira";
    document.getElementById("modalDesc").textContent =
      "Digite sua senha para descriptografar os presentes e gerenciar o caixa.";
    confirmInput.classList.add("hidden");
    confirmInput.required = false;
    document.getElementById("modalSubmitBtn").textContent = "Entrar";
  }

  document.getElementById("adminModal").classList.remove("hidden");
  setTimeout(() => passInput && passInput.focus(), 100);
}

export function closeAdminModal() {
  const modal = document.getElementById("adminModal");
  if (modal) modal.classList.add("hidden");
}

export async function handleAdminAuth(e) {
  e.preventDefault();
  const pass = document.getElementById("adminPassInput").value;
  const confirmPass = document.getElementById("adminPassConfirm").value;
  const errEl = document.getElementById("passError");

  try {
    ensureWebCryptoAvailable();

    if (!store.state.passwordCanary) {
      if (pass.trim().length < 4) {
        errEl.textContent = "Escolha uma senha com pelo menos 4 caracteres válidos.";
        errEl.classList.remove("hidden");
        return;
      }
      if (pass !== confirmPass) {
        errEl.textContent = "As duas senhas não conferem.";
        errEl.classList.remove("hidden");
        return;
      }
      const canary = await encryptSecret("LEILOEIRA_OK_2026", pass);
      store.adminPassword = pass;
      store.decryptedCache = {};
      store.ideasCache = [];
      await mutateState(docState => {
        docState.passwordCanary = canary;
      });
    } else {
      const check = await decryptSecret(store.state.passwordCanary, pass);
      if (check !== "LEILOEIRA_OK_2026") throw new Error("INVALID_PASSWORD");
      await refreshDecryptedCaches(pass);
      store.adminPassword = pass;
    }

    closeAdminModal();
    switchMainView("admin");
    switchAdminTab(store.activeAdminTab);
    triggerFullRender();
  } catch (err) {
    if (err && err.message === "WEB_CRYPTO_UNAVAILABLE") {
      errEl.textContent =
        "A criptografia exige acesso seguro (HTTPS ou localhost). Abra pelo link oficial do site.";
    } else {
      errEl.textContent = "Senha incorreta. Tente novamente.";
    }
    errEl.classList.remove("hidden");
  }
}

export function lockAdmin() {
  if (mobileRemoteFocusMode) {
    toggleMobileRemoteMode(false);
  }
  clearDerivedKeyCache();
  store.adminPassword = null;
  store.decryptedCache = {};
  store.ideasCache = [];
  store.pollMetaCache = {};
  store.simulatedIdeaIds.clear();
  closeParticipantRemovalModal();
  closeProfanityManagerModal();
  cancelEditLot();
  cancelEditIdea();
  switchMainView("public");
  triggerFullRender();
}

// =========================================================================
// 3. ORQUESTRAÇÃO DA RENDERIZAÇÃO DO PAINEL
// =========================================================================
export function renderAdminView() {
  if (!store.adminPassword) return;

  const lots = store.state.lots || [];
  const { activeLots, cancelledLots } = splitLotsByStatus(lots);
  const fin = computeFinancialStats();

  renderAdminCashTab(fin, activeLots);
  renderAdminParticipantsTab();
  renderAdminIdeas();
  renderAdminPollSection();
  renderAdminLotsTab(activeLots, cancelledLots);
}

// Re-exportações completas para manter 100% de compatibilidade com app.js
export {
  registerAdminRenderCallback,
  switchIdeasSubSection,
  syncBuyFormCollapseUI,
  toggleBuyForm,
  updateFee,
  addDonation,
  removeDonation,
  toggleRevealAuction,
  exportAccountabilityPDF,
  addParticipant,
  togglePaid,
  toggleAuctioneer,
  cycleParticipantGender,
  removeParticipant,
  confirmParticipantRemoval,
  closeParticipantRemovalModal,
  approveFamilyPhrase,
  spotlightApprovedPhrase,
  rejectFamilyPhrase,
  addAdminApprovedPhrase,
  toggleAutoApprovePhrases,
  savePhrasePromptTheme,
  setPhrasePromptTheme,
  clearPhrasePromptTheme,
  setAdminPhraseAuthorFilter,
  setAdminPhraseSearch,
  setTvPhraseRotationLimit,
  toggleProfanityFilter,
  addCustomBlockedWord,
  removeCustomBlockedWord,
  clearAllCustomBlockedWords,
  toggleDefaultBlockedWord,
  restoreAllDefaultBlockedWords,
  openProfanityManagerModal,
  closeProfanityManagerModal,
  switchProfanityModalTab,
  setProfanityModalSearch,
  updateProfanityTestResult,
  deleteAllPhrasesByFilteredAuthor,
  renderIdeaSimulator,
  toggleIdeaSimulation,
  clearIdeaSimulation,
  addIdeaLinkDraft,
  removeIdeaLinkDraft,
  addIdeaCategory,
  removeIdeaCategory,
  saveIdea,
  editIdea,
  cancelEditIdea,
  deleteIdea,
  convertIdeaToPurchase,
  renderAdminIdeas,
  addPollExtraDraft,
  removePollExtraDraft,
  launchPoll,
  closeActivePoll,
  autoSelectTier,
  editLot,
  cancelEditLot,
  quickSetLotAudience,
  saveLot,
  cancelLot,
  restoreLot,
  removeLot
};

// Exposição global garantida para os handlers inline
window.cancelLot = cancelLot;
window.restoreLot = restoreLot;
window.spotlightApprovedPhrase = spotlightApprovedPhrase;