// =========================================================================
// ABA 3 DO PAINEL: CADERNO DE IDEIAS, SIMULADOR & ENQUETE CAMUFLADA
// =========================================================================
import {
  store,
  DEFAULT_IDEA_CATEGORIES,
  encryptSecret,
  mutateState
} from "./firebase-store.js?v=20261207";
import {
  roundMoney,
  mapIdeaCategoryToAudience,
  simulateIdeasBudget
} from "./finance-engine.js?v=20261207";
import {
  fmtBRL,
  escapeHTML,
  showToast,
  showAppConfirm
} from "./ui-helpers.js?v=20261207";
import { setAlertVisuals, requestSwitchAdminTab } from "./admin-context.js?v=20261207";
import { cancelEditLot, toggleBuyForm, autoSelectTier } from "./admin-lots.js?v=20261207";

let editingIdeaId = null;
let ideaLinksDraft = [];
let pollExtraDrafts = [];
let lastSimulatorLevel = "neutral";

export function switchIdeasSubSection(sub) {
  store.activeIdeasSubSection = sub;
  ["lista", "nova", "enquete"].forEach(s => {
    const viewEl = document.getElementById("ideasSubView-" + s);
    const btn = document.getElementById("ideasSubBtn-" + s);
    if (viewEl) viewEl.classList.toggle("hidden", s !== sub);
    if (btn) {
      btn.className =
        s === sub
          ? "py-1.5 px-2 rounded-lg text-[11px] font-bold bg-[#e5b94c]/25 text-[#f5d77f] border border-[#e5b94c]/40 transition"
          : "py-1.5 px-2 rounded-lg text-[11px] font-semibold text-amber-100/80 hover:bg-white/5 transition";
    }
  });

  const simBox = document.getElementById("ideaSimulatorBox");
  if (simBox) {
    if (sub === "lista") {
      simBox.classList.remove("hidden");
    } else {
      simBox.classList.add("hidden", "lg:block");
    }
  }
}

export function renderIdeaSimulator() {
  const sim = simulateIdeasBudget(
    store.state,
    store.decryptedCache,
    store.ideasCache,
    store.simulatedIdeaIds
  );

  document.getElementById("simSelectedCount").textContent = `${sim.selectedCount} marcada(s)`;
  document.getElementById("btnClearSimulation").classList.toggle("hidden", sim.selectedCount === 0);

  document.getElementById("simCurrentAvailable").textContent = fmtBRL(sim.currentAvailable);
  document.getElementById("simSimulatedCost").textContent = `- ${fmtBRL(sim.simCost)}`;

  const projEl = document.getElementById("simProjectedAvailable");
  projEl.textContent = fmtBRL(sim.projectedRemaining);
  projEl.className =
    !sim.isOverBudget
      ? "text-xs sm:text-sm font-bold text-emerald-400 mt-0.5"
      : "text-xs sm:text-sm font-bold text-rose-400 mt-0.5";

  const dist = sim.distribution;
  const denom = dist.totalGifts || 1;

  document.getElementById("simGiftDistSummary").textContent =
    `Cesta (${dist.totalGifts}) vs Grupo (${dist.women}M/${dist.men}H): ${dist.cMenina} Fem • ${dist.cMenino} Masc • ${dist.cUnissex} Unis • ${dist.cDivertido} Div`;

  document.getElementById("simBarGiftMenina").style.width = `${(dist.cMenina / denom) * 100}%`;
  document.getElementById("simBarGiftMenino").style.width = `${(dist.cMenino / denom) * 100}%`;
  document.getElementById("simBarGiftUnissex").style.width = `${(dist.cUnissex / denom) * 100}%`;
  document.getElementById("simBarGiftDivertido").style.width = `${(dist.cDivertido / denom) * 100}%`;
  document.getElementById("simBarGiftUnset").style.width = `${(dist.cUnset / denom) * 100}%`;

  const cardEl = document.getElementById("ideaSimulatorBox");
  const badgeEl = document.getElementById("simStatusBadge");
  const adviceEl = document.getElementById("simBalanceAdvice");
  let level = "neutral";

  if (sim.selectedCount === 0) {
    if (badgeEl) {
      badgeEl.textContent = "Aguardando";
      badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-amber-100 font-bold";
    }
    adviceEl.innerHTML = `<p>Toque em <strong>🧮 Simular</strong> nas ideias ao lado para testar o impacto no caixa e no equilíbrio.</p>`;
  } else if (sim.isOverBudget) {
    level = "danger";
    if (badgeEl) {
      badgeEl.textContent = "🚨 SEM SALDO";
      badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-rose-500 text-white font-extrabold";
    }
    adviceEl.innerHTML = `
      <p class="font-extrabold uppercase tracking-wide text-rose-300 mb-0.5">🚨 Estouro de caixa na simulação</p>
      <p>Essa seleção ultrapassa o saldo em mãos em <strong>${fmtBRL(sim.deficit)}</strong>.</p>
    `;
  } else {
    const evalRes = sim.balance;
    if (evalRes.status === "warning" && evalRes.missing === "fem") {
      level = "warning";
      if (badgeEl) {
        badgeEl.textContent = "⚠️ DESEQUILÍBRIO";
        badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-amber-400 text-[#240406] font-extrabold";
      }
      adviceEl.innerHTML = `
        <p class="font-extrabold uppercase tracking-wide text-amber-300 mb-0.5">⚠️ Faltariam presentes femininos</p>
        <p>Cesta ficaria com <strong>${dist.cMenina} Fem</strong> vs <strong>${dist.cMenino} Masc</strong> para um grupo de <strong>${dist.women} mulheres</strong> e <strong>${dist.men} homens</strong>.</p>
      `;
    } else if (evalRes.status === "warning" && evalRes.missing === "masc") {
      level = "warning";
      if (badgeEl) {
        badgeEl.textContent = "⚠️ DESEQUILÍBRIO";
        badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-amber-400 text-[#240406] font-extrabold";
      }
      adviceEl.innerHTML = `
        <p class="font-extrabold uppercase tracking-wide text-amber-300 mb-0.5">⚠️ Faltariam presentes masculinos</p>
        <p>Cesta ficaria com <strong>${dist.cMenino} Masc</strong> vs <strong>${dist.cMenina} Fem</strong> para um grupo de <strong>${dist.men} homens</strong> e <strong>${dist.women} mulheres</strong>.</p>
      `;
    } else {
      level = "ok";
      if (badgeEl) {
        badgeEl.textContent = "✅ Aprovada";
        badgeEl.className = "text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 font-extrabold";
      }
      adviceEl.innerHTML = `
        <p class="font-extrabold uppercase tracking-wide text-emerald-300 mb-0.5">✅ Combinação aprovada</p>
        <p>Cabe no caixa (sobra <strong>${fmtBRL(sim.projectedRemaining)}</strong>) e mantém a proporção com o grupo.</p>
      `;
    }
  }

  setAlertVisuals(cardEl, adviceEl, level, lastSimulatorLevel);
  lastSimulatorLevel = level;
}

export function toggleIdeaSimulation(id) {
  if (store.simulatedIdeaIds.has(id)) {
    store.simulatedIdeaIds.delete(id);
  } else {
    store.simulatedIdeaIds.add(id);
  }
  renderIdeaSimulator();
  renderAdminIdeas();
}

export function clearIdeaSimulation() {
  store.simulatedIdeaIds.clear();
  renderIdeaSimulator();
  renderAdminIdeas();
}

function normalizePurchaseUrl(raw) {
  let trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^(www\.|[a-z0-9-]+\.[a-z]{2,})/i.test(trimmed)) {
      trimmed = "https://" + trimmed;
    } else {
      return null;
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function getStoreDisplayInfo(url, customLabel = "") {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    host = "";
  }

  let icon = "🔗";
  let autoName = host || "Site de Compra";

  if (host.includes("mercadolivre") || host.includes("mercadolibre")) {
    icon = "🛒";
    autoName = "Mercado Livre";
  } else if (host.includes("shopee")) {
    icon = "🛍️";
    autoName = "Shopee";
  } else if (host.includes("amazon")) {
    icon = "📦";
    autoName = "Amazon";
  } else if (host.includes("magazineluiza") || host.includes("magalu")) {
    icon = "💙";
    autoName = "Magalu";
  } else if (host.includes("aliexpress")) {
    icon = "🌏";
    autoName = "AliExpress";
  } else if (host.includes("shein")) {
    icon = "👗";
    autoName = "Shein";
  } else if (host.includes("kabum")) {
    icon = "⚡";
    autoName = "KaBuM!";
  } else if (host.includes("americanas")) {
    icon = "❤️";
    autoName = "Americanas";
  } else if (host.includes("casasbahia")) {
    icon = "🏠";
    autoName = "Casas Bahia";
  } else if (host.includes("boticario")) {
    icon = "✨";
    autoName = "O Boticário";
  } else if (host.includes("natura")) {
    icon = "🌿";
    autoName = "Natura";
  }

  const label = String(customLabel || "").trim() || autoName;
  return { icon, label, host };
}

function extractLegacyLinksFromNotes(notes) {
  const text = String(notes || "");
  const urlRegex = /https?:\/\/[^\s<>"']+/gi;
  const matches = text.match(urlRegex) || [];
  const extractedLinks = [];
  const seen = new Set();

  matches.forEach(raw => {
    const cleanHref = normalizePurchaseUrl(raw.replace(/[.,;!?)]+$/, ""));
    if (cleanHref && !seen.has(cleanHref)) {
      seen.add(cleanHref);
      extractedLinks.push({ url: cleanHref, label: "" });
    }
  });

  const cleanNotes = text
    .replace(urlRegex, "")
    .replace(/^[\s\-–—:|,]+|[\s\-–—:|,]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  return { cleanNotes, extractedLinks };
}

function getResolvedIdeaLinks(idea) {
  const savedLinks = Array.isArray(idea.links) ? idea.links : [];
  const { cleanNotes, extractedLinks } = extractLegacyLinksFromNotes(idea.notes);

  const merged = [];
  const seen = new Set();

  [...savedLinks, ...extractedLinks].forEach(item => {
    const href = normalizePurchaseUrl(item && item.url);
    if (!href || seen.has(href)) return;
    seen.add(href);
    const info = getStoreDisplayInfo(href, item.label || "");
    merged.push({ url: href, label: item.label || "", ...info });
  });

  const labelCounts = {};
  merged.forEach(m => {
    labelCounts[m.label] = (labelCounts[m.label] || 0) + 1;
  });
  const labelSeen = {};
  merged.forEach(m => {
    if (labelCounts[m.label] > 1) {
      labelSeen[m.label] = (labelSeen[m.label] || 0) + 1;
      m.displayLabel = `${m.label} #${labelSeen[m.label]}`;
    } else {
      m.displayLabel = m.label;
    }
  });

  return { links: merged, cleanNotes };
}

function renderIdeaLinksDraftList() {
  const container = document.getElementById("ideaLinksDraftList");
  if (!container) return;

  if (ideaLinksDraft.length === 0) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = ideaLinksDraft
    .map((item, idx) => {
      const info = getStoreDisplayInfo(item.url, item.label);
      return `
        <div class="flex items-center justify-between gap-2 bg-black/50 border border-[#e5b94c]/30 rounded-lg px-2.5 py-1.5 text-xs">
          <div class="min-w-0 flex-1">
            <p class="font-semibold text-[#f5d77f] truncate">${info.icon} ${escapeHTML(info.label)}</p>
            <p class="text-[10px] text-amber-200/65 truncate">${escapeHTML(item.url)}</p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer" title="Testar link em nova aba"
              class="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-amber-100 text-[11px] font-semibold">
              ↗
            </a>
            <button type="button" onclick="removeIdeaLinkDraft(${idx})" title="Remover link"
              class="px-2 py-1 rounded bg-rose-950/80 hover:bg-rose-900 text-rose-300 text-[11px] font-bold">
              ✕
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

export function addIdeaLinkDraft() {
  const urlInput = document.getElementById("ideaLinkUrlInput");
  const labelInput = document.getElementById("ideaLinkLabelInput");
  const normalized = normalizePurchaseUrl(urlInput.value);

  if (!normalized) {
    showToast("Cole um link válido começando com http:// ou https://", "warning");
    urlInput.focus();
    return;
  }

  if (ideaLinksDraft.some(x => x.url === normalized)) {
    showToast("Este link já foi adicionado nesta ideia!", "warning");
    urlInput.value = "";
    return;
  }

  ideaLinksDraft.push({
    url: normalized,
    label: labelInput.value.trim()
  });

  urlInput.value = "";
  labelInput.value = "";
  renderIdeaLinksDraftList();
}

export function removeIdeaLinkDraft(idx) {
  ideaLinksDraft.splice(idx, 1);
  renderIdeaLinksDraftList();
}

async function persistEncryptedIdeas() {
  if (!store.adminPassword) return;
  const encrypted = await encryptSecret(JSON.stringify(store.ideasCache), store.adminPassword);
  await mutateState(docState => {
    docState.encryptedIdeas = encrypted;
  });
}

export async function addIdeaCategory(e) {
  e.preventDefault();
  if (!store.adminPassword) return;
  const nameInput = document.getElementById("newCategoryName");
  const isDisguiseCb = document.getElementById("newCategoryIsDisguise");
  const name = nameInput.value.trim();
  if (!name) return;

  const isDisguise = isDisguiseCb.checked;
  nameInput.value = "";
  isDisguiseCb.checked = false;

  try {
    await mutateState(docState => {
      if (!Array.isArray(docState.ideaCategories)) {
        docState.ideaCategories = structuredClone(DEFAULT_IDEA_CATEGORIES);
      }
      docState.ideaCategories.push({
        id: "cat_" + Date.now() + "_" + Math.floor(Math.random() * 999),
        name,
        isDisguise,
        core: false
      });
    });
    showToast(`Categoria "${name}" criada!`, "success", 2200);
  } catch {
    showToast("Erro ao criar categoria.", "error");
  }
}

export async function removeIdeaCategory(catId) {
  if (!store.adminPassword) return;
  const cat = (store.state.ideaCategories || []).find(c => c.id === catId);
  if (!cat || cat.core) return;

  const ok = await showAppConfirm({
    icon: "🏷️",
    kicker: "Categorias de Ideias",
    title: `Remover "${cat.name}"?`,
    message: `Deseja remover a categoria personalizada "${cat.name}"? As ideias existentes continuarão salvas no caderno.`,
    confirmText: "Remover categoria",
    cancelText: "Manter",
    tone: "danger"
  });
  if (!ok) return;

  try {
    await mutateState(docState => {
      docState.ideaCategories = (docState.ideaCategories || []).filter(c => c.id !== catId);
    });
  } catch {
    showToast("Erro ao remover categoria.", "error");
  }
}

export async function saveIdea(e) {
  e.preventDefault();
  if (!store.adminPassword) return;

  const pendingUrlEl = document.getElementById("ideaLinkUrlInput");
  const pendingLabelEl = document.getElementById("ideaLinkLabelInput");
  if (pendingUrlEl && pendingUrlEl.value.trim()) {
    const autoUrl = normalizePurchaseUrl(pendingUrlEl.value);
    if (!autoUrl) {
      showToast("O link digitado no campo de URL não é válido.", "warning");
      pendingUrlEl.focus();
      return;
    }
    if (!ideaLinksDraft.some(x => x.url === autoUrl)) {
      ideaLinksDraft.push({ url: autoUrl, label: pendingLabelEl ? pendingLabelEl.value.trim() : "" });
    }
    pendingUrlEl.value = "";
    if (pendingLabelEl) pendingLabelEl.value = "";
  }

  const title = document.getElementById("ideaTitleInput").value.trim();
  const categoryId = document.getElementById("ideaCategorySelect").value;
  const estPrice = roundMoney(parseFloat(document.getElementById("ideaPriceInput").value) || 0);
  const notes = document.getElementById("ideaNotesInput").value.trim();
  const links = ideaLinksDraft.map(x => ({ url: x.url, label: x.label || "" }));

  if (!title) return;

  const wasEditing = Boolean(editingIdeaId);
  if (editingIdeaId) {
    const idx = store.ideasCache.findIndex(x => x.id === editingIdeaId);
    if (idx >= 0) {
      store.ideasCache[idx] = { ...store.ideasCache[idx], title, categoryId, estPrice, notes, links };
    }
    cancelEditIdea();
  } else {
    store.ideasCache.unshift({
      id: "idea_" + Date.now() + "_" + Math.floor(Math.random() * 999),
      title,
      categoryId,
      estPrice,
      notes,
      links,
      purchased: false,
      createdAt: Date.now()
    });
    e.target.reset();
    ideaLinksDraft = [];
    renderIdeaLinksDraftList();
  }

  try {
    await persistEncryptedIdeas();
    switchIdeasSubSection("lista");
    showToast(wasEditing ? "Ideia atualizada!" : "Ideia salva no caderno!", "success", 2200);
  } catch {
    showToast("Erro ao salvar ideia criptografada.", "error");
  }
}

export function editIdea(id) {
  const idea = store.ideasCache.find(x => x.id === id);
  if (!idea) return;
  editingIdeaId = id;

  const { links, cleanNotes } = getResolvedIdeaLinks(idea);
  ideaLinksDraft = links.map(l => ({ url: l.url, label: l.label || "" }));

  document.getElementById("ideaTitleInput").value = idea.title || "";
  document.getElementById("ideaCategorySelect").value = idea.categoryId || "cat_unissex";
  document.getElementById("ideaPriceInput").value = idea.estPrice || "";
  document.getElementById("ideaNotesInput").value = cleanNotes;
  document.getElementById("ideaLinkLabelInput").value = "";
  document.getElementById("ideaLinkUrlInput").value = "";
  renderIdeaLinksDraftList();

  document.getElementById("ideaFormTitle").textContent = `✏️ Editando Ideia: ${idea.title}`;
  document.getElementById("ideaSubmitBtn").textContent = "💾 Atualizar Ideia";
  document.getElementById("btnCancelEditIdea").classList.remove("hidden");
  switchIdeasSubSection("nova");
  document.getElementById("ideaTitleInput").focus();
}

export function cancelEditIdea() {
  editingIdeaId = null;
  ideaLinksDraft = [];
  const form = document.getElementById("ideaForm");
  if (form) form.reset();
  renderIdeaLinksDraftList();
  const titleEl = document.getElementById("ideaFormTitle");
  const submitBtn = document.getElementById("ideaSubmitBtn");
  const cancelBtn = document.getElementById("btnCancelEditIdea");
  if (titleEl) titleEl.textContent = "💡 Anotar Ideia de Presente (Secreto)";
  if (submitBtn) submitBtn.textContent = "🔐 Salvar Ideia no Caderno";
  if (cancelBtn) cancelBtn.classList.add("hidden");
}

export async function deleteIdea(id) {
  const idea = store.ideasCache.find(x => x.id === id);
  const ok = await showAppConfirm({
    icon: "💡",
    kicker: "Caderno Secreto",
    title: "Excluir ideia do caderno?",
    message: idea
      ? `Deseja remover "${idea.title}" do seu caderno secreto de ideias?`
      : "Deseja excluir esta ideia do caderno?",
    confirmText: "Excluir ideia",
    cancelText: "Manter",
    tone: "danger"
  });
  if (!ok) return;

  if (editingIdeaId === id) cancelEditIdea();
  store.simulatedIdeaIds.delete(id);
  store.ideasCache = store.ideasCache.filter(x => x.id !== id);
  try {
    await persistEncryptedIdeas();
    showToast("Ideia removida.", "info", 2200);
  } catch {
    showToast("Erro ao excluir ideia.", "error");
  }
}

export async function convertIdeaToPurchase(id) {
  const idea = store.ideasCache.find(x => x.id === id);
  if (!idea) return;

  store.simulatedIdeaIds.delete(id);
  idea.purchased = true;
  try {
    await persistEncryptedIdeas();
  } catch {
    showToast("Erro ao atualizar status da ideia.", "error");
  }

  requestSwitchAdminTab("presentes");
  cancelEditLot();
  toggleBuyForm(true);

  const nextNum = String((store.state.lots || []).length + 1).padStart(2, "0");
  document.getElementById("lotCode").value = `Presente #${nextNum}`;
  document.getElementById("lotRealName").value = idea.title;
  if (idea.estPrice > 0) {
    document.getElementById("lotRealPrice").value = idea.estPrice;
    autoSelectTier(idea.estPrice);
  }

  document.getElementById("lotAudienceCat").value = mapIdeaCategoryToAudience(
    idea,
    store.state.ideaCategories
  );
  document.getElementById("lotRealPrice").focus();
}

export function renderAdminIdeas() {
  const cats = store.state.ideaCategories || DEFAULT_IDEA_CATEGORIES;
  const catMap = Object.fromEntries(cats.map(c => [c.id, c]));

  const subCountEl = document.getElementById("ideasSubCount");
  if (subCountEl) subCountEl.textContent = store.ideasCache.length;

  renderIdeaSimulator();

  const tagsEl = document.getElementById("ideaCategoriesTags");
  if (tagsEl) {
    tagsEl.innerHTML = cats
      .map(
        c => `
        <span class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border ${c.isDisguise ? "bg-purple-950/60 border-purple-400/40 text-purple-200" : "bg-black/40 border-white/15 text-amber-100"}">
          ${escapeHTML(c.name)}
          ${!c.core ? `<button type="button" onclick="removeIdeaCategory('${escapeHTML(c.id)}')" class="text-rose-400 hover:text-rose-200 font-bold">✕</button>` : ""}
        </span>
      `
      )
      .join("");
  }

  const catSel = document.getElementById("ideaCategorySelect");
  if (catSel) {
    const prevCatVal = catSel.value;
    catSel.innerHTML = cats
      .map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`)
      .join("");
    if (prevCatVal && catMap[prevCatVal]) {
      catSel.value = prevCatVal;
    }
  }

  const filterSel = document.getElementById("filterIdeasCat");
  const prevFilter = (filterSel && filterSel.value) || "all";
  if (filterSel) {
    filterSel.innerHTML =
      `<option value="all">Todas (${store.ideasCache.length})</option>` +
      cats.map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join("");
    filterSel.value = prevFilter;
  }

  const checklistEl = document.getElementById("pollIdeaChecklist");
  if (checklistEl) {
    if (store.ideasCache.length === 0) {
      checklistEl.innerHTML = `<p class="text-amber-200/50">Cadastre ideias na aba Nova Ideia primeiro para marcá-las aqui.</p>`;
    } else {
      checklistEl.innerHTML = store.ideasCache
        .map(idea => {
          const cat = catMap[idea.categoryId] || { name: "Geral", isDisguise: false };
          return `
            <label class="flex items-center justify-between gap-2 px-2 py-1.5 rounded hover:bg-white/5 cursor-pointer">
              <span class="flex items-center gap-2 min-w-0">
                <input type="checkbox" value="${escapeHTML(idea.id)}" class="poll-idea-cb accent-[#e5b94c] shrink-0">
                <span class="truncate text-white font-medium">${escapeHTML(idea.title)}</span>
              </span>
              <span class="shrink-0 text-[10px] px-2 py-0.5 rounded-full ${cat.isDisguise ? "bg-purple-500/20 text-purple-200" : "bg-white/10 text-amber-200"}">
                ${escapeHTML(cat.name)}
              </span>
            </label>
          `;
        })
        .join("");
    }
  }

  const filtered =
    prevFilter === "all"
      ? store.ideasCache
      : store.ideasCache.filter(i => i.categoryId === prevFilter);

  const listEl = document.getElementById("admIdeasList");
  if (!listEl) return;

  if (filtered.length === 0) {
    listEl.innerHTML = `<p class="text-xs text-amber-200/50 py-3">Nenhuma ideia anotada nesta categoria. Toque em <strong>➕ Nova Ideia</strong> acima para cadastrar.</p>`;
    return;
  }

  listEl.innerHTML = filtered
    .map(idea => {
      const cat = catMap[idea.categoryId] || { name: "Sem categoria", isDisguise: false };
      const { links, cleanNotes } = getResolvedIdeaLinks(idea);
      const isSimulated = store.simulatedIdeaIds.has(idea.id);

      const linksHTML =
        links.length > 0
          ? `
        <div class="flex flex-wrap gap-1.5 pt-1.5">
          ${links
            .map(
              lnk => `
            <a href="${escapeHTML(lnk.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHTML(lnk.url)}"
              class="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-lg bg-[#e5b94c]/15 hover:bg-[#e5b94c]/25 border border-[#e5b94c]/45 text-[#f5d77f] text-[11px] font-semibold transition">
              <span class="shrink-0">${lnk.icon}</span>
              <span class="truncate">${escapeHTML(lnk.displayLabel)}</span>
              <span class="shrink-0 text-[10px] opacity-80">↗</span>
            </a>
          `
            )
            .join("")}
        </div>
      `
          : "";

      return `
        <div class="bg-black/40 p-3 rounded-xl border ${isSimulated ? "border-[#e5b94c] ring-1 ring-[#e5b94c]/40" : idea.purchased ? "border-emerald-500/40 opacity-85" : "border-white/10"} space-y-2 text-xs transition">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-bold text-white text-sm break-words">${escapeHTML(idea.title)}</span>
                <span class="text-[10px] px-2 py-0.5 rounded-full ${cat.isDisguise ? "bg-purple-500/20 text-purple-200" : "bg-[#e5b94c]/20 text-[#f5d77f]"}">
                  ${escapeHTML(cat.name)}
                </span>
                ${idea.purchased ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">✅ Já Comprado</span>` : ""}
              </div>
              ${idea.estPrice > 0 ? `<p class="text-emerald-300/90 font-semibold mt-0.5">Estimativa: ${fmtBRL(idea.estPrice)}</p>` : `<p class="text-amber-200/50 text-[11px] mt-0.5">Sem preço estimado</p>`}
              ${cleanNotes ? `<p class="text-amber-100/75 italic mt-1 break-words">📝 ${escapeHTML(cleanNotes)}</p>` : ""}
              ${linksHTML}
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" onclick="editIdea('${escapeHTML(idea.id)}')" title="Editar ideia e links" class="px-2 py-1 rounded bg-white/10 text-amber-200 hover:bg-white/20">✏️</button>
              <button type="button" onclick="deleteIdea('${escapeHTML(idea.id)}')" title="Excluir ideia" class="px-2 py-1 rounded bg-rose-950/70 text-rose-300 hover:bg-rose-900">✕</button>
            </div>
          </div>
          ${
            !cat.isDisguise && !idea.purchased
              ? `
            <div class="flex items-center gap-2 flex-wrap pt-1 border-t border-white/10">
              <button type="button" onclick="toggleIdeaSimulation('${escapeHTML(idea.id)}')"
                class="text-[11px] px-2.5 py-1 rounded-lg font-semibold border transition ${isSimulated ? "gold-btn" : "bg-white/10 hover:bg-white/20 border-[#e5b94c]/40 text-[#f5d77f]"}">
                ${isSimulated ? "✅ Simulando no Caixa" : "🧮 Simular"}
              </button>
              <button type="button" onclick="convertIdeaToPurchase('${escapeHTML(idea.id)}')"
                class="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-600/25 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/40 font-semibold">
                🛍️ Virou Compra Real →
              </button>
            </div>
          `
              : ""
          }
        </div>
      `;
    })
    .join("");
}

// -------------------------------------------------------------------------
// ENQUETE CAMUFLADA (ADMIN)
// -------------------------------------------------------------------------
export function addPollExtraDraft() {
  const input = document.getElementById("pollExtraOptionInput");
  const isDisguise = document.getElementById("pollExtraIsDisguise").checked;
  const label = input.value.trim();
  if (!label) return;
  pollExtraDrafts.push({
    id: "opt_ext_" + Date.now() + "_" + Math.floor(Math.random() * 999),
    label,
    isDisguise,
    categoryName: isDisguise ? "🎭 Disfarce Rápido" : "⭐ Opção Direta"
  });
  input.value = "";
  renderPollExtraDrafts();
}

export function removePollExtraDraft(idx) {
  pollExtraDrafts.splice(idx, 1);
  renderPollExtraDrafts();
}

function renderPollExtraDrafts() {
  const el = document.getElementById("pollExtraDraftList");
  if (!el) return;
  el.innerHTML = pollExtraDrafts
    .map(
      (item, idx) => `
      <span class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-black/50 border border-[#e5b94c]/30 text-amber-100 max-w-full">
        <span class="truncate">${escapeHTML(item.label)}</span>
        <span class="text-[10px] text-amber-300/70 shrink-0">(${item.isDisguise ? "Disfarce" : "Real"})</span>
        <button type="button" onclick="removePollExtraDraft(${idx})" class="text-rose-400 font-bold shrink-0">✕</button>
      </span>
    `
    )
    .join("");
}

export async function launchPoll() {
  if (!store.adminPassword) return;
  if (store.state.activePoll) {
    const ok = await showAppConfirm({
      icon: "📊",
      kicker: "Enquete Ativa",
      title: "Substituir enquete atual?",
      message: "Já existe uma enquete ativa na tela dos convidados. Deseja encerrá-la e lançar esta nova enquete?",
      confirmText: "Substituir enquete",
      cancelText: "Manter atual",
      tone: "warning"
    });
    if (!ok) return;
  }

  const question =
    document.getElementById("pollQuestionInput").value.trim() || "🎯 Qual destes você escolheria?";
  const cats = store.state.ideaCategories || DEFAULT_IDEA_CATEGORIES;
  const catMap = Object.fromEntries(cats.map(c => [c.id, c]));

  const selectedIdeaIds = Array.from(document.querySelectorAll(".poll-idea-cb:checked")).map(
    cb => cb.value
  );
  const publicOptions = [];
  const metaMap = {};

  selectedIdeaIds.forEach((ideaId, idx) => {
    const idea = store.ideasCache.find(i => i.id === ideaId);
    if (!idea) return;
    const cat = catMap[idea.categoryId] || { name: "Geral", isDisguise: false };
    const optId = "opt_" + Date.now() + "_" + idx;
    publicOptions.push({ id: optId, label: idea.title });
    metaMap[optId] = {
      isDisguise: !!cat.isDisguise,
      categoryName: cat.name,
      ideaId: idea.id
    };
  });

  pollExtraDrafts.forEach(ext => {
    publicOptions.push({ id: ext.id, label: ext.label });
    metaMap[ext.id] = {
      isDisguise: ext.isDisguise,
      categoryName: ext.categoryName,
      ideaId: null
    };
  });

  if (publicOptions.length < 2) {
    showToast("Selecione ou adicione pelo menos 2 opções para lançar a enquete.", "warning");
    return;
  }

  for (let i = publicOptions.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [publicOptions[i], publicOptions[j]] = [publicOptions[j], publicOptions[i]];
  }

  try {
    const encryptedMeta = await encryptSecret(JSON.stringify(metaMap), store.adminPassword);
    store.pollMetaCache = metaMap;
    pollExtraDrafts = [];
    renderPollExtraDrafts();

    const newPoll = {
      id: "poll_" + Date.now(),
      question,
      createdAt: Date.now(),
      options: publicOptions,
      votes: {},
      encryptedMeta
    };

    await mutateState(docState => {
      docState.activePoll = newPoll;
    });
    showToast("Enquete lançada no site!", "success");
  } catch {
    showToast("Erro ao lançar enquete.", "error");
  }
}

export async function closeActivePoll() {
  if (!store.adminPassword) return;
  const ok = await showAppConfirm({
    icon: "📊",
    kicker: "Enquete Relâmpago",
    title: "Encerrar enquete atual?",
    message: "A enquete será encerrada e removida da tela dos participantes imediatamente.",
    confirmText: "Encerrar enquete",
    cancelText: "Manter ativa",
    tone: "danger"
  });
  if (!ok) return;

  store.pollMetaCache = {};
  try {
    await mutateState(docState => {
      docState.activePoll = null;
    });
    showToast("Enquete encerrada.", "info", 2200);
  } catch {
    showToast("Erro ao encerrar enquete.", "error");
  }
}

export function renderAdminPollSection() {
  const badge = document.getElementById("pollStatusBadge");
  const activeBox = document.getElementById("activePollAdminBox");
  const poll = store.state.activePoll;
  if (!badge || !activeBox) return;

  if (!poll) {
    badge.textContent = "Nenhuma ativa";
    badge.className = "text-[10px] px-2.5 py-1 rounded-full bg-white/10 text-amber-200 font-semibold shrink-0";
    activeBox.classList.add("hidden");
    return;
  }

  badge.textContent = "🟢 Ativa no site";
  badge.className =
    "text-[10px] px-2.5 py-1 rounded-full bg-emerald-500/25 text-emerald-300 font-bold shrink-0";
  activeBox.classList.remove("hidden");

  document.getElementById("admPollQuestion").textContent = poll.question;

  const votesObj = poll.votes || {};
  const voterKeys = Object.keys(votesObj);
  const participants = store.state.participants || [];
  document.getElementById("admPollParticipation").textContent =
    `${voterKeys.length} de ${participants.length} participante(s) já responderam`;

  const scored = (poll.options || [])
    .map(opt => {
      let total = 0;
      let wVotes = 0;
      let mVotes = 0;
      const voterNames = [];
      voterKeys.forEach(vKey => {
        const chosen = votesObj[vKey] || [];
        if (chosen.includes(opt.id)) {
          total++;
          const person = participants.find(
            p => p.id === vKey || p.name.toLowerCase() === vKey.toLowerCase()
          );
          const displayName = person ? person.name : vKey;
          voterNames.push(displayName);
          if (person && !person.isAuctioneer) {
            if (person.gender === "F") wVotes++;
            else if (person.gender === "M") mVotes++;
          }
        }
      });
      const meta = store.pollMetaCache[opt.id] || { isDisguise: false, categoryName: "" };
      const approvalPct = voterKeys.length > 0 ? Math.round((total / voterKeys.length) * 100) : 0;
      return { ...opt, total, wVotes, mVotes, voterNames, approvalPct, meta };
    })
    .sort((a, b) => b.total - a.total);

  document.getElementById("admPollResultsList").innerHTML = scored
    .map((item, rank) => {
      const isTopReal = rank === 0 && !item.meta.isDisguise && item.total > 0;
      return `
        <div class="bg-black/45 p-2.5 rounded-lg border ${item.meta.isDisguise ? "border-purple-500/30 opacity-75" : isTopReal ? "border-[#e5b94c]" : "border-white/10"} text-xs space-y-1">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5 flex-wrap min-w-0">
              <span class="font-bold text-white break-words">${escapeHTML(item.label)}</span>
              <span class="text-[10px] px-1.5 py-0.5 rounded ${item.meta.isDisguise ? "bg-purple-500/25 text-purple-200" : "bg-emerald-500/20 text-emerald-300"}">
                ${item.meta.isDisguise ? "🎭 Disfarce (Ignorar)" : `⭐ ${escapeHTML(item.meta.categoryName || "Candidato")}`}
              </span>
            </div>
            <span class="shrink-0 font-bold text-[#f5d77f]">${item.total} voto(s) (${item.approvalPct}%)</span>
          </div>
          <div class="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div style="width: ${item.approvalPct}%" class="h-full ${item.meta.isDisguise ? "bg-purple-400" : "bg-[#e5b94c]"}"></div>
          </div>
          <p class="text-[11px] text-amber-200/75 break-words">
            👩 ${item.wVotes} Mulher(es) • 👨 ${item.mVotes} Homem(ns)
            ${item.voterNames.length > 0 ? ` — <em>${item.voterNames.map(escapeHTML).join(", ")}</em>` : ""}
          </p>
        </div>
      `;
    })
    .join("");
}
