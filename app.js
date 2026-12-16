import { store, startSync } from "./firebase-store.js?v=20261207";
import {
  initSparkles,
  initHeroCarousel,
  initFilterBarControls,
  initCountdownTimer,
  updateCountdownDisplay,
  initPhraseTicker,
  updatePhraseDisplay,
  syncIdentityUI,
  setCurrentUser,
  changeCurrentUser,
  goToSlide,
  stepHeroSlide,
  handleSlideError,
  scrollFilters,
  saveCountdownSettings,
  toggleSearchBox,
  openQuickIdentityModal,
  closeQuickIdentityModal,
  confirmQuickIdentity,
  selectQuickIdentity,
  filterQuickIdentityGrid,
  dismissWelcomeIdentity,
  syncHeroDockState,
  syncFooterDockState,
  registerIdentityRenderCallback,
  initModalAccessibility
} from "./ui-helpers.js?v=20261207";
import {
  openTvMode,
  closeTvMode,
  toggleTvFullscreen,
  initTvModeListeners,
  syncTvAudioControls,
  setTvStageAct,
  setTvLeftOffset,
  setTvAudioOutputMode,
  toggleTvQrCode,
  tvToggleMute,
  tvToggleBgmMute,
  tvToggleSfxMute,
  tvToggleChimeMute,
  tvTogglePlayPause,
  tvNextTrack,
  tvChangeVolume,
  tvChangeBgmVolume,
  tvChangeSfxVolume,
  tvChangeChimeVolume,
  tvTestPhraseChime,
  tvApplyAudioScene,
  tvSaveAudioScene,
  stepTvRound,
  tvTriggerEffect,
  tvSpotlightPhrase
} from "./tv-mode.js?v=20261207";
import * as PublicView from "./public-view.js?v=20261207";
import {
  registerAdminRenderCallback,
  renderAdminView,
  renderAdminIdeas,
  switchMainView as baseSwitchMainView,
  switchAdminTab,
  toggleMobileRemoteMode,
  switchTelaoMobileSubTab,
  toggleTelaoCalibration,
  switchIdeasSubSection,
  toggleBuyForm,
  openAdminModal,
  closeAdminModal,
  handleAdminAuth,
  lockAdmin,
  updateFee,
  addDonation,
  removeDonation,
  toggleRevealAuction,
  exportAccountabilityPDF,
  addParticipant,
  togglePaid,
  toggleAuctioneer,
  cycleParticipantGender,
  removeParticipant,
  confirmParticipantRemoval,
  closeParticipantRemovalModal,
  approveFamilyPhrase,
  rejectFamilyPhrase,
  addAdminApprovedPhrase,
  toggleAutoApprovePhrases,
  savePhrasePromptTheme,
  setPhrasePromptTheme,
  clearPhrasePromptTheme,
  setAdminPhraseAuthorFilter,
  setAdminPhraseSearch,
  setTvPhraseRotationLimit,
  toggleProfanityFilter,
  addCustomBlockedWord,
  removeCustomBlockedWord,
  clearAllCustomBlockedWords,
  toggleDefaultBlockedWord,
  restoreAllDefaultBlockedWords,
  openProfanityManagerModal,
  closeProfanityManagerModal,
  switchProfanityModalTab,
  setProfanityModalSearch,
  updateProfanityTestResult,
  deleteAllPhrasesByFilteredAuthor,
  toggleIdeaSimulation,
  clearIdeaSimulation,
  addIdeaLinkDraft,
  removeIdeaLinkDraft,
  addIdeaCategory,
  removeIdeaCategory,
  saveIdea,
  editIdea,
  cancelEditIdea,
  deleteIdea,
  convertIdeaToPurchase,
  addPollExtraDraft,
  removePollExtraDraft,
  launchPoll,
  closeActivePoll,
  autoSelectTier,
  editLot,
  cancelEditLot,
  quickSetLotAudience,
  saveLot,
  cancelLot,
  restoreLot,
  removeLot
} from "./admin-view.js?v=20261207";
import * as Sounds from "./sounds.js?v=20261207";

function runPublicRender() {
  if (typeof PublicView.renderPublicAll === "function") {
    PublicView.renderPublicAll();
  } else if (typeof PublicView.renderPublicView === "function") {
    PublicView.renderPublicView();
  }
}

const TV_ONLY_STATE_KEYS = new Set([
  "tvCommand",
  "tvSettings",
  "tvStageAct",
  "tvLeftOffsetPct",
  "tvSpotlightPhrase"
]);

let lastRenderedSignature = null;

function computeUiStateSignature() {
  const snapshot = {};
  const stateObj = store.state || {};
  for (const key of Object.keys(stateObj)) {
    if (!TV_ONLY_STATE_KEYS.has(key)) {
      snapshot[key] = stateObj[key];
    }
  }
  return JSON.stringify({
    s: snapshot,
    admin: Boolean(store.adminPassword),
    user: store.currentUserId || null
  });
}

function renderAll() {
  lastRenderedSignature = computeUiStateSignature();
  const participants = store.state.participants || [];
  syncIdentityUI(participants);
  updateCountdownDisplay();
  updatePhraseDisplay(false);
  runPublicRender();
  if (store.adminPassword) {
    renderAdminView();
  }
  syncTvAudioControls();
  if (typeof PublicView.checkAutoOpenPoll === "function") {
    PublicView.checkAutoOpenPoll();
  } else if (typeof PublicView.checkAutoOpenPollModal === "function") {
    PublicView.checkAutoOpenPollModal();
  }
}

function handleSyncedStateUpdate() {
  const nextSignature = computeUiStateSignature();
  if (nextSignature === lastRenderedSignature) {
    syncTvAudioControls();
    return;
  }
  renderAll();
}

function switchMainView(view) {
  baseSwitchMainView(view);
  runPublicRender();
  syncHeroDockState();
  syncFooterDockState();
}

registerAdminRenderCallback(renderAll);
registerIdentityRenderCallback(renderAll);

// Expõe handlers globais usados nos atributos onclick/onchange/onsubmit do HTML
Object.assign(window, PublicView, {
  goToSlide,
  stepHeroSlide,
  handleSlideError,
  scrollFilters,
  saveCountdownSettings,
  toggleSearchBox,
  openQuickIdentityModal,
  closeQuickIdentityModal,
  confirmQuickIdentity,
  selectQuickIdentity,
  filterQuickIdentityGrid,
  dismissWelcomeIdentity,
  setCurrentUser: (id) => setCurrentUser(id, renderAll),
  changeCurrentUser,
  openTvMode,
  closeTvMode,
  toggleTvFullscreen,
  handleTvSlideError: () => {},
  setTvStageAct,
  setTvLeftOffset,
  setTvAudioOutputMode,
  toggleTvQrCode,
  tvToggleMute,
  tvToggleBgmMute,
  tvToggleSfxMute,
  tvToggleChimeMute,
  tvTogglePlayPause,
  tvNextTrack,
  tvChangeVolume,
  tvChangeBgmVolume,
  tvChangeSfxVolume,
  tvChangeChimeVolume,
  tvTestPhraseChime,
  tvApplyAudioScene,
  tvSaveAudioScene,
  stepTvRound,
  tvTriggerEffect,
  tvSpotlightPhrase,
  switchMainView,
  switchAdminTab,
  toggleMobileRemoteMode,
  switchTelaoMobileSubTab,
  toggleTelaoCalibration,
  switchIdeasSubSection,
  toggleBuyForm,
  openAdminModal,
  closeAdminModal,
  handleAdminAuth,
  lockAdmin,
  updateFee,
  addDonation,
  removeDonation,
  toggleRevealAuction,
  exportAccountabilityPDF,
  addParticipant,
  togglePaid,
  toggleAuctioneer,
  cycleParticipantGender,
  removeParticipant,
  confirmParticipantRemoval,
  closeParticipantRemovalModal,
  approveFamilyPhrase,
  rejectFamilyPhrase,
  addAdminApprovedPhrase,
  toggleAutoApprovePhrases,
  savePhrasePromptTheme,
  setPhrasePromptTheme,
  clearPhrasePromptTheme,
  setAdminPhraseAuthorFilter,
  setAdminPhraseSearch,
  setTvPhraseRotationLimit,
  toggleProfanityFilter,
  addCustomBlockedWord,
  removeCustomBlockedWord,
  clearAllCustomBlockedWords,
  toggleDefaultBlockedWord,
  restoreAllDefaultBlockedWords,
  openProfanityManagerModal,
  closeProfanityManagerModal,
  switchProfanityModalTab,
  setProfanityModalSearch,
  updateProfanityTestResult,
  deleteAllPhrasesByFilteredAuthor,
  toggleIdeaSimulation,
  clearIdeaSimulation,
  addIdeaLinkDraft,
  removeIdeaLinkDraft,
  addIdeaCategory,
  removeIdeaCategory,
  saveIdea,
  editIdea,
  cancelEditIdea,
  deleteIdea,
  convertIdeaToPurchase,
  addPollExtraDraft,
  removePollExtraDraft,
  launchPoll,
  closeActivePoll,
  autoSelectTier,
  editLot,
  cancelEditLot,
  quickSetLotAudience,
  saveLot,
  cancelLot,
  restoreLot,
  removeLot,
  renderAdminIdeas,
  playJingle: (force = true) => {
    if (typeof Sounds.playJingle === "function") {
      Sounds.playJingle(force);
    }
  },
  toggleAudioMute: () => {
    if (typeof Sounds.toggleBgmMute === "function") {
      Sounds.toggleBgmMute();
    } else if (typeof Sounds.toggleMute === "function") {
      Sounds.toggleMute();
    } else if (typeof Sounds.toggleAudioMute === "function") {
      Sounds.toggleAudioMute();
    }
  }
});

// Inicialização da aplicação
initSparkles();
initHeroCarousel();
initFilterBarControls();
initCountdownTimer();
initPhraseTicker();
initTvModeListeners();
initModalAccessibility();
if (typeof Sounds.syncMuteButtonUI === "function") {
  Sounds.syncMuteButtonUI();
}
if (typeof Sounds.playJingle === "function") {
  Sounds.playJingle(false);
}
startSync(handleSyncedStateUpdate);