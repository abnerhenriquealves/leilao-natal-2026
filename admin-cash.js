// =========================================================================
// ABA 1 DO PAINEL: CAIXA, TAXA, DOAÇÕES EXTRAS, REVELAÇÃO & BOLETIM PDF
// =========================================================================
import {
  store,
  mutateState,
  computeFinancialStats,
  isLotActive
} from "./firebase-store.js?v=20261207";
import { roundMoney } from "./finance-engine.js?v=20261207";
import {
  fmtBRL,
  escapeHTML,
  showToast,
  showAppConfirm
} from "./ui-helpers.js?v=20261207";
import { generateAccountabilityPDF } from "./pdf-report.js?v=20261207";
import { playFanfareSound, launchConfetti } from "./sounds.js?v=20261207";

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
  const donation = (store.state.donations || []).find(d => d.id === id);
  const confirmed = await showAppConfirm({
    icon: "💝",
    kicker: "Caixa da Festa",
    title: "Remover doação do caixa?",
    message: donation
      ? `Deseja remover a doação de ${donation.donorName} (${fmtBRL(donation.amount)})? O saldo disponível será recalculado na hora.`
      : "Deseja remover esta doação do caixa?",
    confirmText: "Remover doação",
    cancelText: "Manter",
    tone: "danger"
  });
  if (!confirmed) return;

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
    const ok = await showAppConfirm({
      icon: "🎉",
      kicker: "Encerramento Oficial",
      title: "Revelar todos os presentes?",
      message:
        "Tem certeza que deseja encerrar a brincadeira e revelar TODOS os presentes ativos e preços reais para a família?",
      confirmText: "🎉 Sim, revelar agora!",
      cancelText: "Ainda não",
      tone: "emerald"
    });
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

export function renderAdminCashTab(fin, activeLots) {
  const donations = store.state.donations || [];

  const countdownEnabledEl = document.getElementById("countdownEnabledInput");
  if (countdownEnabledEl) {
    countdownEnabledEl.checked = store.state.countdownEnabled !== false;
  }
  const dateTimeEl = document.getElementById("auctionDateTimeInput");
  if (dateTimeEl && document.activeElement !== dateTimeEl) {
    dateTimeEl.value = store.state.auctionDateTime || "2026-12-24T22:00";
  }

  const feeEl = document.getElementById("feeInput");
  if (feeEl && document.activeElement !== feeEl) {
    feeEl.value = store.state.fee;
  }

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
  if (btnRev) {
    btnRev.textContent = store.state.revealed
      ? "🔒 Ocultar Novamente (Voltar ao Modo Misterioso)"
      : "🎉 Encerrar Brincadeira e Revelar Prestação de Contas";
  }
}
