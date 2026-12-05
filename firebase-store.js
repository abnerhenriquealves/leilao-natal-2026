import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  initializeFirestore,
  doc,
  getDoc,
  setDoc,
  runTransaction,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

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

export const defaultState = {
  fee: 50,
  passwordCanary: null,
  revealed: false,
  financialSummary: null,
  countdownEnabled: true,
  auctionDateTime: "2026-12-24T22:00",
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
  currentUserId: localStorage.getItem(USER_ID_STORAGE_KEY) || "",
  pendingLegacyUserName:
    urlUserParam ||
    localStorage.getItem(LEGACY_USER_STORAGE_KEY) ||
    localStorage.getItem("leilao_current_user") ||
    "",
  isChangingUser: false
};

let onStateUpdatedCallback = null;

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

async function deriveKey(password) {
  ensureWebCryptoAvailable();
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
  return merged;
}

export async function mutateState(mutatorFn) {
  if (isFirebaseConfigured && db && auctionDocRef) {
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(auctionDocRef);
        const currentDoc = snap.exists()
          ? normalizeDocData(snap.data())
          : structuredClone(defaultState);
        const result = await mutatorFn(currentDoc);
        if (result === false) return;
        tx.set(auctionDocRef, currentDoc);
      });
    } catch (err) {
      // Recuperação automática caso o proxy/rede gere conflito de updateTime na transação
      if (err && (err.code === "failed-precondition" || err.code === "aborted")) {
        const freshSnap = await getDoc(auctionDocRef);
        const freshDoc = freshSnap.exists()
          ? normalizeDocData(freshSnap.data())
          : normalizeDocData(store.state);
        const result = await mutatorFn(freshDoc);
        if (result === false) return;
        await setDoc(auctionDocRef, freshDoc);
        store.state = freshDoc;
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
          store.state = normalizeDocData(snap.data());
        } else {
          store.state = structuredClone(defaultState);
          await setDoc(auctionDocRef, store.state);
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

export function computeFinancialStats(sourceState = store.state, lotsSecretMap = store.decryptedCache) {
  const participants = sourceState.participants || [];
  const donations = sourceState.donations || [];
  const lots = sourceState.lots || [];
  const fee = parseFloat(sourceState.fee) || 0;

  const eligiblePayers = participants.filter(p => !p.isAuctioneer);
  const paidPayers = eligiblePayers.filter(p => p.paid);

  const feesCollected = paidPayers.length * fee;
  const projectedFees = eligiblePayers.length * fee;
  const donationsTotal = donations.reduce((acc, d) => acc + (parseFloat(d.amount) || 0), 0);

  const cash = feesCollected + donationsTotal;
  const projected = projectedFees + donationsTotal;
  const spent = lots.reduce((acc, lot) => {
    const dec = lotsSecretMap[lot.id] || lot.revealedData;
    return acc + (dec ? (parseFloat(dec.realPrice) || 0) : 0);
  }, 0);
  const available = cash - spent;

  return {
    eligibleCount: eligiblePayers.length,
    paidCount: paidPayers.length,
    feesCollected,
    projectedFees,
    donationsTotal,
    cash,
    projected,
    spent,
    available
  };
}

export function computeAudienceDistribution(extraCats = []) {
  const audienceParticipants = (store.state.participants || []).filter(p => !p.isAuctioneer);
  const lots = store.state.lots || [];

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

  lots.forEach(l => {
    const dec = store.decryptedCache[l.id] || {};
    countCat(dec.audienceCat || "");
  });

  extraCats.forEach(cat => countCat(cat));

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