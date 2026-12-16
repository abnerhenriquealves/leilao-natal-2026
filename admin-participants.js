// =========================================================================
// ABA 2 DO PAINEL: PARTICIPANTES, FRASES DA FAMÍLIA & TERMÔMETRO DE EQUILÍBRIO
// =========================================================================
import {
  store,
  mutateState,
  computeAudienceDistribution,
  getApprovedFamilyPhrases,
  getPendingFamilyPhrases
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
