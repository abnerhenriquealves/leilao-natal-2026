// =========================================================================
// CONTEXTO COMPARTILHADO DOS MÓDULOS DO PAINEL DA LEILOEIRA
// =========================================================================
let onFullRenderCallback = null;
let onSwitchTabCallback = null;

export function registerAdminRenderCallback(cb) {
  onFullRenderCallback = cb;
}

export function triggerFullRender() {
  if (typeof onFullRenderCallback === "function") {
    onFullRenderCallback();
  }
}

export function registerAdminTabSwitcher(cb) {
  onSwitchTabCallback = cb;
}

export function requestSwitchAdminTab(tab) {
  if (typeof onSwitchTabCallback === "function") {
    onSwitchTabCallback(tab);
  }
}

export function normalizeClueText(clue) {
  return String(clue || "").replace(/🪶/g, "🍃");
}

export function setAlertVisuals(cardEl, bannerEl, level, prevLevel) {
  if (cardEl) {
    cardEl.dataset.level = level;
    if (level !== prevLevel && (level === "warning" || level === "danger")) {
      cardEl.classList.remove("highlight-card");
      void cardEl.offsetWidth;
      cardEl.classList.add("highlight-card");
    }
  }
  if (bannerEl) {
    bannerEl.dataset.level = level;
  }
}
