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
  handleSlideError,
  scrollFilters,
  saveCountdownSettings,
  toggleSearchBox,
  openQuickIdentityModal,
  closeQuickIdentityModal,
  confirmQuickIdentity,
  syncHeroDockState,
  syncFooterDockState,
  registerIdentityRenderCallback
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
  tvTogglePlayPause,
  tvNextTrack,
  tvChangeVolume,
  tvChangeBgmVolume,
  tvChangeSfxVolume,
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

function renderAll() {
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
  handleSlideError,
  scrollFilters,
  saveCountdownSettings,
  toggleSearchBox,
  openQuickIdentityModal,
  closeQuickIdentityModal,
  confirmQuickIdentity,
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
  tvTogglePlayPause,
  tvNextTrack,
  tvChangeVolume,
  tvChangeBgmVolume,
  tvChangeSfxVolume,
  tvApplyAudioScene,
  tvSaveAudioScene,
  stepTvRound,
  tvTriggerEffect,
  tvSpotlightPhrase,
  switchMainView,
  switchAdminTab,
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
if (typeof Sounds.syncMuteButtonUI === "function") {
  Sounds.syncMuteButtonUI();
}
if (typeof Sounds.playJingle === "function") {
  Sounds.playJingle(false);
}
startSync(renderAll);