import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  initializeFirestore,
  doc,
  getDoc,
  setDoc,
  runTransaction,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  computeBudgetState,
  computeAudienceStats,
  isLotActive,
  isLotCancelled,
  splitLotsByStatus
} from "./finance-engine.js";

export { isLotActive, isLotCancelled, splitLotsByStatus };

// =========================================================================
// 1. CONFIGURAÇÃO DO FIREBASE
// =========================================================================
const firebaseConfig = {
  apiKey: "AIzaSyCIaciPOv2PQRsfzHA7B5nsEhW3R7i-p2U",
  authDomain: "leilao-natal-2026.firebaseapp.com",
  projectId: "leilao-natal-2026",
  storageBucket: "leilao-natal-2026.firebasestorage.app",
  messagingSenderId: "600599199729",
  appId: "1:600599199729:web:1cd50e5b40a5b3e7c30e50"
};

export const isFirebaseConfigured =
  Boolean(firebaseConfig.apiKey) && !firebaseConfig.apiKey.includes("COLE_SUA");

let db = null;
let auctionDocRef = null;

if (isFirebaseConfigured) {
  const app = initializeApp(firebaseConfig);
  db = initializeFirestore(app, {
    experimentalAutoDetectLongPolling: true
  });
  auctionDocRef = doc(db, "eventos", "leilao_natal_2026");
}

// =========================================================================
// 2. CONSTANTES & ESTADO CENTRAL REATIVO
// =========================================================================
export const LOCAL_FALLBACK_KEY = "leilao_natal_2026_prod_fallback";
export const USER_ID_STORAGE_KEY = "leilao_current_user_id_v2";
export const LEGACY_USER_STORAGE_KEY = "leilao_current_user_v1";

export const DEFAULT_IDEA_CATEGORIES = [
  { id: "cat_menina", name: "👩 Menina", isDisguise: false, core: true },
  { id: "cat_menino", name: "👨 Menino", isDisguise: false, core: true },
  { id: "cat_unissex", name: "🤝 Unissex", isDisguise: false, core: true },
  { id: "cat_divertido", name: "😂 Divertidos", isDisguise: false, core: true },
  { id: "cat_disfarce", name: "🎭 Disfarce de Enquete", isDisguise: true, core: true }
];

export const AUDIENCE_LABELS = {
  menina: "👩 Menina",
  menino: "👨 Menino",
  unissex: "🤝 Unissex",
  divertido: "😂 Divertido"
};

export const DEFAULT_PHRASE_SUGGESTIONS = [
  "Esse ano ninguém tira o meu tesouro da noite! 💎",
  "Cuidado com as caixas grandes… nem tudo que brilha é ouro! 💣",
  "Já separei meu lance secreto para a caixa mais misteriosa! 🔨",
  "Quem piscar na hora do martelo vai perder o melhor presente! 👀",
  "Pode vir cilada, eu encaro qualquer surpresa! 😂",
  "A disputa de Natal 2026 já começou antes mesmo da ceia! 🎄"
];

export const PHRASE_MOODS = {
  resenha: { id: "resenha", emoji: "💬", label: "Resenha" },
  provocacao: { id: "provocacao", emoji: "🔥", label: "Provocação" },
  cilada: { id: "cilada", emoji: "🚨", label: "Cilada" },
  natal: { id: "natal", emoji: "🎄", label: "Natal" }
};

export const PHRASE_THEME_PRESETS = [
  "Quem vai cair na maior cilada hoje? 💣",
  "Quem é o mais mão-de-vaca nos lances? 😂",
  "Qual presente você NÃO quer abrir de jeito nenhum?",
  "Deixe um recado de Natal para a família! 🎄"
];

export const PHRASE_CHIPS_BY_MOOD = {
  resenha: [
    "Vim só pela resenha, mas vou levar o tesouro!",
    "A disputa na família hoje vai pegar fogo!",
    "Olho vivo nessa mesa, ninguém dorme no ponto!"
  ],
  provocacao: [
    "Esse ano ninguém tira o meu tesouro!",
    "Pode cobrir meu lance se tiver coragem!",
    "Quem piscar na hora do martelo vai perder!"
  ],
  cilada: [
    "Tô sentindo cheiro forte de cilada nessa caixa!",
    "Caixa grande demais… certeza que é pegadinha!",
    "Cuidado com a caixa leve, às vezes é ouro!"
  ],
  natal: [
    "Feliz Natal, família! Melhor tradição do ano!",
    "Que noite incrível com todo mundo reunido!",
    "Gratidão por mais um Natal cheio de risadas!"
  ]
};

export const defaultState = {
  fee: 50,
  passwordCanary: null,
  revealed: false,
  financialSummary: null,
  countdownEnabled: true,
  auctionDateTime: "2026-12-24T22:00",
  tvStageAct: "pre",          // "pre" (Pré-Leilão) | "auction" (Palco do Leilão)
  tvLeftOffsetPct: 0,         // Compensação da borda esquerda defeituosa da TV (0 a 30%)
  tvSpotlightPhrase: null,    // { id, authorName, text, mood, triggeredAt } para entrada imediata no telão
  autoApprovePhrases: false,  // true = frases vão direto ao ar na TV | false = fila de moderação
  phrasePromptTheme: "",      // Tema/Pergunta do Momento exibido na TV e no Mural do celular
  tvPhraseRotationLimit: 20,  // Quantas frases mais recentes rodam na TV (0 = todas) + Hit da Noite garantido
  profanityFilterEnabled: true, // true = desvia palavras de baixo calão para moderação manual
  customBlockedWords: [],     // Palavras extras adicionadas pela Leiloeira (até 100)
  disabledDefaultBlockedWords: [], // Termos da lista padrão silenciados individualmente pela Leiloeira
  ideaCategories: structuredClone(DEFAULT_IDEA_CATEGORIES),
  encryptedIdeas: null,
  activePoll: null,
  donations: [],
  participants: [],
  lots: [],
  familyPhrases: []
};

const urlParams = new URLSearchParams(window.location.search);
const urlUserParam = (urlParams.get("eu") || "").trim();
const urlActionParam = (urlParams.get("acao") || "").trim().toLowerCase();

export const store = {
  state: structuredClone(defaultState),
  adminPassword: null,
  currentMainView: "public",      // "public" | "admin"
  activeAdminTab: "caixa",        // "caixa" | "participantes" | "ideias" | "presentes"
  activeIdeasSubSection: "lista", // "lista" | "nova" | "enquete"
  buyFormOpen: false,             // Inicia recolhido no celular para priorizar a lista
  decryptedCache: {},
  ideasCache: [],
  pollMetaCache: {},
  simulatedIdeaIds: new Set(),
  expandedLotComments: new Set(), // IDs dos cards com palpites expandidos na vitrine
  podiumModalCategory: "coveted", // "coveted" | "discussed" | "treasures"
  podiumSelectedIndex: 0,         // 0 | 1 | 2
  isHeroDocked: false,
  initialUrlAction: urlActionParam, // Ex: "frase" quando aberto via QR Code do telão
  currentUserId: localStorage.getItem(USER_ID_STORAGE_KEY) || "",
  pendingLegacyUserName:
    urlUserParam ||
    localStorage.getItem(LEGACY_USER_STORAGE_KEY) ||
    localStorage.getItem("leilao_current_user") ||
    "",
  isChangingUser: false
};

let onStateUpdatedCallback = null;
let hasReceivedCloudDoc = false;
const SAFETY_BACKUP_KEY = "leilao_natal_2026_safety_backup_v1";

function hasSubstantialAuctionData(docData) {
  if (!docData || typeof docData !== "object") return false;
  return Boolean(
    docData.passwordCanary ||
    (Array.isArray(docData.participants) && docData.participants.length > 0) ||
    (Array.isArray(docData.lots) && docData.lots.length > 0) ||
    (Array.isArray(docData.donations) && docData.donations.length > 0)
  );
}

function saveLocalSafetyBackup(docData) {
  if (!hasSubstantialAuctionData(docData)) return;
  try {
    localStorage.setItem(
      SAFETY_BACKUP_KEY,
      JSON.stringify({ savedAt: Date.now(), data: docData })
    );
  } catch {}
}

// =========================================================================
// 3. CRIPTOGRAFIA REAL NO NAVEGADOR (Web Crypto API - AES-GCM)
// =========================================================================
const SALT = new TextEncoder().encode("LeilaoNatal2026_AbnerLucelia_Prod");

export function ensureWebCryptoAvailable() {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error("WEB_CRYPTO_UNAVAILABLE");
  }
}

function uint8ToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

let cachedDerivedPassword = null;
let cachedDerivedKeyPromise = null;

export function clearDerivedKeyCache() {
  cachedDerivedPassword = null;
  cachedDerivedKeyPromise = null;
}

async function deriveKey(password) {
  ensureWebCryptoAvailable();
  if (cachedDerivedKeyPromise && cachedDerivedPassword === password) {
    return cachedDerivedKeyPromise;
  }

  cachedDerivedPassword = password;
  cachedDerivedKeyPromise = (async () => {
    const baseKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: SALT, iterations: 100000, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  })().catch((err) => {
    clearDerivedKeyCache();
    throw err;
  });

  return cachedDerivedKeyPromise;
}

export async function encryptSecret(plainText, password) {
  const key = await deriveKey(password);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plainText);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(cipher), iv.length);
  return uint8ToBase64(combined);
}

export async function decryptSecret(cipherBase64, password) {
  const key = await deriveKey(password);
  const combined = Uint8Array.from(atob(cipherBase64), c => c.charCodeAt(0));
  const iv = combined.slice(0, 12);
  const data = combined.slice(12);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return new TextDecoder().decode(decrypted);
}

// =========================================================================
// 4. PERSISTÊNCIA ATÔMICA (TRANSAÇÕES FIRESTORE) & SINCRONIZAÇÃO
// =========================================================================
export function normalizeDocData(raw) {
  const merged = { ...structuredClone(defaultState), ...(raw || {}) };
  if (!Array.isArray(merged.ideaCategories) || merged.ideaCategories.length === 0) {
    merged.ideaCategories = structuredClone(DEFAULT_IDEA_CATEGORIES);
  }
  if (!Array.isArray(merged.donations)) merged.donations = [];
  if (!Array.isArray(merged.participants)) merged.participants = [];
  if (!Array.isArray(merged.lots)) merged.lots = [];
  if (!Array.isArray(merged.familyPhrases)) merged.familyPhrases = [];

  if (merged.tvStageAct !== "pre" && merged.tvStageAct !== "auction") {
    merged.tvStageAct = "pre";
  }
  const parsedOffset = Number(merged.tvLeftOffsetPct);
  merged.tvLeftOffsetPct =
    Number.isFinite(parsedOffset) && parsedOffset >= 0 && parsedOffset <= 35
      ? Math.round(parsedOffset)
      : 0;

  if (
    !merged.tvSpotlightPhrase ||
    typeof merged.tvSpotlightPhrase !== "object" ||
    !merged.tvSpotlightPhrase.text
  ) {
    merged.tvSpotlightPhrase = null;
  }

  merged.autoApprovePhrases = Boolean(merged.autoApprovePhrases);
  merged.phrasePromptTheme =
    typeof merged.phrasePromptTheme === "string"
      ? merged.phrasePromptTheme.trim().slice(0, 90)
      : "";

  const rotLimit = Number(merged.tvPhraseRotationLimit);
  merged.tvPhraseRotationLimit = [0, 15, 20, 30].includes(rotLimit) ? rotLimit : 20;
  merged.profanityFilterEnabled = merged.profanityFilterEnabled !== false;
  merged.customBlockedWords = Array.isArray(merged.customBlockedWords)
    ? merged.customBlockedWords
        .map(w => String(w || "").trim().toLowerCase().slice(0, 32))
        .filter(Boolean)
        .slice(0, 100)
    : [];
  merged.disabledDefaultBlockedWords = Array.isArray(merged.disabledDefaultBlockedWords)
    ? [...new Set(
        merged.disabledDefaultBlockedWords
          .map(w => String(w || "").trim().toLowerCase().slice(0, 32))
          .filter(Boolean)
      )]
    : [];

  return merged;
}

export const DEFAULT_BLOCKED_TERMS = [
  "arrombada",
  "arrombado",
  "arrombados",
  "babaca",
  "babacas",
  "bicha",
  "bichas",
  "bichona",
  "bilao",
  "bilau",
  "bixa",
  "bixas",
  "bixona",
  "boceta",
  "boiola",
  "boiolas",
  "boquete",
  "bosta",
  "bostao",
  "buceta",
  "bucetao",
  "caceta",
  "cacete",
  "cagao",
  "cagona",
  "caralho",
  "caralhos",
  "chifruda",
  "chifrudo",
  "corna",
  "corno",
  "cornos",
  "cuzao",
  "cuzinho",
  "cuzoes",
  "cuzona",
  "desgraca",
  "desgracada",
  "desgracado",
  "desgracados",
  "escrota",
  "escrotas",
  "escroto",
  "escrotos",
  "fdp",
  "fela da puta",
  "feladaputa",
  "filha da puta",
  "filhadaputa",
  "filho da puta",
  "filhodaputa",
  "foda",
  "foda-se",
  "fodase",
  "fodendo",
  "foder",
  "fodida",
  "fodido",
  "fodidos",
  "fudendo",
  "fuder",
  "fudida",
  "fudido",
  "fudidos",
  "idiota",
  "idiotas",
  "imbecil",
  "imbecis",
  "karalho",
  "kct",
  "kralho",
  "krl",
  "lazarenta",
  "lazarento",
  "merda",
  "merdas",
  "otaria",
  "otarias",
  "otario",
  "otarios",
  "pau no cu",
  "pau no rabo",
  "pepeca",
  "piroca",
  "pnc",
  "porra",
  "pqp",
  "punheta",
  "punheteiro",
  "puta",
  "puta que pariu",
  "putao",
  "putaquepariu",
  "putaria",
  "putas",
  "puteiro",
  "putinha",
  "puto",
  "putos",
  "retardada",
  "retardado",
  "retardados",
  "sapatao",
  "siririca",
  "suruba",
  "tmnc",
  "tnc",
  "tomar no cu",
  "traveco",
  "trouxa",
  "trouxas",
  "vadia",
  "vadias",
  "vagabunda",
  "vagabundas",
  "vagabundo",
  "vagabundos",
  "vai se foder",
  "vai se fuder",
  "vai tomar no cu",
  "viadagem",
  "viadao",
  "viadinho",
  "viado",
  "viados",
  "vsf",
  "vtmnc",
  "vtnc",
  "xereca",
  "xota",
  "xoxota"
];

function normalizeForFilter(raw) {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[0@]/g, ch => (ch === "0" ? "o" : "a"))
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/[5$]/g, "s")
    .replace(/7/g, "t")
    .replace(/([a-z])\1{2,}/g, "$1$1");
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function checkPhraseProfanity(text, customWords = [], disabledDefaultWords = []) {
  const rawNorm = normalizeForFilter(text);
  const spaced = rawNorm.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const squashedPunct = rawNorm.replace(/[._*\-]+/g, "").replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();
  const singleCollapsed = spaced.replace(/([a-z])\1+/g, "$1");

  if (!spaced) return { flagged: false, matches: [] };

  const disabledSet = new Set(
    (Array.isArray(disabledDefaultWords) ? disabledDefaultWords : [])
      .map(t => normalizeForFilter(t).replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim())
      .filter(Boolean)
  );
  const activeDefaults = DEFAULT_BLOCKED_TERMS.filter(t => {
    const norm = normalizeForFilter(t).replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();
    return norm && !disabledSet.has(norm);
  });

  const extras = Array.isArray(customWords) ? customWords : [];
  const allTerms = [...activeDefaults, ...extras]
    .map(t => normalizeForFilter(t).replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(t => t.length >= 2);

  const uniqueTerms = [...new Set(allTerms)];
  const matches = [];

  for (const term of uniqueTerms) {
    const termCollapsed = term.replace(/([a-z])\1+/g, "$1");
    const exactRe = new RegExp(`(^|\\s)${escapeRegExp(term)}(\\s|$)`, "i");
    const collapsedRe =
      termCollapsed.length >= 4
        ? new RegExp(`(^|\\s)${escapeRegExp(termCollapsed)}(\\s|$)`, "i")
        : null;

    if (
      exactRe.test(spaced) ||
      exactRe.test(squashedPunct) ||
      (collapsedRe && collapsedRe.test(singleCollapsed))
    ) {
      matches.push(term);
    }
  }

  return { flagged: matches.length > 0, matches };
}

export function countPhraseReactions(phrase) {
  const rx = phrase && phrase.reactions && typeof phrase.reactions === "object" ? phrase.reactions : {};
  const laugh = Array.isArray(rx.laugh) ? rx.laugh.length : 0;
  const fire = Array.isArray(rx.fire) ? rx.fire.length : 0;
  const heart = Array.isArray(rx.heart) ? rx.heart.length : 0;
  return { laugh, fire, heart, total: laugh + fire + heart };
}

export function getTopHitPhraseId(phrases = store.state.familyPhrases) {
  const approved = (phrases || []).filter(p => p && p.status === "approved" && p.text);
  let bestId = null;
  let bestScore = 0;
  let bestTime = 0;
  for (const p of approved) {
    const { total } = countPhraseReactions(p);
    const ts = Number(p.approvedAt || p.createdAt) || 0;
    if (total > bestScore || (total > 0 && total === bestScore && ts > bestTime)) {
      bestId = p.id;
      bestScore = total;
      bestTime = ts;
    }
  }
  return bestId;
}

export function getTvRotatingPhrases(sourceState = store.state) {
  const approved = (sourceState?.familyPhrases || [])
    .filter(p => p && p.status === "approved" && p.text)
    .sort((a, b) => (Number(b.approvedAt || b.createdAt) || 0) - (Number(a.approvedAt || a.createdAt) || 0));

  const limit = Number(sourceState?.tvPhraseRotationLimit);
  if (!limit || limit <= 0 || approved.length <= limit) {
    return approved;
  }

  const windowList = approved.slice(0, limit);
  const topHitId = getTopHitPhraseId(sourceState?.familyPhrases || []);
  if (topHitId && !windowList.some(p => p.id === topHitId)) {
    const hitPhrase = approved.find(p => p.id === topHitId);
    if (hitPhrase) windowList.push(hitPhrase);
  }
  return windowList;
}

export async function mutateState(mutatorFn) {
  if (isFirebaseConfigured && db && auctionDocRef) {
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(auctionDocRef);
        if (!snap.exists()) {
          // Proteção crítica: nunca sobrescrever com estado vazio se já existem dados conhecidos
          if (hasReceivedCloudDoc || hasSubstantialAuctionData(store.state)) {
            throw new Error("FIRESTORE_EMPTY_SNAPSHOT_ABORT");
          }
          const initialDoc = structuredClone(defaultState);
          const result = await mutatorFn(initialDoc);
          if (result === false) return;
          // Só permite criar o documento do zero durante o cadastro inicial da senha
          if (!initialDoc.passwordCanary) {
            throw new Error("FIRESTORE_UNINITIALIZED_WRITE_BLOCKED");
          }
          tx.set(auctionDocRef, initialDoc);
          return;
        }

        const rawBefore = snap.data();
        const currentDoc = normalizeDocData(rawBefore);
        const hadCanary = Boolean(currentDoc.passwordCanary);
        const result = await mutatorFn(currentDoc);
        if (result === false) return;
        if (hadCanary && !currentDoc.passwordCanary) {
          throw new Error("FIRESTORE_CANARY_PROTECTED");
        }
        tx.set(auctionDocRef, currentDoc);
      });
    } catch (err) {
      // Recuperação automática caso o proxy/rede gere conflito de updateTime na transação
      if (err && (err.code === "failed-precondition" || err.code === "aborted")) {
        const freshSnap = await getDoc(auctionDocRef);
        if (!freshSnap.exists()) {
          console.error("Abortado fallback de escrita: documento ausente no servidor.");
          throw new Error("FIRESTORE_FALLBACK_MISSING_DOC");
        }
        const freshDoc = normalizeDocData(freshSnap.data());
        const hadCanary = Boolean(freshDoc.passwordCanary);
        const result = await mutatorFn(freshDoc);
        if (result === false) return;
        if (hadCanary && !freshDoc.passwordCanary) {
          throw new Error("FIRESTORE_CANARY_PROTECTED");
        }
        await setDoc(auctionDocRef, freshDoc, { merge: true });
        store.state = freshDoc;
        saveLocalSafetyBackup(freshDoc);
        return;
      }
      console.error("Erro na transação do Firestore:", err);
      throw err;
    }
  } else {
    const draft = normalizeDocData(store.state);
    const result = await mutatorFn(draft);
    if (result === false) return;
    store.state = draft;
    localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(store.state));
    if (typeof onStateUpdatedCallback === "function") {
      onStateUpdatedCallback();
    }
  }
}

let lastConfirmedCloudState = null;
let pendingOptimisticOps = [];
let inFlightOptimisticOps = [];
let optimisticFlushTimer = null;
let isFlushingOptimistic = false;

function replayOptimisticOps(baseState) {
  const draft = normalizeDocData(baseState || defaultState);
  const allOps = [...inFlightOptimisticOps, ...pendingOptimisticOps];
  for (const op of allOps) {
    try {
      op.mutatorFn(draft);
    } catch (e) {
      console.warn("Erro ao reaplicar mutação otimista:", e);
    }
  }
  return draft;
}

function scheduleOptimisticFlush(immediate = false) {
  if (isFlushingOptimistic) return;
  if (pendingOptimisticOps.length === 0) return;

  if (immediate) {
    if (optimisticFlushTimer) {
      clearTimeout(optimisticFlushTimer);
      optimisticFlushTimer = null;
    }
    flushOptimisticQueue();
    return;
  }

  if (!optimisticFlushTimer) {
    optimisticFlushTimer = setTimeout(() => {
      optimisticFlushTimer = null;
      flushOptimisticQueue();
    }, 160);
  }
}

async function flushOptimisticQueue() {
  if (isFlushingOptimistic) return;
  if (pendingOptimisticOps.length === 0) return;

  isFlushingOptimistic = true;
  const batch = pendingOptimisticOps.splice(0, pendingOptimisticOps.length);
  inFlightOptimisticOps = batch;

  try {
    let committedDoc = null;
    await mutateState((docState) => {
      let anyApplied = false;
      for (const op of batch) {
        const res = op.mutatorFn(docState);
        if (res !== false) anyApplied = true;
      }
      if (!anyApplied) return false;
      committedDoc = docState;
    });

    if (committedDoc) {
      lastConfirmedCloudState = normalizeDocData(committedDoc);
      saveLocalSafetyBackup(lastConfirmedCloudState);
    }
    inFlightOptimisticOps = [];

    if (lastConfirmedCloudState) {
      store.state =
        pendingOptimisticOps.length > 0
          ? replayOptimisticOps(lastConfirmedCloudState)
          : lastConfirmedCloudState;
    }
    batch.forEach(op => op.resolve(true));
  } catch (err) {
    inFlightOptimisticOps = [];
    // Rollback limpo caso a gravação na nuvem falhe
    if (lastConfirmedCloudState) {
      store.state =
        pendingOptimisticOps.length > 0
          ? replayOptimisticOps(lastConfirmedCloudState)
          : normalizeDocData(lastConfirmedCloudState);
      if (typeof onStateUpdatedCallback === "function") {
        onStateUpdatedCallback();
      }
    }
    batch.forEach(op => op.reject(err));
  } finally {
    isFlushingOptimistic = false;
    if (pendingOptimisticOps.length > 0) {
      scheduleOptimisticFlush(true);
    }
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && pendingOptimisticOps.length > 0) {
      scheduleOptimisticFlush(true);
    }
  });
}

export function mutateStateOptimistic(mutatorFn) {
  const optimisticDraft = normalizeDocData(store.state);
  const previewResult = mutatorFn(optimisticDraft);
  if (previewResult === false) {
    return { applied: false, promise: Promise.resolve(false) };
  }

  store.state = optimisticDraft;
  if (typeof onStateUpdatedCallback === "function") {
    onStateUpdatedCallback();
  }

  if (isFirebaseConfigured && db && auctionDocRef) {
    const promise = new Promise((resolve, reject) => {
      pendingOptimisticOps.push({ mutatorFn, resolve, reject });
    });
    scheduleOptimisticFlush(false);
    return { applied: true, promise };
  }

  localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(store.state));
  return { applied: true, promise: Promise.resolve(true) };
}

export async function refreshDecryptedCaches(pass) {
  const tempLots = {};
  for (const lot of (store.state.lots || [])) {
    try {
      const jsonStr = await decryptSecret(lot.encryptedPayload, pass);
      tempLots[lot.id] = JSON.parse(jsonStr);
    } catch (e) {
      console.warn("Falha ao descriptografar lote:", lot.id);
    }
  }
  store.decryptedCache = tempLots;

  if (store.state.encryptedIdeas) {
    try {
      const ideasJson = await decryptSecret(store.state.encryptedIdeas, pass);
      store.ideasCache = JSON.parse(ideasJson);
    } catch (e) {
      store.ideasCache = [];
    }
  } else {
    store.ideasCache = [];
  }

  const validIdeaIds = new Set(store.ideasCache.filter(i => !i.purchased).map(i => i.id));
  store.simulatedIdeaIds.forEach(id => {
    if (!validIdeaIds.has(id)) store.simulatedIdeaIds.delete(id);
  });

  if (store.state.activePoll && store.state.activePoll.encryptedMeta) {
    try {
      const metaJson = await decryptSecret(store.state.activePoll.encryptedMeta, pass);
      store.pollMetaCache = JSON.parse(metaJson);
    } catch (e) {
      store.pollMetaCache = {};
    }
  } else {
    store.pollMetaCache = {};
  }
}

export function startSync(onUpdate) {
  onStateUpdatedCallback = onUpdate;

  if (isFirebaseConfigured && auctionDocRef) {
    onSnapshot(
      auctionDocRef,
      async (snap) => {
        if (snap.exists()) {
          hasReceivedCloudDoc = true;
          const cloudState = normalizeDocData(snap.data());
          lastConfirmedCloudState = cloudState;
          if (inFlightOptimisticOps.length > 0 || pendingOptimisticOps.length > 0) {
            store.state = replayOptimisticOps(cloudState);
          } else {
            store.state = cloudState;
          }
          saveLocalSafetyBackup(cloudState);
        } else {
          // Proteção crítica: JAMAIS gravar defaultState no Firestore em leitura!
          // Se o snapshot veio vazio de cache/rede instável, aguarda o servidor sem apagar nada.
          if (snap.metadata && snap.metadata.fromCache) {
            return;
          }
          if (!hasReceivedCloudDoc) {
            store.state = structuredClone(defaultState);
          }
        }
        if (store.adminPassword) {
          await refreshDecryptedCaches(store.adminPassword);
        }
        if (typeof onStateUpdatedCallback === "function") {
          onStateUpdatedCallback();
        }
      },
      (err) => {
        console.error("Erro no listener do Firestore:", err);
      }
    );
  } else {
    const saved = localStorage.getItem(LOCAL_FALLBACK_KEY);
    if (saved) {
      store.state = normalizeDocData(JSON.parse(saved));
    }
    if (typeof onStateUpdatedCallback === "function") {
      onStateUpdatedCallback();
    }
  }
}

// =========================================================================
// 5. RESOLUÇÃO DE PARTICIPANTES, FRASES & CÁLCULOS DE CAIXA / EQUILÍBRIO
// =========================================================================
export function getCurrentParticipant() {
  const participants = store.state.participants || [];
  if (store.currentUserId) {
    const found = participants.find(p => p.id === store.currentUserId);
    if (found) return found;
  }
  return null;
}

export function resolveParticipantName(idOrName) {
  if (!idOrName) return "";
  const participants = store.state.participants || [];
  const byId = participants.find(p => p.id === idOrName);
  if (byId) return byId.name;
  return String(idOrName);
}

export function entryMatchesUser(entry, participant) {
  if (!entry || !participant) return false;
  if (entry === participant.id) return true;
  const participants = store.state.participants || [];
  const isKnownId = participants.some(p => p.id === entry);
  if (!isKnownId && String(entry).toLowerCase() === participant.name.toLowerCase()) {
    return true;
  }
  return false;
}

export function getParticipantVoteForLot(votesObj, participant) {
  if (!votesObj || !participant) return null;
  if (votesObj[participant.id]) return votesObj[participant.id];
  const legacyKey = Object.keys(votesObj).find(
    k => k.toLowerCase() === participant.name.toLowerCase()
  );
  return legacyKey ? votesObj[legacyKey] : null;
}

export function getParticipantPollChoices(votesObj, participant) {
  if (!votesObj || !participant) return null;
  if (Array.isArray(votesObj[participant.id])) return votesObj[participant.id];
  const legacyKey = Object.keys(votesObj).find(
    k => k.toLowerCase() === participant.name.toLowerCase()
  );
  return legacyKey && Array.isArray(votesObj[legacyKey]) ? votesObj[legacyKey] : null;
}

export function getApprovedFamilyPhrases(sourceState = store.state) {
  return (sourceState.familyPhrases || []).filter(p => p && p.status === "approved");
}

export function getPendingFamilyPhrases(sourceState = store.state) {
  return (sourceState.familyPhrases || []).filter(p => p && p.status === "pending");
}

export function getLatestApprovedPhrase(sourceState = store.state) {
  const approved = getApprovedFamilyPhrases(sourceState);
  if (approved.length === 0) return null;
  return [...approved].sort(
    (a, b) => (b.approvedAt || b.createdAt || 0) - (a.approvedAt || a.createdAt || 0)
  )[0];
}

export function computeFinancialStats(sourceState = store.state, lotsSecretMap = store.decryptedCache) {
  return computeBudgetState(sourceState, lotsSecretMap);
}

export function computeAudienceDistribution(extraCats = []) {
  return computeAudienceStats(store.state, store.decryptedCache, extraCats);
}