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
  renderAdminParticipantsTab
} from "./admin-participants.js?v=20261207";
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
export function switchMainView(view) {
  store.currentMainView = view === "admin" && store.adminPassword ? "admin" : "public";
  const adminPanel = document.getElementById("adminPanel");
  const publicView = document.getElementById("publicMainView");
  const adminBtn = document.getElementById("btnAdminToggle");
  const mainContainer = document.getElementById("mainContainer");

  if (store.currentMainView === "admin") {
    if (adminPanel) adminPanel.classList.remove("hidden");
    if (publicView) publicView.classList.add("hidden");
    if (adminBtn) adminBtn.textContent = "👑 Painel Ativo";
    if (mainContainer) {
      mainContainer.classList.remove("max-w-2xl");
      mainContainer.classList.add("max-w-6xl");
    }
    syncHeroDockState();
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else {
    if (adminPanel) adminPanel.classList.add("hidden");
    if (publicView) publicView.classList.remove("hidden");
    if (adminBtn) {
      adminBtn.textContent = store.adminPassword ? "👑 Painel" : "🔒 Leiloeira";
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
  store.activeAdminTab = tab;
  ["caixa", "participantes", "ideias", "presentes"].forEach(t => {
    const viewEl = document.getElementById("admView-" + t);
    const btn = document.getElementById("admTab-" + t);
    if (viewEl) viewEl.classList.toggle("hidden", t !== tab);
    if (btn) {
      btn.className =
        t === tab
          ? "py-1.5 px-1.5 rounded-lg text-xs font-bold gold-btn transition truncate"
          : "py-1.5 px-1.5 rounded-lg text-xs font-semibold text-amber-100/80 hover:bg-white/5 transition truncate";
    }
  });
  if (tab === "ideias") {
    renderIdeaSimulator();
  }
  if (tab === "presentes") {
    syncBuyFormCollapseUI();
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
  clearDerivedKeyCache();
  store.adminPassword = null;
  store.decryptedCache = {};
  store.ideasCache = [];
  store.pollMetaCache = {};
  store.simulatedIdeaIds.clear();
  closeParticipantRemovalModal();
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