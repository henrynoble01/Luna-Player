import type {
  CommandError,
  CommandErrorCode,
  MediaItem,
  MediaReference,
  PlaybackErrorEvent as SharedPlaybackErrorEvent,
  PlaybackEvent as SharedPlaybackEvent,
  PlaybackEventType as SharedPlaybackEventType,
  PlaybackSnapshot as SharedPlaybackSnapshot,
  PlaybackSkipFeedback,
  PlaybackSurfaceBounds,
  PlaybackPresentation,
  VideoSizingMode,
  PlaybackState,
  PlaybackTrack,
  PlaybackAudioState,
  PlaybackLifecycle,
  PlaybackUpscaleState,
  VideoUpscalePreset,
  SavePlaybackStateInput as SharedSavePlaybackStateInput,
} from "../../types";

/**
 * The player owns the UI-facing side of the playback seam, while the
 * canonical data shapes remain in src/types/contracts.ts. These aliases keep
 * the feature aligned with Agent 01's Tauri commands and event payloads.
 */

export type PlayerPlaybackStatus = SharedPlaybackSnapshot["status"];

export const PLAYBACK_COMMAND_NAMES = {
  open: "playback_open",
  play: "playback_play",
  pause: "playback_pause",
  seek: "playback_seek",
  setVolume: "playback_set_volume",
  setSpeed: "playback_set_speed",
  selectAudioTrack: "playback_select_audio_track",
  selectSubtitleTrack: "playback_select_subtitle_track",
  resize: "playback_resize",
  setFullscreen: "playback_set_fullscreen",
  getState: "playback_get_state",
  close: "playback_close",
} as const;

export const PLAYBACK_EVENT_NAMES = {
  state: "playback_event",
  error: "playback_error",
} as const;

export type PlayerMedia = MediaItem;
export type PlaybackMediaReference = MediaReference;
export type PlaybackCommandError = CommandError;

export type PlaybackEventType = SharedPlaybackEventType;

export type PlaybackEvent = Omit<
  SharedPlaybackEvent,
  "type" | "audioTracks" | "subtitleTracks" | "audioTrack" | "subtitleTrack"
> & {
  type: PlaybackEventType;
  audioTracks?: SharedPlaybackEvent["audioTracks"];
  subtitleTracks?: SharedPlaybackEvent["subtitleTracks"];
  audioTrack?: number | null;
  subtitleTrack?: number | null;
};

export type PlaybackErrorEvent = SharedPlaybackErrorEvent & {
  positionMs?: number;
  durationMs?: number;
};

export type PlaybackResumeState = PlaybackState;
export type SavePlaybackStateInput = SharedSavePlaybackStateInput;
export type { PlaybackLifecycle };
export type { PlaybackSurfaceBounds };
export type PlaybackSnapshot = SharedPlaybackSnapshot;

/** Last confirmed or explicitly requested position, on the WebView's monotonic clock. */
export interface PlaybackClockSample {
  positionMs: number;
  timestampMs: number;
}

/**
 * This is the only service surface consumed by the player UI. The Tauri
 * adapter maps these methods to Agent 01's playback commands.
 */
export interface PlaybackService {
  getResumeState(mediaId: string): Promise<PlaybackResumeState | null>;
  savePlaybackState(input: SavePlaybackStateInput): Promise<void>;
  playbackOpen(reference: PlaybackMediaReference, initialPositionMs?: number): Promise<PlaybackSnapshot>;
  playbackPrepare?(): Promise<void>;
  playbackPlay(): Promise<PlaybackSnapshot>;
  playbackPause(): Promise<PlaybackSnapshot>;
  playbackSeek(positionMs: number, skipFeedback?: PlaybackSkipFeedback): Promise<PlaybackSnapshot>;
  playbackSetVolume(value: number): Promise<PlaybackSnapshot>;
  /** Global audio support; optional for legacy/test playback adapters. */
  playbackGetAudioState?(): Promise<PlaybackAudioState>;
  playbackAdjustVolume?(delta: number): Promise<PlaybackSnapshot>;
  playbackToggleMute?(): Promise<PlaybackSnapshot>;
  playbackRetryAudioSave?(): Promise<PlaybackSnapshot>;
  subscribeToAudioState?(listener: (audio: PlaybackAudioState) => void): MaybePromise<Unsubscribe>;
  subscribeToAudioFlush?(listener: () => void): MaybePromise<Unsubscribe>;
  playbackAudioFlushComplete?(): Promise<void>;
  playbackSetSpeed(value: number): Promise<PlaybackSnapshot>;
  playbackSelectAudioTrack(id: number | null): Promise<PlaybackSnapshot>;
  playbackSelectSubtitleTrack(id: number | null, subtitleSessionId: string): Promise<PlaybackSnapshot>;
  playbackLoadSubtitle?(path: string, subtitleSessionId: string): Promise<PlaybackSnapshot>;
  playbackSetSubtitleAutomatic?(subtitleSessionId: string): Promise<PlaybackSnapshot>;
  playbackGetState(): Promise<PlaybackSnapshot>;
  playbackClose(): Promise<PlaybackSnapshot>;
  /** Optional for lightweight test adapters; native Tauri service implements it. */
  playbackResize?(bounds: PlaybackSurfaceBounds): Promise<PlaybackSnapshot>;
  playbackSetFullscreen?(enabled: boolean): Promise<PlaybackSnapshot>;
  playbackSetVideoSizing?(mode: VideoSizingMode, animateFeedback?: boolean): Promise<PlaybackSnapshot>;
  /** Five gains in dB, ordered 100 Hz, 300 Hz, 1 kHz, 3 kHz, 10 kHz. */
  playbackSetEqualizer?(gains: number[]): Promise<PlaybackSnapshot>;
  playbackSetAudioCleanup?(
    noiseReduction: boolean,
    dialogueClarity: boolean,
  ): Promise<PlaybackSnapshot>;
  playbackSetUpscalePreset?(preset: VideoUpscalePreset): Promise<PlaybackSnapshot>;
  playbackGetUpscaleState?(): Promise<PlaybackUpscaleState>;
  subscribeToUpscaleState?(
    listener: (state: PlaybackUpscaleState) => void,
  ): MaybePromise<Unsubscribe>;
  playbackSetPresentation?(presentation: PlaybackPresentation): Promise<void>;
  subscribeToPointerActivity?(listener: (activity: "move" | "press" | "doublePress") => void): MaybePromise<Unsubscribe>;
}

export type Unsubscribe = () => void;
export type MaybePromise<T> = T | Promise<T>;
export type PlaybackEventSubscriber = (
  listener: (event: PlaybackEvent) => void,
) => MaybePromise<Unsubscribe>;
export type PlaybackErrorSubscriber = (
  listener: (event: PlaybackErrorEvent) => void,
) => MaybePromise<Unsubscribe>;

export interface PlaybackControllerState {
  /** Media whose playback state this snapshot describes. */
  mediaId: string;
  status: PlayerPlaybackStatus;
  positionMs: number;
  durationMs: number;
  /** Incremented only for an explicit seek or a new resume position. */
  seekRevision: number;
  volume: number;
  muted: boolean;
  speed: number;
  isPlaying: boolean;
  error: PlaybackCommandError | null;
  /** Informational banner; playback has already resumed at this position. */
  resumeNotice: {
    positionMs: number;
    durationMs: number;
  } | null;
  lastAudioTrack: number | null;
  lastSubtitleTrack: number | null;
  subtitleSessionId: string | null;
  subtitleMode: "automatic" | "off" | "manual";
  subtitleBusy: boolean;
  subtitlePicking: boolean;
  subtitleError: string | null;
  audioTracks: PlaybackTrack[];
  subtitleTracks: PlaybackTrack[];
  mediaSource: string | null;
  upscaleState: PlaybackUpscaleState | null;
}

export function toPlaybackReference(
  media: PlayerMedia,
): PlaybackMediaReference {
  return {
    id: media.id,
    canonicalPath: media.canonicalPath,
    sizeBytes: media.sizeBytes,
    modifiedAt: media.modifiedAt,
  };
}

export function ensureCurrentMediaInQueue(
  queue: readonly PlayerMedia[],
  currentMedia: PlayerMedia,
): PlayerMedia[] {
  if (queue.some((item) => item.id === currentMedia.id)) {
    return [...queue];
  }

  return [currentMedia, ...queue];
}

export function getQueueIndex(
  queue: readonly PlayerMedia[],
  mediaId: string,
): number {
  return queue.findIndex((item) => item.id === mediaId);
}

export function isCommandErrorCode(value: unknown): value is CommandErrorCode {
  return [
    "invalid_path",
    "not_found",
    "access_denied",
    "unsupported_media",
    "probe_failed",
    "database",
    "playback",
    "internal",
    "invalid_settings",
    "thumbnail_unavailable",
    "browser_playback",
  ].includes(value as CommandErrorCode);
}
