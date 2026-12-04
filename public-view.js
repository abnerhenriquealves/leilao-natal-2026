import {
  store,
  mutateState,
  getCurrentParticipant,
  resolveParticipantName,
  entryMatchesUser,
  getParticipantVoteForLot,
  getParticipantPollChoices
} from "./firebase-store.js?v=20261206";
import {
  fmtBRL,
  escapeHTML,
  getLotTimestamp,
  showToast,
  updateFilterScrollUI
} from "./ui-helpers.js?v=20261206";
import {
  playCoinSound,
  playTreasureSound,
  playTrapSound,
  playGavelSound,
  playFanfareSound,
  playPopSound,
  launchConfetti
} from "./sounds.js?v=20261206";

// =========================================================================
// ESTADO LOCAL DA VITRINE PÚBLICA
// =========================================================================
const PODIUM_COLLAPSE_KEY = "leilao_podium_collapsed_v1";

let podiumCollapsed = localStorage.getItem(PODIUM_COLLAPSE_KEY) === "1";
let filterMode = "recent";
let searchQuery = "";
let expandedComments = {};
let latestGuessLotId = null;
let autoPollShownForId = null;

// =========================================================================
// 1. PÓDIO TOP 3 & ATALHO DA ÚLTIMA RESENHA
// =========================================================================
function applyPodiumCollapseUI() {
  const grid = document.getElementById("podiumGrid");
  const icon = document.getElementById("podiumCollapseIcon");
  if (!grid || !icon) return;
  grid.classList.toggle("hidden", podiumCollapsed);
  icon.textContent = podiumCollapsed ? "▼" : "▲";
}

export function togglePodiumCollapse() {
  podiumCollapsed = !podiumCollapsed;
  try {
    localStorage.setItem(PODIUM_COLLAPSE_KEY, podiumCollapsed ? "1" : "0");
  } catch {}
  applyPodiumCollapseUI();
}

function renderPodium(lots) {
  const sec = document.getElementById("podiumSection");
  const grid = document.getElementById("podiumGrid");
  if (!sec || !grid) return;

  if (store.state.revealed || !lots || lots.length === 0) {
    sec.classList.add("hidden");
    return;
  }

  const ranked = lots
    .map(l => {
      const interestedCount = (l.interested || []).length;
      const treasures = Object.values(l.votes || {}).filter(v => v === "treasure").length;
      const score = interestedCount * 2 + treasures;
      return { id: l.id, code: l.code, interestedCount, treasures, score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (ranked.length === 0) {
    sec.classList.add("hidden");
    return;
  }

  const medals = ["🥇", "🥈", "🥉"];
  sec.classList.remove("hidden");
  applyPodiumCollapseUI();

  grid.innerHTML = ranked
    .map(
      (item, idx) => `
      <button type="button" onclick="focusLotCard('${escapeHTML(item.id)}')"
        class="text-left bg-black/40 hover:bg-black/60 border ${idx === 0 ? "border-[#e5b94c]/70" : "border-white/15"} rounded-xl px-3 py-2 transition flex items-center gap-2.5">
        <span class="text-lg shrink-0">${medals[idx]}</span>
        <div class="min-w-0">
          <p class="text-xs font-bold text-white truncate">${escapeHTML(item.code)}</p>
          <p class="text-[10px] text-amber-200/80">🔥 ${item.interestedCount} de olho • 💎 ${item.treasures}</p>
        </div>
      </button>
    `
    )
    .join("");
}

function updateLatestActivityBanner(lots) {
  let latest = null;
  lots.forEach((lot, idx) => {
    const guesses = lot.guesses || [];
    if (guesses.length === 0) return;
    const lastG = guesses[guesses.length - 1];
    const ts = lastG.at || lot.lastActivityAt || idx + 1;
    if (!latest || ts >= latest.ts) {
      const authorName = resolveParticipantName(lastG.authorId || lastG.author);
      latest = {
        ts,
        lotId: lot.id,
        code: lot.code,
        author: authorName,
        text: lastG.text
      };
    }
  });

  const banner = document.getElementById("latestActivityBanner");
  if (!banner) return;

  if (latest) {
    latestGuessLotId = latest.lotId;
    const textEl = document.getElementById("latestActivityText");
    if (textEl) {
      textEl.innerHTML = `<strong>${escapeHTML(latest.author)}</strong> em <strong>${escapeHTML(latest.code)}</strong>: "${escapeHTML(latest.text)}"`;
    }
    banner.classList.remove("hidden");
  } else {
    latestGuessLotId = null;
    banner.classList.add("hidden");
  }
}

// =========================================================================
// 2. NAVEGAÇÃO, FILTROS & BUSCA NA VITRINE
// =========================================================================
export function switchTab(tab) {
  ["lots", "participants", "rules"].forEach(t => {
    const viewEl = document.getElementById("view-" + t);
    const btn = document.getElementById("tab-" + t);
    if (viewEl) viewEl.classList.toggle("hidden", t !== tab);
    if (btn) {
      btn.className =
        t === tab
          ? "py-2 rounded-lg text-xs sm:text-sm font-semibold gold-btn shimmer-effect transition"
          : "py-2 rounded-lg text-xs sm:text-sm font-semibold text-amber-100/80 hover:bg-white/5 transition";
    }
  });
  if (tab === "lots") {
    setTimeout(updateFilterScrollUI, 50);
  }
}

export function setFilterMode(mode) {
  filterMode = mode;
  document.querySelectorAll(".filter-pill").forEach(btn => {
    const isActive = btn.dataset.filter === mode;
    btn.className = isActive
      ? "filter-pill shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold gold-btn transition"
      : "filter-pill shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold bg-black/40 border border-white/15 text-amber-100/85 hover:bg-white/10 transition";
  });
  renderLots();
}

export function setSearchQuery(q) {
  searchQuery = (q || "").trim().toLowerCase();
  renderLots();
}

export function toggleComments(lotId) {
  expandedComments[lotId] = !expandedComments[lotId];
  renderLots();
}

function triggerCardHighlight(lotId) {
  const el = document.getElementById("card_" + lotId);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("highlight-card");
  void el.offsetWidth;
  el.classList.add("highlight-card");
  el.addEventListener(
    "animationend",
    () => {
      el.classList.remove("highlight-card");
    },
    { once: true }
  );
}

export function focusLotCard(lotId) {
  switchTab("lots");
  searchQuery = "";
  const searchEl = document.getElementById("searchInput");
  if (searchEl) searchEl.value = "";
  setFilterMode("recent");
  setTimeout(() => triggerCardHighlight(lotId), 100);
}

export function jumpToLatestGuess() {
  if (!latestGuessLotId) return;
  switchTab("lots");
  searchQuery = "";
  const searchEl = document.getElementById("searchInput");
  if (searchEl) searchEl.value = "";
  setFilterMode("discussed");
  expandedComments[latestGuessLotId] = true;
  renderLots();
  setTimeout(() => triggerCardHighlight(latestGuessLotId), 100);
}

// =========================================================================
// 3. INTERAÇÕES DOS PARTICIPANTES (DE OLHO, RADAR, PALPITES E REAÇÕES)
// =========================================================================
export async function toggleInterest(lotId) {
  const me = getCurrentParticipant();
  if (!me) {
    showToast("Escolha seu nome lá em cima primeiro para marcar seus favoritos!", "warning");
    return;
  }

  let limitReached = false;
  let added = false;

  try {
    await mutateState(docState => {
      const lots = docState.lots || [];
      const lot = lots.find(l => l.id === lotId);
      if (!lot) return false;
      if (!Array.isArray(lot.interested)) lot.interested = [];

      const existingIdx = lot.interested.findIndex(x => entryMatchesUser(x, me));
      if (existingIdx >= 0) {
        lot.interested.splice(existingIdx, 1);
      } else {
        const totalMyInterests = lots.filter(
          l => Array.isArray(l.interested) && l.interested.some(x => entryMatchesUser(x, me))
        ).length;
        if (totalMyInterests >= 3) {
          limitReached = true;
          return false;
        }
        lot.interested.push(me.id);
        added = true;
      }
    });

    if (limitReached) {
      showToast("Você já marcou 3 presentes em 'De Olho'! Desmarque um para escolher outro.", "warning");
    } else if (added) {
      playCoinSound();
    }
  } catch {
    showToast("Erro de conexão ao salvar sua marcação. Tente novamente.", "error");
  }
}

export async function voteRadar(lotId, type) {
  const me = getCurrentParticipant();
  if (!me) {
    showToast("Escolha seu nome lá em cima primeiro para votar!", "warning");
    return;
  }

  let appliedType = null;

  try {
    await mutateState(docState => {
      const lot = (docState.lots || []).find(l => l.id === lotId);
      if (!lot) return false;
      if (!lot.votes) lot.votes = {};

      const currentVote = getParticipantVoteForLot(lot.votes, me);
      Object.keys(lot.votes).forEach(k => {
        if (k !== me.id && k.toLowerCase() === me.name.toLowerCase()) {
          delete lot.votes[k];
        }
      });

      if (currentVote === type) {
        delete lot.votes[me.id];
      } else {
        lot.votes[me.id] = type;
        appliedType = type;
      }
    });

    if (appliedType === "treasure") playTreasureSound();
    else if (appliedType === "trap") playTrapSound();
  } catch {
    showToast("Erro de conexão ao registrar voto.", "error");
  }
}

export async function addGuess(e, lotId) {
  e.preventDefault();
  const me = getCurrentParticipant();
  if (!me) {
    showToast("Escolha seu nome lá em cima primeiro para dar um palpite!", "warning");
    return;
  }

  const input = document.getElementById("guessInput_" + lotId);
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;

  expandedComments[lotId] = true;
  input.value = "";
  playGavelSound();

  try {
    await mutateState(docState => {
      const lot = (docState.lots || []).find(l => l.id === lotId);
      if (!lot) return false;
      if (!Array.isArray(lot.guesses)) lot.guesses = [];
      const now = Date.now();
      lot.guesses.push({
        id: "g_" + now + "_" + Math.floor(Math.random() * 999),
        authorId: me.id,
        author: me.name,
        text,
        at: now,
        reactions: { laugh: [], target: [] }
      });
      lot.lastActivityAt = now;
    });
  } catch {
    showToast("Erro de conexão ao enviar palpite.", "error");
  }
}

export async function toggleGuessReaction(lotId, guessIdx, type) {
  const me = getCurrentParticipant();
  if (!me) {
    showToast("Escolha seu nome lá em cima primeiro para reagir!", "warning");
    return;
  }

  let added = false;

  try {
    await mutateState(docState => {
      const lot = (docState.lots || []).find(l => l.id === lotId);
      if (!lot || !Array.isArray(lot.guesses) || !lot.guesses[guessIdx]) return false;

      const guess = lot.guesses[guessIdx];
      if (!guess.reactions) guess.reactions = { laugh: [], target: [] };
      if (!Array.isArray(guess.reactions[type])) guess.reactions[type] = [];

      const arr = guess.reactions[type];
      const idx = arr.findIndex(x => entryMatchesUser(x, me));
      if (idx >= 0) {
        arr.splice(idx, 1);
      } else {
        arr.push(me.id);
        added = true;
      }
    });

    if (added) playPopSound();
  } catch {
    showToast("Erro ao registrar reação.", "error");
  }
}

// =========================================================================
// 4. ENQUETE FLUTUANTE DOS PARTICIPANTES
// =========================================================================
export function updatePublicPollUI() {
  const pill = document.getElementById("floatingPollPill");
  const modal = document.getElementById("pollModal");
  if (!pill || !modal) return;

  const poll = store.state.activePoll;
  if (!poll || store.state.revealed || store.currentMainView === "admin") {
    pill.classList.add("hidden");
    modal.classList.add("hidden");
    return;
  }

  pill.classList.remove("hidden");
  const me = getCurrentParticipant();
  const hasVoted = Boolean(me && getParticipantPollChoices(poll.votes || {}, me));
  const pillText = document.getElementById("floatingPollPillText");
  if (pillText) {
    pillText.textContent = hasVoted ? "Enquete • Voto registrado ✓" : "Enquete Ativa • Vote agora!";
  }
}

export function checkAutoOpenPollModal() {
  const poll = store.state.activePoll;
  if (!poll || store.state.revealed || store.adminPassword || store.currentMainView === "admin") return;
  if (autoPollShownForId === poll.id) return;

  const me = getCurrentParticipant();
  const hasVoted = Boolean(me && getParticipantPollChoices(poll.votes || {}, me));
  if (!hasVoted) {
    autoPollShownForId = poll.id;
    openPollModal();
  }
}

export function openPollModal() {
  const poll = store.state.activePoll;
  if (!poll) return;

  const qEl = document.getElementById("pollModalQuestion");
  if (qEl) qEl.textContent = poll.question;

  const quickPick = document.getElementById("pollUserQuickPick");
  const quickSel = document.getElementById("pollModalUserSelect");
  const participants = store.state.participants || [];
  const me = getCurrentParticipant();

  if (quickPick && quickSel) {
    if (!me) {
      quickPick.classList.remove("hidden");
      quickSel.innerHTML =
        `<option value="">-- Escolha seu nome --</option>` +
        participants
          .map(p => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`)
          .join("");
    } else {
      quickPick.classList.add("hidden");
    }
  }

  const previousChoices = (me && getParticipantPollChoices(poll.votes || {}, me)) || [];
  const optsContainer = document.getElementById("pollModalOptions");
  if (optsContainer) {
    optsContainer.innerHTML = (poll.options || [])
      .map(opt => {
        const checked = previousChoices.includes(opt.id) ? "checked" : "";
        return `
          <label class="flex items-center gap-3 bg-black/40 hover:bg-black/60 border border-[#e5b94c]/30 rounded-xl p-3 cursor-pointer transition">
            <input type="checkbox" value="${escapeHTML(opt.id)}" ${checked} class="poll-vote-cb w-4 h-4 accent-[#e5b94c] shrink-0">
            <span class="text-xs sm:text-sm text-white font-medium">${escapeHTML(opt.label)}</span>
          </label>
        `;
      })
      .join("");
  }

  const modal = document.getElementById("pollModal");
  if (modal) modal.classList.remove("hidden");
}

export function closePollModal() {
  const modal = document.getElementById("pollModal");
  if (modal) modal.classList.add("hidden");
}

export async function submitPollVote(e) {
  e.preventDefault();
  const me = getCurrentParticipant();
  if (!me) {
    showToast("Escolha seu nome na caixinha acima primeiro para registrar seu voto!", "warning");
    return;
  }
  const poll = store.state.activePoll;
  if (!poll) return;

  const selected = Array.from(document.querySelectorAll(".poll-vote-cb:checked")).map(cb => cb.value);
  if (selected.length === 0) {
    showToast("Marque pelo menos uma opção antes de enviar!", "warning");
    return;
  }

  closePollModal();
  playFanfareSound();
  launchConfetti();

  try {
    await mutateState(docState => {
      if (!docState.activePoll) return false;
      if (!docState.activePoll.votes) docState.activePoll.votes = {};
      Object.keys(docState.activePoll.votes).forEach(k => {
        if (k !== me.id && k.toLowerCase() === me.name.toLowerCase()) {
          delete docState.activePoll.votes[k];
        }
      });
      docState.activePoll.votes[me.id] = selected;
    });
    showToast("Voto registrado na enquete! Obrigado por participar.", "success");
  } catch {
    showToast("Erro de conexão ao enviar seu voto.", "error");
  }
}

// =========================================================================
// 5. RENDERIZAÇÃO DOS PRESENTES & DA ÁREA PÚBLICA
// =========================================================================
export function renderLots() {
  const container = document.getElementById("lotsContainer");
  if (!container) return;

  const rawLots = store.state.lots || [];
  if (rawLots.length === 0) {
    container.innerHTML = `<p class="text-center text-sm text-amber-200/60 py-8">Nenhum presente cadastrado ainda. Aguarde a leiloeira preparar as caixas!</p>`;
    return;
  }

  const me = getCurrentParticipant();

  const newestIds = new Set(
    [...rawLots]
      .map((l, idx) => ({ id: l.id, ts: getLotTimestamp(l, idx) }))
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 3)
      .map(x => x.id)
  );

  let list = rawLots.map((lot, idx) => {
    const interested = lot.interested || [];
    const votes = lot.votes || {};
    const guesses = lot.guesses || [];
    const clues = lot.clues || [];
    const treasures = Object.values(votes).filter(v => v === "treasure").length;
    const traps = Object.values(votes).filter(v => v === "trap").length;
    const ts = getLotTimestamp(lot, idx);
    const lastGuessTs =
      guesses.length > 0 ? guesses[guesses.length - 1].at || lot.lastActivityAt || ts : 0;

    return { lot, idx, ts, lastGuessTs, interested, votes, guesses, clues, treasures, traps };
  });

  if (searchQuery) {
    list = list.filter(({ lot, clues }) => {
      const hay = [lot.code, lot.hint, lot.tier, ...clues].join(" ").toLowerCase();
      return hay.includes(searchQuery);
    });
  }

  if (filterMode === "favorites") {
    if (!me) {
      container.innerHTML = `<p class="text-center text-xs text-amber-200/75 py-8">Selecione seu nome lá em cima para ver seus presentes favoritos!</p>`;
      return;
    }
    list = list.filter(x => x.interested.some(entry => entryMatchesUser(entry, me)));
  } else if (filterMode === "forgotten") {
    list = list.filter(
      x => x.interested.length === 0 && x.guesses.length === 0 && x.treasures === 0 && x.traps === 0
    );
  } else if (filterMode === "discussed") {
    list = list.filter(x => x.guesses.length > 0).sort((a, b) => b.lastGuessTs - a.lastGuessTs);
  } else if (filterMode === "coveted") {
    list.sort(
      (a, b) =>
        b.interested.length * 2 + b.treasures - (a.interested.length * 2 + a.treasures) ||
        b.ts - a.ts
    );
  } else if (filterMode === "traps") {
    list.sort((a, b) => b.traps - a.traps || b.ts - a.ts);
  } else {
    list.sort((a, b) => b.ts - a.ts);
  }

  if (list.length === 0) {
    container.innerHTML = `<p class="text-center text-xs text-amber-200/70 py-8">Nenhum presente encontrado nesse filtro.</p>`;
    return;
  }

  container.innerHTML = list
    .map(({ lot, interested, votes, guesses, clues, treasures, traps }) => {
      const isInterested = Boolean(me && interested.some(entry => entryMatchesUser(entry, me)));
      const myVote = me ? getParticipantVoteForLot(votes, me) : null;
      const isNew = newestIds.has(lot.id) && !store.state.revealed;
      const isCommentsOpen = !!expandedComments[lot.id] || store.state.revealed;

      const interestedDisplayNames = interested.map(resolveParticipantName).filter(Boolean);

      const revealedBox =
        store.state.revealed && lot.revealedData
          ? `
        <div class="bg-emerald-950/80 border border-emerald-400/60 rounded-xl p-3 space-y-1">
          <p class="text-[11px] uppercase tracking-wider text-emerald-300 font-bold">🎉 Conteúdo Revelado</p>
          <div class="flex items-center justify-between gap-2">
            <p class="text-sm sm:text-base font-bold text-white">${escapeHTML(lot.revealedData.realName)}</p>
            <span class="text-sm sm:text-base font-bold text-emerald-300 shrink-0">${fmtBRL(lot.revealedData.realPrice)}</span>
          </div>
        </div>
      `
          : "";

      const lastGuess = guesses.length > 0 ? guesses[guesses.length - 1] : null;
      const lastGuessAuthor = lastGuess
        ? resolveParticipantName(lastGuess.authorId || lastGuess.author)
        : "";
      const lastGuessPreview =
        !isCommentsOpen && lastGuess
          ? `
        <p class="text-[11px] text-amber-200/75 truncate">
          💬 <strong>${escapeHTML(lastGuessAuthor)}:</strong> "${escapeHTML(lastGuess.text)}"
        </p>
      `
          : "";

      return `
        <article id="card_${escapeHTML(lot.id)}" class="card-bg rounded-2xl p-4 gold-border shadow-lg space-y-3 transition">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="font-serif-gold text-lg sm:text-xl font-bold">${escapeHTML(lot.code)}</h3>
                ${isNew ? `<span class="relative overflow-hidden shimmer-effect text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#e5b94c] text-[#240406] font-extrabold">Novo</span>` : ""}
              </div>
              ${
                clues.length > 0
                  ? `
                <div class="flex flex-wrap gap-1.5 mt-1">
                  ${clues.map(c => `<span class="text-[11px] bg-white/10 px-2 py-0.5 rounded-md text-amber-100">${escapeHTML(c)}</span>`).join("")}
                </div>
              `
                  : ""
              }
            </div>
            <span class="shrink-0 px-3 py-1 rounded-full text-xs font-bold bg-[#e5b94c]/20 text-[#f5d77f] border border-[#e5b94c]/40">
              ${store.state.revealed && lot.revealedData ? fmtBRL(lot.revealedData.realPrice) : escapeHTML(lot.tier)}
            </span>
          </div>

          ${revealedBox}

          ${
            lot.hint
              ? `
            <div class="bg-black/30 border-l-2 border-[#e5b94c] px-3 py-1.5 rounded-r-lg">
              <p class="text-xs text-amber-100/90 italic break-words">"${escapeHTML(lot.hint)}"</p>
            </div>
          `
              : ""
          }

          <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button type="button" onclick="toggleInterest('${escapeHTML(lot.id)}')" class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${isInterested ? "bg-orange-500/30 border-orange-400 text-orange-200" : "bg-black/30 border-white/15 text-amber-100/80 hover:bg-white/10"}">
              🔥 De Olho (${interested.length})
            </button>

            <button type="button" onclick="voteRadar('${escapeHTML(lot.id)}', 'treasure')" class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${myVote === "treasure" ? "bg-cyan-500/30 border-cyan-400 text-cyan-200" : "bg-black/30 border-white/15 text-amber-100/80 hover:bg-white/10"}">
              💎 Tesouro (${treasures})
            </button>

            <button type="button" onclick="voteRadar('${escapeHTML(lot.id)}', 'trap')" class="px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${myVote === "trap" ? "bg-rose-500/30 border-rose-400 text-rose-200" : "bg-black/30 border-white/15 text-amber-100/80 hover:bg-white/10"}">
              💣 Cilada (${traps})
            </button>

            <button type="button" onclick="toggleComments('${escapeHTML(lot.id)}')" class="ml-auto px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${isCommentsOpen ? "bg-[#e5b94c]/25 border-[#e5b94c] text-[#f5d77f]" : "bg-black/30 border-white/15 text-amber-100/85 hover:bg-white/10"}">
              💬 Palpites (${guesses.length}) ${isCommentsOpen ? "▲" : "▼"}
            </button>
          </div>

          ${
            interestedDisplayNames.length > 0
              ? `
            <p class="text-[11px] text-orange-300/90">👀 De olho: <strong>${interestedDisplayNames.map(escapeHTML).join(", ")}</strong></p>
          `
              : ""
          }

          ${lastGuessPreview}

          ${
            isCommentsOpen
              ? `
            <div class="border-t border-white/10 pt-2.5 space-y-2">
              <div class="space-y-1.5 max-h-44 overflow-y-auto">
                ${
                  guesses.length > 0
                    ? guesses
                        .map((g, gIdx) => {
                          const rx = g.reactions || {};
                          const laughArr = Array.isArray(rx.laugh) ? rx.laugh : [];
                          const targetArr = Array.isArray(rx.target) ? rx.target : [];
                          const myLaugh = Boolean(me && laughArr.some(x => entryMatchesUser(x, me)));
                          const myTarget = Boolean(me && targetArr.some(x => entryMatchesUser(x, me)));
                          const gAuthor = resolveParticipantName(g.authorId || g.author);

                          return `
                            <div class="text-xs bg-black/25 px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2">
                              <div class="min-w-0 break-words">
                                <strong class="text-amber-300">${escapeHTML(gAuthor)}:</strong> <span class="text-amber-100/85">${escapeHTML(g.text)}</span>
                              </div>
                              <div class="flex items-center gap-1 shrink-0">
                                <button type="button" onclick="toggleGuessReaction('${escapeHTML(lot.id)}', ${gIdx}, 'laugh')"
                                  class="px-1.5 py-0.5 rounded text-[11px] border transition ${myLaugh ? "bg-amber-500/30 border-amber-400 text-amber-200" : "bg-black/30 border-white/10 text-amber-100/70 hover:bg-white/10"}">
                                  😂${laughArr.length > 0 ? ` ${laughArr.length}` : ""}
                                </button>
                                <button type="button" onclick="toggleGuessReaction('${escapeHTML(lot.id)}', ${gIdx}, 'target')"
                                  class="px-1.5 py-0.5 rounded text-[11px] border transition ${myTarget ? "bg-emerald-500/30 border-emerald-400 text-emerald-200" : "bg-black/30 border-white/10 text-amber-100/70 hover:bg-white/10"}">
                                  🎯${targetArr.length > 0 ? ` ${targetArr.length}` : ""}
                                </button>
                              </div>
                            </div>
                          `;
                        })
                        .join("")
                    : `<p class="text-[11px] text-amber-200/50">Nenhum palpite ainda. Seja o primeiro a chutar!</p>`
                }
              </div>
              ${
                !store.state.revealed
                  ? `
                <form onsubmit="addGuess(event, '${escapeHTML(lot.id)}')" class="flex gap-2 pt-1">
                  <input id="guessInput_${escapeHTML(lot.id)}" type="text" placeholder="O que você acha que tem aqui?" class="flex-1 min-w-0 bg-black/40 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-amber-200/40" />
                  <button type="submit" class="shrink-0 px-3 py-1.5 rounded-lg bg-[#e5b94c]/20 border border-[#e5b94c]/40 text-[#f5d77f] text-xs font-semibold hover:bg-[#e5b94c]/30">Chutar</button>
                </form>
              `
                  : ""
              }
            </div>
          `
              : ""
          }
        </article>
      `;
    })
    .join("");
}

export function renderPublicView() {
  const participants = store.state.participants || [];
  const lots = store.state.lots || [];
  const donations = store.state.donations || [];

  updatePublicPollUI();
  renderPodium(lots);
  updateLatestActivityBanner(lots);

  // Banner de Prestação de Contas (Encerramento)
  const revBanner = document.getElementById("revealedBanner");
  if (revBanner) {
    if (store.state.revealed && store.state.financialSummary) {
      revBanner.classList.remove("hidden");
      document.getElementById("revCollected").textContent = fmtBRL(store.state.financialSummary.collected);
      document.getElementById("revSpent").textContent = fmtBRL(store.state.financialSummary.spent);
      document.getElementById("revBalance").textContent = fmtBRL(store.state.financialSummary.balance);

      const revDonBox = document.getElementById("revDonationsBox");
      const revDonList = document.getElementById("revDonationsList");
      if (revDonBox && revDonList) {
        if (donations.length > 0) {
          revDonBox.classList.remove("hidden");
          revDonList.innerHTML = donations
            .map(
              d => `
              <div class="flex items-center justify-between gap-2">
                <span class="truncate">• <strong>${escapeHTML(d.donorName)}</strong>${d.note ? ` <em class="text-amber-200/70">(${escapeHTML(d.note)})</em>` : ""}</span>
                <span class="shrink-0 font-bold text-emerald-300">${fmtBRL(d.amount)}</span>
              </div>
            `
            )
            .join("");
        } else {
          revDonBox.classList.add("hidden");
        }
      }
    } else {
      revBanner.classList.add("hidden");
    }
  }

  // Lista Pública de Participantes
  const pubPartList = document.getElementById("publicParticipantsList");
  if (pubPartList) {
    pubPartList.innerHTML = participants.length
      ? participants
          .map(p => {
            const statusHTML = p.isAuctioneer
              ? `<span class="shrink-0 text-xs px-2.5 py-1 rounded-full bg-[#e5b94c]/20 text-[#f5d77f] border border-[#e5b94c]/40 font-semibold">👑 Leiloeira</span>`
              : `<span class="shrink-0 text-xs px-2.5 py-1 rounded-full ${p.paid ? "bg-emerald-500/20 text-emerald-300" : "bg-white/10 text-amber-200/60"}">
                  ${p.paid ? "✅ Confirmado" : "⏳ Aguardando"}
                </span>`;

            return `
              <div class="py-2.5 flex items-center justify-between text-sm gap-2">
                <span class="font-medium truncate">${escapeHTML(p.name)}</span>
                ${statusHTML}
              </div>
            `;
          })
          .join("")
      : `<p class="text-xs text-amber-200/60 py-4 text-center">A leiloeira ainda está montando a lista de participantes.</p>`;
  }

  renderLots();
  setTimeout(updateFilterScrollUI, 50);
}