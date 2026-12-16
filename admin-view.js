import {
  store,
  DEFAULT_IDEA_CATEGORIES,
  AUDIENCE_LABELS,
  ensureWebCryptoAvailable,
  clearDerivedKeyCache,
  encryptSecret,
  decryptSecret,
  mutateState,
  refreshDecryptedCaches,
  computeFinancialStats,
  computeAudienceDistribution,
  getApprovedFamilyPhrases,
  getPendingFamilyPhrases,
  isLotActive,
  splitLotsByStatus
} from "./firebase-store.js?v=20261207";
import {
  LOT_STATUS,
  roundMoney,
  evaluateGenderBalance,
  mapIdeaCategoryToAudience,
  simulateIdeasBudget,
  previewCancelLot,
  previewRestoreLot,
  previewLotPriceChange,
  applyLotStatusTransition,
  previewParticipantRemoval,
  previewPaymentReversal,
  applyParticipantRemoval
} from "./finance-engine.js?v=20261207";
import {
  fmtBRL,
  escapeHTML,
  showToast,
  updateFilterScrollUI,
  setCurrentUser,
  syncHeroDockState,
  updatePhraseDisplay
} from "./ui-helpers.js?v=20261207";
import { generateAccountabilityPDF } from "./pdf-report.js?v=20261207";
import { playFanfareSound, launchConfetti, playPopSound } from "./sounds.js?v=20261207";
import { tvSpotlightPhrase } from "./tv-mode.js?v=20261207";

// =========================================================================
// ESTADO LOCAL DO PAINEL DA LEILOEIRA
// =========================================================================
let editingLotId = null;
let editingIdeaId = null;
let ideaLinksDraft = [];
let pollExtraDrafts = [];
let onFullRenderCallback = null;
let lastThermometerLevel = "neutral";
let lastSimulatorLevel = "neutral";
let pendingRemovalParticipantId = null;

function normalizeClueText(clue) {
  return String(clue || "").replace(/🪶/g, "🍃");
}

export function registerAdminRenderCallback(cb) {
  onFullRenderCallback = cb;
}

function triggerFullRender() {
  if (typeof onFullRenderCallback === "function") {
    onFullRenderCallback();
  }
}

// =========================================================================
// 1. NAVEGAÇÃO PRINCIPAL, SUB-ABAS & PAINÉIS RETRÁTEIS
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

export function switchIdeasSubSection(sub) {
  store.activeIdeasSubSection = sub;
  ["lista", "nova", "enquete"].forEach(s => {
    const viewEl = document.getElementById("ideasSubView-" + s);
    const btn = document.getElementById("ideasSubBtn-" + s);
    if (viewEl) viewEl.classList.toggle("hidden", s !== sub);
    if (btn) {
      btn.className =
        s === sub
          ? "py-1.5 px-2 rounded-lg text-[11px] font-bold bg-[#e5b94c]/25 text-[#f5d77f] border border-[#e5b94c]/40 transition"
          : "py-1.5 px-2 rounded-lg text-[11px] font-semibold text-amber-100/80 hover:bg-white/5 transition";
    }
  });

  const simBox = document.getElementById("ideaSimulatorBox");
  if (simBox) {
    if (sub === "lista") {
      simBox.classList.remove("hidden");
    } else {
      simBox.classList.add("hidden", "lg:block");
    }
  }
}

export function syncBuyFormCollapseUI() {
  const wrapper = document.getElementById("lotFormWrapper");
  const collapsedBar = document.getElementById("buyFormCollapsedBar");
  const toggleBtn = document.getElementById("btnToggleBuyForm");
  if (!wrapper || !collapsedBar) return;

  if (store.buyFormOpen) {
    wrapper.classList.remove("hidden");
    collapsedBar.classList.add("hidden");
    if (toggleBtn) toggleBtn.textContent = "▲ Recolher";
  } else {
    wrapper.classList.add("hidden", "lg:block");
    collapsedBar.classList.remove("hidden");
    collapsedBar.classList.add("lg:hidden");
    if (toggleBtn) toggleBtn.textContent = "▼ Expandir";
  }
}

export function toggleBuyForm(forceState) {
  store.buyFormOpen = typeof forceState === "boolean" ? forceState : !store.buyFormOpen;
  syncBuyFormCollapseUI();
}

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
// 3. CAIXA, DOAÇÕES EXTRAS & ENCERRAMENTO
// =========================================================================
export async function updateFee(val) {
  if (!store.adminPassword) return;
  const nextFee = Math.max(0, roundMoney(parseFloat(val) || 0));
  try {
    await mutateState(docState => {
      docState.fee = nextFee;
    });
    showToast("Taxa atualizada!", "success", 2000);
  } catch {
    showToast("Erro ao salvar nova taxa.", "error");
  }
}

export async function addDonation(e) {
  e.preventDefault();
  if (!store.adminPassword) return;
  const donorInput = document.getElementById("donationDonorName");
  const amountInput = document.getElementById("donationAmount");
  const noteInput = document.getElementById("donationNote");

  const donorName = donorInput.value.trim();
  const amount = roundMoney(parseFloat(amountInput.value));
  const note = noteInput.value.trim();

  if (!donorName || Number.isNaN(amount) || amount <= 0) {
    showToast("Informe o nome do doador(a) e um valor maior que zero.", "warning");
    return;
  }

  try {
    await mutateState(docState => {
      if (!Array.isArray(docState.donations)) docState.donations = [];
      docState.donations.unshift({
        id: "don_" + Date.now() + "_" + Math.floor(Math.random() * 999),
        donorName,
        amount,
        note,
        createdAt: Date.now()
      });
    });
    donorInput.value = "";
    amountInput.value = "";
    noteInput.value = "";
    showToast(`Doação de ${fmtBRL(amount)} registrada no caixa!`, "success");
  } catch {
    showToast("Erro ao registrar doação.", "error");
  }
}

export async function removeDonation(id) {
  if (!store.adminPassword) return;
  if (!confirm("Remover esta doação do caixa?")) return;
  try {
    await mutateState(docState => {
      docState.donations = (docState.donations || []).filter(d => d.id !== id);
    });
    showToast("Doação removida.", "info", 2200);
  } catch {
    showToast("Erro ao remover doação.", "error");
  }
}

export async function toggleRevealAuction() {
  if (!store.adminPassword) return;
  if (!store.state.revealed) {
    const ok = confirm(
      "Tem certeza que deseja encerrar a brincadeira e revelar TODOS os presentes ativos e preços reais para a família?"
    );
    if (!ok) return;

    playFanfareSound();
    launchConfetti();

    try {
      await mutateState(docState => {
        (docState.lots || []).forEach(lot => {
          if (isLotActive(lot)) {
            const data = store.decryptedCache[lot.id];
            lot.revealedData = data || null;
          } else {
            lot.revealedData = null;
          }
        });

        const fin = computeFinancialStats(docState, store.decryptedCache);
        docState.revealed = true;
        docState.financialSummary = {
          collected: fin.cash,
          spent: fin.spent,
          balance: fin.available
        };
      });
      showToast("Prestação de contas revelada para toda a família!", "success");
    } catch {
      showToast("Erro ao encerrar o leilão.", "error");
    }
  } else {
    try {
      await mutateState(docState => {
        docState.revealed = false;
        docState.financialSummary = null;
        (docState.lots || []).forEach(lot => {
          lot.revealedData = null;
        });
      });
      showToast("Modo misterioso reativado.", "info");
    } catch {
      showToast("Erro ao reativar modo misterioso.", "error");
    }
  }
}

export function exportAccountabilityPDF() {
  if (!store.adminPassword) return;
  generateAccountabilityPDF({
    state: store.state,
    decryptedCache: store.decryptedCache,
    fmtBRL
  });
}

// =========================================================================
// 4. PARTICIPANTES, MODERAÇÃO DO MURAL DE FRASES & TERMÔMETRO DE EQUILÍBRIO
// =========================================================================
export async function addParticipant(e) {
  e.preventDefault();
  if (!store.adminPassword) return;
  const input = document.getElementById("newPartName");
  const genderSel = document.getElementById("newPartGender");
  const isAuctioneerCb = document.getElementById("newPartIsAuctioneer");
  const name = input.value.trim();
  if (!name) return;

  const gender = genderSel.value || "";
  const isAuctioneer = Boolean(isAuctioneerCb && isAuctioneerCb.checked);

  try {
    await mutateState(docState => {
      if (!Array.isArray(docState.participants)) docState.participants = [];
      if (isAuctioneer) {
        docState.participants.forEach(p => {
          p.isAuctioneer = false;
        });
      }
      docState.participants.push({
        id: "p_" + Date.now() + "_" + Math.floor(Math.random() * 999),
        name,
        paid: false,
        gender,
        isAuctioneer
      });
    });
    input.value = "";
    if (isAuctioneerCb) isAuctioneerCb.checked = false;
    showToast(`${name} adicionado(a) à lista!`, "success", 2200);
  } catch {
    showToast("Erro ao cadastrar participante.", "error");
  }
}

export async function togglePaid(id) {
  if (!store.adminPassword) return;
  const person = (store.state.participants || []).find(x => x.id === id);
  if (!person || person.isAuctioneer) return;

  if (person.paid) {
    const rev = previewPaymentReversal(store.state, id, store.decryptedCache, "unpay");
    if (rev.requiresConfirmation && !confirm(rev.confirmMessage)) {
      return;
    }
  }

  try {
    await mutateState(docState => {
      const p = (docState.participants || []).find(x => x.id === id);
      if (p && !p.isAuctioneer) {
        p.paid = !p.paid;
      }
    });
  } catch {
    showToast("Erro ao atualizar pagamento.", "error");
  }
}

export async function toggleAuctioneer(id) {
  if (!store.adminPassword) return;
  const target = (store.state.participants || []).find(x => x.id === id);
  if (!target) return;

  const nextState = !target.isAuctioneer;
  if (nextState) {
    const rev = previewPaymentReversal(store.state, id, store.decryptedCache, "auctioneer");
    if (rev.requiresConfirmation && !confirm(rev.confirmMessage)) {
      return;
    }
  }

  try {
    await mutateState(docState => {
      const t = (docState.participants || []).find(x => x.id === id);
      if (!t) return false;
      const promote = !t.isAuctioneer;
      (docState.participants || []).forEach(p => {
        p.isAuctioneer = false;
      });
      t.isAuctioneer = promote;
      if (promote) {
        t.paid = false;
      }
    });
  } catch {
    showToast("Erro ao definir papel de Leiloeira.", "error");
  }
}

export async function cycleParticipantGender(id) {
  if (!store.adminPassword) return;
  try {
    await mutateState(docState => {
      const p = (docState.participants || []).find(x => x.id === id);
      if (!p) return false;
      if (!p.gender) p.gender = "F";
      else if (p.gender === "F") p.gender = "M";
      else p.gender = "F";
    });
  } catch {
    showToast("Erro ao atualizar perfil.", "error");
  }
}

async function executeParticipantRemoval(id, financialAction = "refund") {
  if (!store.adminPassword) return;
  try {
    let outcome = { removed: false };
    await mutateState(docState => {
      outcome = applyParticipantRemoval(docState, id, { financialAction });
      if (!outcome.removed) return false;
    });

    if (!outcome.removed) return;

    if (store.currentUserId === id) {
      setCurrentUser("", triggerFullRender);
    }

    if (outcome.convertedToDonation) {
      showToast(
        `${outcome.participantName} removido(a) e ${fmtBRL(outcome.amount)} mantido no caixa como doação!`,
        "success",
        3200
      );
    } else if (outcome.hadPaidFee) {
      showToast(
        `${outcome.participantName} removido(a) e ${fmtBRL(outcome.amount)} estornado do caixa.`,
        "info",
        2800
      );
    } else {
      showToast("Participante removido.", "info", 2200);
    }
  } catch {
    showToast("Erro ao remover participante.", "error");
  }
}

export function closeParticipantRemovalModal() {
  pendingRemovalParticipantId = null;
  const modal = document.getElementById("participantRemovalModal");
  if (modal) modal.classList.add("hidden");
}

export async function confirmParticipantRemoval(financialAction) {
  const id = pendingRemovalParticipantId;
  closeParticipantRemovalModal();
  if (!id) return;
  await executeParticipantRemoval(id, financialAction);
}

export async function removeParticipant(id) {
  if (!store.adminPassword) return;
  const preview = previewParticipantRemoval(store.state, id, store.decryptedCache);
  if (!preview.ok) return;

  if (!preview.hasPaidContribution) {
    if (!confirm(preview.confirmMessage)) return;
    await executeParticipantRemoval(id, "refund");
    return;
  }

  const modal = document.getElementById("participantRemovalModal");
  if (!modal) {
    const keepAsDonation = confirm(
      `"${preview.participantName}" já pagou ${fmtBRL(preview.refundAmount)}.\n\n` +
      `Clique em OK para MANTER o valor no caixa como Doação, ou em Cancelar para abortar.`
    );
    if (!keepAsDonation) return;
    await executeParticipantRemoval(id, "keep_as_donation");
    return;
  }

  pendingRemovalParticipantId = id;
  const titleEl = document.getElementById("partRemovalTitle");
  const descEl = document.getElementById("partRemovalDesc");
  const warnEl = document.getElementById("partRemovalWarning");

  if (titleEl) {
    titleEl.textContent = `Saída de ${preview.participantName}`;
  }
  if (descEl) {
    descEl.innerHTML =
      `<strong>${escapeHTML(preview.participantName)}</strong> já pagou <strong>${fmtBRL(preview.refundAmount)}</strong> de inscrição. ` +
      `O que você deseja fazer com esse valor ao removê-lo(a) da lista?`;
  }
  if (warnEl) {
    if (preview.refundCausesNegative) {
      warnEl.innerHTML =
        `⚠️ <strong>Atenção:</strong> Se você optar por reembolsar ${fmtBRL(preview.refundAmount)}, ` +
        `o saldo livre atual (${fmtBRL(preview.currentAvailable)}) ficará <strong>NEGATIVO em ${fmtBRL(preview.deficit)}</strong>!`;
      warnEl.classList.remove("hidden");
    } else {
      warnEl.classList.add("hidden");
    }
  }

  modal.classList.remove("hidden");
}

export async function approveFamilyPhrase(phraseId) {
  if (!store.adminPassword) return;
  try {
    let approvedItem = null;
    await mutateState(docState => {
      const item = (docState.familyPhrases || []).find(p => p.id === phraseId);
      if (!item) return false;
      const now = Date.now();
      item.status = "approved";
      item.approvedAt = now;
      approvedItem = {
        id: item.id,
        text: item.text,
        authorName: item.authorName,
        triggeredAt: now
      };
      docState.tvSpotlightPhrase = approvedItem;
    });
    if (approvedItem) {
      tvSpotlightPhrase(approvedItem);
    }
    updatePhraseDisplay(false);
    playPopSound();
    showToast("Frase aprovada e projetada na hora no telão!", "success", 2500);
  } catch {
    showToast("Erro ao aprovar frase.", "error");
  }
}

export function spotlightApprovedPhrase(phraseId) {
  if (!store.adminPassword) return;
  const approved = getApprovedFamilyPhrases();
  const item = approved.find(p => p.id === phraseId);
  if (!item) return;

  tvSpotlightPhrase(item);
  playPopSound();
  showToast(`Frase de ${item.authorName} destacada no telão!`, "success", 2200);
}

export async function rejectFamilyPhrase(phraseId) {
  if (!store.adminPassword) return;
  try {
    await mutateState(docState => {
      docState.familyPhrases = (docState.familyPhrases || []).filter(p => p.id !== phraseId);
    });
    updatePhraseDisplay(false);
    showToast("Frase removida.", "info", 2000);
  } catch {
    showToast("Erro ao remover frase.", "error");
  }
}

export async function addAdminApprovedPhrase(e) {
  e.preventDefault();
  if (!store.adminPassword) return;
  const input = document.getElementById("admDirectPhraseInput");
  if (!input) return;
  const text = input.value.trim().slice(0, 100);
  if (!text) return;

  const auctioneer = (store.state.participants || []).find(p => p.isAuctioneer);
  const authorName = auctioneer ? auctioneer.name : "Leiloeira";

  try {
    let publishedItem = null;
    await mutateState(docState => {
      if (!Array.isArray(docState.familyPhrases)) docState.familyPhrases = [];
      const now = Date.now();
      const newObj = {
        id: "phr_" + now + "_" + Math.floor(Math.random() * 999),
        authorId: auctioneer ? auctioneer.id : "admin",
        authorName,
        text,
        status: "approved",
        createdAt: now,
        approvedAt: now
      };
      docState.familyPhrases.unshift(newObj);
      publishedItem = {
        id: newObj.id,
        text: newObj.text,
        authorName: newObj.authorName,
        triggeredAt: now
      };
      docState.tvSpotlightPhrase = publishedItem;
    });
    if (publishedItem) {
      tvSpotlightPhrase(publishedItem);
    }
    input.value = "";
    updatePhraseDisplay(false);
    playPopSound();
    showToast("Frase publicada e exibida na hora no telão!", "success", 2500);
  } catch {
    showToast("Erro ao publicar frase.", "error");
  }
}

function renderAdminPhrasesSection() {
  const pending = getPendingFamilyPhrases();
  const approved = getApprovedFamilyPhrases();

  const groupTabBtn = document.getElementById("admTab-participantes");
  if (groupTabBtn) {
    groupTabBtn.innerHTML =
      pending.length > 0
        ? `👥 Grupo <span class="ml-0.5 px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold">${pending.length}</span>`
        : "👥 Grupo";
  }

  const badgeEl = document.getElementById("admPhrasesStatusBadge");
  if (badgeEl) {
    if (pending.length > 0) {
      badgeEl.textContent = `⏳ ${pending.length} pendente(s) • ${approved.length} no ar`;
      badgeEl.className =
        "text-[10px] px-2.5 py-0.5 rounded-full bg-amber-400 text-[#240406] font-extrabold shrink-0";
    } else {
      badgeEl.textContent = `✅ ${approved.length} frase(s) no ar`;
      badgeEl.className =
        "text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold shrink-0";
    }
  }

  const pendingEl = document.getElementById("admPhrasesPendingList");
  if (pendingEl) {
    pendingEl.innerHTML = pending.length
      ? pending
          .map(
            p => `
            <div class="bg-amber-950/50 border border-amber-400/50 rounded-xl p-2.5 text-xs space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="text-[11px] font-bold text-amber-300">✍️ ${escapeHTML(p.authorName)}</p>
                  <p class="text-white italic mt-0.5 break-words">“${escapeHTML(p.text)}”</p>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <button type="button" onclick="approveFamilyPhrase('${escapeHTML(p.id)}')"
                  class="flex-1 py-1.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/45 border border-emerald-400/50 text-emerald-200 font-bold transition">
                  ✅ Aprovar e Jogar na TV
                </button>
                <button type="button" onclick="rejectFamilyPhrase('${escapeHTML(p.id)}')"
                  class="flex-1 py-1.5 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-500/40 text-rose-300 font-bold transition">
                  🗑️ Recusar
                </button>
              </div>
            </div>
          `
          )
          .join("")
      : `<p class="text-[11px] text-amber-200/55">Nenhuma frase aguardando aprovação no momento.</p>`;
  }

  const approvedEl = document.getElementById("admPhrasesApprovedList");
  if (approvedEl) {
    approvedEl.innerHTML = approved.length
      ? approved
          .map(
            p => `
            <div class="flex items-center justify-between gap-2 bg-black/40 px-2.5 py-2 rounded-lg border border-white/10 text-xs">
              <p class="min-w-0 text-amber-100/90 break-words">
                <strong class="text-[#f5d77f]">${escapeHTML(p.authorName)}:</strong> “${escapeHTML(p.text)}”
              </p>
              <div class="flex items-center gap-1 shrink-0">
                <button type="button" onclick="spotlightApprovedPhrase('${escapeHTML(p.id)}')" title="Destacar agora no telão"
                  class="px-2 py-1 rounded bg-[#e5b94c]/20 hover:bg-[#e5b94c]/35 border border-[#e5b94c]/45 text-[#f5d77f] text-[11px] font-bold">
                  📺 Destacar
                </button>
                <button type="button" onclick="rejectFamilyPhrase('${escapeHTML(p.id)}')" title="Remover do telão"
                  class="text-rose-400 hover:text-rose-300 px-1.5 py-1">
                  🗑️
                </button>
              </div>
            </div>
          `
          )
          .join("")
      : `<p class="text-[11px] text-amber-200/45">Nenhuma frase aprovada ainda.</p>`;
  }
}

function setAlertVisuals(cardEl, bannerEl, level, prevLevel) {
  if (cardEl) {
    cardEl.dataset.level = level;
    if (level !== prevLevel && (level === "warning" || level === "danger")) {
      cardEl.classList.remove("highlight-card");
      void cardEl.offsetWidth;
      cardEl.classList.add("highlight-card");
    }
  }
  if (bannerEl) {
    bannerEl.dataset.level = level;
  }
}

function renderBalanceThermometer() {
  const d = computeAudienceDistribution();
  const denomP = d.audienceCount || 1;

  document.getElementById("pubGenderSummary").textContent =
    `👥 Público (sem leiloeira): ${d.women} Mulher(es) (${Math.round((d.women / denomP) * 100)}%) • ${d.men} Homem(ns) (${Math.round((d.men / denomP) * 100)}%)${d.unsetP > 0 ? ` • ${d.unsetP} sem definir` : ""}`;

  document.getElementById("barWomen").style.width = `${(d.women / denomP) * 100}%`;
  document.getElementById("barMen").style.width = `${(d.men / denomP) * 100}%`;
  document.getElementById("barUnsetGender").style.width = `${(d.unsetP / denomP) * 100}%`;

  const denomL = d.totalGifts || 1;
  document.getElementById("giftDistSummary").textContent =
    `🎁 Cesta (${d.totalGifts}): ${d.cMenina} Menina • ${d.cMenino} Menino • ${d.cUnissex} Unissex • ${d.cDivertido} Divertido${d.cUnset > 0 ? ` • ${d.cUnset} sem cat.` : ""}`;

  document.getElementById("barGiftMenina").style.width = `${(d.cMenina / denomL) * 100}%`;
  document.getElementById("barGiftMenino").style.width = `${(d.cMenino / denomL) * 100}%`;
  document.getElementById("barGiftUnissex").style.width = `${(d.cUnissex / denomL) * 100}%`;
  document.getElementById("barGiftDivertido").style.width = `${(d.cDivertido / denomL) * 100}%`;
  document.getElementById("barGiftUnset").style.width = `${(d.cUnset / denomL) * 100}%`;

  const cardEl = document.getElementById("balanceThermometerBox");
  const badge = document.getElementById("balanceBadge");
  const advice = document.getElementById("balanceAdviceBox");
  let level = "neutral";

  if (d.audienceCount === 0 || d.totalGifts === 0) {
    badge.textContent = "Aguardando dados";
    badge.className = "text-[11px] px-2.5 py-0.5 rounded-full bg-white/10 text-amber-100 font-bold";
    advice.innerHTML = `<p>Cadastre o perfil dos participantes e os presentes para receber recomendações de equilíbrio.</p>`;
  } else {
    const evalRes = evaluateGenderBalance(d);

    if (evalRes.status === "warning" && evalRes.missing === "fem") {
      level = "warning";
      badge.textContent = "⚠️ DESEQUILÍBRIO";
      badge.className = "text-[11px] px-2.5 py-0.5 rounded-full bg-amber-400 text-[#240406] font-extrabold";
      advice.innerHTML = `
        <p class="font-extrabold uppercase tracking-wide text-amber-300 mb-1">⚠️ Faltam presentes femininos na cesta</p>
        <p>Público: <strong>${d.women} mulheres</strong> vs <strong>${d.men} homens</strong>, mas a cesta tem <strong>${d.cMenina} Menina</strong> vs <strong>${d.cMenino} Menino</strong>. Priorize <strong>👩 Menina</strong> ou <strong>🤝 Unissex</strong>!</p>
      `;
    } else if (evalRes.status === "warning" && evalRes.missing === "masc") {
      level = "warning";
      badge.textContent = "⚠️ DESEQUILÍBRIO";
      badge.className = "text-[11px] px-2.5 py-0.5 rounded-full bg-amber-400 text-[#240406] font-extrabold";
      advice.innerHTML = `
        <p class="font-extrabold uppercase tracking-wide text-amber-300 mb-1">⚠️ Faltam presentes masculinos na cesta</p>
        <p>Público: <strong>${d.men} homens</strong> vs <strong>${d.women} mulheres</strong>, mas a cesta tem <strong>${d.cMenino} Menino</strong> vs <strong>${d.cMenina} Menina</strong>. Inclua mais <strong>👨 Menino</strong> ou <strong>🤝 Unissex</strong>!</p>
      `;
    } else if (d.cUnset > 0 || d.unsetP > 0) {
      level = "neutral";
      badge.textContent = "⏳ Parcial";
      badge.className = "text-[11px] px-2.5 py-0.5 rounded-full bg-white/15 text-amber-100 font-bold";
      advice.innerHTML = `<p>Finalize a classificação dos registros pendentes para ter o diagnóstico completo. Até aqui, a proporção está alinhada.</p>`;
    } else {
      level = "ok";
      badge.textContent = "✅ Equilibrado";
      badge.className = "text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 font-extrabold";
      advice.innerHTML = `
        <p class="font-extrabold uppercase tracking-wide text-emerald-300 mb-0.5">✅ Cesta bem equilibrada</p>
        <p>Proporção alinhada ao grupo (${d.women}M / ${d.men}H) com <strong>${d.cMenina} Menina</strong>, <strong>${d.cMenino} Menino</strong> e <strong>${d.cUnissex + d.cDivertido}</strong> coringas.</p>
      `;
    }
  }

  setAlertVisuals(cardEl, advice, level, lastThermometerLevel);
  lastThermometerLevel = level;
}

// =========================================================================
// 5. SIMULADOR EM TEMPO REAL & CADERNO SECRETO DE IDEIAS
// =========================================================================
export function renderIdeaSimulator() {
  const sim = simulateIdeasBudget(
    store.state,
    store.decryptedCache,
    store.ideasCache,
    store.simulatedIdeaIds
  );

  document.getElementById("simSelectedCount").textContent = `${sim.selectedCount} marcada(s)`;
  document.getElementById("btnClearSimulation").classList.toggle("hidden", sim.selectedCount === 0);

  document.getElementById("simCurrentAvailable").textContent = fmtBRL(sim.currentAvailable);
  document.getElementById("simSimulatedCost").textContent = `- ${fmtBRL(sim.simCost)}`;

  const projEl = document.getElementById("simProjectedAvailable");
  projEl.textContent = fmtBRL(sim.projectedRemaining);
  projEl.className =
    !sim.isOverBudget
      ? "text-xs sm:text-sm font-bold text-emerald-400 mt-0.5"
      : "text-xs sm:text-sm font-bold text-rose-400 mt-0.5";

  const dist = sim.distribution;
  const denom = dist.totalGifts || 1;

  document.getElementById("simGiftDistSummary").textContent =
    `Cesta (${dist.totalGifts}) vs Grupo (${dist.women}M/${dist.men}H): ${dist.cMenina} Fem • ${dist.cMenino} Masc • ${dist.cUnissex} Unis • ${dist.cDivertido} Div`;

  document.getElementById("simBarGiftMenina").style.width = `${(dist.cMenina / denom) * 100}%`;
  document.getElementById("simBarGiftMenino").style.width = `${(dist.cMenino / denom) * 100}%`;
  document.getElementById("simBarGiftUnissex").style.width = `${(dist.cUnissex / denom) * 100}%`;
  document.getElementById("simBarGiftDivertido").style.width = `${(dist.cDivertido / denom) * 100}%`;
  document.getElementById("simBarGiftUnset").style.width = `${(dist.cUnset / denom) * 100}%`;

  const cardEl = document.getElementById("ideaSimulatorBox");
  const badgeEl = document.getElementById("simStatusBadge");
  const adviceEl = document.getElementById("simBalanceAdvice");
  let level = "neutral";

  if (sim.selectedCount === 0) {
    if (badgeEl) {
      badgeEl.textContent = "Aguardando";
      badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-amber-100 font-bold";
    }
    adviceEl.innerHTML = `<p>Toque em <strong>🧮 Simular</strong> nas ideias ao lado para testar o impacto no caixa e no equilíbrio.</p>`;
  } else if (sim.isOverBudget) {
    level = "danger";
    if (badgeEl) {
      badgeEl.textContent = "🚨 SEM SALDO";
      badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-rose-500 text-white font-extrabold";
    }
    adviceEl.innerHTML = `
      <p class="font-extrabold uppercase tracking-wide text-rose-300 mb-0.5">🚨 Estouro de caixa na simulação</p>
      <p>Essa seleção ultrapassa o saldo em mãos em <strong>${fmtBRL(sim.deficit)}</strong>.</p>
    `;
  } else {
    const evalRes = sim.balance;
    if (evalRes.status === "warning" && evalRes.missing === "fem") {
      level = "warning";
      if (badgeEl) {
        badgeEl.textContent = "⚠️ DESEQUILÍBRIO";
        badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-amber-400 text-[#240406] font-extrabold";
      }
      adviceEl.innerHTML = `
        <p class="font-extrabold uppercase tracking-wide text-amber-300 mb-0.5">⚠️ Faltariam presentes femininos</p>
        <p>Cesta ficaria com <strong>${dist.cMenina} Fem</strong> vs <strong>${dist.cMenino} Masc</strong> para um grupo de <strong>${dist.women} mulheres</strong> e <strong>${dist.men} homens</strong>.</p>
      `;
    } else if (evalRes.status === "warning" && evalRes.missing === "masc") {
      level = "warning";
      if (badgeEl) {
        badgeEl.textContent = "⚠️ DESEQUILÍBRIO";
        badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-amber-400 text-[#240406] font-extrabold";
      }
      adviceEl.innerHTML = `
        <p class="font-extrabold uppercase tracking-wide text-amber-300 mb-0.5">⚠️ Faltariam presentes masculinos</p>
        <p>Cesta ficaria com <strong>${dist.cMenino} Masc</strong> vs <strong>${dist.cMenina} Fem</strong> para um grupo de <strong>${dist.men} homens</strong> e <strong>${dist.women} mulheres</strong>.</p>
      `;
    } else {
      level = "ok";
      if (badgeEl) {
        badgeEl.textContent = "✅ Aprovada";
        badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 font-extrabold";
      }
      adviceEl.innerHTML = `
        <p class="font-extrabold uppercase tracking-wide text-emerald-300 mb-0.5">✅ Combinação aprovada</p>
        <p>Cabe no caixa (sobra <strong>${fmtBRL(sim.projectedRemaining)}</strong>) e mantém a proporção com o grupo.</p>
      `;
    }
  }

  setAlertVisuals(cardEl, adviceEl, level, lastSimulatorLevel);
  lastSimulatorLevel = level;
}

export function toggleIdeaSimulation(id) {
  if (store.simulatedIdeaIds.has(id)) {
    store.simulatedIdeaIds.delete(id);
  } else {
    store.simulatedIdeaIds.add(id);
  }
  renderIdeaSimulator();
  renderAdminIdeas();
}

export function clearIdeaSimulation() {
  store.simulatedIdeaIds.clear();
  renderIdeaSimulator();
  renderAdminIdeas();
}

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
    icon = "🛒";
    autoName = "Mercado Livre";
  } else if (host.includes("shopee")) {
    icon = "🛍️";
    autoName = "Shopee";
  } else if (host.includes("amazon")) {
    icon = "📦";
    autoName = "Amazon";
  } else if (host.includes("magazineluiza") || host.includes("magalu")) {
    icon = "💙";
    autoName = "Magalu";
  } else if (host.includes("aliexpress")) {
    icon = "🌏";
    autoName = "AliExpress";
  } else if (host.includes("shein")) {
    icon = "👗";
    autoName = "Shein";
  } else if (host.includes("kabum")) {
    icon = "⚡";
    autoName = "KaBuM!";
  } else if (host.includes("americanas")) {
    icon = "❤️";
    autoName = "Americanas";
  } else if (host.includes("casasbahia")) {
    icon = "🏠";
    autoName = "Casas Bahia";
  } else if (host.includes("boticario")) {
    icon = "✨";
    autoName = "O Boticário";
  } else if (host.includes("natura")) {
    icon = "🌿";
    autoName = "Natura";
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

  const labelCounts = {};
  merged.forEach(m => {
    labelCounts[m.label] = (labelCounts[m.label] || 0) + 1;
  });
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

  container.innerHTML = ideaLinksDraft
    .map((item, idx) => {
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
    })
    .join("");
}

export function addIdeaLinkDraft() {
  const urlInput = document.getElementById("ideaLinkUrlInput");
  const labelInput = document.getElementById("ideaLinkLabelInput");
  const normalized = normalizePurchaseUrl(urlInput.value);

  if (!normalized) {
    showToast("Cole um link válido começando com http:// ou https://", "warning");
    urlInput.focus();
    return;
  }

  if (ideaLinksDraft.some(x => x.url === normalized)) {
    showToast("Este link já foi adicionado nesta ideia!", "warning");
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
}

export function removeIdeaLinkDraft(idx) {
  ideaLinksDraft.splice(idx, 1);
  renderIdeaLinksDraftList();
}

async function persistEncryptedIdeas() {
  if (!store.adminPassword) return;
  const encrypted = await encryptSecret(JSON.stringify(store.ideasCache), store.adminPassword);
  await mutateState(docState => {
    docState.encryptedIdeas = encrypted;
  });
}

export async function addIdeaCategory(e) {
  e.preventDefault();
  if (!store.adminPassword) return;
  const nameInput = document.getElementById("newCategoryName");
  const isDisguiseCb = document.getElementById("newCategoryIsDisguise");
  const name = nameInput.value.trim();
  if (!name) return;

  const isDisguise = isDisguiseCb.checked;
  nameInput.value = "";
  isDisguiseCb.checked = false;

  try {
    await mutateState(docState => {
      if (!Array.isArray(docState.ideaCategories)) {
        docState.ideaCategories = structuredClone(DEFAULT_IDEA_CATEGORIES);
      }
      docState.ideaCategories.push({
        id: "cat_" + Date.now() + "_" + Math.floor(Math.random() * 999),
        name,
        isDisguise,
        core: false
      });
    });
    showToast(`Categoria "${name}" criada!`, "success", 2200);
  } catch {
    showToast("Erro ao criar categoria.", "error");
  }
}

export async function removeIdeaCategory(catId) {
  if (!store.adminPassword) return;
  const cat = (store.state.ideaCategories || []).find(c => c.id === catId);
  if (!cat || cat.core) return;
  if (!confirm(`Remover a categoria "${cat.name}"?`)) return;
  try {
    await mutateState(docState => {
      docState.ideaCategories = (docState.ideaCategories || []).filter(c => c.id !== catId);
    });
  } catch {
    showToast("Erro ao remover categoria.", "error");
  }
}

export async function saveIdea(e) {
  e.preventDefault();
  if (!store.adminPassword) return;

  const pendingUrlEl = document.getElementById("ideaLinkUrlInput");
  const pendingLabelEl = document.getElementById("ideaLinkLabelInput");
  if (pendingUrlEl && pendingUrlEl.value.trim()) {
    const autoUrl = normalizePurchaseUrl(pendingUrlEl.value);
    if (!autoUrl) {
      showToast("O link digitado no campo de URL não é válido.", "warning");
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
  const estPrice = roundMoney(parseFloat(document.getElementById("ideaPriceInput").value) || 0);
  const notes = document.getElementById("ideaNotesInput").value.trim();
  const links = ideaLinksDraft.map(x => ({ url: x.url, label: x.label || "" }));

  if (!title) return;

  const wasEditing = Boolean(editingIdeaId);
  if (editingIdeaId) {
    const idx = store.ideasCache.findIndex(x => x.id === editingIdeaId);
    if (idx >= 0) {
      store.ideasCache[idx] = { ...store.ideasCache[idx], title, categoryId, estPrice, notes, links };
    }
    cancelEditIdea();
  } else {
    store.ideasCache.unshift({
      id: "idea_" + Date.now() + "_" + Math.floor(Math.random() * 999),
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

  try {
    await persistEncryptedIdeas();
    switchIdeasSubSection("lista");
    showToast(wasEditing ? "Ideia atualizada!" : "Ideia salva no caderno!", "success", 2200);
  } catch {
    showToast("Erro ao salvar ideia criptografada.", "error");
  }
}

export function editIdea(id) {
  const idea = store.ideasCache.find(x => x.id === id);
  if (!idea) return;
  editingIdeaId = id;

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
  switchIdeasSubSection("nova");
  document.getElementById("ideaTitleInput").focus();
}

export function cancelEditIdea() {
  editingIdeaId = null;
  ideaLinksDraft = [];
  const form = document.getElementById("ideaForm");
  if (form) form.reset();
  renderIdeaLinksDraftList();
  document.getElementById("ideaFormTitle").textContent = "💡 Anotar Ideia de Presente (Secreto)";
  document.getElementById("ideaSubmitBtn").textContent = "🔐 Salvar Ideia no Caderno";
  document.getElementById("btnCancelEditIdea").classList.add("hidden");
}

export async function deleteIdea(id) {
  if (!confirm("Excluir esta ideia do caderno?")) return;
  if (editingIdeaId === id) cancelEditIdea();
  store.simulatedIdeaIds.delete(id);
  store.ideasCache = store.ideasCache.filter(x => x.id !== id);
  try {
    await persistEncryptedIdeas();
    showToast("Ideia removida.", "info", 2200);
  } catch {
    showToast("Erro ao excluir ideia.", "error");
  }
}

export async function convertIdeaToPurchase(id) {
  const idea = store.ideasCache.find(x => x.id === id);
  if (!idea) return;

  store.simulatedIdeaIds.delete(id);
  idea.purchased = true;
  try {
    await persistEncryptedIdeas();
  } catch {
    showToast("Erro ao atualizar status da ideia.", "error");
  }

  switchAdminTab("presentes");
  cancelEditLot();
  toggleBuyForm(true);

  const nextNum = String((store.state.lots || []).length + 1).padStart(2, "0");
  document.getElementById("lotCode").value = `Presente #${nextNum}`;
  document.getElementById("lotRealName").value = idea.title;
  if (idea.estPrice > 0) {
    document.getElementById("lotRealPrice").value = idea.estPrice;
    autoSelectTier(idea.estPrice);
  }

  document.getElementById("lotAudienceCat").value = mapIdeaCategoryToAudience(
    idea,
    store.state.ideaCategories
  );
  document.getElementById("lotRealPrice").focus();
}

export function renderAdminIdeas() {
  const cats = store.state.ideaCategories || DEFAULT_IDEA_CATEGORIES;
  const catMap = Object.fromEntries(cats.map(c => [c.id, c]));

  const subCountEl = document.getElementById("ideasSubCount");
  if (subCountEl) subCountEl.textContent = store.ideasCache.length;

  renderIdeaSimulator();

  const tagsEl = document.getElementById("ideaCategoriesTags");
  if (tagsEl) {
    tagsEl.innerHTML = cats
      .map(
        c => `
        <span class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border ${c.isDisguise ? "bg-purple-950/60 border-purple-400/40 text-purple-200" : "bg-black/40 border-white/15 text-amber-100"}">
          ${escapeHTML(c.name)}
          ${!c.core ? `<button type="button" onclick="removeIdeaCategory('${escapeHTML(c.id)}')" class="text-rose-400 hover:text-rose-200 font-bold">✕</button>` : ""}
        </span>
      `
      )
      .join("");
  }

  const catSel = document.getElementById("ideaCategorySelect");
  if (catSel) {
    const prevCatVal = catSel.value;
    catSel.innerHTML = cats
      .map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`)
      .join("");
    if (prevCatVal && catMap[prevCatVal]) {
      catSel.value = prevCatVal;
    }
  }

  const filterSel = document.getElementById("filterIdeasCat");
  const prevFilter = (filterSel && filterSel.value) || "all";
  if (filterSel) {
    filterSel.innerHTML =
      `<option value="all">Todas (${store.ideasCache.length})</option>` +
      cats.map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join("");
    filterSel.value = prevFilter;
  }

  const checklistEl = document.getElementById("pollIdeaChecklist");
  if (checklistEl) {
    if (store.ideasCache.length === 0) {
      checklistEl.innerHTML = `<p class="text-amber-200/50">Cadastre ideias na aba Nova Ideia primeiro para marcá-las aqui.</p>`;
    } else {
      checklistEl.innerHTML = store.ideasCache
        .map(idea => {
          const cat = catMap[idea.categoryId] || { name: "Geral", isDisguise: false };
          return `
            <label class="flex items-center justify-between gap-2 px-2 py-1.5 rounded hover:bg-white/5 cursor-pointer">
              <span class="flex items-center gap-2 min-w-0">
                <input type="checkbox" value="${escapeHTML(idea.id)}" class="poll-idea-cb accent-[#e5b94c] shrink-0">
                <span class="truncate text-white font-medium">${escapeHTML(idea.title)}</span>
              </span>
              <span class="shrink-0 text-[10px] px-2 py-0.5 rounded-full ${cat.isDisguise ? "bg-purple-500/20 text-purple-200" : "bg-white/10 text-amber-200"}">
                ${escapeHTML(cat.name)}
              </span>
            </label>
          `;
        })
        .join("");
    }
  }

  const filtered =
    prevFilter === "all"
      ? store.ideasCache
      : store.ideasCache.filter(i => i.categoryId === prevFilter);

  const listEl = document.getElementById("admIdeasList");
  if (!listEl) return;

  if (filtered.length === 0) {
    listEl.innerHTML = `<p class="text-xs text-amber-200/50 py-3">Nenhuma ideia anotada nesta categoria. Toque em <strong>➕ Nova Ideia</strong> acima para cadastrar.</p>`;
    return;
  }

  listEl.innerHTML = filtered
    .map(idea => {
      const cat = catMap[idea.categoryId] || { name: "Sem categoria", isDisguise: false };
      const { links, cleanNotes } = getResolvedIdeaLinks(idea);
      const isSimulated = store.simulatedIdeaIds.has(idea.id);

      const linksHTML =
        links.length > 0
          ? `
        <div class="flex flex-wrap gap-1.5 pt-1.5">
          ${links
            .map(
              lnk => `
            <a href="${escapeHTML(lnk.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHTML(lnk.url)}"
              class="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-lg bg-[#e5b94c]/15 hover:bg-[#e5b94c]/25 border border-[#e5b94c]/45 text-[#f5d77f] text-[11px] font-semibold transition">
              <span class="shrink-0">${lnk.icon}</span>
              <span class="truncate">${escapeHTML(lnk.displayLabel)}</span>
              <span class="shrink-0 text-[10px] opacity-80">↗</span>
            </a>
          `
            )
            .join("")}
        </div>
      `
          : "";

      return `
        <div class="bg-black/40 p-3 rounded-xl border ${isSimulated ? "border-[#e5b94c] ring-1 ring-[#e5b94c]/40" : idea.purchased ? "border-emerald-500/40 opacity-85" : "border-white/10"} space-y-2 text-xs transition">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-bold text-white text-sm break-words">${escapeHTML(idea.title)}</span>
                <span class="text-[10px] px-2 py-0.5 rounded-full ${cat.isDisguise ? "bg-purple-500/20 text-purple-200" : "bg-[#e5b94c]/20 text-[#f5d77f]"}">
                  ${escapeHTML(cat.name)}
                </span>
                ${idea.purchased ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">✅ Já Comprado</span>` : ""}
              </div>
              ${idea.estPrice > 0 ? `<p class="text-emerald-300/90 font-semibold mt-0.5">Estimativa: ${fmtBRL(idea.estPrice)}</p>` : `<p class="text-amber-200/50 text-[11px] mt-0.5">Sem preço estimado</p>`}
              ${cleanNotes ? `<p class="text-amber-100/75 italic mt-1 break-words">📝 ${escapeHTML(cleanNotes)}</p>` : ""}
              ${linksHTML}
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" onclick="editIdea('${escapeHTML(idea.id)}')" title="Editar ideia e links" class="px-2 py-1 rounded bg-white/10 text-amber-200 hover:bg-white/20">✏️</button>
              <button type="button" onclick="deleteIdea('${escapeHTML(idea.id)}')" title="Excluir ideia" class="px-2 py-1 rounded bg-rose-950/70 text-rose-300 hover:bg-rose-900">✕</button>
            </div>
          </div>
          ${
            !cat.isDisguise && !idea.purchased
              ? `
            <div class="flex items-center gap-2 flex-wrap pt-1 border-t border-white/10">
              <button type="button" onclick="toggleIdeaSimulation('${escapeHTML(idea.id)}')"
                class="text-[11px] px-2.5 py-1 rounded-lg font-semibold border transition ${isSimulated ? "gold-btn" : "bg-white/10 hover:bg-white/20 border-[#e5b94c]/40 text-[#f5d77f]"}">
                ${isSimulated ? "✅ Simulando no Caixa" : "🧮 Simular"}
              </button>
              <button type="button" onclick="convertIdeaToPurchase('${escapeHTML(idea.id)}')"
                class="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-600/25 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/40 font-semibold">
                🛍️ Virou Compra Real →
              </button>
            </div>
          `
              : ""
          }
        </div>
      `;
    })
    .join("");
}

// =========================================================================
// 6. ENQUETE CAMUFLADA (ADMIN)
// =========================================================================
export function addPollExtraDraft() {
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
}

export function removePollExtraDraft(idx) {
  pollExtraDrafts.splice(idx, 1);
  renderPollExtraDrafts();
}

function renderPollExtraDrafts() {
  const el = document.getElementById("pollExtraDraftList");
  if (!el) return;
  el.innerHTML = pollExtraDrafts
    .map(
      (item, idx) => `
      <span class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-black/50 border border-[#e5b94c]/30 text-amber-100 max-w-full">
        <span class="truncate">${escapeHTML(item.label)}</span>
        <span class="text-[10px] text-amber-300/70 shrink-0">(${item.isDisguise ? "Disfarce" : "Real"})</span>
        <button type="button" onclick="removePollExtraDraft(${idx})" class="text-rose-400 font-bold shrink-0">✕</button>
      </span>
    `
    )
    .join("");
}

export async function launchPoll() {
  if (!store.adminPassword) return;
  if (store.state.activePoll && !confirm("Já existe uma enquete ativa. Deseja substituir pela nova?")) {
    return;
  }

  const question =
    document.getElementById("pollQuestionInput").value.trim() || "🎯 Qual destes você escolheria?";
  const cats = store.state.ideaCategories || DEFAULT_IDEA_CATEGORIES;
  const catMap = Object.fromEntries(cats.map(c => [c.id, c]));

  const selectedIdeaIds = Array.from(document.querySelectorAll(".poll-idea-cb:checked")).map(
    cb => cb.value
  );
  const publicOptions = [];
  const metaMap = {};

  selectedIdeaIds.forEach((ideaId, idx) => {
    const idea = store.ideasCache.find(i => i.id === ideaId);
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
    showToast("Selecione ou adicione pelo menos 2 opções para lançar a enquete.", "warning");
    return;
  }

  for (let i = publicOptions.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [publicOptions[i], publicOptions[j]] = [publicOptions[j], publicOptions[i]];
  }

  try {
    const encryptedMeta = await encryptSecret(JSON.stringify(metaMap), store.adminPassword);
    store.pollMetaCache = metaMap;
    pollExtraDrafts = [];
    renderPollExtraDrafts();

    const newPoll = {
      id: "poll_" + Date.now(),
      question,
      createdAt: Date.now(),
      options: publicOptions,
      votes: {},
      encryptedMeta
    };

    await mutateState(docState => {
      docState.activePoll = newPoll;
    });
    showToast("Enquete lançada no site!", "success");
  } catch {
    showToast("Erro ao lançar enquete.", "error");
  }
}

export async function closeActivePoll() {
  if (!store.adminPassword) return;
  if (!confirm("Encerrar e remover a enquete atual da tela dos participantes?")) return;
  store.pollMetaCache = {};
  try {
    await mutateState(docState => {
      docState.activePoll = null;
    });
    showToast("Enquete encerrada.", "info", 2200);
  } catch {
    showToast("Erro ao encerrar enquete.", "error");
  }
}

function renderAdminPollSection() {
  const badge = document.getElementById("pollStatusBadge");
  const activeBox = document.getElementById("activePollAdminBox");
  const poll = store.state.activePoll;
  if (!badge || !activeBox) return;

  if (!poll) {
    badge.textContent = "Nenhuma ativa";
    badge.className = "text-[10px] px-2.5 py-1 rounded-full bg-white/10 text-amber-200 font-semibold shrink-0";
    activeBox.classList.add("hidden");
    return;
  }

  badge.textContent = "🟢 Ativa no site";
  badge.className =
    "text-[10px] px-2.5 py-1 rounded-full bg-emerald-500/25 text-emerald-300 font-bold shrink-0";
  activeBox.classList.remove("hidden");

  document.getElementById("admPollQuestion").textContent = poll.question;

  const votesObj = poll.votes || {};
  const voterKeys = Object.keys(votesObj);
  const participants = store.state.participants || [];
  document.getElementById("admPollParticipation").textContent =
    `${voterKeys.length} de ${participants.length} participante(s) já responderam`;

  const scored = (poll.options || [])
    .map(opt => {
      let total = 0;
      let wVotes = 0;
      let mVotes = 0;
      const voterNames = [];
      voterKeys.forEach(vKey => {
        const chosen = votesObj[vKey] || [];
        if (chosen.includes(opt.id)) {
          total++;
          const person = participants.find(
            p => p.id === vKey || p.name.toLowerCase() === vKey.toLowerCase()
          );
          const displayName = person ? person.name : vKey;
          voterNames.push(displayName);
          if (person && !person.isAuctioneer) {
            if (person.gender === "F") wVotes++;
            else if (person.gender === "M") mVotes++;
          }
        }
      });
      const meta = store.pollMetaCache[opt.id] || { isDisguise: false, categoryName: "" };
      const approvalPct = voterKeys.length > 0 ? Math.round((total / voterKeys.length) * 100) : 0;
      return { ...opt, total, wVotes, mVotes, voterNames, approvalPct, meta };
    })
    .sort((a, b) => b.total - a.total);

  document.getElementById("admPollResultsList").innerHTML = scored
    .map((item, rank) => {
      const isTopReal = rank === 0 && !item.meta.isDisguise && item.total > 0;
      return `
        <div class="bg-black/45 p-2.5 rounded-lg border ${item.meta.isDisguise ? "border-purple-500/30 opacity-75" : isTopReal ? "border-[#e5b94c]" : "border-white/10"} text-xs space-y-1">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5 flex-wrap min-w-0">
              <span class="font-bold text-white break-words">${escapeHTML(item.label)}</span>
              <span class="text-[10px] px-1.5 py-0.5 rounded ${item.meta.isDisguise ? "bg-purple-500/25 text-purple-200" : "bg-emerald-500/20 text-emerald-300"}">
                ${item.meta.isDisguise ? "🎭 Disfarce (Ignorar)" : `⭐ ${escapeHTML(item.meta.categoryName || "Candidato")}`}
              </span>
            </div>
            <span class="shrink-0 font-bold text-[#f5d77f]">${item.total} voto(s) (${item.approvalPct}%)</span>
          </div>
          <div class="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div style="width: ${item.approvalPct}%" class="h-full ${item.meta.isDisguise ? "bg-purple-400" : "bg-[#e5b94c]"}"></div>
          </div>
          <p class="text-[11px] text-amber-200/75 break-words">
            👩 ${item.wVotes} Mulher(es) • 👨 ${item.mVotes} Homem(ns)
            ${item.voterNames.length > 0 ? ` — <em>${item.voterNames.map(escapeHTML).join(", ")}</em>` : ""}
          </p>
        </div>
      `;
    })
    .join("");
}

// =========================================================================
// 7. PRESENTES COMPRADOS (CADASTRO, EDIÇÃO & CANCELAMENTO REVERSÍVEL)
// =========================================================================
export function autoSelectTier(val) {
  const price = parseFloat(val);
  const tierSelect = document.getElementById("lotTier");
  if (!tierSelect || Number.isNaN(price) || price <= 0) return;

  if (price <= 35) tierSelect.value = "$";
  else if (price <= 75) tierSelect.value = "$$";
  else tierSelect.value = "$$$";
}

export function editLot(id) {
  if (!store.adminPassword) return;
  const lot = (store.state.lots || []).find(x => x.id === id);
  const dec = store.decryptedCache[id];
  if (!lot || !dec) return;

  editingLotId = id;
  toggleBuyForm(true);

  document.getElementById("lotCode").value = lot.code || "";
  document.getElementById("lotRealName").value = dec.realName || "";
  document.getElementById("lotRealPrice").value = dec.realPrice || "";
  document.getElementById("lotAudienceCat").value = dec.audienceCat || "unissex";
  document.getElementById("lotTier").value = lot.tier || "$$";
  document.getElementById("lotHint").value = lot.hint || "";

  const clues = (lot.clues || []).map(normalizeClueText);
  document.querySelectorAll(".clue-cb").forEach(cb => {
    cb.checked = clues.includes(cb.value);
  });

  document.getElementById("lotFormTitle").textContent = `✏️ Editando: ${lot.code}`;
  document.getElementById("lotSubmitBtn").textContent = "💾 Salvar Alterações";
  document.getElementById("btnCancelEdit").classList.remove("hidden");
  document.getElementById("lotFormSection").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

export function cancelEditLot() {
  editingLotId = null;
  const form = document.getElementById("lotForm");
  if (form) form.reset();
  const titleEl = document.getElementById("lotFormTitle");
  const submitBtn = document.getElementById("lotSubmitBtn");
  const cancelBtn = document.getElementById("btnCancelEdit");
  if (titleEl) titleEl.textContent = "🎁 Registrar Nova Compra (Presente Secreto)";
  if (submitBtn) submitBtn.textContent = "🔐 Salvar Presente Criptografado";
  if (cancelBtn) cancelBtn.classList.add("hidden");
  toggleBuyForm(false);
}

export async function quickSetLotAudience(lotId, audienceCat) {
  if (!store.adminPassword || !audienceCat) return;
  const dec = store.decryptedCache[lotId];
  if (!dec) return;

  const updatedSecret = { ...dec, audienceCat };
  try {
    const encryptedPayload = await encryptSecret(
      JSON.stringify(updatedSecret),
      store.adminPassword
    );
    store.decryptedCache[lotId] = updatedSecret;

    await mutateState(docState => {
      const lot = (docState.lots || []).find(x => x.id === lotId);
      if (!lot) return false;
      lot.encryptedPayload = encryptedPayload;
      if (docState.revealed && isLotActive(lot) && lot.revealedData) {
        lot.revealedData = updatedSecret;
      }
    });
    showToast("Perfil do presente atualizado!", "success", 2000);
  } catch {
    showToast("Erro ao classificar presente.", "error");
  }
}

export async function saveLot(e) {
  e.preventDefault();
  if (!store.adminPassword) return;
  const code = document.getElementById("lotCode").value.trim();
  const realName = document.getElementById("lotRealName").value.trim();
  const realPrice = roundMoney(parseFloat(document.getElementById("lotRealPrice").value) || 0);
  const audienceCat = document.getElementById("lotAudienceCat").value || "unissex";
  const tier = document.getElementById("lotTier").value;
  const hint = document.getElementById("lotHint").value.trim();
  const clues = Array.from(document.querySelectorAll(".clue-cb:checked")).map(cb =>
    normalizeClueText(cb.value)
  );

  if (editingLotId) {
    const priceCheck = previewLotPriceChange(
      store.state,
      editingLotId,
      realPrice,
      store.decryptedCache
    );
    if (priceCheck.requiresWarning && !confirm(priceCheck.confirmMessage)) {
      return;
    }
  } else {
    const fin = computeFinancialStats();
    const nextAvailable = roundMoney(fin.available - realPrice);
    if (realPrice > 0 && nextAvailable < 0) {
      const proceed = confirm(
        `Registrar "${code}" por ${fmtBRL(realPrice)} deixará o caixa NEGATIVO em ${fmtBRL(Math.abs(nextAvailable))}.\n\nDeseja salvar mesmo assim?`
      );
      if (!proceed) return;
    }
  }

  const secretObj = { realName, realPrice, audienceCat };

  try {
    const encryptedPayload = await encryptSecret(JSON.stringify(secretObj), store.adminPassword);

    if (editingLotId) {
      const targetId = editingLotId;
      store.decryptedCache[targetId] = secretObj;
      cancelEditLot();

      await mutateState(docState => {
        const idx = (docState.lots || []).findIndex(x => x.id === targetId);
        if (idx >= 0) {
          const targetLot = docState.lots[idx];
          docState.lots[idx] = {
            ...targetLot,
            code,
            tier,
            clues,
            hint,
            encryptedPayload,
            revealedData: docState.revealed && isLotActive(targetLot) ? secretObj : null
          };
        }
        if (docState.revealed) {
          const updatedFin = computeFinancialStats(docState, store.decryptedCache);
          docState.financialSummary = {
            collected: updatedFin.cash,
            spent: updatedFin.spent,
            balance: updatedFin.available
          };
        }
      });
      showToast("Presente atualizado com sucesso!", "success");
    } else {
      const now = Date.now();
      const id = "l_" + now + "_" + Math.floor(Math.random() * 999);
      store.decryptedCache[id] = secretObj;
      e.target.reset();
      toggleBuyForm(false);

      await mutateState(docState => {
        if (!Array.isArray(docState.lots)) docState.lots = [];
        docState.lots.push({
          id,
          code,
          status: LOT_STATUS.ACTIVE,
          tier,
          clues,
          hint,
          encryptedPayload,
          createdAt: now,
          lastActivityAt: now,
          revealedData: docState.revealed ? secretObj : null,
          interested: [],
          votes: {},
          guesses: []
        });
        if (docState.revealed) {
          const updatedFin = computeFinancialStats(docState, store.decryptedCache);
          docState.financialSummary = {
            collected: updatedFin.cash,
            spent: updatedFin.spent,
            balance: updatedFin.available
          };
        }
      });
      showToast("Novo presente criptografado e salvo!", "success");
    }
  } catch {
    showToast("Erro ao salvar presente.", "error");
  }
}

export async function cancelLot(id) {
  if (!store.adminPassword) return;
  const preview = previewCancelLot(store.state, id, store.decryptedCache);
  if (!preview.ok) return;
  if (!confirm(preview.confirmMessage)) return;

  if (editingLotId === id) cancelEditLot();

  try {
    await mutateState(docState => {
      const res = applyLotStatusTransition(docState, id, LOT_STATUS.CANCELLED);
      if (!res.changed) return false;
      res.lot.revealedData = null;
      if (docState.revealed) {
        const updatedFin = computeFinancialStats(docState, store.decryptedCache);
        docState.financialSummary = {
          collected: updatedFin.cash,
          spent: updatedFin.spent,
          balance: updatedFin.available
        };
      }
    });
    showToast(
      `Presente cancelado e ${fmtBRL(preview.price)} estornado ao caixa!`,
      "info",
      2800
    );
  } catch {
    showToast("Erro ao cancelar presente.", "error");
  }
}

export async function restoreLot(id) {
  if (!store.adminPassword) return;
  const preview = previewRestoreLot(store.state, id, store.decryptedCache);
  if (!preview.ok) return;
  if (!confirm(preview.confirmMessage)) return;

  try {
    await mutateState(docState => {
      const res = applyLotStatusTransition(docState, id, LOT_STATUS.ACTIVE);
      if (!res.changed) return false;
      if (docState.revealed) {
        res.lot.revealedData = store.decryptedCache[id] || null;
        const updatedFin = computeFinancialStats(docState, store.decryptedCache);
        docState.financialSummary = {
          collected: updatedFin.cash,
          spent: updatedFin.spent,
          balance: updatedFin.available
        };
      }
    });
    showToast(
      `Presente restaurado para a vitrine (${fmtBRL(preview.price)})!`,
      "success",
      2800
    );
  } catch {
    showToast("Erro ao restaurar presente.", "error");
  }
}

// Mantido como alias retrocompatível
export const removeLot = cancelLot;

// =========================================================================
// 8. RENDERIZAÇÃO COMPLETA DO PAINEL DA LEILOEIRA
// =========================================================================
export function renderAdminView() {
  if (!store.adminPassword) return;

  const participants = store.state.participants || [];
  const lots = store.state.lots || [];
  const { activeLots, cancelledLots } = splitLotsByStatus(lots);
  const donations = store.state.donations || [];
  const fin = computeFinancialStats();

  document.getElementById("countdownEnabledInput").checked = store.state.countdownEnabled !== false;
  document.getElementById("auctionDateTimeInput").value =
    store.state.auctionDateTime || "2026-12-24T22:00";

  document.getElementById("feeInput").value = store.state.fee;
  document.getElementById("admCash").textContent = fmtBRL(fin.cash);
  document.getElementById("admProjected").textContent = fmtBRL(fin.projected);
  document.getElementById("admSpent").textContent = fmtBRL(fin.spent);
  document.getElementById("admAvailable").textContent = fmtBRL(fin.available);

  document.getElementById("admCashBreakdown").textContent =
    `Inscrições pagas: ${fmtBRL(fin.feesCollected)} (${fin.paidCount}/${fin.eligibleCount}) + Doações: ${fmtBRL(fin.donationsTotal)} • Leiloeira isenta`;

  const buySummaryText = document.getElementById("buySummaryBarText");
  if (buySummaryText) {
    buySummaryText.textContent = `${activeLots.length} ativo(s) • Gasto: ${fmtBRL(fin.spent)} • Livre: ${fmtBRL(fin.available)}`;
  }

  document.getElementById("admDonationsTotal").textContent = fmtBRL(fin.donationsTotal);
  document.getElementById("admDonationsList").innerHTML = donations.length
    ? donations
        .map(
          d => `
          <div class="flex items-center justify-between gap-2 bg-black/40 px-3 py-2 rounded-lg border border-emerald-500/25 text-xs">
            <div class="min-w-0">
              <p class="font-bold text-white truncate">💝 ${escapeHTML(d.donorName)} — <span class="text-emerald-300">${fmtBRL(d.amount)}</span></p>
              ${d.note ? `<p class="text-[11px] text-amber-200/70 truncate">${escapeHTML(d.note)}</p>` : ""}
            </div>
            <button type="button" onclick="removeDonation('${escapeHTML(d.id)}')" title="Remover doação" class="shrink-0 text-rose-400 hover:text-rose-300 px-1.5 py-1">✕</button>
          </div>
        `
        )
        .join("")
    : `<p class="text-xs text-amber-200/50">Nenhuma doação extra registrada ainda.</p>`;

  const btnRev = document.getElementById("btnRevealAll");
  btnRev.textContent = store.state.revealed
    ? "🔒 Ocultar Novamente (Voltar ao Modo Misterioso)"
    : "🎉 Encerrar Brincadeira e Revelar Prestação de Contas";

  renderBalanceThermometer();
  renderAdminPhrasesSection();

  const unsetPCount = participants.filter(p => !p.isAuctioneer && !p.gender).length;
  const unsetPAlert = document.getElementById("unsetGenderAlert");
  if (unsetPCount > 0) {
    document.getElementById("unsetGenderCount").textContent = unsetPCount;
    unsetPAlert.classList.remove("hidden");
  } else {
    unsetPAlert.classList.add("hidden");
  }

  document.getElementById("admParticipantsList").innerHTML = participants.length
    ? participants
        .map(p => {
          const gLabel = p.gender === "F" ? "👩 Fem" : p.gender === "M" ? "👨 Masc" : "⚪ Definir";
          const gClass =
            p.gender === "F"
              ? "bg-pink-500/20 text-pink-200 border-pink-400/40"
              : p.gender === "M"
              ? "bg-sky-500/20 text-sky-200 border-sky-400/40"
              : "bg-white/10 text-amber-200 border-amber-400/40 animate-pulse";

          const roleBadge = p.isAuctioneer
            ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-[#e5b94c]/25 text-[#f5d77f] border border-[#e5b94c]/50 font-bold shrink-0">👑 Leiloeira</span>`
            : "";

          const paymentControl = p.isAuctioneer
            ? `<span class="px-2 py-1 rounded text-[11px] bg-[#e5b94c]/15 text-[#f5d77f] border border-[#e5b94c]/30 font-semibold whitespace-nowrap">🎟️ Isenta</span>`
            : `<button type="button" onclick="togglePaid('${escapeHTML(p.id)}')" class="px-2 py-1 rounded font-semibold whitespace-nowrap ${p.paid ? "bg-emerald-600/30 text-emerald-300 border border-emerald-500/40" : "bg-amber-600/20 text-amber-300 border border-amber-500/40"}">
                ${p.paid ? "✅ Pago" : "⏳ Pendente"}
              </button>`;

          return `
            <div class="flex items-center justify-between gap-2 bg-black/40 px-3 py-2 rounded-lg border ${p.isAuctioneer ? "border-[#e5b94c]/50" : "border-white/10"} text-xs flex-wrap sm:flex-nowrap">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="font-medium truncate">${escapeHTML(p.name)}</span>
                ${roleBadge}
              </div>
              <div class="flex items-center gap-1.5 shrink-0 ml-auto">
                <button type="button" onclick="toggleAuctioneer('${escapeHTML(p.id)}')" title="Definir ou remover papel de Leiloeira"
                  class="px-2 py-1 rounded border font-semibold whitespace-nowrap ${p.isAuctioneer ? "bg-[#e5b94c]/30 text-[#fff3c4] border-[#e5b94c]" : "bg-white/5 text-amber-200/70 border-white/15 hover:bg-white/10"}">
                  👑
                </button>
                ${
                  !p.isAuctioneer
                    ? `
                  <button type="button" onclick="cycleParticipantGender('${escapeHTML(p.id)}')" title="Toque para alternar sexo" class="px-2 py-1 rounded border font-semibold whitespace-nowrap ${gClass}">
                    ${gLabel}
                  </button>
                `
                    : ""
                }
                ${paymentControl}
                <button type="button" onclick="removeParticipant('${escapeHTML(p.id)}')" class="text-rose-400 hover:text-rose-300 px-1">✕</button>
              </div>
            </div>
          `;
        })
        .join("")
    : `<p class="text-xs text-amber-200/50">Nenhum participante cadastrado ainda.</p>`;

  renderAdminIdeas();
  renderAdminPollSection();
  syncBuyFormCollapseUI();

  const unsetLotsCount = activeLots.filter(
    l => !(store.decryptedCache[l.id] || {}).audienceCat
  ).length;
  const unsetLotAlert = document.getElementById("unsetLotCatAlert");
  if (unsetLotsCount > 0) {
    document.getElementById("unsetLotCatCount").textContent = unsetLotsCount;
    unsetLotAlert.classList.remove("hidden");
  } else {
    unsetLotAlert.classList.add("hidden");
  }

  document.getElementById("admLotsList").innerHTML = activeLots.length
    ? [...activeLots]
        .reverse()
        .map(l => {
          const dec = store.decryptedCache[l.id] || {
            realName: "Erro ao abrir",
            realPrice: 0,
            audienceCat: ""
          };
          const catBadge = dec.audienceCat
            ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-amber-100">${AUDIENCE_LABELS[dec.audienceCat] || dec.audienceCat}</span>`
            : `<select onchange="quickSetLotAudience('${escapeHTML(l.id)}', this.value)" class="text-[10px] bg-amber-950 border border-amber-400/60 text-amber-200 rounded px-1.5 py-0.5">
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
                <button type="button" onclick="editLot('${escapeHTML(l.id)}')" class="text-amber-300 hover:text-amber-200 bg-amber-500/10 border border-amber-500/30 px-2 py-1 rounded-lg whitespace-nowrap">✏️ Editar</button>
                <button type="button" onclick="cancelLot('${escapeHTML(l.id)}')" class="text-rose-300 hover:text-rose-200 bg-rose-950/70 border border-rose-500/35 px-2 py-1 rounded-lg whitespace-nowrap">🗑️ Cancelar</button>
              </div>
            </div>
          `;
        })
        .join("")
    : `<p class="text-xs text-amber-200/50">Nenhum presente ativo na vitrine.</p>`;

  const cancelledWrapper = document.getElementById("admCancelledLotsSection");
  const cancelledCountEl = document.getElementById("admCancelledLotsCount");
  const cancelledListEl = document.getElementById("admCancelledLotsList");
  if (cancelledWrapper && cancelledListEl) {
    if (cancelledLots.length > 0) {
      cancelledWrapper.classList.remove("hidden");
      if (cancelledCountEl) cancelledCountEl.textContent = cancelledLots.length;
      cancelledListEl.innerHTML = [...cancelledLots]
        .reverse()
        .map(l => {
          const dec = store.decryptedCache[l.id] || {
            realName: "Item cancelado",
            realPrice: 0
          };
          return `
            <div class="flex items-center justify-between gap-2 bg-black/45 px-3 py-2.5 rounded-xl border border-rose-500/30 text-xs opacity-90">
              <div class="min-w-0 space-y-0.5">
                <p class="font-bold text-rose-200 truncate line-through">${escapeHTML(l.code)} <span class="text-[10px] font-normal">(${escapeHTML(l.tier)})</span></p>
                <p class="text-amber-100/80 truncate">🔓 ${escapeHTML(dec.realName)} — <span class="text-emerald-300 font-semibold">${fmtBRL(dec.realPrice)} estornado</span></p>
              </div>
              <button type="button" onclick="restoreLot('${escapeHTML(l.id)}')"
                class="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/45 text-emerald-200 font-bold whitespace-nowrap transition">
                ♻️ Restaurar
              </button>
            </div>
          `;
        })
        .join("");
    } else {
      cancelledWrapper.classList.add("hidden");
      cancelledListEl.innerHTML = "";
    }
  }
}

// Exposição global garantida para os handlers inline
window.cancelLot = cancelLot;
window.restoreLot = restoreLot;
window.spotlightApprovedPhrase = spotlightApprovedPhrase;
window.confirmParticipantRemoval = confirmParticipantRemoval;
window.closeParticipantRemovalModal = closeParticipantRemovalModal;