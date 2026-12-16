// =========================================================================
// ABA 2 DO PAINEL: PARTICIPANTES, FRASES DA FAMÍLIA & TERMÔMETRO DE EQUILÍBRIO
// =========================================================================
import {
  store,
  mutateState,
  computeAudienceDistribution,
  getApprovedFamilyPhrases,
  getPendingFamilyPhrases,
  PHRASE_MOODS,
  PHRASE_THEME_PRESETS,
  countPhraseReactions,
  DEFAULT_BLOCKED_TERMS,
  checkPhraseProfanity
} from "./firebase-store.js?v=20261207";
import {
  evaluateGenderBalance,
  previewParticipantRemoval,
  previewPaymentReversal,
  applyParticipantRemoval
} from "./finance-engine.js?v=20261207";
import {
  fmtBRL,
  escapeHTML,
  showToast,
  showAppConfirm,
  setCurrentUser,
  updatePhraseDisplay
} from "./ui-helpers.js?v=20261207";
import { playPopSound } from "./sounds.js?v=20261207";
import { tvSpotlightPhrase } from "./tv-mode.js?v=20261207";
import { triggerFullRender, setAlertVisuals } from "./admin-context.js?v=20261207";

let lastThermometerLevel = "neutral";
let pendingRemovalParticipantId = null;
let adminPhraseAuthorFilter = "all";
let adminPhraseSearchQuery = "";
let profanityModalTab = "extras";
let profanityModalSearch = "";

function getPhraseAuthorKey(p) {
  if (!p) return "anon";
  if (p.authorId) return `id:${p.authorId}`;
  const name = String(p.authorName || "família").trim().toLowerCase();
  return `name:${name}`;
}

function formatPhraseTime(ts) {
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) return "";
  try {
    return new Date(num).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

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
    if (rev.requiresConfirmation) {
      const ok = await showAppConfirm({
        icon: "💸",
        kicker: "Impacto no Caixa",
        title: `Desmarcar pagamento de ${person.name}?`,
        message: rev.confirmMessage,
        confirmText: "Sim, desmarcar",
        cancelText: "Manter pago",
        tone: "warning"
      });
      if (!ok) return;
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
    if (rev.requiresConfirmation) {
      const ok = await showAppConfirm({
        icon: "👑",
        kicker: "Isenção da Leiloeira",
        title: `Definir ${target.name} como Leiloeira?`,
        message: rev.confirmMessage,
        confirmText: "Confirmar Leiloeira",
        cancelText: "Cancelar",
        tone: "warning"
      });
      if (!ok) return;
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
    const ok = await showAppConfirm({
      icon: "👤",
      kicker: "Lista de Participantes",
      title: `Remover ${preview.participantName}?`,
      message: preview.confirmMessage,
      confirmText: "Remover participante",
      cancelText: "Cancelar",
      tone: "danger"
    });
    if (!ok) return;
    await executeParticipantRemoval(id, "refund");
    return;
  }

  const modal = document.getElementById("participantRemovalModal");
  if (!modal) {
    const keepAsDonation = await showAppConfirm({
      icon: "💝",
      kicker: "Participante Pagante",
      title: `Saída de ${preview.participantName}`,
      message: `"${preview.participantName}" já pagou ${fmtBRL(preview.refundAmount)}.\nDeseja manter esse valor no caixa como Doação ao removê-lo(a)?`,
      confirmText: "Manter como doação",
      cancelText: "Cancelar",
      tone: "warning"
    });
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

function getMoodMeta(moodId) {
  return PHRASE_MOODS[moodId] || PHRASE_MOODS.resenha;
}

export async function toggleAutoApprovePhrases() {
  if (!store.adminPassword) return;
  const nextAuto = !Boolean(store.state.autoApprovePhrases);
  const pending = getPendingFamilyPhrases();

  let approvePendingNow = false;
  if (nextAuto && pending.length > 0) {
    approvePendingNow = await showAppConfirm({
      icon: "⚡",
      kicker: "Liberação Automática",
      title: `Liberar ${pending.length} recado(s) na fila também?`,
      message:
        `Há ${pending.length} recado(s) aguardando moderação.\n` +
        `Você pode aprovar todos agora para já aparecerem no telão ou liberar apenas os próximos.`,
      confirmText: "Liberar pendentes agora",
      cancelText: "Só os próximos",
      tone: "warning"
    });
  }

  try {
    let spotlightItem = null;
    await mutateState(docState => {
      docState.autoApprovePhrases = nextAuto;
      if (nextAuto && approvePendingNow && Array.isArray(docState.familyPhrases)) {
        const now = Date.now();
        let newest = null;
        docState.familyPhrases.forEach(item => {
          if (item && item.status === "pending") {
            item.status = "approved";
            item.approvedAt = now;
            newest = item;
          }
        });
        if (newest) {
          spotlightItem = {
            id: newest.id,
            text: newest.text,
            authorName: newest.authorName,
            mood: newest.mood || "resenha",
            triggeredAt: now
          };
          docState.tvSpotlightPhrase = spotlightItem;
        }
      }
    });

    if (spotlightItem) {
      tvSpotlightPhrase(spotlightItem);
    }
    updatePhraseDisplay(false);
    playPopSound();
    showToast(
      nextAuto
        ? approvePendingNow
          ? "⚡ Liberação Automática ativada e fila liberada no telão!"
          : "⚡ Liberação Automática ativada! Os novos recados vão direto pro telão."
        : "🛡️ Moderação Manual ativada! Novos recados aguardam sua aprovação.",
      nextAuto ? "success" : "info",
      3200
    );
  } catch {
    showToast("Erro ao alternar modo de liberação das frases.", "error");
  }
}

export async function setPhrasePromptTheme(themeOrIdx) {
  if (!store.adminPassword) return;
  const raw =
    typeof themeOrIdx === "number"
      ? PHRASE_THEME_PRESETS[themeOrIdx] || ""
      : String(themeOrIdx || "");
  const clean = raw.trim().slice(0, 90);
  if (!clean) return;

  try {
    await mutateState(docState => {
      docState.phrasePromptTheme = clean;
    });
    const input = document.getElementById("admPhraseThemeInput");
    if (input) input.value = clean;
    playPopSound();
    showToast("🎯 Tema do Momento ativado na TV e no celular dos convidados!", "success", 2600);
  } catch {
    showToast("Erro ao ativar Tema do Momento.", "error");
  }
}

export async function savePhrasePromptTheme(e) {
  if (e && typeof e.preventDefault === "function") e.preventDefault();
  if (!store.adminPassword) return;
  const input = document.getElementById("admPhraseThemeInput");
  if (!input) return;
  const clean = input.value.trim().slice(0, 90);
  if (!clean) {
    await clearPhrasePromptTheme();
    return;
  }
  await setPhrasePromptTheme(clean);
}

export async function clearPhrasePromptTheme() {
  if (!store.adminPassword) return;
  try {
    await mutateState(docState => {
      docState.phrasePromptTheme = "";
    });
    const input = document.getElementById("admPhraseThemeInput");
    if (input) input.value = "";
    showToast("Tema do Momento removido da TV e do mural.", "info", 2200);
  } catch {
    showToast("Erro ao remover Tema do Momento.", "error");
  }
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
        mood: item.mood || "resenha",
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
      if (docState.tvSpotlightPhrase && docState.tvSpotlightPhrase.id === phraseId) {
        docState.tvSpotlightPhrase = null;
      }
    });
    updatePhraseDisplay(false);
    showToast("Frase removida do mural e do telão.", "info", 2200);
  } catch {
    showToast("Erro ao remover frase.", "error");
  }
}

export function setAdminPhraseAuthorFilter(val) {
  adminPhraseAuthorFilter = String(val || "all");
  renderAdminPhrasesSection();
}

export function setAdminPhraseSearch(val) {
  adminPhraseSearchQuery = String(val || "");
  renderAdminPhrasesSection();
}

export async function setTvPhraseRotationLimit(limit) {
  if (!store.adminPassword) return;
  const parsed = Number(limit);
  const cleanLimit = [0, 15, 20, 30].includes(parsed) ? parsed : 20;
  try {
    await mutateState(docState => {
      docState.tvPhraseRotationLimit = cleanLimit;
    });
    playPopSound();
    showToast(
      cleanLimit === 0
        ? "🔄 Telão configurado para girar todas as frases aprovadas."
        : `🔄 Telão configurado para girar as últimas ${cleanLimit} frases (+ 👑 Hit).`,
      "success",
      2400
    );
  } catch {
    showToast("Erro ao atualizar janela de rotação da TV.", "error");
  }
}

export async function toggleProfanityFilter() {
  if (!store.adminPassword) return;
  const currentlyEnabled = store.state.profanityFilterEnabled !== false;
  const nextEnabled = !currentlyEnabled;
  try {
    await mutateState(docState => {
      docState.profanityFilterEnabled = nextEnabled;
    });
    playPopSound();
    showToast(
      nextEnabled
        ? "🧼 Filtro de baixo calão ativado! Recados suspeitos vão para revisão."
        : "⚠️ Filtro de baixo calão pausado.",
      nextEnabled ? "success" : "warning",
      2600
    );
  } catch {
    showToast("Erro ao alternar filtro de palavras.", "error");
  }
}

export async function addCustomBlockedWord(e) {
  if (e && typeof e.preventDefault === "function") e.preventDefault();
  if (!store.adminPassword) return;
  const input =
    document.getElementById("pmCustomBlockedInput") ||
    document.getElementById("admCustomBlockedInput");
  if (!input) return;

  const rawItems = input.value
    .split(/[,;\n]+/)
    .map(s => s.trim().toLowerCase().slice(0, 32))
    .filter(s => s.length >= 2);

  if (rawItems.length === 0) {
    showToast("Digite pelo menos uma palavra com 2 ou mais letras.", "warning", 2200);
    return;
  }

  const defaultSet = new Set(DEFAULT_BLOCKED_TERMS.map(t => t.toLowerCase()));
  const uniqueBatch = [...new Set(rawItems)];

  try {
    let addedCount = 0;
    let alreadyInDefault = 0;
    let alreadyInExtras = 0;
    let hitCap = false;

    await mutateState(docState => {
      if (!Array.isArray(docState.customBlockedWords)) docState.customBlockedWords = [];
      const existingExtras = new Set(docState.customBlockedWords.map(w => String(w || "").toLowerCase()));
      const disabledDefaults = new Set(
        (docState.disabledDefaultBlockedWords || []).map(w => String(w || "").toLowerCase())
      );

      for (const word of uniqueBatch) {
        if (existingExtras.has(word)) {
          alreadyInExtras++;
          continue;
        }
        if (defaultSet.has(word) && !disabledDefaults.has(word)) {
          alreadyInDefault++;
          continue;
        }
        if (docState.customBlockedWords.length >= 100) {
          hitCap = true;
          break;
        }
        docState.customBlockedWords.push(word);
        existingExtras.add(word);
        addedCount++;
      }
      if (addedCount === 0) return false;
    });

    input.value = "";
    if (addedCount > 0) {
      profanityModalTab = "extras";
      playPopSound();
      const notes = [];
      if (alreadyInDefault > 0) notes.push(`${alreadyInDefault} já na padrão`);
      if (alreadyInExtras > 0) notes.push(`${alreadyInExtras} repetida(s)`);
      if (hitCap) notes.push("limite de 100 atingido");
      const extraNote = notes.length ? ` (${notes.join(" · ")})` : "";
      showToast(
        `${addedCount} ${addedCount === 1 ? "palavra adicionada" : "palavras adicionadas"} ao filtro!${extraNote}`,
        "success",
        2600
      );
      renderProfanityManagerModal();
    } else if (alreadyInDefault > 0 && alreadyInExtras === 0) {
      showToast("Essa(s) palavra(s) já estão protegidas na lista padrão!", "info", 2400);
    } else if (hitCap) {
      showToast("Limite máximo de 100 palavras extras atingido.", "warning", 2400);
    } else {
      showToast("Essa(s) palavra(s) já estão na sua lista bloqueada.", "info", 2200);
    }
  } catch {
    showToast("Erro ao adicionar palavra(s) bloqueada(s).", "error");
  }
}

export async function removeCustomBlockedWord(wordOrIdx) {
  if (!store.adminPassword) return;
  try {
    await mutateState(docState => {
      if (!Array.isArray(docState.customBlockedWords)) return false;
      if (typeof wordOrIdx === "number" && Number.isInteger(wordOrIdx)) {
        if (wordOrIdx < 0 || wordOrIdx >= docState.customBlockedWords.length) return false;
        docState.customBlockedWords.splice(wordOrIdx, 1);
      } else {
        const target = String(wordOrIdx || "").toLowerCase();
        const before = docState.customBlockedWords.length;
        docState.customBlockedWords = docState.customBlockedWords.filter(
          w => String(w || "").toLowerCase() !== target
        );
        if (docState.customBlockedWords.length === before) return false;
      }
    });
    renderProfanityManagerModal();
    showToast("Palavra removida da lista extra.", "info", 1800);
  } catch {
    showToast("Erro ao remover palavra.", "error");
  }
}

export async function clearAllCustomBlockedWords() {
  if (!store.adminPassword) return;
  const extras = Array.isArray(store.state.customBlockedWords) ? store.state.customBlockedWords : [];
  if (extras.length === 0) return;

  const ok = await showAppConfirm({
    icon: "🗑️",
    kicker: "Filtro de Palavras",
    title: `Limpar todas as ${extras.length} palavra(s) extras?`,
    message: `As ${DEFAULT_BLOCKED_TERMS.length} palavras da lista padrão continuarão protegendo o telão normalmente.`,
    confirmText: "Limpar extras",
    cancelText: "Cancelar",
    tone: "danger"
  });
  if (!ok) return;

  try {
    await mutateState(docState => {
      docState.customBlockedWords = [];
    });
    renderProfanityManagerModal();
    showToast("Lista de palavras extras limpa.", "info", 2200);
  } catch {
    showToast("Erro ao limpar palavras extras.", "error");
  }
}

export async function toggleDefaultBlockedWord(term) {
  if (!store.adminPassword) return;
  const clean = String(term || "").trim().toLowerCase();
  if (!clean) return;

  try {
    let wasDisabled = false;
    await mutateState(docState => {
      if (!Array.isArray(docState.disabledDefaultBlockedWords)) {
        docState.disabledDefaultBlockedWords = [];
      }
      const idx = docState.disabledDefaultBlockedWords.findIndex(
        w => String(w || "").toLowerCase() === clean
      );
      if (idx >= 0) {
        docState.disabledDefaultBlockedWords.splice(idx, 1);
        wasDisabled = true;
      } else {
        docState.disabledDefaultBlockedWords.push(clean);
        wasDisabled = false;
      }
    });
    playPopSound();
    renderProfanityManagerModal();
    showToast(
      wasDisabled
        ? `🛡️ "${clean}" reativada no bloqueio.`
        : `🔓 "${clean}" liberada na família (não será mais retida).`,
      wasDisabled ? "success" : "info",
      2200
    );
  } catch {
    showToast("Erro ao ajustar palavra da lista padrão.", "error");
  }
}

export async function restoreAllDefaultBlockedWords() {
  if (!store.adminPassword) return;
  const disabled = Array.isArray(store.state.disabledDefaultBlockedWords)
    ? store.state.disabledDefaultBlockedWords
    : [];
  if (disabled.length === 0) return;

  try {
    await mutateState(docState => {
      docState.disabledDefaultBlockedWords = [];
    });
    playPopSound();
    renderProfanityManagerModal();
    showToast(`🛡️ Todas as ${DEFAULT_BLOCKED_TERMS.length} palavras padrão foram reativadas!`, "success", 2400);
  } catch {
    showToast("Erro ao reativar lista padrão.", "error");
  }
}

export function openProfanityManagerModal() {
  if (!store.adminPassword) return;
  const modal = document.getElementById("profanityManagerModal");
  if (!modal) return;
  profanityModalSearch = "";
  const searchEl = document.getElementById("pmSearchInput");
  if (searchEl) searchEl.value = "";
  renderProfanityManagerModal();
  modal.classList.remove("hidden");
}

export function closeProfanityManagerModal() {
  const modal = document.getElementById("profanityManagerModal");
  if (modal) modal.classList.add("hidden");
}

export function switchProfanityModalTab(tab) {
  profanityModalTab = tab === "default" ? "default" : "extras";
  renderProfanityManagerModal();
}

export function setProfanityModalSearch(val) {
  profanityModalSearch = String(val || "");
  renderProfanityManagerModal();
}

export function updateProfanityTestResult(rawVal) {
  const inputEl = document.getElementById("pmTestPhraseInput");
  const badgeEl = document.getElementById("pmTestPhraseBadge");
  if (!badgeEl) return;

  const text = typeof rawVal === "string" ? rawVal : (inputEl ? inputEl.value : "");
  const clean = text.trim();
  if (!clean) {
    badgeEl.textContent = "Digite abaixo para simular";
    badgeEl.className = "text-[10px] text-amber-200/55";
    return;
  }

  const filterOn = store.state.profanityFilterEnabled !== false;
  if (!filterOn) {
    badgeEl.textContent = "⚠️ Filtro pausado — passaria direto";
    badgeEl.className = "text-[10px] font-bold text-amber-300";
    return;
  }

  const check = checkPhraseProfanity(
    clean,
    store.state.customBlockedWords,
    store.state.disabledDefaultBlockedWords
  );
  if (check.flagged) {
    const shown = check.matches.slice(0, 2).join(", ");
    badgeEl.textContent = `⚠️ Retida (${shown})`;
    badgeEl.className = "text-[10px] font-extrabold text-rose-300";
  } else {
    badgeEl.textContent = "✅ Passaria direto pro telão";
    badgeEl.className = "text-[10px] font-extrabold text-emerald-300";
  }
}

export function renderProfanityManagerModal() {
  const modal = document.getElementById("profanityManagerModal");
  if (!modal) return;

  const profanityEnabled = store.state.profanityFilterEnabled !== false;
  const extras = Array.isArray(store.state.customBlockedWords) ? store.state.customBlockedWords : [];
  const disabledSet = new Set(
    (Array.isArray(store.state.disabledDefaultBlockedWords) ? store.state.disabledDefaultBlockedWords : [])
      .map(w => String(w || "").toLowerCase())
  );
  const totalDefault = DEFAULT_BLOCKED_TERMS.length;
  const activeDefaultCount = DEFAULT_BLOCKED_TERMS.filter(t => !disabledSet.has(t.toLowerCase())).length;
  const totalActive = activeDefaultCount + extras.length;

  const activeSummaryEl = document.getElementById("pmActiveTermsSummary");
  if (activeSummaryEl) {
    activeSummaryEl.textContent = `${totalActive} termo(s) ativos (${activeDefaultCount}/${totalDefault} padrão • ${extras.length} extras)`;
  }

  const statusBtn = document.getElementById("pmStatusToggleBtn");
  if (statusBtn) {
    statusBtn.textContent = profanityEnabled ? "✅ Ativo" : "⚠️ Pausado";
    statusBtn.className = profanityEnabled
      ? "min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-400/50 text-emerald-200 transition"
      : "min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-200 transition";
  }

  const extrasCountEl = document.getElementById("pmExtrasCount");
  if (extrasCountEl) extrasCountEl.textContent = String(extras.length);
  const defCountEl = document.getElementById("pmDefaultActiveCount");
  if (defCountEl) defCountEl.textContent = String(activeDefaultCount);
  const defTotalEl = document.getElementById("pmDefaultTotalCount");
  if (defTotalEl) defTotalEl.textContent = String(totalDefault);

  const tabExtras = document.getElementById("pmTab-extras");
  const tabDefault = document.getElementById("pmTab-default");
  if (tabExtras) {
    tabExtras.className =
      profanityModalTab === "extras"
        ? "min-h-[38px] py-1.5 px-2 rounded-lg text-xs font-extrabold gold-btn transition"
        : "min-h-[38px] py-1.5 px-2 rounded-lg text-xs font-semibold text-amber-100/80 hover:bg-white/5 transition";
  }
  if (tabDefault) {
    tabDefault.className =
      profanityModalTab === "default"
        ? "min-h-[38px] py-1.5 px-2 rounded-lg text-xs font-extrabold gold-btn transition"
        : "min-h-[38px] py-1.5 px-2 rounded-lg text-xs font-semibold text-amber-100/80 hover:bg-white/5 transition";
  }

  const clearExtrasBtn = document.getElementById("pmClearExtrasBtn");
  if (clearExtrasBtn) {
    clearExtrasBtn.classList.toggle("hidden", profanityModalTab !== "extras" || extras.length === 0);
  }
  const restoreDefBtn = document.getElementById("pmRestoreDefaultsBtn");
  if (restoreDefBtn) {
    restoreDefBtn.classList.toggle(
      "hidden",
      profanityModalTab !== "default" || disabledSet.size === 0
    );
  }

  const listEl = document.getElementById("pmTermsList");
  if (listEl) {
    const q = profanityModalSearch.trim().toLowerCase();

    if (profanityModalTab === "extras") {
      const sortedExtras = [...extras].sort((a, b) => a.localeCompare(b, "pt-BR"));
      const filtered = q ? sortedExtras.filter(w => w.toLowerCase().includes(q)) : sortedExtras;
      if (extras.length === 0) {
        listEl.innerHTML = `
          <div class="text-center py-6 space-y-1">
            <p class="text-lg">✨</p>
            <p class="text-xs font-bold text-amber-100">Nenhuma palavra extra cadastrada</p>
            <p class="text-[11px] text-amber-200/60">O filtro já vem protegido com ${totalDefault} termos padrão. Adicione acima apelidos, spoilers ou palavras específicas da festa.</p>
          </div>
        `;
      } else if (filtered.length === 0) {
        listEl.innerHTML = `<p class="text-center text-xs text-amber-200/60 py-6">Nenhuma palavra extra encontrada para “${escapeHTML(profanityModalSearch)}”.</p>`;
      } else {
        listEl.innerHTML = `
          <div class="flex flex-wrap gap-1.5">
            ${filtered
              .map(
                w => `
                  <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-950/75 border border-rose-500/45 text-xs text-rose-100">
                    <span>${escapeHTML(w)}</span>
                    <button type="button" onclick="removeCustomBlockedWord('${escapeHTML(w)}')" title="Remover palavra"
                      class="w-4 h-4 rounded-full bg-rose-500/25 hover:bg-rose-500/50 text-rose-200 hover:text-white flex items-center justify-center text-[10px] font-bold">✕</button>
                  </span>
                `
              )
              .join("")}
          </div>
        `;
      }
    } else {
      const sortedDefaults = [...DEFAULT_BLOCKED_TERMS].sort((a, b) => a.localeCompare(b, "pt-BR"));
      const filtered = q ? sortedDefaults.filter(w => w.toLowerCase().includes(q)) : sortedDefaults;
      if (filtered.length === 0) {
        listEl.innerHTML = `<p class="text-center text-xs text-amber-200/60 py-6">Nenhum termo padrão encontrado para “${escapeHTML(profanityModalSearch)}”.</p>`;
      } else {
        listEl.innerHTML = `
          <p class="text-[10px] text-amber-200/65 mb-2">Toque em qualquer termo abaixo para liberar ou bloquear novamente:</p>
          <div class="flex flex-wrap gap-1.5">
            ${filtered
              .map(term => {
                const isDisabled = disabledSet.has(term.toLowerCase());
                return `
                  <button type="button" onclick="toggleDefaultBlockedWord('${escapeHTML(term)}')"
                    title="${isDisabled ? "Toque para voltar a bloquear" : "Toque para liberar esta palavra"}"
                    class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border transition ${
                      isDisabled
                        ? "bg-white/5 border-white/15 text-amber-200/45 line-through hover:bg-white/10"
                        : "bg-emerald-950/60 border-emerald-400/40 text-emerald-100 hover:bg-emerald-900/60"
                    }">
                    <span>${isDisabled ? "🔓" : "🛡️"}</span>
                    <span>${escapeHTML(term)}</span>
                  </button>
                `;
              })
              .join("")}
          </div>
        `;
      }
    }
  }

  updateProfanityTestResult();
}

export async function deleteAllPhrasesByFilteredAuthor() {
  if (!store.adminPassword) return;
  if (!adminPhraseAuthorFilter || adminPhraseAuthorFilter === "all") return;

  const approved = getApprovedFamilyPhrases();
  const targets = approved.filter(p => getPhraseAuthorKey(p) === adminPhraseAuthorFilter);
  if (targets.length === 0) return;

  const authorName = targets[0].authorName || "esta pessoa";
  const ok = await showAppConfirm({
    icon: "🗑️",
    kicker: "Moderação Rápida",
    title: `Apagar todas as ${targets.length} frase(s) de ${authorName}?`,
    message:
      `Todas as frases aprovadas de ${authorName} serão removidas imediatamente do mural e do telão.\n` +
      `Esta ação não pode ser desfeita.`,
    confirmText: `Apagar ${targets.length} frase(s)`,
    cancelText: "Cancelar",
    tone: "danger"
  });
  if (!ok) return;

  const targetIds = new Set(targets.map(p => p.id));
  try {
    await mutateState(docState => {
      docState.familyPhrases = (docState.familyPhrases || []).filter(p => !targetIds.has(p.id));
      if (docState.tvSpotlightPhrase && targetIds.has(docState.tvSpotlightPhrase.id)) {
        docState.tvSpotlightPhrase = null;
      }
    });
    adminPhraseAuthorFilter = "all";
    updatePhraseDisplay(false);
    playPopSound();
    showToast(`${targets.length} frase(s) de ${authorName} removidas do mural e da TV.`, "info", 2800);
  } catch {
    showToast("Erro ao apagar frases em lote.", "error");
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
        mood: "resenha",
        reactions: { laugh: [], fire: [], heart: [] },
        status: "approved",
        createdAt: now,
        approvedAt: now
      };
      docState.familyPhrases.unshift(newObj);
      publishedItem = {
        id: newObj.id,
        text: newObj.text,
        authorName: newObj.authorName,
        mood: newObj.mood,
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

export function renderAdminPhrasesSection() {
  const pending = [...getPendingFamilyPhrases()].sort(
    (a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)
  );
  const approved = [...getApprovedFamilyPhrases()].sort(
    (a, b) => (Number(b.approvedAt || b.createdAt) || 0) - (Number(a.approvedAt || a.createdAt) || 0)
  );
  const isAutoApprove = Boolean(store.state.autoApprovePhrases);
  const profanityEnabled = store.state.profanityFilterEnabled !== false;
  const customBlockedWords = Array.isArray(store.state.customBlockedWords)
    ? store.state.customBlockedWords
    : [];
  const rawLimit = Number(store.state.tvPhraseRotationLimit);
  const rotationLimit = Number.isFinite(rawLimit) && rawLimit >= 0 ? rawLimit : 20;
  const currentTheme = String(store.state.phrasePromptTheme || "").trim();

  // Garante aba Grupo limpa e move o badge de pendentes para a aba Telão + sub-aba mobile
  const groupTabBtn = document.getElementById("admTab-participantes");
  if (groupTabBtn) {
    groupTabBtn.textContent = "👥 Grupo";
  }

  const telaoTabBtn = document.getElementById("admTab-telao");
  if (telaoTabBtn) {
    telaoTabBtn.innerHTML =
      pending.length > 0
        ? `📺 Telão <span class="ml-0.5 px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold">${pending.length}</span>`
        : "📺 Telão";
  }

  const mobileSubBadge = document.getElementById("telaoSubFrasesBadge");
  if (mobileSubBadge) {
    mobileSubBadge.textContent = String(pending.length);
    mobileSubBadge.classList.toggle("hidden", pending.length === 0);
  }

  const badgeEl = document.getElementById("admPhrasesStatusBadge");
  if (badgeEl) {
    if (pending.length > 0) {
      badgeEl.textContent = `⏳ ${pending.length} pendente(s) • ${approved.length} no ar`;
      badgeEl.className =
        "text-[10px] px-2.5 py-0.5 rounded-full bg-amber-400 text-[#240406] font-extrabold shrink-0";
    } else if (isAutoApprove) {
      badgeEl.textContent = `⚡ Direto no ar • ${approved.length} frase(s)`;
      badgeEl.className =
        "text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 font-extrabold shrink-0";
    } else {
      badgeEl.textContent = `✅ ${approved.length} frase(s) no ar`;
      badgeEl.className =
        "text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold shrink-0";
    }
  }

  // Sincroniza interruptor de Liberação Automática (card de moderação + Calibragem)
  const autoBox = document.getElementById("admAutoApproveBox");
  const autoTitle = document.getElementById("admAutoApproveTitle");
  const autoDesc = document.getElementById("admAutoApproveDesc");
  const autoBtn = document.getElementById("admAutoApproveBtn");

  if (autoBox) {
    autoBox.className = isAutoApprove
      ? "bg-emerald-950/55 rounded-xl p-3 border border-emerald-400/55 flex items-center justify-between gap-2.5 flex-wrap transition"
      : "bg-black/45 rounded-xl p-3 border border-white/15 flex items-center justify-between gap-2.5 flex-wrap transition";
  }
  if (autoTitle) {
    autoTitle.textContent = isAutoApprove
      ? "⚡ Liberação Automática Ativa"
      : "🛡️ Moderação Manual Ativa";
    autoTitle.className = isAutoApprove
      ? "text-xs font-extrabold text-emerald-300"
      : "text-xs font-bold text-amber-100";
  }
  if (autoDesc) {
    autoDesc.textContent = isAutoApprove
      ? profanityEnabled
        ? "Recados limpos vão direto pra TV na hora; palavras impróprias ficam retidas na fila."
        : "Recados dos convidados vão direto para a TV na hora (você ainda pode excluir qualquer um)."
      : "Frases enviadas aguardam sua aprovação antes de aparecer na TV.";
  }
  if (autoBtn) {
    autoBtn.textContent = isAutoApprove
      ? "🛡️ Voltar para Moderação"
      : "⚡ Ativar Automático";
    autoBtn.className = isAutoApprove
      ? "shrink-0 min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/55 text-amber-200 transition"
      : "shrink-0 min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/50 text-emerald-200 transition";
  }

  const tvAutoBtn = document.getElementById("tvAutoApproveBtn");
  if (tvAutoBtn) {
    tvAutoBtn.innerHTML = isAutoApprove
      ? `<span>⚡</span><span>Frases: Automáticas</span>`
      : `<span>🛡️</span><span>Frases: Moderação</span>`;
    tvAutoBtn.className = isAutoApprove
      ? "w-full py-1.5 px-2 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-400/50 text-[11px] font-bold text-emerald-200 transition flex items-center justify-center gap-1"
      : "w-full py-1.5 px-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-bold text-amber-100 transition flex items-center justify-center gap-1";
  }

  // Sincroniza resumo compacto do Filtro de Baixo Calão na aba Telão + modal se aberto
  const disabledDefaults = Array.isArray(store.state.disabledDefaultBlockedWords)
    ? store.state.disabledDefaultBlockedWords
    : [];
  const totalDefaultTerms = DEFAULT_BLOCKED_TERMS.length;
  const activeDefaultTerms = Math.max(0, totalDefaultTerms - disabledDefaults.length);

  const profanitySummaryEl = document.getElementById("admProfanitySummary");
  if (profanitySummaryEl) {
    const defPart =
      disabledDefaults.length > 0
        ? `${activeDefaultTerms}/${totalDefaultTerms} padrão`
        : `${totalDefaultTerms} padrão`;
    profanitySummaryEl.textContent = `${defPart} • ${customBlockedWords.length} ${
      customBlockedWords.length === 1 ? "extra" : "extras"
    }`;
  }

  const profanityBtn = document.getElementById("admProfanityToggleBtn");
  if (profanityBtn) {
    profanityBtn.textContent = profanityEnabled ? "✅ Ativo" : "⚠️ Pausado";
    profanityBtn.className = profanityEnabled
      ? "min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-400/50 text-emerald-200 transition"
      : "min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-200 transition";
  }

  const pmModal = document.getElementById("profanityManagerModal");
  if (pmModal && !pmModal.classList.contains("hidden")) {
    renderProfanityManagerModal();
  }

  // Sincroniza Janela de Rotação na TV (15 / 20 / 30 / Todas)
  document.querySelectorAll(".tv-rot-btn[data-rot-limit]").forEach(btn => {
    const val = Number(btn.getAttribute("data-rot-limit"));
    const isActive = val === rotationLimit;
    btn.className = isActive
      ? "tv-rot-btn py-1.5 rounded-lg text-[11px] font-extrabold gold-btn transition"
      : "tv-rot-btn py-1.5 rounded-lg text-[11px] font-semibold bg-white/5 hover:bg-white/10 border border-white/15 text-amber-100/85 transition";
  });

  // Sincroniza Tema / Pergunta do Momento
  const themeInput = document.getElementById("admPhraseThemeInput");
  if (themeInput && document.activeElement !== themeInput) {
    themeInput.value = currentTheme;
  }
  const clearThemeBtn = document.getElementById("admClearPhraseThemeBtn");
  if (clearThemeBtn) {
    clearThemeBtn.classList.toggle("hidden", !currentTheme);
  }
  const presetsEl = document.getElementById("admPhraseThemePresets");
  if (presetsEl) {
    presetsEl.innerHTML = PHRASE_THEME_PRESETS.map((preset, idx) => {
      const isActive = currentTheme === preset;
      return `
        <button type="button" onclick="setPhrasePromptTheme(${idx})"
          class="text-left text-[11px] px-2.5 py-1 rounded-lg border transition ${
            isActive
              ? "bg-[#e5b94c]/25 border-[#e5b94c] text-[#fff3c4] font-bold"
              : "bg-black/45 hover:bg-white/10 border-white/15 text-amber-100/85"
          }">
          ${escapeHTML(preset)}
        </button>
      `;
    }).join("");
  }

  // Fila de Pendentes (com alerta visual quando retida pelo filtro automático)
  const pendingEl = document.getElementById("admPhrasesPendingList");
  if (pendingEl) {
    pendingEl.innerHTML = pending.length
      ? pending
          .map(p => {
            const mood = getMoodMeta(p.mood);
            const timeLabel = formatPhraseTime(p.createdAt);
            const flaggedBadge = p.flaggedByFilter
              ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-600/35 border border-rose-400/60 text-rose-100 text-[10px] font-extrabold shrink-0">⚠️ Retida pelo filtro</span>`
              : "";
            const cardBorder = p.flaggedByFilter
              ? "bg-rose-950/45 border-rose-400/65"
              : "bg-amber-950/50 border-amber-400/50";
            return `
            <div class="${cardBorder} border rounded-xl p-2.5 text-xs space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <p class="text-[11px] font-bold text-amber-300">${mood.emoji} ${escapeHTML(p.authorName)}</p>
                    ${timeLabel ? `<span class="text-[10px] text-amber-200/55 tabular-nums">${timeLabel}</span>` : ""}
                    ${flaggedBadge}
                  </div>
                  <p class="text-white italic mt-0.5 break-words">“${escapeHTML(p.text)}”</p>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <button type="button" onclick="approveFamilyPhrase('${escapeHTML(p.id)}')"
                  class="flex-1 min-h-[36px] py-1.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/45 border border-emerald-400/50 text-emerald-200 font-bold transition">
                  ✅ Aprovar e Jogar na TV
                </button>
                <button type="button" onclick="rejectFamilyPhrase('${escapeHTML(p.id)}')"
                  class="flex-1 min-h-[36px] py-1.5 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-500/40 text-rose-300 font-bold transition">
                  🗑️ Recusar
                </button>
              </div>
            </div>
          `;
          })
          .join("")
      : `<p class="text-[11px] text-amber-200/55">${
          isAutoApprove
            ? "Liberação automática ativa — nenhum recado retido na fila."
            : "Nenhuma frase aguardando aprovação no momento."
        }</p>`;
  }

  // Dropdown de autores (com contagem) + busca por texto nas frases aprovadas
  const authorMap = new Map();
  approved.forEach(p => {
    const key = getPhraseAuthorKey(p);
    const prev = authorMap.get(key);
    if (prev) {
      prev.count += 1;
    } else {
      authorMap.set(key, {
        key,
        name: p.authorName || "Família",
        count: 1
      });
    }
  });

  if (adminPhraseAuthorFilter !== "all" && !authorMap.has(adminPhraseAuthorFilter)) {
    adminPhraseAuthorFilter = "all";
  }

  const authorSelect = document.getElementById("admPhraseAuthorFilter");
  if (authorSelect) {
    const sortedAuthors = [...authorMap.values()].sort((a, b) =>
      a.name.localeCompare(b.name, "pt-BR")
    );
    authorSelect.innerHTML =
      `<option value="all">👤 Todos os autores (${approved.length})</option>` +
      sortedAuthors
        .map(
          a =>
            `<option value="${escapeHTML(a.key)}">${escapeHTML(a.name)} (${a.count})</option>`
        )
        .join("");
    authorSelect.value = adminPhraseAuthorFilter;
  }

  const searchInput = document.getElementById("admPhraseSearchInput");
  if (searchInput && document.activeElement !== searchInput) {
    searchInput.value = adminPhraseSearchQuery;
  }

  const cleanSearch = adminPhraseSearchQuery.trim().toLowerCase();
  const filteredApproved = approved.filter(p => {
    if (adminPhraseAuthorFilter !== "all" && getPhraseAuthorKey(p) !== adminPhraseAuthorFilter) {
      return false;
    }
    if (cleanSearch) {
      const hay = `${p.authorName || ""} ${p.text || ""}`.toLowerCase();
      if (!hay.includes(cleanSearch)) return false;
    }
    return true;
  });

  const summaryEl = document.getElementById("admPhrasesFilteredSummary");
  if (summaryEl) {
    summaryEl.textContent =
      filteredApproved.length === approved.length
        ? `${approved.length} no ar`
        : `${filteredApproved.length} de ${approved.length}`;
  }

  const bulkBar = document.getElementById("admPhraseBulkDeleteBar");
  const bulkText = document.getElementById("admPhraseBulkDeleteText");
  if (bulkBar && bulkText) {
    const selectedAuthor =
      adminPhraseAuthorFilter !== "all" ? authorMap.get(adminPhraseAuthorFilter) : null;
    if (selectedAuthor && selectedAuthor.count > 0) {
      bulkText.textContent = `👤 ${selectedAuthor.name}: ${selectedAuthor.count} frase(s) no ar`;
      bulkBar.classList.remove("hidden");
    } else {
      bulkBar.classList.add("hidden");
    }
  }

  const approvedEl = document.getElementById("admPhrasesApprovedList");
  if (approvedEl) {
    approvedEl.innerHTML = filteredApproved.length
      ? filteredApproved
          .map(p => {
            const mood = getMoodMeta(p.mood);
            const timeLabel = formatPhraseTime(p.approvedAt || p.createdAt);
            const rx = countPhraseReactions(p);
            const rxText =
              rx.total > 0
                ? `<span class="inline-flex items-center gap-1 ml-1 text-[10px] text-amber-200/80 font-semibold">(${
                    [
                      rx.laugh ? `😂${rx.laugh}` : "",
                      rx.fire ? `🔥${rx.fire}` : "",
                      rx.heart ? `❤️${rx.heart}` : ""
                    ]
                      .filter(Boolean)
                      .join(" ")
                  })</span>`
                : "";
            return `
            <div class="flex items-center justify-between gap-2 bg-black/40 px-2.5 py-2 rounded-lg border border-white/10 text-xs">
              <div class="min-w-0 flex-1">
                <p class="text-amber-100/90 break-words leading-snug">
                  <span>${mood.emoji}</span>
                  <strong class="text-[#f5d77f]">${escapeHTML(p.authorName)}:</strong> “${escapeHTML(p.text)}”${rxText}
                </p>
                ${
                  timeLabel
                    ? `<p class="text-[10px] text-amber-200/45 mt-0.5 tabular-nums">${timeLabel}</p>`
                    : ""
                }
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <button type="button" onclick="spotlightApprovedPhrase('${escapeHTML(p.id)}')" title="Destacar agora no telão"
                  class="min-h-[32px] px-2 py-1 rounded bg-[#e5b94c]/20 hover:bg-[#e5b94c]/35 border border-[#e5b94c]/45 text-[#f5d77f] text-[11px] font-bold">
                  📺 Destacar
                </button>
                <button type="button" onclick="rejectFamilyPhrase('${escapeHTML(p.id)}')" title="Remover do telão agora"
                  class="min-h-[32px] px-2 py-1 rounded bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-300 hover:text-rose-100">
                  🗑️
                </button>
              </div>
            </div>
          `;
          })
          .join("")
      : `<p class="text-[11px] text-amber-200/45">${
          approved.length === 0
            ? "Nenhuma frase aprovada ainda."
            : "Nenhuma frase encontrada com este filtro."
        }</p>`;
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

export function renderAdminParticipantsTab() {
  const participants = store.state.participants || [];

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
}
