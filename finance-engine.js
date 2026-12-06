// =========================================================================
// MOTOR DE CÁLCULO FINANCEIRO, CICLO DE PRESENTES & REGRAS DE PARTICIPANTES
// Módulo puro (sem dependências de DOM ou Firebase)
// =========================================================================

export const LOT_STATUS = Object.freeze({
  ACTIVE: "active",
  CANCELLED: "cancelled"
});

// =========================================================================
// 1. UTILITÁRIOS DE PRECISÃO MONETÁRIA
// =========================================================================
export function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function formatBRLInternal(value) {
  return roundMoney(value).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}

// =========================================================================
// 2. STATUS E VALOR DOS PRESENTES (VITRINE <-> CANCELADOS)
// =========================================================================
export function getLotStatus(lot) {
  if (!lot) return LOT_STATUS.CANCELLED;
  return lot.status === LOT_STATUS.CANCELLED ? LOT_STATUS.CANCELLED : LOT_STATUS.ACTIVE;
}

export function isLotActive(lot) {
  return Boolean(lot) && getLotStatus(lot) === LOT_STATUS.ACTIVE;
}

export function isLotCancelled(lot) {
  return Boolean(lot) && getLotStatus(lot) === LOT_STATUS.CANCELLED;
}

export function splitLotsByStatus(lots = []) {
  const activeLots = [];
  const cancelledLots = [];

  (Array.isArray(lots) ? lots : []).forEach(lot => {
    if (isLotCancelled(lot)) {
      cancelledLots.push(lot);
    } else {
      activeLots.push(lot);
    }
  });

  return { activeLots, cancelledLots };
}

export function getLotFinancialValue(lot, lotsSecretMap = {}) {
  if (!lot) return 0;
  const dec = (lotsSecretMap && lotsSecretMap[lot.id]) || lot.revealedData;
  if (!dec) return 0;
  return roundMoney(parseFloat(dec.realPrice) || 0);
}

// =========================================================================
// 3. CÁLCULO CONSOLIDADO DO CAIXA (FONTE ÚNICA DA VERDADE)
// =========================================================================
export function computeBudgetState(sourceState = {}, lotsSecretMap = {}) {
  const participants = Array.isArray(sourceState.participants) ? sourceState.participants : [];
  const donations = Array.isArray(sourceState.donations) ? sourceState.donations : [];
  const lots = Array.isArray(sourceState.lots) ? sourceState.lots : [];
  const fee = Math.max(0, roundMoney(parseFloat(sourceState.fee) || 0));

  // Leiloeira e eventuais convidados isentos não entram na cobrança de taxa
  const eligiblePayers = participants.filter(p => p && !p.isAuctioneer && !p.exempt);
  const paidPayers = eligiblePayers.filter(p => Boolean(p.paid));
  const pendingPayers = eligiblePayers.filter(p => !p.paid);

  const feesCollected = roundMoney(paidPayers.length * fee);
  const projectedFees = roundMoney(eligiblePayers.length * fee);
  const donationsTotal = roundMoney(
    donations.reduce((acc, d) => acc + (parseFloat(d && d.amount) || 0), 0)
  );

  const cash = roundMoney(feesCollected + donationsTotal);
  const projected = roundMoney(projectedFees + donationsTotal);

  const { activeLots, cancelledLots } = splitLotsByStatus(lots);

  // Apenas presentes ATIVOS consomem o saldo do caixa; cancelados já foram estornados
  const spent = roundMoney(
    activeLots.reduce((acc, lot) => acc + getLotFinancialValue(lot, lotsSecretMap), 0)
  );
  const cancelledTotal = roundMoney(
    cancelledLots.reduce((acc, lot) => acc + getLotFinancialValue(lot, lotsSecretMap), 0)
  );

  const available = roundMoney(cash - spent);

  return {
    fee,
    eligibleCount: eligiblePayers.length,
    paidCount: paidPayers.length,
    pendingCount: pendingPayers.length,
    feesCollected,
    projectedFees,
    donationsTotal,
    cash,
    projected,
    spent,
    cancelledTotal,
    available,
    activeLotsCount: activeLots.length,
    cancelledLotsCount: cancelledLots.length,
    activeLots,
    cancelledLots
  };
}

// =========================================================================
// 4. DISTRIBUIÇÃO DE PÚBLICO, EQUILÍBRIO DA CESTA & SIMULADOR MANUAL
// =========================================================================
export function mapIdeaCategoryToAudience(idea, ideaCategories = []) {
  if (!idea) return "unissex";

  const mapCore = {
    cat_menina: "menina",
    cat_menino: "menino",
    cat_unissex: "unissex",
    cat_divertido: "divertido"
  };
  if (mapCore[idea.categoryId]) return mapCore[idea.categoryId];

  const cat = (Array.isArray(ideaCategories) ? ideaCategories : []).find(
    c => c.id === idea.categoryId
  );
  const nameLower = String((cat && cat.name) || "").toLowerCase();

  if (nameLower.includes("menina") || nameLower.includes("mulher") || nameLower.includes("fem")) {
    return "menina";
  }
  if (nameLower.includes("menino") || nameLower.includes("homem") || nameLower.includes("masc")) {
    return "menino";
  }
  if (nameLower.includes("divert") || nameLower.includes("zoeira") || nameLower.includes("piada")) {
    return "divertido";
  }
  return "unissex";
}

export function computeAudienceStats(sourceState = {}, lotsSecretMap = {}, extraCats = []) {
  const audienceParticipants = (Array.isArray(sourceState.participants) ? sourceState.participants : []).filter(
    p => p && !p.isAuctioneer
  );
  const { activeLots } = splitLotsByStatus(sourceState.lots || []);

  const women = audienceParticipants.filter(p => p.gender === "F").length;
  const men = audienceParticipants.filter(p => p.gender === "M").length;
  const unsetP = audienceParticipants.filter(p => !p.gender).length;
  const totalP = audienceParticipants.length;

  let cMenina = 0;
  let cMenino = 0;
  let cUnissex = 0;
  let cDivertido = 0;
  let cUnset = 0;

  const countCat = (cat) => {
    if (cat === "menina") cMenina++;
    else if (cat === "menino") cMenino++;
    else if (cat === "unissex") cUnissex++;
    else if (cat === "divertido") cDivertido++;
    else cUnset++;
  };

  activeLots.forEach(lot => {
    const dec = (lotsSecretMap && lotsSecretMap[lot.id]) || lot.revealedData || {};
    countCat(dec.audienceCat || "");
  });

  (Array.isArray(extraCats) ? extraCats : []).forEach(cat => countCat(cat));

  const totalGifts = cMenina + cMenino + cUnissex + cDivertido + cUnset;

  return {
    audienceCount: totalP,
    women,
    men,
    unsetP,
    cMenina,
    cMenino,
    cUnissex,
    cDivertido,
    cUnset,
    totalGifts
  };
}

export function evaluateGenderBalance(dist) {
  if (!dist) return { status: "ok", missing: null, deficit: 0 };

  const knownAudience = (dist.women || 0) + (dist.men || 0);
  const genderedGifts = (dist.cMenina || 0) + (dist.cMenino || 0);

  if (knownAudience === 0 || genderedGifts === 0) {
    return { status: "ok", missing: null, deficit: 0 };
  }

  const audienceGap = dist.women - dist.men;
  const giftGap = dist.cMenina - dist.cMenino;
  const skew = audienceGap - giftGap;

  if (skew >= 2) {
    return { status: "warning", missing: "fem", deficit: skew };
  }
  if (skew <= -2) {
    return { status: "warning", missing: "masc", deficit: Math.abs(skew) };
  }
  return { status: "ok", missing: null, deficit: 0 };
}

export function simulateIdeasBudget(
  sourceState = {},
  lotsSecretMap = {},
  ideasList = [],
  simulatedIdeaIds = new Set()
) {
  const budget = computeBudgetState(sourceState, lotsSecretMap);
  const idSet = simulatedIdeaIds instanceof Set ? simulatedIdeaIds : new Set(simulatedIdeaIds || []);

  const selectedIdeas = (Array.isArray(ideasList) ? ideasList : []).filter(
    idea => idea && !idea.purchased && idSet.has(idea.id)
  );

  const simCost = roundMoney(
    selectedIdeas.reduce((acc, idea) => acc + (parseFloat(idea.estPrice) || 0), 0)
  );
  const projectedRemaining = roundMoney(budget.available - simCost);
  const isOverBudget = projectedRemaining < 0;

  const extraAudienceCats = selectedIdeas.map(idea =>
    mapIdeaCategoryToAudience(idea, sourceState.ideaCategories)
  );
  const distribution = computeAudienceStats(sourceState, lotsSecretMap, extraAudienceCats);
  const balance = evaluateGenderBalance(distribution);

  return {
    selectedIdeas,
    selectedCount: selectedIdeas.length,
    simCost,
    currentAvailable: budget.available,
    projectedRemaining,
    isOverBudget,
    deficit: isOverBudget ? roundMoney(Math.abs(projectedRemaining)) : 0,
    distribution,
    balance
  };
}

// =========================================================================
// 5. PRÉ-CHECAGEM & TRANSIÇÕES SEGURAS DE PRESENTES (SOFT DELETE REVERSÍVEL)
// =========================================================================
export function previewCancelLot(sourceState = {}, lotId, lotsSecretMap = {}) {
  const lot = (sourceState.lots || []).find(l => l.id === lotId);
  if (!lot) {
    return { ok: false, reason: "NOT_FOUND" };
  }
  if (isLotCancelled(lot)) {
    return { ok: false, reason: "ALREADY_CANCELLED" };
  }

  const dec = (lotsSecretMap && lotsSecretMap[lot.id]) || lot.revealedData || {};
  const realName = dec.realName || lot.code || "Presente";
  const price = getLotFinancialValue(lot, lotsSecretMap);
  const budget = computeBudgetState(sourceState, lotsSecretMap);
  const nextAvailable = roundMoney(budget.available + price);

  const confirmMessage =
    `Cancelar "${lot.code}" (${realName}) e retirar da vitrine?\n\n` +
    `• Valor estornado ao caixa: +${formatBRLInternal(price)}\n` +
    `• Saldo livre atual: ${formatBRLInternal(budget.available)}\n` +
    `• Novo saldo livre: ${formatBRLInternal(nextAvailable)}\n\n` +
    `O item ficará salvo em "Presentes Cancelados" e poderá ser restaurado para a vitrine a qualquer momento.`;

  return {
    ok: true,
    lotId: lot.id,
    code: lot.code,
    realName,
    price,
    currentAvailable: budget.available,
    nextAvailable,
    confirmMessage
  };
}

export function previewRestoreLot(sourceState = {}, lotId, lotsSecretMap = {}) {
  const lot = (sourceState.lots || []).find(l => l.id === lotId);
  if (!lot) {
    return { ok: false, reason: "NOT_FOUND" };
  }
  if (isLotActive(lot)) {
    return { ok: false, reason: "ALREADY_ACTIVE" };
  }

  const dec = (lotsSecretMap && lotsSecretMap[lot.id]) || lot.revealedData || {};
  const realName = dec.realName || lot.code || "Presente";
  const price = getLotFinancialValue(lot, lotsSecretMap);
  const budget = computeBudgetState(sourceState, lotsSecretMap);
  const nextAvailable = roundMoney(budget.available - price);
  const willGoNegative = nextAvailable < 0;

  const warningLine = willGoNegative
    ? `\n⚠️ ATENÇÃO: O caixa ficará NEGATIVO em ${formatBRLInternal(Math.abs(nextAvailable))}!\n`
    : "";

  const confirmMessage =
    `Restaurar "${lot.code}" (${realName}) para a vitrine?\n\n` +
    `• Valor descontado do caixa: -${formatBRLInternal(price)}\n` +
    `• Saldo livre atual: ${formatBRLInternal(budget.available)}\n` +
    `• Novo saldo livre: ${formatBRLInternal(nextAvailable)}` +
    warningLine;

  return {
    ok: true,
    lotId: lot.id,
    code: lot.code,
    realName,
    price,
    currentAvailable: budget.available,
    nextAvailable,
    willGoNegative,
    deficit: willGoNegative ? roundMoney(Math.abs(nextAvailable)) : 0,
    confirmMessage
  };
}

export function previewLotPriceChange(sourceState = {}, lotId, newPrice, lotsSecretMap = {}) {
  const lot = (sourceState.lots || []).find(l => l.id === lotId);
  if (!lot || isLotCancelled(lot)) {
    return { requiresWarning: false, delta: 0 };
  }

  const oldPrice = getLotFinancialValue(lot, lotsSecretMap);
  const normalizedNew = roundMoney(parseFloat(newPrice) || 0);
  const delta = roundMoney(normalizedNew - oldPrice);
  const budget = computeBudgetState(sourceState, lotsSecretMap);
  const nextAvailable = roundMoney(budget.available - delta);
  const willGoNegative = delta > 0 && nextAvailable < 0;

  return {
    requiresWarning: willGoNegative,
    oldPrice,
    newPrice: normalizedNew,
    delta,
    currentAvailable: budget.available,
    nextAvailable,
    deficit: willGoNegative ? roundMoney(Math.abs(nextAvailable)) : 0,
    confirmMessage: willGoNegative
      ? `Alterar o valor de ${formatBRLInternal(oldPrice)} para ${formatBRLInternal(normalizedNew)} deixará o caixa NEGATIVO em ${formatBRLInternal(Math.abs(nextAvailable))}.\n\nDeseja confirmar mesmo assim?`
      : ""
  };
}

export function applyLotStatusTransition(docState, lotId, targetStatus, now = Date.now()) {
  if (!docState || !Array.isArray(docState.lots)) {
    return { changed: false };
  }
  const lot = docState.lots.find(l => l.id === lotId);
  if (!lot) {
    return { changed: false };
  }

  if (targetStatus === LOT_STATUS.CANCELLED) {
    if (isLotCancelled(lot)) return { changed: false };
    lot.status = LOT_STATUS.CANCELLED;
    lot.cancelledAt = now;
    return { changed: true, lot };
  }

  if (targetStatus === LOT_STATUS.ACTIVE) {
    if (isLotActive(lot)) return { changed: false };
    lot.status = LOT_STATUS.ACTIVE;
    lot.restoredAt = now;
    delete lot.cancelledAt;
    return { changed: true, lot };
  }

  return { changed: false };
}

// =========================================================================
// 6. PRÉ-CHECAGEM & TRANSIÇÕES SEGURAS DE PARTICIPANTES
// =========================================================================
export function previewParticipantRemoval(sourceState = {}, participantId, lotsSecretMap = {}) {
  const person = (sourceState.participants || []).find(p => p.id === participantId);
  if (!person) {
    return { ok: false, reason: "NOT_FOUND" };
  }

  const budget = computeBudgetState(sourceState, lotsSecretMap);
  const fee = budget.fee;
  const hasPaidContribution = Boolean(
    !person.isAuctioneer && !person.exempt && person.paid && fee > 0
  );

  if (!hasPaidContribution) {
    return {
      ok: true,
      participantId: person.id,
      participantName: person.name,
      hasPaidContribution: false,
      refundAmount: 0,
      confirmMessage: `Remover "${person.name}" da lista de participantes?`
    };
  }

  const availableAfterRefund = roundMoney(budget.available - fee);
  const refundCausesNegative = availableAfterRefund < 0;

  return {
    ok: true,
    participantId: person.id,
    participantName: person.name,
    hasPaidContribution: true,
    refundAmount: fee,
    currentAvailable: budget.available,
    availableAfterRefund,
    refundCausesNegative,
    deficit: refundCausesNegative ? roundMoney(Math.abs(availableAfterRefund)) : 0
  };
}

export function previewPaymentReversal(
  sourceState = {},
  participantId,
  lotsSecretMap = {},
  reason = "unpay"
) {
  const person = (sourceState.participants || []).find(p => p.id === participantId);
  if (!person) {
    return { requiresConfirmation: false };
  }

  const budget = computeBudgetState(sourceState, lotsSecretMap);
  const hasPaidContribution = Boolean(
    !person.isAuctioneer && !person.exempt && person.paid && budget.fee > 0
  );

  if (!hasPaidContribution) {
    return { requiresConfirmation: false };
  }

  const nextAvailable = roundMoney(budget.available - budget.fee);
  const willGoNegative = nextAvailable < 0;

  const headline =
    reason === "auctioneer"
      ? `Definir "${person.name}" como Leiloeira isenta a inscrição dela e estorna ${formatBRLInternal(budget.fee)} do caixa.`
      : `Desmarcar o pagamento de "${person.name}" estorna ${formatBRLInternal(budget.fee)} do caixa.`;

  const warningLine = willGoNegative
    ? `\n\n⚠️ ATENÇÃO: O saldo livre ficará NEGATIVO em ${formatBRLInternal(Math.abs(nextAvailable))}!`
    : "";

  const confirmMessage =
    `${headline}\n\n` +
    `• Saldo livre atual: ${formatBRLInternal(budget.available)}\n` +
    `• Novo saldo livre: ${formatBRLInternal(nextAvailable)}` +
    warningLine +
    `\n\nDeseja continuar?`;

  return {
    requiresConfirmation: true,
    participantId: person.id,
    participantName: person.name,
    amount: budget.fee,
    currentAvailable: budget.available,
    nextAvailable,
    willGoNegative,
    deficit: willGoNegative ? roundMoney(Math.abs(nextAvailable)) : 0,
    confirmMessage
  };
}

export function applyParticipantRemoval(docState, participantId, options = {}) {
  if (!docState || !Array.isArray(docState.participants)) {
    return { removed: false };
  }

  const person = docState.participants.find(p => p.id === participantId);
  if (!person) {
    return { removed: false };
  }

  const fee = Math.max(0, roundMoney(parseFloat(docState.fee) || 0));
  const hadPaidFee = Boolean(!person.isAuctioneer && !person.exempt && person.paid && fee > 0);
  const financialAction = options.financialAction || "refund";
  const now = options.now || Date.now();

  let convertedToDonation = false;

  if (hadPaidFee && financialAction === "keep_as_donation") {
    if (!Array.isArray(docState.donations)) {
      docState.donations = [];
    }
    docState.donations.unshift({
      id: "don_" + now + "_" + Math.floor(Math.random() * 999),
      donorName: person.name,
      amount: fee,
      note: "Inscrição mantida no caixa (desistência)",
      createdAt: now
    });
    convertedToDonation = true;
  }

  docState.participants = docState.participants.filter(p => p.id !== participantId);

  (docState.lots || []).forEach(lot => {
    if (Array.isArray(lot.interested)) {
      lot.interested = lot.interested.filter(x => x !== participantId);
    }
    if (lot.votes && lot.votes[participantId]) {
      delete lot.votes[participantId];
    }
  });

  if (docState.activePoll && docState.activePoll.votes && docState.activePoll.votes[participantId]) {
    delete docState.activePoll.votes[participantId];
  }

  return {
    removed: true,
    participantName: person.name,
    hadPaidFee,
    amount: hadPaidFee ? fee : 0,
    convertedToDonation
  };
}