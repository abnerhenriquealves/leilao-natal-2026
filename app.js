import { store, startSync } from "./firebase-store.js?v=20261206";
import {
  initSparkles,
  initHeroCarousel,
  initFilterBarControls,
  initCountdownTimer,
  updateCountdownDisplay,
  syncIdentityUI,
  setCurrentUser,
  changeCurrentUser,
  goToSlide,
  handleSlideError,
  scrollFilters,
  saveCountdownSettings
} from "./ui-helpers.js?v=20261206";
import {
  openTvMode,
  closeTvMode,
  toggleTvFullscreen,
  initTvModeListeners,
  handleTvSlideError,
  tvTogglePlayPause,
  tvNextTrack,
  tvChangeVolume,
  stepTvRound,
  tvTriggerEffect
} from "./tv-mode.js?v=20261206";
import {
  renderPublicView,
  renderLots,
  switchTab,
  setFilterMode,
  setSearchQuery,
  toggleComments,
  togglePodiumCollapse,
  focusLotCard,
  jumpToLatestGuess,
  toggleInterest,
  voteRadar,
  addGuess,
  toggleGuessReaction,
  openPollModal,
  closePollModal,
  submitPollVote,
  checkAutoOpenPollModal
} from "./public-view.js?v=20261206";
import {
  registerAdminRenderCallback,
  renderAdminView,
  renderAdminIdeas,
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
  removeLot
} from "./admin-view.js?v=20261206";
import * as Sounds from "./sounds.js?v=20261206";

function renderAll() {
  const participants = store.state.participants || [];
  syncIdentityUI(participants);
  updateCountdownDisplay();
  renderPublicView();
  if (store.adminPassword) {
    renderAdminView();
  }
  checkAutoOpenPollModal();
}

registerAdminRenderCallback(renderAll);

// Expõe handlers globais usados nos atributos onclick/onsubmit do HTML
Object.assign(window, {
  goToSlide,
  handleSlideError,
  scrollFilters,
  saveCountdownSettings,
  setCurrentUser: (id) => setCurrentUser(id, renderAll),
  changeCurrentUser,
  openTvMode,
  closeTvMode,
  toggleTvFullscreen,
  handleTvSlideError,
  tvTogglePlayPause,
  tvNextTrack,
  tvChangeVolume,
  stepTvRound,
  tvTriggerEffect,
  switchTab,
  setFilterMode,
  setSearchQuery,
  toggleComments,
  togglePodiumCollapse,
  focusLotCard,
  jumpToLatestGuess,
  toggleInterest,
  voteRadar,
  addGuess,
  toggleGuessReaction,
  openPollModal,
  closePollModal,
  submitPollVote,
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
  removeLot,
  renderAdminIdeas,
  renderLots,
  toggleAudioMute: () => {
    if (typeof Sounds.toggleMute === "function") {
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
initTvModeListeners();
startSync(renderAll);