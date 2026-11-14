import {
  onPlaybackError,
  onPlaybackEvent,
  onPlaybackPointerActivity,
  onPlaybackAudioChanged,
  onPlaybackAudioFlush,
  onPlaybackUpscaleChanged,
} from "../../services/events";
import {
  getResumeState,
  playbackClose,
  playbackGetState,
  playbackOpen,
  playbackPrepare,
  playbackPause,
  playbackPlay,
  playbackSeek,
  playbackSelectAudioTrack,
  playbackSelectSubtitleTrack,
  playbackLoadSubtitle,
  playbackSetSubtitleAutomatic,
  playbackSetSpeed,
  playbackSetEqualizer,
  playbackSetAudioCleanup,
  playbackSetUpscalePreset,
  playbackGetUpscaleState,
  playbackSetVolume,
  playbackGetAudioState,
  playbackAdjustVolume,
  playbackToggleMute,
  playbackRetryAudioSave,
  playbackAudioFlushComplete,
  playbackResize,
  playbackSetFullscreen,
  playbackSetVideoSizing,
  playbackSetPresentation,
  savePlaybackState,
} from "../../services/tauriApi";
import type {
  PlaybackErrorEvent,
  PlaybackErrorSubscriber,
  PlaybackEvent,
  PlaybackEventSubscriber,
  PlaybackService,
  Unsubscribe,
} from "./playerTypes";

/**
 * Feature-owned adapter for Agent 01's typed Tauri playback seam. Keeping this
 * boundary in the player lets route composition choose the native service
 * without making controls depend on invoke/listen details.
 */
export function createTauriPlaybackService(): PlaybackService {
  return {
    getResumeState,
    savePlaybackState,
    playbackOpen,
    playbackPrepare,
    playbackPlay,
    playbackPause,
    playbackSeek,
    playbackSetVolume,
    playbackGetAudioState,
    playbackAdjustVolume,
    playbackToggleMute,
    playbackRetryAudioSave,
    subscribeToAudioState: onPlaybackAudioChanged,
    subscribeToAudioFlush: onPlaybackAudioFlush,
    playbackAudioFlushComplete,
    playbackSetSpeed,
    playbackSetEqualizer,
    playbackSetAudioCleanup,
    playbackSetUpscalePreset,
    playbackGetUpscaleState,
    subscribeToUpscaleState: onPlaybackUpscaleChanged,
    playbackSelectAudioTrack,
    playbackSelectSubtitleTrack,
    playbackLoadSubtitle,
    playbackSetSubtitleAutomatic,
    playbackGetState,
    playbackClose,
    playbackResize,
    playbackSetFullscreen,
    playbackSetVideoSizing,
    playbackSetPresentation,
    subscribeToPointerActivity: onPlaybackPointerActivity,
  };
}

export const tauriPlaybackService = createTauriPlaybackService();

export function subscribeToTauriPlaybackEvent(
  listener: (event: PlaybackEvent) => void,
): Promise<Unsubscribe> {
  return onPlaybackEvent((event) => listener(event));
}

export function subscribeToTauriPlaybackError(
  listener: (event: PlaybackErrorEvent) => void,
): Promise<Unsubscribe> {
  return onPlaybackError((event) => listener(event));
}

export const tauriPlaybackEventSubscriber: PlaybackEventSubscriber =
  subscribeToTauriPlaybackEvent;
export const tauriPlaybackErrorSubscriber: PlaybackErrorSubscriber =
  subscribeToTauriPlaybackError;
