import {
  store,
  mutateState,
  getCurrentParticipant,
  entryMatchesUser,
  getParticipantVoteForLot,
  getParticipantPollChoices,
  computeFinancialStats,
  isLotActive
} from "./firebase-store.js?v=20261207";
import * as Sounds from "./sounds.js?v=20261207";
import {
  fmtBRL,
  escapeHTML,
  getLotTimestamp,
  showToast,
  setCurrentUser,
  syncIdentityUI,
  syncHeroDockState,
  syncFooterDockState,
  requireParticipant,
  registerIdentityRenderCallback
} from "./ui-helpers.js?v=20261207";

const MAX_FAVORITES = 3;
const LAST_SEEN_KEY = "leilao_natal_2026_last_seen";
const LAST_SEEN_POLL_KEY = "leilao_natal_2026_poll_seen";

let deepLinkPhraseHandled = false;
let suppressAutoPollThisVisit = false;
const deepLinkBootAt = Date.now();

function isActiveLot(lot) {
  if (!lot) return false;
  return typeof isLotActive === "function" ? isLotActive(lot) : lot.status !== "cancelled";
}

function getActiveLots() {
  return (store.state.lots || []).filter(isActiveLot);
}

function playSfx(name) {
  if (name === "coin" && typeof Sounds.playCoinSound === "function") {
    Sounds.playCoinSound();
  } else if (name === "treasure" && typeof Sounds.playTreasureSound === "function") {
    Sounds.playTreasureSound();
  } else if (name === "trap" && typeof Sounds.playTrapSound === "function") {
    Sounds.playTrapSound();
  } else if (name === "click" && typeof Sounds.playPopSound === "function") {
    Sounds.playPopSound();
  }
}

function normalizeClueText(clue) {
  return String(clue || "").replace(/🪶/g, "🍃");
}

function getCommentsSet() {
  if (!(store.expandedLotComments instanceof Set)) {
    store.expandedLotComments = new Set();
  }
  return store.expandedLotComments;
}

function getParticipantDisplayName(entry) {
  if (!entry) return "Participante";
  const participants = store.state.participants || [];

  if (typeof entry === "string") {
    const byId = participants.find(p => p.id === entry);
    return byId ? byId.name : entry;
  }

  const lookupId = entry.authorId || entry.userId;
  if (lookupId) {
    const found = participants.find(p => p.id === lookupId);
    if (found && found.name) return found.name;
  }
  return entry.author || entry.userName || entry.name || "Participante";
}

function matchesAnyEntry(entry, participant) {
  if (!entry || !participant) return false;
  if (typeof entry === "string") return entryMatchesUser(entry, participant);
  if (entry.userId && entry.userId === participant.id) return true;
  if (entry.authorId && entry.authorId === participant.id) return true;
  const label = entry.userName || entry.author || entry.name || "";
  return Boolean(label) && String(label).toLowerCase() === participant.name.toLowerCase();
}

function countLotVotes(lot) {
  const votes = lot && lot.votes && typeof lot.votes === "object" ? lot.votes : {};
  let treasure = 0;
  let trap = 0;
  Object.values(votes).forEach(v => {
    if (v === "treasure") treasure++;
    else if (v === "trap") trap++;
  });
  return { treasure, trap };
}

function getRevealedInfo(lot) {
  const rev = (lot && lot.revealedData) || {};
  return {
    realName: rev.realName || lot.realName || "Presente Surpresa",
    realPrice: rev.realPrice ?? lot.realPrice ?? 0
  };
}

// Garante re-renderização automática sempre que o participante trocar de nome
registerIdentityRenderCallback(() => {
  renderPublicAll();
});

// =========================================================================
// 0. ABERTURA DIRETA VIA QR CODE DA TV (?acao=frase)
// =========================================================================
function checkDeepLinkAction() {
  if (deepLinkPhraseHandled) return;

  const url = new URL(window.location.href);
  const action = (url.searchParams.get("acao") || "").toLowerCase();
  if (action !== "frase") {
    deepLinkPhraseHandled = true;
    return;
  }

  // Impede que a enquete automática sobreponha o modal de frase vindo do QR Code
  suppressAutoPollThisVisit = true;

  const participants = store.state.participants || [];
  const waitedEnough = Date.now() - deepLinkBootAt > 1200;
  if (participants.length === 0 && !waitedEnough) {
    return;
  }

  deepLinkPhraseHandled = true;

  // Limpa o parâmetro da barra de endereço para evitar reabertura ao atualizar a página
  url.searchParams.delete("acao");
  window.history.replaceState({}, "", url.pathname + url.search + url.hash);

  setTimeout(() => {
    openPhraseModal();
  }, 120);
}

// =========================================================================
// 1. NAVEGAÇÃO ENTRE ABAS (RODAPÉ FIXO) & FILTROS DA VITRINE
// =========================================================================
export function switchTab(tabName) {
  store.currentPublicTab = tabName;

  const views = ["lots", "participants", "rules"];
  views.forEach(v => {
    const viewEl = document.getElementById(`view-${v}`);
    if (viewEl) viewEl.classList.toggle("hidden", v !== tabName);

    const btnEl = document.getElementById(`mNav-${v}`);
    if (btnEl) {
      if (v === tabName) {
        btnEl.classList.add("gold-btn", "text-[#240406]", "font-extrabold");
        btnEl.classList.remove("text-amber-100/80", "hover:bg-white/5", "font-semibold");
      } else {
        btnEl.classList.remove("gold-btn", "text-[#240406]", "font-extrabold");
        btnEl.classList.add("text-amber-100/80", "hover:bg-white/5", "font-semibold");
      }
    }
  });

  syncHeroDockState();
  syncFooterDockState();
}

export function setFilterMode(mode) {
  store.filterMode = mode;
  document.querySelectorAll(".filter-pill").forEach(btn => {
    const active = btn.dataset.filter === mode;
    btn.className = active
      ? "filter-pill shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold gold-btn transition"
      : "filter-pill shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold bg-black/40 border border-white/15 text-amber-100/85 hover:bg-white/10 transition";
  });
  renderPublicLots();
}

export function setSearchQuery(val) {
  store.searchQuery = String(val || "").trim();
  const dot = document.getElementById("searchActiveDot");
  if (dot) {
    dot.classList.toggle("hidden", !store.searchQuery);
  }
  renderPublicLots();
}

// =========================================================================
// 2. INTERAÇÕES DOS CONVIDADOS (DE OLHO, TESOURO/CILADA, PALPITES E REAÇÕES)
// =========================================================================
export async function toggleInterest(lotId) {
  if (!requireParticipant("Escolha seu nome para marcar até 3 caixas De Olho:", () => toggleInterest(lotId))) {
    return;
  }
  const me = getCurrentParticipant();
  if (!me) return;

  const lots = getActiveLots();
  const targetLot = lots.find(l => l.id === lotId);
  if (!targetLot) return;

  const alreadyInterested = (targetLot.interested || []).some(e => matchesAnyEntry(e, me));
  const currentFavCount = lots.filter(l =>
    (l.interested || []).some(e => matchesAnyEntry(e, me))
  ).length;

  if (!alreadyInterested && currentFavCount >= MAX_FAVORITES) {
    showToast(`Você já marcou ${MAX_FAVORITES} caixas De Olho! Desmarque uma antes de escolher outra.`, "warning");
    return;
  }

  try {
    await mutateState(docState => {
      const lot = (docState.lots || []).find(l => l.id === lotId);
      if (!lot || !isActiveLot(lot)) return false;
      if (!Array.isArray(lot.interested)) lot.interested = [];

      const existingIdx = lot.interested.findIndex(e => matchesAnyEntry(e, me));
      if (existingIdx >= 0) {
        lot.interested = lot.interested.filter(e => !matchesAnyEntry(e, me));
      } else {
        lot.interested.push(me.id);
      }
    });

    playSfx(alreadyInterested ? "click" : "coin");
    if (!alreadyInterested) {
      showToast(`Você está de olho em ${targetLot.code}! (${currentFavCount + 1}/${MAX_FAVORITES})`, "success", 2200);
    }
  } catch {
    showToast("Não foi possível atualizar seu favorito agora.", "error");
  }
}

export async function toggleVote(lotId, type) {
  if (!requireParticipant("Escolha seu nome para votar se é Tesouro ou Cilada:", () => toggleVote(lotId, type))) {
    return;
  }
  const me = getCurrentParticipant();
  if (!me) return;

  try {
    await mutateState(docState => {
      const lot = (docState.lots || []).find(l => l.id === lotId);
      if (!lot || !isActiveLot(lot)) return false;
      if (!lot.votes || typeof lot.votes !== "object") lot.votes = {};

      const currentVote = getParticipantVoteForLot(lot.votes, me);

      // Remove chave legada por nome, caso exista, para evitar voto duplicado
      Object.keys(lot.votes).forEach(k => {
        if (k !== me.id && k.toLowerCase() === me.name.toLowerCase()) {
          delete lot.votes[k];
        }
      });

      if (currentVote === type) {
        delete lot.votes[me.id];
      } else {
        lot.votes[me.id] = type;
      }
    });

    playSfx(type === "treasure" ? "treasure" : "trap");
  } catch {
    showToast("Erro ao registrar seu voto.", "error");
  }
}

export function toggleComments(lotId) {
  const commentsSet = getCommentsSet();
  if (commentsSet.has(lotId)) {
    commentsSet.delete(lotId);
  } else {
    commentsSet.add(lotId);
  }
  renderPublicLots();
}

export async function addGuess(e, lotId) {
  e.preventDefault();
  const input = document.getElementById(`guessInput_${lotId}`);
  const text = input ? input.value.trim() : "";
  if (!text) return;

  const targetLot = getActiveLots().find(l => l.id === lotId);
  if (!targetLot) return;

  if (!requireParticipant("Escolha seu nome para enviar seu palpite:", () => {
    const retryInput = document.getElementById(`guessInput_${lotId}`);
    if (retryInput && !retryInput.value) retryInput.value = text;
    addGuess({ preventDefault: () => {} }, lotId);
  })) {
    return;
  }

  const me = getCurrentParticipant();
  if (!me) return;

  try {
    const now = Date.now();
    await mutateState(docState => {
      const lot = (docState.lots || []).find(l => l.id === lotId);
      if (!lot || !isActiveLot(lot)) return false;
      if (!Array.isArray(lot.guesses)) lot.guesses = [];
      lot.guesses.push({
        id: `g_${now}_${Math.random().toString(36).slice(2, 6)}`,
        authorId: me.id,
        author: me.name,
        userId: me.id,
        userName: me.name,
        text: text.slice(0, 140),
        createdAt: now,
        at: now,
        reactions: { laugh: [], agree: [] },
        lastReaction: null
      });
      lot.lastActivityAt = now;
    });

    getCommentsSet().add(lotId);
    if (input) input.value = "";
    playSfx("coin");
    showToast("Palpite registrado na resenha!", "success", 2000);
  } catch {
    showToast("Erro ao enviar palpite.", "error");
  }
}

export async function toggleGuessReaction(lotId, guessKey, reactionType) {
  if (!requireParticipant("Escolha seu nome para reagir aos palpites:", () => toggleGuessReaction(lotId, guessKey, reactionType))) {
    return;
  }
  const me = getCurrentParticipant();
  if (!me) return;

  try {
    const now = Date.now();
    let updated = false;

    await mutateState(docState => {
      const lot = (docState.lots || []).find(l => l.id === lotId);
      if (!lot || !isActiveLot(lot) || !Array.isArray(lot.guesses)) return false;

      const guessIdx = lot.guesses.findIndex((g, idx) => {
        const candidate = String(g.id || g.at || g.createdAt || idx);
        return candidate === String(guessKey);
      });
      if (guessIdx < 0) return false;

      const guess = lot.guesses[guessIdx];
      if (!guess.id) {
        guess.id = `g_${guess.at || guess.createdAt || now}_${guessIdx}`;
      }

      if (!guess.reactions || typeof guess.reactions !== "object") {
        guess.reactions = { laugh: [], agree: [] };
      }
      if (!Array.isArray(guess.reactions.laugh)) guess.reactions.laugh = [];
      if (!Array.isArray(guess.reactions.agree)) guess.reactions.agree = [];

      const list = guess.reactions[reactionType];
      if (!list) return false;

      const idx = list.findIndex(e => matchesAnyEntry(e, me));
      if (idx >= 0) {
        guess.reactions[reactionType] = list.filter(e => !matchesAnyEntry(e, me));
      } else {
        list.push(me.id);
        guess.lastReaction = {
          type: reactionType,
          userId: me.id,
          userName: me.name,
          at: now
        };
        lot.lastActivityAt = now;
      }
      updated = true;
    });

    if (updated) {
      playSfx("click");
    }
  } catch {
    showToast("Erro ao registrar reação.", "error");
  }
}

// =========================================================================
// 3. CARD 06 — FAIXA FIXA DE ÚLTIMA RESENHA OU REAÇÃO AO VIVO
// =========================================================================
let latestActivityLotId = "";

function updateLatestActivityBanner() {
  const banner = document.getElementById("latestActivityBanner");
  const textEl = document.getElementById("latestActivityText");
  if (!banner || !textEl) return;

  if (store.currentMainView !== "public") {
    banner.classList.add("hidden");
    return;
  }

  let latestEvent = null;

  getActiveLots().forEach(lot => {
    (lot.guesses || []).forEach(g => {
      const guessAt = Number(g.at || g.createdAt) || 0;
      if (!latestEvent || guessAt > latestEvent.at) {
        latestEvent = {
          kind: "guess",
          at: guessAt,
          lotId: lot.id,
          lotCode: lot.code,
          author: getParticipantDisplayName(g),
          text: g.text
        };
      }

      if (g.lastReaction && Number(g.lastReaction.at) > 0) {
        const reactAt = Number(g.lastReaction.at);
        if (!latestEvent || reactAt > latestEvent.at) {
          latestEvent = {
            kind: "reaction",
            reactionType: g.lastReaction.type,
            at: reactAt,
            lotId: lot.id,
            lotCode: lot.code,
            reactor: getParticipantDisplayName(g.lastReaction),
            targetAuthor: getParticipantDisplayName(g)
          };
        }
      }
    });
  });

  if (!latestEvent) {
    latestActivityLotId = "";
    banner.classList.add("hidden");
    return;
  }

  latestActivityLotId = latestEvent.lotId;
  banner.classList.remove("hidden");

  if (latestEvent.kind === "reaction") {
    const emoji = latestEvent.reactionType === "agree" ? "🎯" : "😂";
    const verb = latestEvent.reactionType === "agree" ? "concordou com" : "riu do chute de";
    textEl.innerHTML = `${emoji} <strong>${escapeHTML(latestEvent.reactor)}</strong> ${verb} <strong>${escapeHTML(latestEvent.targetAuthor)}</strong> em <strong>${escapeHTML(latestEvent.lotCode)}</strong>`;
  } else {
    textEl.innerHTML = `💬 <strong>${escapeHTML(latestEvent.author)}</strong> em <strong>${escapeHTML(latestEvent.lotCode)}</strong>: “${escapeHTML(latestEvent.text)}”`;
  }
}

export function jumpToLatestGuess() {
  if (!latestActivityLotId) return;
  jumpToLotCard(latestActivityLotId, true);
}

function jumpToLotCard(lotId, openCommentsSection = false) {
  const target = getActiveLots().find(l => l.id === lotId);
  if (!target) return;

  switchTab("lots");

  if (store.searchQuery) {
    store.searchQuery = "";
    const searchInput = document.getElementById("searchInput");
    if (searchInput) searchInput.value = "";
    const searchWrap = document.getElementById("searchBoxWrap");
    if (searchWrap) searchWrap.classList.add("hidden");
    const dot = document.getElementById("searchActiveDot");
    if (dot) dot.classList.add("hidden");
  }

  if (store.filterMode !== "recent") {
    setFilterMode("recent");
  }

  if (openCommentsSection) {
    getCommentsSet().add(lotId);
  }

  renderPublicLots();

  setTimeout(() => {
    const card = document.getElementById(`card_${lotId}`);
    if (!card) return;
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.remove("highlight-card");
    void card.offsetWidth;
    card.classList.add("highlight-card");
  }, 80);
}

// =========================================================================
// 4. CARD 11 — MODAL INTERATIVO DO PÓDIO
// =========================================================================
let podiumCategory = "coveted";
let podiumSelectedRank = 0;

function getPodiumRanking(cat) {
  const lots = getActiveLots();
  if (cat === "discussed") {
    return lots
      .map(l => ({ lot: l, score: (l.guesses || []).length, label: `${(l.guesses || []).length} palpite(s)` }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  }
  if (cat === "treasures") {
    return lots
      .map(l => {
        const { treasure } = countLotVotes(l);
        return { lot: l, score: treasure, label: `${treasure} voto(s) 💎` };
      })
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  }
  return lots
    .map(l => ({ lot: l, score: (l.interested || []).length, label: `${(l.interested || []).length} de olho 🔥` }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

export function openPodiumModal() {
  const modal = document.getElementById("podiumModal");
  if (!modal) return;
  podiumSelectedRank = 0;
  renderPodiumModal();
  modal.classList.remove("hidden");
}

export function closePodiumModal() {
  const modal = document.getElementById("podiumModal");
  if (modal) modal.classList.add("hidden");
}

export function setPodiumModalCategory(cat) {
  podiumCategory = cat;
  podiumSelectedRank = 0;
  renderPodiumModal();
}

export function selectPodiumRank(rankIdx) {
  podiumSelectedRank = rankIdx;
  renderPodiumModal();
}

export function jumpToLotFromPodium(lotId) {
  closePodiumModal();
  jumpToLotCard(lotId, false);
}

function renderPodiumModal() {
  const cats = ["coveted", "discussed", "treasures"];
  cats.forEach(c => {
    const btn = document.getElementById(`podiumCat-${c}`);
    if (!btn) return;
    btn.className =
      c === podiumCategory
        ? "py-1.5 px-1.5 rounded-lg text-[11px] font-bold gold-btn transition truncate"
        : "py-1.5 px-1.5 rounded-lg text-[11px] font-semibold text-amber-100/80 hover:bg-white/5 transition truncate";
  });

  const cardsEl = document.getElementById("podiumModalCards");
  const detailEl = document.getElementById("podiumModalDetail");
  if (!cardsEl || !detailEl) return;

  const ranking = getPodiumRanking(podiumCategory);
  if (ranking.length === 0) {
    cardsEl.innerHTML = "";
    detailEl.innerHTML = `
      <p class="text-center text-amber-200/80 py-3">
        Ainda não há votos ou palpites suficientes para formar este pódio. Participe na vitrine para inaugurar o ranking!
      </p>
    `;
    return;
  }

  if (podiumSelectedRank >= ranking.length) podiumSelectedRank = 0;

  const medals = ["🥇", "🥈", "🥉"];
  cardsEl.innerHTML = [0, 1, 2]
    .map(idx => {
      const item = ranking[idx];
      if (!item) {
        return `
          <div class="bg-black/30 border border-white/10 rounded-xl p-2.5 text-center opacity-50 flex flex-col justify-center items-center">
            <span class="text-xl">${medals[idx]}</span>
            <p class="text-[11px] text-amber-200/60 mt-1">Vaga livre</p>
          </div>
        `;
      }
      const active = idx === podiumSelectedRank;
      return `
        <button type="button" onclick="selectPodiumRank(${idx})"
          class="rounded-xl p-2.5 text-center transition border ${
            active
              ? "bg-[#e5b94c]/20 border-[#e5b94c] shadow-lg"
              : "bg-black/45 border-white/15 hover:bg-white/10"
          }">
          <span class="text-2xl block">${medals[idx]}</span>
          <p class="text-xs font-extrabold text-white truncate mt-1">${escapeHTML(item.lot.code)}</p>
          <p class="text-[10px] text-[#f5d77f] font-semibold mt-0.5 truncate">${escapeHTML(item.label)}</p>
        </button>
      `;
    })
    .join("");

  const selected = ranking[podiumSelectedRank];
  if (selected) {
    const lot = selected.lot;
    const clues = (lot.clues || []).map(normalizeClueText).join(" • ") || "Sem pistas físicas cadastradas";
    detailEl.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <span class="font-serif-gold text-sm font-extrabold">${medals[podiumSelectedRank]} ${escapeHTML(lot.code)}</span>
        <span class="px-2 py-0.5 rounded-full bg-[#e5b94c]/20 border border-[#e5b94c]/40 text-[#f5d77f] font-bold text-[11px]">
          Faixa ${escapeHTML(lot.tier || "$$")}
        </span>
      </div>
      <p class="text-amber-100/90 italic">“${escapeHTML(lot.hint || "Mistério total guardado pela Leiloeira...")}”</p>
      <p class="text-[11px] text-amber-200/75">🔍 ${escapeHTML(clues)}</p>
      <button type="button" onclick="jumpToLotFromPodium('${escapeHTML(lot.id)}')"
        class="w-full py-2 rounded-xl text-xs font-extrabold gold-btn transition mt-1">
        🎯 Ir para esta caixa na Vitrine
      </button>
    `;
  }
}

// =========================================================================
// 5. CARD 12 — MODAL DE ENVIO DE FRASE PARA O TELÃO
// =========================================================================
const PHRASE_SUGGESTIONS = [
  "Esse ano ninguém tira o meu tesouro!",
  "Tô sentindo cheiro de cilada nessa caixa!",
  "Quem dá mais? O martelo vai bater!",
  "Vim só pela resenha, mas vou levar o melhor presente!",
  "Cuidado com a caixa leve, às vezes é ouro!",
  "Hoje a disputa na família vai pegar fogo!"
];

export function openPhraseModal() {
  const modal = document.getElementById("phraseModal");
  const quickPick = document.getElementById("phraseUserQuickPick");
  const userSel = document.getElementById("phraseModalUserSelect");
  const input = document.getElementById("phraseTextInput");
  if (!modal) return;

  const me = getCurrentParticipant();
  if (quickPick && userSel) {
    if (!me) {
      const participants = store.state.participants || [];
      userSel.innerHTML =
        `<option value="">-- Escolha seu nome --</option>` +
        participants
          .map(p => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`)
          .join("");
      quickPick.classList.remove("hidden");
    } else {
      quickPick.classList.add("hidden");
    }
  }

  if (input) input.value = "";
  updatePhraseCharCount();
  modal.classList.remove("hidden");

  setTimeout(() => {
    if (!me && userSel) {
      userSel.focus();
    } else if (input) {
      input.focus();
    }
  }, 60);
}

export function closePhraseModal() {
  const modal = document.getElementById("phraseModal");
  if (modal) modal.classList.add("hidden");
}

export function updatePhraseCharCount() {
  const input = document.getElementById("phraseTextInput");
  const countEl = document.getElementById("phraseCharCount");
  if (!input || !countEl) return;
  countEl.textContent = `${input.value.length}/100`;
}

export function fillRandomPhraseSuggestion() {
  const input = document.getElementById("phraseTextInput");
  if (!input) return;
  const current = input.value.trim();
  const options = PHRASE_SUGGESTIONS.filter(s => s !== current);
  const chosen = options[Math.floor(Math.random() * options.length)] || PHRASE_SUGGESTIONS[0];
  input.value = chosen;
  updatePhraseCharCount();
}

export async function submitFamilyPhrase(e) {
  e.preventDefault();
  let me = getCurrentParticipant();
  if (!me) {
    const userSel = document.getElementById("phraseModalUserSelect");
    if (userSel && userSel.value) {
      setCurrentUser(userSel.value, renderPublicAll);
      me = getCurrentParticipant();
    }
  }
  if (!me) {
    showToast("Selecione seu nome antes de enviar a frase!", "warning");
    return;
  }

  const input = document.getElementById("phraseTextInput");
  const text = input ? input.value.trim().slice(0, 100) : "";
  if (!text) return;

  try {
    await mutateState(docState => {
      if (!Array.isArray(docState.familyPhrases)) docState.familyPhrases = [];
      docState.familyPhrases.push({
        id: `phr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        authorId: me.id,
        authorName: me.name,
        text,
        status: "pending",
        createdAt: Date.now()
      });
    });

    closePhraseModal();
    playSfx("coin");
    showToast("Frase enviada para aprovação da Leiloeira!", "success");
  } catch {
    showToast("Erro ao enviar sua frase.", "error");
  }
}

// =========================================================================
// 6. CARD 13 — MODAL DE ENQUETE RELÂMPAGO
// =========================================================================
export function checkAutoOpenPoll() {
  const poll = store.state.activePoll;
  const dot = document.getElementById("mobilePollDot");
  const me = getCurrentParticipant();

  if (!poll || !Array.isArray(poll.options) || poll.options.length === 0) {
    if (dot) dot.classList.add("hidden");
    return;
  }

  const myChoices = me ? getParticipantPollChoices(poll.votes, me) : null;
  const alreadyVoted = Array.isArray(myChoices) && myChoices.length > 0;

  if (dot) {
    dot.classList.toggle("hidden", Boolean(alreadyVoted));
  }

  if (store.currentMainView !== "public" || alreadyVoted || suppressAutoPollThisVisit) return;

  const seenKey = `${LAST_SEEN_POLL_KEY}_${poll.id || "default"}`;
  if (!sessionStorage.getItem(seenKey)) {
    sessionStorage.setItem(seenKey, "1");
    setTimeout(() => openPollModal(), 900);
  }
}

export function openPollModal() {
  const poll = store.state.activePoll;
  if (!poll || !Array.isArray(poll.options) || poll.options.length === 0) {
    showToast("Nenhuma enquete ativa no momento. Fique de olho!", "info");
    return;
  }

  const modal = document.getElementById("pollModal");
  const qEl = document.getElementById("pollModalQuestion");
  const optsEl = document.getElementById("pollModalOptions");
  const quickPick = document.getElementById("pollUserQuickPick");
  const userSel = document.getElementById("pollModalUserSelect");
  if (!modal || !qEl || !optsEl) return;

  const me = getCurrentParticipant();
  if (quickPick && userSel) {
    if (!me) {
      const participants = store.state.participants || [];
      userSel.innerHTML =
        `<option value="">-- Escolha seu nome --</option>` +
        participants
          .map(p => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`)
          .join("");
      quickPick.classList.remove("hidden");
    } else {
      quickPick.classList.add("hidden");
    }
  }

  const myChoices = me ? getParticipantPollChoices(poll.votes, me) || [] : [];

  qEl.textContent = poll.question || "Qual destes você escolheria?";
  optsEl.innerHTML = (poll.options || [])
    .map(opt => {
      const checked = myChoices.includes(opt.id);
      return `
        <label class="flex items-center gap-2.5 p-3 rounded-xl bg-black/45 hover:bg-white/10 border ${
          checked ? "border-[#e5b94c]" : "border-white/15"
        } cursor-pointer transition">
          <input type="radio" name="pollChoice" value="${escapeHTML(opt.id)}" ${checked ? "checked" : ""}
            class="accent-[#e5b94c]" />
          <span class="text-xs sm:text-sm text-white font-medium">${escapeHTML(opt.label)}</span>
        </label>
      `;
    })
    .join("");

  modal.classList.remove("hidden");
}

export function closePollModal() {
  const modal = document.getElementById("pollModal");
  if (modal) modal.classList.add("hidden");
}

export async function submitPollVote(e) {
  e.preventDefault();
  let me = getCurrentParticipant();
  if (!me) {
    const userSel = document.getElementById("pollModalUserSelect");
    if (userSel && userSel.value) {
      setCurrentUser(userSel.value, renderPublicAll);
      me = getCurrentParticipant();
    }
  }
  if (!me) {
    showToast("Selecione seu nome antes de confirmar o voto!", "warning");
    return;
  }

  const chosen = document.querySelector('input[name="pollChoice"]:checked');
  if (!chosen) {
    showToast("Escolha uma opção antes de votar!", "warning");
    return;
  }
  const optId = chosen.value;

  try {
    await mutateState(docState => {
      const poll = docState.activePoll;
      if (!poll) return;
      if (!poll.votes || typeof poll.votes !== "object") poll.votes = {};

      // Limpa chave legada por nome, caso exista
      Object.keys(poll.votes).forEach(k => {
        if (k !== me.id && k.toLowerCase() === me.name.toLowerCase()) {
          delete poll.votes[k];
        }
      });

      poll.votes[me.id] = [optId];
    });

    closePollModal();
    playSfx("coin");
    showToast("Voto registrado com sucesso!", "success", 2200);
  } catch {
    showToast("Erro ao registrar voto na enquete.", "error");
  }
}

// =========================================================================
// 7. RENDERIZAÇÃO DA VITRINE, PRESTAÇÃO DE CONTAS (CARD 05) E GRUPO (CARD 09)
// =========================================================================
function renderRevealedBanner() {
  const banner = document.getElementById("revealedBanner");
  if (!banner) return;

  const { revealed, donations, financialSummary } = store.state;
  if (!revealed) {
    banner.classList.add("hidden");
    return;
  }

  banner.classList.remove("hidden");

  const fin = computeFinancialStats(store.state, store.decryptedCache);
  const totalCollected = financialSummary ? Number(financialSummary.collected) || 0 : fin.cash;
  const totalSpent = financialSummary ? Number(financialSummary.spent) || 0 : fin.spent;
  const balance = financialSummary ? Number(financialSummary.balance) || 0 : fin.available;

  const revCollected = document.getElementById("revCollected");
  const revSpent = document.getElementById("revSpent");
  const revBalance = document.getElementById("revBalance");
  if (revCollected) revCollected.textContent = fmtBRL(totalCollected);
  if (revSpent) revSpent.textContent = fmtBRL(totalSpent);
  if (revBalance) revBalance.textContent = fmtBRL(balance);

  const donBox = document.getElementById("revDonationsBox");
  const donList = document.getElementById("revDonationsList");
  if (donBox && donList) {
    const list = donations || [];
    if (list.length === 0) {
      donBox.classList.add("hidden");
    } else {
      donBox.classList.remove("hidden");
      donList.innerHTML = list
        .map(
          d =>
            `<div class="flex justify-between gap-2 text-amber-100/90">
              <span>• ${escapeHTML(d.donorName)}${d.note ? ` (${escapeHTML(d.note)})` : ""}</span>
              <strong class="text-emerald-300 shrink-0">${fmtBRL(d.amount)}</strong>
            </div>`
        )
        .join("");
    }
  }
}

function renderPublicLots() {
  const container = document.getElementById("lotsContainer");
  if (!container) return;

  // Preserva textos digitados e o foco nos campos de palpite durante atualizações em tempo real
  const savedGuessDrafts = new Map();
  container.querySelectorAll('input[id^="guessInput_"]').forEach((inputEl) => {
    if (inputEl.value) {
      savedGuessDrafts.set(inputEl.id, inputEl.value);
    }
  });
  const activeEl = document.activeElement;
  const activeGuessState =
    activeEl &&
    activeEl.tagName === "INPUT" &&
    typeof activeEl.id === "string" &&
    activeEl.id.startsWith("guessInput_") &&
    container.contains(activeEl)
      ? {
          id: activeEl.id,
          selectionStart: activeEl.selectionStart,
          selectionEnd: activeEl.selectionEnd
        }
      : null;

  const me = getCurrentParticipant();
  const revealed = Boolean(store.state.revealed);
  const lastSeen = Number(localStorage.getItem(LAST_SEEN_KEY)) || 0;
  const commentsSet = getCommentsSet();

  let items = getActiveLots().map((lot, idx) => ({
    lot,
    ts: getLotTimestamp(lot, idx)
  }));

  if (store.searchQuery) {
    const q = store.searchQuery.toLowerCase();
    items = items.filter(({ lot }) => {
      const rev = getRevealedInfo(lot);
      const hay = [
        lot.code,
        lot.tier,
        lot.hint,
        ...(lot.clues || []).map(normalizeClueText),
        revealed ? rev.realName : ""
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  const mode = store.filterMode || "recent";
  if (mode === "favorites") {
    items = me
      ? items.filter(({ lot }) => (lot.interested || []).some(e => matchesAnyEntry(e, me)))
      : [];
  } else if (mode === "forgotten") {
    items = items.filter(({ lot }) => {
      const { treasure } = countLotVotes(lot);
      return (
        (lot.interested || []).length === 0 &&
        (lot.guesses || []).length === 0 &&
        treasure === 0
      );
    });
  } else if (mode === "traps") {
    items = items
      .filter(({ lot }) => countLotVotes(lot).trap > 0)
      .sort((a, b) => countLotVotes(b.lot).trap - countLotVotes(a.lot).trap);
  } else if (mode === "coveted") {
    items.sort((a, b) => (b.lot.interested || []).length - (a.lot.interested || []).length);
  } else if (mode === "discussed") {
    items.sort((a, b) => (b.lot.guesses || []).length - (a.lot.guesses || []).length);
  } else {
    items.sort((a, b) => b.ts - a.ts);
  }

  if (items.length === 0) {
    container.innerHTML = `
      <div class="card-bg rounded-2xl p-6 gold-border text-center space-y-2">
        <p class="text-2xl">🎁</p>
        <p class="text-sm font-bold text-[#f5d77f]">Nenhuma caixa encontrada neste filtro</p>
        <p class="text-xs text-amber-200/75">
          ${
            mode === "favorites" && !me
              ? "Escolha seu nome na barra acima ou no rodapé para ver seus favoritos."
              : "Tente mudar o filtro ou limpar a pesquisa."
          }
        </p>
      </div>
    `;
    return;
  }

  container.innerHTML = items
    .map(({ lot, ts }) => {
      const interested = lot.interested || [];
      const { treasure: treasureCount, trap: trapCount } = countLotVotes(lot);
      const guesses = lot.guesses || [];
      const myVote = me ? getParticipantVoteForLot(lot.votes, me) : null;

      const isFav = me && interested.some(e => matchesAnyEntry(e, me));
      const votedTreasure = myVote === "treasure";
      const votedTrap = myVote === "trap";
      const isNew = ts > lastSeen;
      const isOpen = commentsSet.has(lot.id);
      const rev = getRevealedInfo(lot);

      const cluesHTML = (lot.clues || [])
        .map(
          c =>
            `<span class="px-2 py-0.5 rounded-md bg-white/10 border border-white/10 text-[11px] text-amber-100/90">${escapeHTML(normalizeClueText(c))}</span>`
        )
        .join("");

      const interestedNames = interested.map(e => escapeHTML(getParticipantDisplayName(e))).join(", ");
      const lastGuess = guesses.length > 0 ? guesses[guesses.length - 1] : null;

      const guessesListHTML = guesses
        .map((g, gIdx) => {
          const guessKey = String(g.id || g.at || g.createdAt || gIdx);
          const laughList = (g.reactions && g.reactions.laugh) || [];
          const agreeList = (g.reactions && g.reactions.agree) || [];
          const iLaughed = me && laughList.some(e => matchesAnyEntry(e, me));
          const iAgreed = me && agreeList.some(e => matchesAnyEntry(e, me));

          return `
            <div class="bg-black/45 rounded-xl p-2.5 border border-white/10 space-y-1.5">
              <div class="flex items-start justify-between gap-2">
                <p class="text-xs text-amber-50 leading-snug">
                  <strong class="text-[#f5d77f]">${escapeHTML(getParticipantDisplayName(g))}:</strong>
                  ${escapeHTML(g.text)}
                </p>
                <div class="flex items-center gap-1 shrink-0">
                  <button type="button" onclick="toggleGuessReaction('${escapeHTML(lot.id)}', '${escapeHTML(guessKey)}', 'laugh')"
                    class="px-2 py-0.5 rounded-full text-[11px] border transition ${
                      iLaughed
                        ? "bg-amber-500/25 border-amber-400 text-amber-200 font-bold"
                        : "bg-white/5 border-white/10 text-amber-100/75 hover:bg-white/10"
                    }">
                    😂 ${laughList.length}
                  </button>
                  <button type="button" onclick="toggleGuessReaction('${escapeHTML(lot.id)}', '${escapeHTML(guessKey)}', 'agree')"
                    class="px-2 py-0.5 rounded-full text-[11px] border transition ${
                      iAgreed
                        ? "bg-emerald-500/25 border-emerald-400 text-emerald-200 font-bold"
                        : "bg-white/5 border-white/10 text-amber-100/75 hover:bg-white/10"
                    }">
                    🎯 ${agreeList.length}
                  </button>
                </div>
              </div>
            </div>
          `;
        })
        .join("");

      return `
        <article id="card_${escapeHTML(lot.id)}" class="card-bg rounded-2xl p-4 gold-border shadow-lg space-y-3 transition-all">
          <div class="flex items-start justify-between gap-2">
            <div class="space-y-1 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="font-serif-gold text-base sm:text-lg font-extrabold truncate">${escapeHTML(lot.code)}</h3>
                ${
                  isNew
                    ? `<span class="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-[10px] font-extrabold text-emerald-300">NOVO</span>`
                    : ""
                }
              </div>
              ${cluesHTML ? `<div class="flex flex-wrap gap-1 pt-0.5">${cluesHTML}</div>` : ""}
            </div>

            <span class="shrink-0 px-2.5 py-1 rounded-xl bg-[#e5b94c]/15 border border-[#e5b94c]/45 text-xs font-extrabold text-[#f5d77f]">
              ${escapeHTML(lot.tier || "$$")}
            </span>
          </div>

          ${
            revealed
              ? `<div class="bg-emerald-950/70 border border-emerald-400/50 rounded-xl p-3 space-y-1">
                  <p class="text-[11px] uppercase tracking-wider text-emerald-300 font-bold">🎉 Presente Revelado</p>
                  <p class="text-sm sm:text-base font-extrabold text-white">${escapeHTML(rev.realName)}</p>
                  <p class="text-xs text-emerald-200 font-semibold">Valor pago: ${fmtBRL(rev.realPrice)}</p>
                </div>`
              : `<p class="text-xs sm:text-sm text-amber-100/90 italic bg-black/35 px-3 py-2.5 rounded-xl border border-white/10 leading-relaxed">
                  “${escapeHTML(lot.hint || "Sem dica extra... é confiar na sorte!")}”
                </p>`
          }

          <div class="grid grid-cols-4 gap-1.5">
            <button type="button" onclick="toggleInterest('${escapeHTML(lot.id)}')"
              class="py-2 px-1.5 rounded-xl text-[11px] font-bold border transition flex items-center justify-center gap-1 ${
                isFav
                  ? "gold-btn border-transparent text-[#240406]"
                  : "bg-black/45 border-white/15 text-amber-100 hover:bg-white/10"
              }">
              <span>🔥</span>
              <span>${interested.length}</span>
            </button>

            <button type="button" onclick="toggleVote('${escapeHTML(lot.id)}', 'treasure')"
              class="py-2 px-1.5 rounded-xl text-[11px] font-bold border transition flex items-center justify-center gap-1 ${
                votedTreasure
                  ? "bg-cyan-500/25 border-cyan-400 text-cyan-200"
                  : "bg-black/45 border-white/15 text-amber-100 hover:bg-white/10"
              }">
              <span>💎</span>
              <span>${treasureCount}</span>
            </button>

            <button type="button" onclick="toggleVote('${escapeHTML(lot.id)}', 'trap')"
              class="py-2 px-1.5 rounded-xl text-[11px] font-bold border transition flex items-center justify-center gap-1 ${
                votedTrap
                  ? "bg-rose-500/25 border-rose-400 text-rose-200"
                  : "bg-black/45 border-white/15 text-amber-100 hover:bg-white/10"
              }">
              <span>💣</span>
              <span>${trapCount}</span>
            </button>

            <button type="button" onclick="toggleComments('${escapeHTML(lot.id)}')"
              class="py-2 px-1.5 rounded-xl text-[11px] font-bold border transition flex items-center justify-center gap-1 ${
                isOpen
                  ? "bg-[#e5b94c]/20 border-[#e5b94c] text-[#f5d77f]"
                  : "bg-black/45 border-white/15 text-amber-100 hover:bg-white/10"
              }">
              <span>💬</span>
              <span>${guesses.length}</span>
              <span class="text-[9px]">${isOpen ? "▲" : "▼"}</span>
            </button>
          </div>

          ${
            interestedNames
              ? `<p class="text-[11px] text-amber-200/80">👀 De olho: <strong class="text-amber-100">${interestedNames}</strong></p>`
              : ""
          }

          ${
            !isOpen && lastGuess
              ? `<button type="button" onclick="toggleComments('${escapeHTML(lot.id)}')"
                  class="w-full text-left text-[11px] text-amber-200/80 bg-black/30 hover:bg-black/45 px-2.5 py-1.5 rounded-lg border border-white/10 truncate transition">
                  💬 <strong>${escapeHTML(getParticipantDisplayName(lastGuess))}:</strong> ${escapeHTML(lastGuess.text)}
                </button>`
              : ""
          }

          ${
            isOpen
              ? `<div class="pt-2 border-t border-white/10 space-y-2.5">
                  <div class="space-y-2 max-h-60 overflow-y-auto">
                    ${
                      guessesListHTML ||
                      `<p class="text-[11px] text-amber-200/60 text-center py-1">Nenhum palpite ainda. Seja o primeiro a chutar!</p>`
                    }
                  </div>
                  <form onsubmit="addGuess(event, '${escapeHTML(lot.id)}')" class="flex gap-1.5">
                    <input id="guessInput_${escapeHTML(lot.id)}" type="text" maxlength="140" required
                      placeholder="Qual é o seu palpite para esta caixa?"
                      class="flex-1 min-w-0 bg-black/55 border border-white/20 rounded-xl px-3 py-2 text-xs text-white placeholder-amber-200/40" />
                    <button type="submit" class="shrink-0 px-3.5 py-2 rounded-xl text-xs font-extrabold gold-btn">
                      Chutar
                    </button>
                  </form>
                </div>`
              : ""
          }
        </article>
      `;
    })
    .join("");

  if (savedGuessDrafts.size > 0) {
    savedGuessDrafts.forEach((val, id) => {
      const inputEl = document.getElementById(id);
      if (inputEl) inputEl.value = val;
    });
  }
  if (activeGuessState) {
    const restoredInput = document.getElementById(activeGuessState.id);
    if (restoredInput) {
      try {
        restoredInput.focus({ preventScroll: true });
        if (
          typeof activeGuessState.selectionStart === "number" &&
          typeof activeGuessState.selectionEnd === "number"
        ) {
          restoredInput.setSelectionRange(
            activeGuessState.selectionStart,
            activeGuessState.selectionEnd
          );
        }
      } catch {}
    }
  }

  const maxTs = items.reduce((m, it) => Math.max(m, it.ts), lastSeen);
  if (maxTs > lastSeen) {
    localStorage.setItem(LAST_SEEN_KEY, String(maxTs));
  }
}

function renderPublicParticipants() {
  const listEl = document.getElementById("publicParticipantsList");
  if (!listEl) return;

  const participants = store.state.participants || [];
  if (participants.length === 0) {
    listEl.innerHTML = `<p class="text-xs text-amber-200/70 py-3">Nenhum participante cadastrado ainda.</p>`;
    return;
  }

  listEl.innerHTML = participants
    .map(p => {
      const badge = p.isAuctioneer
        ? `<span class="px-2 py-0.5 rounded-full bg-[#e5b94c]/20 border border-[#e5b94c]/50 text-[11px] font-bold text-[#f5d77f]">👑 Leiloeira</span>`
        : p.paid
          ? `<span class="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[11px] font-bold text-emerald-300">✅ Confirmado</span>`
          : `<span class="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-[11px] font-semibold text-amber-200">⏳ Aguardando</span>`;

      return `
        <div class="py-2.5 flex items-center justify-between gap-2">
          <span class="text-xs sm:text-sm font-semibold text-white">${escapeHTML(p.name)}</span>
          ${badge}
        </div>
      `;
    })
    .join("");
}

export function renderPublicAll() {
  syncIdentityUI();
  updateLatestActivityBanner();
  renderRevealedBanner();
  renderPublicLots();
  renderPublicParticipants();
  if (!document.getElementById("podiumModal")?.classList.contains("hidden")) {
    renderPodiumModal();
  }
  checkDeepLinkAction();
  checkAutoOpenPoll();
  syncHeroDockState();
  syncFooterDockState();
}

export const renderPublicView = renderPublicAll;
export const checkAutoOpenPollModal = checkAutoOpenPoll;