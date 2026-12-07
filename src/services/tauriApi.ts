import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

import type {
  AppSettings,
  CommandError,
  CommandErrorCode,
  DirectoryOptions,
  DirectorySnapshot,
  FolderInfo,
  FolderReference,
  HomeSections,
  HistoryItem,
  MediaItem,
  MediaReference,
  PlaybackSnapshot,
  PlaybackSkipFeedback,
  PlaybackAudioState,
  PlaybackUpscaleState,
  VideoUpscalePreset,
  PlaybackSurfaceBounds,
  PlaybackPresentation,
  VideoSizingMode,
  PlaybackState,
  SavePlaybackStateInput,
  ThumbnailPayload,
  ExternalFileOpenedEvent,
} from "../types";

// Keep event subscriptions implemented in their dedicated module while
// exposing them from the single frontend Tauri boundary for composition code.
export {
  onExternalFileOpened,
  onDirectoryInvalidated,
  onMetadataUpdated,
  onPlaybackError,
  onPlaybackEvent,
  onScanProgress,
  onThumbnailReady,
} from "./events";

export function watchDirectory(path: string): Promise<void> {
  return invokeCommand<void>("watch_directory", { path });
}

const commandErrorCodes: readonly CommandErrorCode[] = [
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
];

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null;
}

function isCommandErrorCode(value: unknown): value is CommandErrorCode {
  return typeof value === "string" && commandErrorCodes.includes(value as CommandErrorCode);
}

function parseErrorValue(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }

  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

/** Convert any Tauri rejection into the stable error shape consumed by features. */
export function normalizeCommandError(error: unknown): CommandError {
  const parsed = parseErrorValue(error);
  const record = isRecord(parsed)
    ? parsed
    : parsed instanceof Error
      ? { message: parsed.message }
      : null;
  const nested = record && "error" in record ? parseErrorValue(record.error) : null;
  const nestedRecord = isRecord(nested) ? nested : null;
  const source = nestedRecord ?? record;

  const code = source && isCommandErrorCode(source.code) ? source.code : "internal";
  const message =
    source && typeof source.message === "string"
      ? source.message
      : typeof parsed === "string"
        ? parsed
        : "The Tauri command failed.";
  const path = source && typeof source.path === "string" ? source.path : undefined;

  return path === undefined ? { code, message } : { code, message, path };
}

async function invokeCommand<T>(command: string, args?: UnknownRecord): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error: unknown) {
    throw normalizeCommandError(error);
  }
}

/** The dialog returns a path only; selected files are not read in the frontend. */
export async function chooseFolder(): Promise<string | null> {
  try {
    const selected = await open({ directory: true, multiple: false });
    return typeof selected === "string" ? selected : null;
  } catch (error: unknown) {
    throw normalizeCommandError(error);
  }
}

/** The dialog returns a path only; the backend validates it before reading media. */
export async function chooseFile(): Promise<string | null> {
  try {
    const selected = await open({
      directory: false,
      multiple: false,
      filters: [{
        name: "Supported media",
        extensions: [
          "mp4",
          "mkv",
          "avi",
          "mov",
          "webm",
          "m4v",
          "wmv",
          "ts",
          "m2ts",
          "3gp",
          "jpg",
          "jpeg",
          "png",
          "gif",
          "webp",
          "bmp",
        ],
      }],
    });
    return typeof selected === "string" ? selected : null;
  } catch (error: unknown) {
    throw normalizeCommandError(error);
  }
}

export async function chooseSubtitleFile(): Promise<string | null> {
  try {
    const selected = await open({
      title: "Load subtitles", directory: false, multiple: false,
      filters: [{ name: "Subtitle files", extensions: ["srt", "ass", "ssa", "vtt", "SRT", "ASS", "SSA", "VTT"] }],
    });
    return typeof selected === "string" ? selected : null;
  } catch (error: unknown) { throw normalizeCommandError(error); }
}

/** `path` must be a user-selected or Rust-returned path; Rust validates it again. */
export function listDirectory(path: string, options: DirectoryOptions): Promise<DirectorySnapshot> {
  return invokeCommand<DirectorySnapshot>("list_directory", { path, options });
}

export function listLibraryVideos(): Promise<DirectorySnapshot> {
  return invokeCommand<DirectorySnapshot>("list_library_videos");
}

export function startLibraryScan(): Promise<void> {
  return invokeCommand<void>("start_library_scan");
}

/** `path` is opaque to React and is revalidated by Rust before probing. */
export function readMediaMetadata(path: string): Promise<MediaItem> {
  return invokeCommand<MediaItem>("read_media_metadata", { path });
}

/** Revalidate the selected file before moving it to the Windows Recycle Bin. */
export function recycleMedia(mediaReference: MediaReference): Promise<void> {
  return invokeCommand<void>("recycle_media", { mediaReference });
}

export function getFolderInfo(path: string, includeSize = true): Promise<FolderInfo> {
  return invokeCommand<FolderInfo>("get_folder_info", { path, includeSize });
}

export function recycleFolder(folderReference: FolderReference): Promise<string | null> {
  return invokeCommand<string | null>("recycle_folder", { folderReference });
}

/** Rust revalidates the path, size, and modified timestamp in `mediaReference`. */
export function getThumbnail(
  mediaReference: MediaReference,
  size: number,
  lazy = false,
): Promise<ThumbnailPayload | null> {
  return invokeCommand<ThumbnailPayload | null>("get_thumbnail", {
    mediaReference,
    size,
    ...(lazy ? { lazy: true } : {}),
  });
}

export function getResumeState(mediaId: string): Promise<PlaybackState | null> {
  return invokeCommand<PlaybackState | null>("get_resume_state", { mediaId });
}

export function savePlaybackState(input: SavePlaybackStateInput): Promise<void> {
  return invokeCommand<void>("save_playback_state", { input });
}

export function getHomeSections(): Promise<HomeSections> {
  return invokeCommand<HomeSections>("get_home_sections");
}

export function getHistory(): Promise<HistoryItem[]> {
  return invokeCommand<HistoryItem[]>("get_history");
}

export function removeHistory(mediaId: string): Promise<void> {
  return invokeCommand<void>("remove_history", { mediaId });
}

export function clearHistory(): Promise<void> {
  return invokeCommand<void>("clear_history");
}

export function getPreferences(): Promise<AppSettings> {
  return invokeCommand<AppSettings>("get_preferences");
}

export function savePreferences(settings: AppSettings): Promise<void> {
  return invokeCommand<void>("save_preferences", { settings });
}

/** Returns the OS-provided Videos folder for first-run library discovery. */
export function getDefaultMediaFolder(): Promise<string | null> {
  return invokeCommand<string | null>("get_default_media_folder");
}

/** `path` must be a validated filesystem path; Rust owns the shell/open operation. */
export function openContainingFolder(path: string): Promise<void> {
  return invokeCommand<void>("open_containing_folder", { path });
}

/** Drain the in-process external-open broker after React subscriptions exist. */
export function readyExternalFileOpen(): Promise<ExternalFileOpenedEvent[]> {
  return invokeCommand<ExternalFileOpenedEvent[]>("ready_external_file_open");
}

/** Acknowledgement removes a request from the broker's reload-safe queue. */
export function ackExternalFileOpen(id: number): Promise<void> {
  return invokeCommand<void>("ack_external_file_open", { id });
}

/** The reference comes from a Rust directory result and is opaque to React. */
export function playbackOpen(mediaReference: MediaReference, initialPositionMs = 0): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_open", { mediaReference, initialPositionMs });
}

export function playbackPrepare(): Promise<void> {
  return invokeCommand<void>("playback_prepare");
}

export function playbackPlay(): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_play");
}

export function playbackPause(): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_pause");
}

/** `positionMs` is an absolute playback position in milliseconds. */
export function playbackSeek(positionMs: number, skipFeedback?: PlaybackSkipFeedback): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_seek", { positionMs, ...(skipFeedback && { skipFeedback }) });
}

/** `volume` is expressed as a percentage from 0 to 100. */
export function playbackSetVolume(value: number): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_set_volume", { value });
}

export function playbackAdjustVolume(delta: number): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_adjust_volume", { delta });
}

export function playbackToggleMute(): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_toggle_mute");
}

export function playbackGetAudioState(): Promise<PlaybackAudioState> {
  return invokeCommand<PlaybackAudioState>("playback_get_audio_state");
}

export function playbackRetryAudioSave(): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_retry_audio_save");
}

export function playbackAudioFlushComplete(): Promise<void> {
  return invokeCommand<void>("playback_audio_flush_complete");
}

export function playbackSetSpeed(value: number): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_set_speed", { value });
}

export function playbackSetEqualizer(gains: number[]): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_set_equalizer", { gains });
}

export function playbackSetAudioCleanup(
  noiseReduction: boolean,
  dialogueClarity: boolean,
): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_set_audio_cleanup", {
    noiseReduction,
    dialogueClarity,
  });
}

export function playbackSelectAudioTrack(id: number | null): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_select_audio_track", { id });
}

export function playbackSelectSubtitleTrack(id: number | null, subtitleSessionId: string): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_select_subtitle_track", { id, subtitleSessionId });
}

export function playbackLoadSubtitle(path: string, subtitleSessionId: string): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_load_subtitle", { path, subtitleSessionId });
}

export function playbackSetSubtitleAutomatic(subtitleSessionId: string): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_set_subtitle_automatic", { subtitleSessionId });
}

export function playbackGetState(): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_get_state");
}

export function playbackClose(): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_close");
}

/** CSS-pixel bounds are converted to physical pixels by the Windows backend. */
export function playbackResize(bounds: PlaybackSurfaceBounds): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_resize", { ...bounds });
}

export function playbackSetFullscreen(enabled: boolean): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_set_fullscreen", { enabled });
}

export function playbackSetVideoSizing(mode: VideoSizingMode, animateFeedback?: boolean): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_set_video_sizing", {
    mode,
    ...(animateFeedback !== undefined && { animateFeedback }),
  });
}

export function playbackSetUpscalePreset(preset: VideoUpscalePreset): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_set_upscale_preset", { preset });
}

export function playbackGetUpscaleState(): Promise<PlaybackUpscaleState> {
  return invokeCommand<PlaybackUpscaleState>("playback_get_upscale_state");
}

export function playbackSetPresentation(presentation: PlaybackPresentation): Promise<void> {
  return invokeCommand<void>("playback_set_presentation", { presentation });
}
