// Módulo isolado para geração do Boletim Oficial em PDF (WhatsApp)

export function generateAccountabilityPDF({ state, decryptedCache, fmtBRL }) {
  if (!window.jspdf || !window.jspdf.jsPDF) {
    alert("Biblioteca de PDF ainda carregando. Aguarde um segundo e tente novamente.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();

  const participants = state.participants || [];
  const lots = state.lots || [];
  const paidList = participants.filter(p => p.paid);
  const collected = paidList.length * (state.fee || 0);

  let totalSpent = 0;
  const rows = lots.map((lot, idx) => {
    const dec = decryptedCache[lot.id] || lot.revealedData || { realName: "Não identificado", realPrice: 0 };
    totalSpent += dec.realPrice || 0;
    const interestedCount = (lot.interested || []).length;
    const guessesCount = (lot.guesses || []).length;
    const votes = lot.votes || {};
    const treasures = Object.values(votes).filter(v => v === "treasure").length;
    const traps = Object.values(votes).filter(v => v === "trap").length;

    const statsParts = [];
    if (interestedCount > 0) statsParts.push(`${interestedCount} de olho`);
    if (guessesCount > 0) statsParts.push(`${guessesCount} palpites`);
    if (treasures > 0) statsParts.push(`${treasures} tesouro`);
    if (traps > 0) statsParts.push(`${traps} cilada`);

    return [
      lot.code || `Presente #${idx + 1}`,
      dec.realName,
      fmtBRL(dec.realPrice),
      statsParts.length > 0 ? statsParts.join(" • ") : "Sem votos"
    ];
  });

  const balance = collected - totalSpent;

  let mostCoveted = null;
  let biggestTrap = null;
  const guessCountsByAuthor = {};

  lots.forEach(lot => {
    const dec = decryptedCache[lot.id] || lot.revealedData || { realName: "" };
    const interested = (lot.interested || []).length;
    const votes = lot.votes || {};
    const treasures = Object.values(votes).filter(v => v === "treasure").length;
    const traps = Object.values(votes).filter(v => v === "trap").length;

    const covetScore = interested * 2 + treasures;
    if (covetScore > 0 && (!mostCoveted || covetScore > mostCoveted.score)) {
      mostCoveted = { code: lot.code, realName: dec.realName, score: covetScore, interested, treasures };
    }
    if (traps > 0 && (!biggestTrap || traps > biggestTrap.traps)) {
      biggestTrap = { code: lot.code, realName: dec.realName, traps };
    }
    (lot.guesses || []).forEach(g => {
      if (g.author) {
        guessCountsByAuthor[g.author] = (guessCountsByAuthor[g.author] || 0) + 1;
      }
    });
  });

  let topGuesser = null;
  Object.entries(guessCountsByAuthor).forEach(([author, count]) => {
    if (!topGuesser || count > topGuesser.count) {
      topGuesser = { author, count };
    }
  });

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

  const cardW = (pageWidth - 28 - 8) / 3;
  const cards = [
    {
      label: `ARRECADADO (${paidList.length} inscritos)`,
      value: fmtBRL(collected),
      bg: [240, 253, 244],
      border: [22, 163, 74],
      valColor: [21, 128, 61]
    },
    {
      label: `INVESTIDO (${lots.length} presentes)`,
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
    doc.setFontSize(7);
    doc.setTextColor(90, 90, 90);
    doc.text(c.label, x + cardW / 2, y + 6.5, { align: "center" });

    doc.setFontSize(12);
    doc.setTextColor(...c.valColor);
    doc.text(c.value, x + cardW / 2, y + 14.5, { align: "center" });
  });

  y += 26;

  doc.setFillColor(252, 248, 242);
  doc.setDrawColor(229, 185, 76);
  doc.setLineWidth(0.4);
  doc.roundedRect(14, y, pageWidth - 28, 27, 2.5, 2.5, "FD");

  doc.setTextColor(120, 53, 15);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("2. Destaques & Bastidores da Galera", 18, y + 6.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(55, 48, 45);

  const line1 = mostCoveted
    ? `• Mais Disputado: ${mostCoveted.code} (${mostCoveted.realName}) — ${mostCoveted.interested} de olho e ${mostCoveted.treasures} votos de Tesouro.`
    : "• Mais Disputado: Todos os presentes tiveram torcida equilibrada!";
  const line2 = biggestTrap
    ? `• Campeao de Cilada: ${biggestTrap.code} (${biggestTrap.traps} votos de Cilada) — era ${biggestTrap.realName}!`
    : "• Campeao de Cilada: Ninguem arriscou votar em cilada desta vez!";
  const line3 = topGuesser
    ? `• Campeao(a) dos Palpites: ${topGuesser.author} liderou a resenha com ${topGuesser.count} palpite(s) no mural.`
    : "• Campeao(a) dos Palpites: A familia guardou os palpites para a hora do leilao!";

  doc.text(doc.splitTextToSize(line1, pageWidth - 36)[0], 18, y + 12.5);
  doc.text(doc.splitTextToSize(line2, pageWidth - 36)[0], 18, y + 18);
  doc.text(doc.splitTextToSize(line3, pageWidth - 36)[0], 18, y + 23.5);

  y += 34;

  doc.setTextColor(43, 6, 8);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("3. O Que Tinha Dentro de Cada Caixa", 14, y);
  y += 3;

  doc.autoTable({
    startY: y,
    head: [["Caixa / Apelido", "O Que Era (Revelado)", "Valor Pago", "Movimento no Site"]],
    body: rows.length > 0 ? rows : [["-", "Nenhum presente cadastrado", "R$ 0,00", "-"]],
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
      `${lots.length} presente(s) adquiridos`,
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

  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(
      `Leilao de Natal 2026 • Abner & Lucelia • Pagina ${i} de ${pageCount}`,
      pageWidth / 2,
      doc.internal.pageSize.getHeight() - 8,
      { align: "center" }
    );
  }

  doc.save("Boletim_Leilao_Natal_2026.pdf");
}