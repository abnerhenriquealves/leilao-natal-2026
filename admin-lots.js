// =========================================================================
// ABA 4 DO PAINEL: PRESENTES COMPRADOS (CADASTRO, EDIÇÃO & CANCELAMENTO)
// =========================================================================
import {
  store,
  AUDIENCE_LABELS,
  encryptSecret,
  mutateState,
  computeFinancialStats,
  isLotActive
} from "./firebase-store.js?v=20261207";
import {
  LOT_STATUS,
  roundMoney,
  previewCancelLot,
  previewRestoreLot,
  previewLotPriceChange,
  applyLotStatusTransition
} from "./finance-engine.js?v=20261207";
import {
  fmtBRL,
  escapeHTML,
  showToast,
  showAppConfirm
} from "./ui-helpers.js?v=20261207";
import { normalizeClueText } from "./admin-context.js?v=20261207";

let editingLotId = null;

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
    if (priceCheck.requiresWarning) {
      const ok = await showAppConfirm({
        icon: "⚠️",
        kicker: "Alerta de Orçamento",
        title: "Alteração ultrapassa o saldo livre",
        message: priceCheck.confirmMessage,
        confirmText: "Salvar mesmo assim",
        cancelText: "Revisar valor",
        tone: "warning"
      });
      if (!ok) return;
    }
  } else {
    const fin = computeFinancialStats();
    const nextAvailable = roundMoney(fin.available - realPrice);
    if (realPrice > 0 && nextAvailable < 0) {
      const proceed = await showAppConfirm({
        icon: "🚨",
        kicker: "Alerta de Orçamento",
        title: "Saldo ficará negativo",
        message: `Registrar "${code}" por ${fmtBRL(realPrice)} deixará o caixa NEGATIVO em ${fmtBRL(Math.abs(nextAvailable))}.\nDeseja salvar mesmo assim?`,
        confirmText: "Salvar mesmo assim",
        cancelText: "Revisar valor",
        tone: "warning"
      });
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

  const ok = await showAppConfirm({
    icon: "🗑️",
    kicker: "Cancelamento Reversível",
    title: `Cancelar ${preview.lotCode || "presente"}?`,
    message: preview.confirmMessage,
    confirmText: "Cancelar e estornar",
    cancelText: "Manter na vitrine",
    tone: "danger"
  });
  if (!ok) return;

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

  const ok = await showAppConfirm({
    icon: "♻️",
    kicker: "Restaurar Presente",
    title: `Voltar ${preview.lotCode || "presente"} para a vitrine?`,
    message: preview.confirmMessage,
    confirmText: "Restaurar presente",
    cancelText: "Cancelar",
    tone: preview.causesNegative ? "warning" : "emerald"
  });
  if (!ok) return;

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

export const removeLot = cancelLot;

export function renderAdminLotsTab(activeLots, cancelledLots) {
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
