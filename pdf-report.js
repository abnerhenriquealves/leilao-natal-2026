// Módulo isolado para geração do Boletim Oficial em PDF (WhatsApp)
// Suporta isenção da leiloeira, doações discriminadas, presentes cancelados, destaque do presente mais valioso e limpeza de emojis

function cleanPdfText(str) {
  return String(str || "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function isLotActive(lot) {
  return Boolean(lot && !lot.cancelled);
}

export function generateAccountabilityPDF({ state, decryptedCache, fmtBRL }) {
  if (!window.jspdf || !window.jspdf.jsPDF) {
    alert("Biblioteca de PDF ainda carregando. Aguarde um segundo e tente novamente.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  if (typeof doc.autoTable !== "function") {
    alert("Plugin de tabelas do PDF ainda carregando. Aguarde um segundo e tente novamente.");
    return;
  }

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const participants = state.participants || [];
  const allLots = state.lots || [];
  const activeLots = allLots.filter(isLotActive);
  const cancelledLots = allLots.filter(l => !isLotActive(l));
  const donations = Array.isArray(state.donations) ? state.donations : [];

  const participantNameById = Object.fromEntries(
    participants.map(p => [p.id, cleanPdfText(p.name)])
  );

  const resolvePersonName = (idOrName) => {
    if (!idOrName) return "";
    return participantNameById[idOrName] || cleanPdfText(idOrName);
  };

  // Leiloeira é isenta de taxa; apenas participantes pagantes entram na arrecadação de inscrições
  const paidList = participants.filter(p => p.paid && !p.isAuctioneer);
  const feesCollected = paidList.length * (state.fee || 0);
  const donationsTotal = donations.reduce((acc, d) => acc + (parseFloat(d.amount) || 0), 0);
  const collected = feesCollected + donationsTotal;

  let totalSpent = 0;
  let mostValuable = null;
  let mostCoveted = null;
  let biggestTrap = null;
  const guessCountsByPerson = {};

  const rows = activeLots.map((lot, idx) => {
    const dec = decryptedCache[lot.id] || lot.revealedData || { realName: "Não identificado", realPrice: 0 };
    const price = parseFloat(dec.realPrice) || 0;
    totalSpent += price;

    const codeClean = cleanPdfText(lot.code || `Presente #${idx + 1}`);
    const realNameClean = cleanPdfText(dec.realName || "Não identificado");

    const interestedNames = (lot.interested || [])
      .map(resolvePersonName)
      .filter(Boolean);

    const guesses = lot.guesses || [];
    const guessAuthors = [...new Set(
      guesses.map(g => resolvePersonName(g.authorId || g.author)).filter(Boolean)
    )];

    const votes = lot.votes || {};
    const treasures = Object.values(votes).filter(v => v === "treasure").length;
    const traps = Object.values(votes).filter(v => v === "trap").length;

    // Presente de maior valor real
    if (price > 0 && (!mostValuable || price > mostValuable.price)) {
      mostValuable = {
        code: codeClean,
        realName: realNameClean,
        price,
        interestedNames,
        guessAuthors,
        guessesCount: guesses.length
      };
    }

    // Presente mais disputado
    const covetScore = interestedNames.length * 2 + treasures;
    if (covetScore > 0 && (!mostCoveted || covetScore > mostCoveted.score)) {
      mostCoveted = {
        code: codeClean,
        realName: realNameClean,
        score: covetScore,
        interestedNames,
        treasures
      };
    }

    // Campeão de cilada
    if (traps > 0 && (!biggestTrap || traps > biggestTrap.traps)) {
      biggestTrap = {
        code: codeClean,
        realName: realNameClean,
        traps
      };
    }

    // Contagem de palpites por participante
    guesses.forEach(g => {
      const person = resolvePersonName(g.authorId || g.author);
      if (person) {
        guessCountsByPerson[person] = (guessCountsByPerson[person] || 0) + 1;
      }
    });

    const statsParts = [];
    if (interestedNames.length > 0) statsParts.push(`${interestedNames.length} de olho`);
    if (guesses.length > 0) statsParts.push(`${guesses.length} palpites`);
    if (treasures > 0) statsParts.push(`${treasures} tesouro`);
    if (traps > 0) statsParts.push(`${traps} cilada`);

    return [
      codeClean,
      realNameClean,
      fmtBRL(price),
      statsParts.length > 0 ? statsParts.join(" • ") : "Sem votos"
    ];
  });

  let topGuesser = null;
  Object.entries(guessCountsByPerson).forEach(([author, count]) => {
    if (!topGuesser || count > topGuesser.count) {
      topGuesser = { author, count };
    }
  });

  const balance = collected - totalSpent;

  // Cabeçalho festivo
  doc.setFillColor(43, 6, 8);
  doc.rect(0, 0, pageWidth, 40, "F");

  doc.setDrawColor(229, 185, 76);
  doc.setLineWidth(0.7);
  doc.line(14, 36, pageWidth - 14, 36);

  doc.setTextColor(229, 185, 76);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("BOLETIM OFICIAL & PRESTACAO DE CONTAS EM FAMILIA", pageWidth / 2, 12, { align: "center" });

  doc.setTextColor(255, 243, 196);
  doc.setFontSize(20);
  doc.text("Leilao de Natal 2026", pageWidth / 2, 22, { align: "center" });

  doc.setTextColor(245, 215, 127);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Abner & Lucelia  |  Resumo Transparente da Brincadeira", pageWidth / 2, 30, { align: "center" });

  let y = 47;
  doc.setTextColor(43, 6, 8);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("1. Resumo do Caixa da Festa", 14, y);
  y += 4;

  const collectedSubLabel = donations.length > 0
    ? `ARRECADADO (${paidList.length} pag. + doacoes)`
    : `ARRECADADO (${paidList.length} pagantes)`;

  const cardW = (pageWidth - 28 - 8) / 3;
  const cards = [
    {
      label: collectedSubLabel,
      value: fmtBRL(collected),
      bg: [240, 253, 244],
      border: [22, 163, 74],
      valColor: [21, 128, 61]
    },
    {
      label: `INVESTIDO (${activeLots.length} presentes)`,
      value: fmtBRL(totalSpent),
      bg: [255, 251, 235],
      border: [217, 119, 6],
      valColor: [180, 83, 9]
    },
    {
      label: balance >= 0 ? "SALDO / TROCO FINAL" : "INTEIRADO PELA LEILOEIRA",
      value: fmtBRL(Math.abs(balance)),
      bg: [253, 242, 248],
      border: [159, 18, 57],
      valColor: [136, 19, 55]
    }
  ];

  cards.forEach((c, i) => {
    const x = 14 + i * (cardW + 4);
    doc.setFillColor(...c.bg);
    doc.setDrawColor(...c.border);
    doc.setLineWidth(0.4);
    doc.roundedRect(x, y, cardW, 19, 2.5, 2.5, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.8);
    doc.setTextColor(90, 90, 90);
    doc.text(c.label, x + cardW / 2, y + 6.5, { align: "center" });

    doc.setFontSize(12);
    doc.setTextColor(...c.valColor);
    doc.text(c.value, x + cardW / 2, y + 14.5, { align: "center" });
  });

  y += 25;

  // Se houver doações extras registradas, exibe tabela discriminada
  if (donations.length > 0) {
    doc.setTextColor(43, 6, 8);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(`Doacoes Extras para o Caixa (${fmtBRL(donationsTotal)})`, 14, y);
    y += 2.5;

    const donationRows = donations.map(d => [
      cleanPdfText(d.donorName || "Anonimo"),
      cleanPdfText(d.note || "-"),
      fmtBRL(parseFloat(d.amount) || 0)
    ]);

    doc.autoTable({
      startY: y,
      head: [["Doador(a)", "Observacao", "Valor Doado"]],
      body: donationRows,
      theme: "grid",
      styles: {
        font: "helvetica",
        fontSize: 8,
        cellPadding: 2.2,
        textColor: [35, 35, 35],
        lineColor: [225, 210, 195],
        lineWidth: 0.2
      },
      headStyles: {
        fillColor: [22, 101, 52],
        textColor: [255, 255, 255],
        fontStyle: "bold"
      },
      columnStyles: {
        0: { cellWidth: 58, fontStyle: "bold" },
        1: { cellWidth: 96 },
        2: { cellWidth: 28, halign: "right", fontStyle: "bold" }
      },
      margin: { left: 14, right: 14 }
    });

    y = doc.lastAutoTable.finalY + 6;
  }

  // Destaques & Bastidores da Galera
  const highlightLines = [];

  if (mostValuable) {
    const eyesTxt = mostValuable.interestedNames.length > 0
      ? `De olho: ${mostValuable.interestedNames.join(", ")}`
      : "Ninguem marcou De Olho";
    const guessTxt = mostValuable.guessAuthors.length > 0
      ? `Palpites (${mostValuable.guessesCount}): ${mostValuable.guessAuthors.join(", ")}`
      : "Sem palpites no mural";
    highlightLines.push(
      `• Presente Mais Valioso: ${mostValuable.code} (${mostValuable.realName} — ${fmtBRL(mostValuable.price)}). ${eyesTxt} | ${guessTxt}.`
    );
  }

  if (mostCoveted) {
    const covetedWho = mostCoveted.interestedNames.length > 0
      ? ` (${mostCoveted.interestedNames.join(", ")})`
      : "";
    highlightLines.push(
      `• Mais Disputado: ${mostCoveted.code} (${mostCoveted.realName}) — ${mostCoveted.interestedNames.length} de olho${covetedWho} e ${mostCoveted.treasures} voto(s) de Tesouro.`
    );
  } else {
    highlightLines.push("• Mais Disputado: Todos os presentes tiveram torcida equilibrada!");
  }

  if (biggestTrap) {
    highlightLines.push(
      `• Campeao de Cilada: ${biggestTrap.code} (${biggestTrap.traps} voto(s) de Cilada) — era ${biggestTrap.realName}!`
    );
  } else {
    highlightLines.push("• Campeao de Cilada: Ninguem arriscou votar em cilada desta vez!");
  }

  if (topGuesser) {
    highlightLines.push(
      `• Campeao(a) dos Palpites: ${topGuesser.author} liderou a resenha com ${topGuesser.count} palpite(s) no mural.`
    );
  } else {
    highlightLines.push("• Campeao(a) dos Palpites: A familia guardou os palpites para a hora do leilao!");
  }

  const wrappedBlocks = highlightLines.map(line => doc.splitTextToSize(line, pageWidth - 36));
  const totalTextLines = wrappedBlocks.reduce((acc, blk) => acc + blk.length, 0);
  const boxHeight = 11 + totalTextLines * 4.4;

  if (y + boxHeight + 25 > pageHeight - 14) {
    doc.addPage();
    y = 16;
  }

  doc.setFillColor(252, 248, 242);
  doc.setDrawColor(229, 185, 76);
  doc.setLineWidth(0.4);
  doc.roundedRect(14, y, pageWidth - 28, boxHeight, 2.5, 2.5, "FD");

  doc.setTextColor(120, 53, 15);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("2. Destaques & Bastidores da Galera", 18, y + 6.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.3);
  doc.setTextColor(55, 48, 45);

  let textY = y + 12;
  wrappedBlocks.forEach(lines => {
    doc.text(lines, 18, textY);
    textY += lines.length * 4.4;
  });

  y += boxHeight + 7;

  if (y + 24 > pageHeight - 14) {
    doc.addPage();
    y = 16;
  }

  doc.setTextColor(43, 6, 8);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("3. O Que Tinha Dentro de Cada Caixa", 14, y);
  y += 3;

  doc.autoTable({
    startY: y,
    head: [["Caixa / Apelido", "O Que Era (Revelado)", "Valor Pago", "Movimento no Site"]],
    body: rows.length > 0 ? rows : [["-", "Nenhum presente ativo cadastrado", "R$ 0,00", "-"]],
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: 2.8,
      textColor: [35, 35, 35],
      lineColor: [225, 210, 195],
      lineWidth: 0.2
    },
    headStyles: {
      fillColor: [68, 12, 17],
      textColor: [255, 243, 196],
      fontStyle: "bold"
    },
    alternateRowStyles: {
      fillColor: [253, 250, 246]
    },
    columnStyles: {
      0: { cellWidth: 44, fontStyle: "bold" },
      1: { cellWidth: 64 },
      2: { cellWidth: 26, halign: "right", fontStyle: "bold" },
      3: { cellWidth: 48, textColor: [90, 90, 90] }
    },
    foot: [[
      "TOTAL GERAL",
      `${activeLots.length} presente(s) adquiridos`,
      fmtBRL(totalSpent),
      balance >= 0 ? `Sobrou ${fmtBRL(balance)}` : `Inteira de ${fmtBRL(Math.abs(balance))}`
    ]],
    footStyles: {
      fillColor: [245, 235, 215],
      textColor: [43, 6, 8],
      fontStyle: "bold"
    },
    margin: { left: 14, right: 14 }
  });

  // Se houver presentes cancelados/estornados, registra em seção separada para transparência
  if (cancelledLots.length > 0) {
    y = doc.lastAutoTable.finalY + 7;
    if (y + 24 > pageHeight - 14) {
      doc.addPage();
      y = 16;
    }

    doc.setTextColor(136, 19, 55);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(`4. Presentes Cancelados / Estornados (${cancelledLots.length} — Sem Impacto no Caixa)`, 14, y);
    y += 3;

    const cancelledRows = cancelledLots.map((lot, idx) => {
      const dec = decryptedCache[lot.id] || lot.revealedData || { realName: "Não identificado", realPrice: 0 };
      const price = parseFloat(dec.realPrice) || 0;
      return [
        cleanPdfText(lot.code || `Cancelado #${idx + 1}`),
        cleanPdfText(dec.realName || "Não identificado"),
        fmtBRL(price),
        cleanPdfText(lot.cancelledReason || "Cancelado / estornado pela Leiloeira")
      ];
    });

    doc.autoTable({
      startY: y,
      head: [["Caixa / Apelido", "Item Original", "Valor Estornado", "Motivo / Situacao"]],
      body: cancelledRows,
      theme: "grid",
      styles: {
        font: "helvetica",
        fontSize: 8,
        cellPadding: 2.3,
        textColor: [95, 65, 70],
        lineColor: [235, 205, 210],
        lineWidth: 0.2
      },
      headStyles: {
        fillColor: [136, 19, 55],
        textColor: [255, 241, 242],
        fontStyle: "bold"
      },
      columnStyles: {
        0: { cellWidth: 42, fontStyle: "bold" },
        1: { cellWidth: 58 },
        2: { cellWidth: 26, halign: "right" },
        3: { cellWidth: 56 }
      },
      margin: { left: 14, right: 14 }
    });
  }

  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(
      `Leilao de Natal 2026 • Abner & Lucelia • Pagina ${i} de ${pageCount}`,
      pageWidth / 2,
      pageHeight - 8,
      { align: "center" }
    );
  }

  doc.save("Boletim_Leilao_Natal_2026.pdf");
}