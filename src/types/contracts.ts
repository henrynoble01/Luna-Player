/** Supported media families exposed by the library and playback layers. */
export type MediaType = "video" | "image";

export type ViewMode = "grid" | "list";

export type Density = "compact" | "comfortable" | "large";

export type SortField = "name" | "date" | "size" | "duration" | "type";

export type SortDirection = "asc" | "desc";

export type Theme = "system" | "light" | "dark";

export type VideoUpscalePreset = "off" | "balanced" | "auto";

export type EffectiveUpscaleProfile = "off" | "balanced" | "unavailable" | "unknown";

export type UpscaleStatusCode =
  | "off"
  | "checkingPerformance"
  | "active"
  | "notEnlarging"
  | "reducedForSmoothPlayback"
  | "ineligibleDecoder"
  | "unavailable"
  | "failed";

export interface PlaybackUpscaleState {
  requestedPreset: VideoUpscalePreset;
  effectiveProfile: EffectiveUpscaleProfile;
  status: UpscaleStatusCode;
  reason: string;
  error?: string | null;
  revision: number;
}

export interface MediaItem {
  id: string;
  canonicalPath: string;
  fileName: string;
  extension: string;
  mediaType: MediaType;
  sizeBytes: number;
  modifiedAt: string;
  /** Media duration in milliseconds. */
  durationMs: number | null;
  width: number | null;
  height: number | null;
  thumbnailKey: string | null;
  available: boolean;
  updatedAt: string;
}

/**
 * A revalidated reference selected from a Rust directory result. React must
 * treat the path and fingerprint as opaque and pass them back to Tauri.
 */
export interface MediaReference {
  id: string;
  canonicalPath: string;
  sizeBytes: number;
  modifiedAt: string;
}

export interface FolderItem {
  kind: "folder";
  name: string;
  canonicalPath: string;
  modifiedAt: string | null;
  /** Optional catalog count used by virtual folders in the global Library view. */
  mediaCount?: number;
}

export interface FolderReference {
  canonicalPath: string;
  identity: string;
}

export interface FolderInfo {
  canonicalPath: string;
  modifiedAt: string | null;
  files: number;
  folders: number;
  sizeBytes: number | null;
  recycleReference: FolderReference | null;
}

export interface MediaEntry {
  kind: "media";
  media: MediaItem;
}

export type DirectoryEntry = FolderItem | MediaEntry;

export interface DirectoryOptions {
  query: string;
  sortField: SortField;
  sortDirection: SortDirection;
  includeImages: boolean;
}

export interface BreadcrumbItem {
  name: string;
  path: string;
}

export interface DirectorySnapshot {
  canonicalPath: string;
  parentPath: string | null;
  breadcrumbs: BreadcrumbItem[];
  entries: DirectoryEntry[];
  totalEntries: number;
  scannedAt: string;
}

export interface PlaybackState {
  mediaId: string;
  /** Playback position in milliseconds. */
  positionMs: number;
  /** Media duration in milliseconds. */
  durationMs: number;
  completed: boolean;
  lastPlayedAt: string | null;
  playCount: number;
  lastAudioTrack: number | null;
  lastSubtitleTrack: number | null;
}

export interface SavePlaybackStateInput {
  media: MediaItem;
  /** Playback position in milliseconds. */
  positionMs: number;
  /** Media duration in milliseconds. */
  durationMs: number;
  completed: boolean;
  lifecycle: PlaybackLifecycle;
  lastAudioTrack: number | null;
  lastSubtitleTrack: number | null;
}

export type PlaybackLifecycle = "active" | "paused" | "ended" | "closed" | "failed";

export interface HistoryItem {
  media: MediaItem;
  playback: PlaybackState;
}

/** Continue Watching uses the same durable shape as a history row. */
export interface ContinueWatchingItem extends HistoryItem {}

export interface HomeSections {
  continueWatching: HistoryItem[];
  recentlyPlayed: HistoryItem[];
  lastOpenedFolder: string | null;
}

export interface ThumbnailPayload {
  cacheKey: string;
  mediaId: string | null;
  src: string;
  width: number;
  height: number;
}

export type PlaybackEventType =
  | "loaded"
  | "playing"
  | "paused"
  | "timeUpdated"
  | "buffering"
  | "ended"
  | "tracksChanged"
  | "error";

export type PlaybackStatus =
  | "idle"
  | "loading"
  | "loaded"
  | "playing"
  | "paused"
  | "buffering"
  | "ended"
  | "error";

export type PlaybackTrackKind = "audio" | "subtitle";

export interface PlaybackTrack {
  id: number;
  kind: PlaybackTrackKind;
  label: string;
  language: string | null;
  codec: string | null;
  selected: boolean;
  external: boolean;
}

export type CommandErrorCode =
  | "invalid_path"
  | "not_found"
  | "access_denied"
  | "unsupported_media"
  | "probe_failed"
  | "database"
  | "playback"
  | "internal"
  | "invalid_settings"
  | "thumbnail_unavailable"
  | "thumbnail_busy"
  | "thumbnail_timeout"
  | "browser_playback";

export interface CommandError {
  code: CommandErrorCode;
  message: string;
  path?: string;
}

export interface PlaybackAudioState {
  volume: number;
  lastNonZeroVolume: number;
  revision: number;
  saveError: string | null;
}

export interface PlaybackEvent {
  type: PlaybackEventType;
  mediaId: string | null;
  /** Identity of this video opening, used to guard subtitle operations. */
  subtitleSessionId?: string | null;
  /** Current playback position in milliseconds. */
  positionMs: number;
  /** Native clock sample time in Unix milliseconds, for display interpolation only. */
  sampledAtMs?: number;
  /** Current media duration in milliseconds. */
  durationMs: number;
  /** Software volume as a percentage from 0 to 200. */
  volume: number;
  speed: number;
  /** Omitted on progress updates. Empty arrays explicitly clear the tracks. */
  audioTracks?: PlaybackTrack[];
  subtitleTracks?: PlaybackTrack[];
  audioTrack: number | null;
  subtitleTrack: number | null;
  /** Opaque app-owned source used only by the bounded browser fallback. */
  mediaSource?: string | null;
  upscaleState?: PlaybackUpscaleState | null;
  error: CommandError | null;
}

export interface PlaybackSnapshot {
  mediaId: string | null;
  subtitleSessionId?: string | null;
  /** Current playback position in milliseconds. */
  positionMs: number;
  /** Current media duration in milliseconds. */
  durationMs: number;
  /** Software volume as a percentage from 0 to 200. */
  volume: number;
  audioState?: PlaybackAudioState;
  speed: number;
  audioTracks: PlaybackTrack[];
  subtitleTracks: PlaybackTrack[];
  audioTrack: number | null;
  subtitleTrack: number | null;
  /** Opaque app-owned source used only by the bounded browser fallback. */
  mediaSource?: string | null;
  upscaleState?: PlaybackUpscaleState | null;
  status: PlaybackStatus;
  error: CommandError | null;
}

/** CSS-pixel bounds for the native child rendering surface. */
export interface PlaybackSurfaceBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlaybackSkipFeedback {
  seconds: number;
  animate: boolean;
}

export type VideoSizingMode = "fit" | "fill" | "stretch";

export interface PlaybackOverlayBounds extends PlaybackSurfaceBounds {
  /** Uniform corner radius in CSS pixels; omitted for rectangular controls. */
  borderRadius?: number;
}

/** WebView controls to keep above the native video, in CSS viewport pixels. */
export interface PlaybackPresentation {
  fullscreen: boolean;
  controlsHidden: boolean;
  cursorHidden: boolean;
  overlays: PlaybackOverlayBounds[];
  /** Visible toolbar area where clicks on native video should be ignored. */
  bottomControlsBounds?: PlaybackSurfaceBounds;
  /** Fraction of the native viewport reserved below subtitles for controls. */
  subtitleBottomInset?: number;
  /** Disable movement transitions when the OS requests reduced motion. */
  animateSubtitlePosition?: boolean;
}

export interface ScanProgressEvent {
  path: string;
  scanned: number;
  total: number | null;
  completed: boolean;
  error: CommandError | null;
}

export interface LibraryScanProgressEvent {
  scannedEntries: number;
  mediaFound: number;
  rootsScanned: number;
  rootsTotal: number;
  currentRoot: string | null;
  completed: boolean;
  error: CommandError | null;
}

export interface DirectoryInvalidatedEvent {
  path: string;
}

export type MetadataUpdatedEvent = MediaItem;

export interface PlaybackErrorEvent {
  mediaId: string | null;
  error: CommandError;
}

export interface ExternalFileOpenedEvent {
  id: number;
  path: string;
  kind: "file" | "directory" | "unsupported" | "missing" | "accessDenied";
  receivedAt: string;
  error: CommandError | null;
}

/** Gains in dB: 100 Hz, 300 Hz, 1 kHz, 3 kHz, 10 kHz. */
export type EqualizerGains = [number, number, number, number, number];

export interface AppSettings {
  lastFolder: string | null;
  lastOpenedMedia: string | null;
  viewMode: ViewMode;
  libraryBrowseMode: "folders" | "all";
  includeRecycleBin: boolean;
  equalizerGains: EqualizerGains;
  density: Density;
  thumbnailSize: number;
  sortField: SortField;
  sortDirection: SortDirection;
  theme: Theme;
  upscalePreset: VideoUpscalePreset;
  audioNoiseReduction: boolean;
  audioDialogueClarity: boolean;
  skipAnimation: boolean;
}

export type NavigationRoute = "home" | "library" | "folders" | "history" | "settings";
