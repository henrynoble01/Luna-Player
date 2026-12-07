import type { PlaybackResumeState, PlayerMedia } from "./playerTypes";

export const RESUME_THRESHOLD_MS = 10_000;
export const COMPLETION_REMAINING_MIN_MS = 30_000;
export const COMPLETION_REMAINING_MAX_MS = 60_000;
export const COMPLETION_PERCENTAGE = 95;
export const SKIP_SECONDS = 10;

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(Math.max(value, min), max);
}

export function clampVolume(volume: number): number {
  return Math.round(clampNumber(volume, 0, MAX_VOLUME));
}

export const MAX_VOLUME = 200;
export const NORMAL_VOLUME = 100;
export const VOLUME_STEP = 5;

export function volumeLabel(volume: number): string {
  return `${volume}%${volume > NORMAL_VOLUME ? ", boosted" : ""}`;
}

export function clampSpeed(speed: number): number {
  return clampNumber(speed, 0.25, 4);
}

export function clampPosition(positionMs: number, durationMs: number): number {
  return clampNumber(positionMs, 0, Math.max(durationMs, 0));
}

export function formatDuration(
  durationMs: number | null | undefined,
  emptyValue = "--:--",
): string {
  if (
    durationMs === null || durationMs === undefined ||
    !Number.isFinite(durationMs)
  ) {
    return emptyValue;
  }

  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const paddedSeconds = String(seconds).padStart(2, "0");

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${paddedSeconds}`;
  }

  return `${minutes}:${paddedSeconds}`;
}

export function formatPercentage(
  positionMs: number,
  durationMs: number,
): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }

  return Math.round(clampNumber((positionMs / durationMs) * 100, 0, 100));
}

export function getParentFolderPath(canonicalPath: string): string {
  const path = canonicalPath.replace(/[\\/]+$/, "");
  const separatorIndex = Math.max(
    path.lastIndexOf("\\"),
    path.lastIndexOf("/"),
  );

  if (separatorIndex < 0) {
    return "";
  }

  // Preserve a Windows drive root such as C:\ rather than returning C:.
  if (separatorIndex === 2 && path[1] === ":") {
    return path.slice(0, 3);
  }

  if (separatorIndex === 0) {
    return path.slice(0, 1);
  }

  return path.slice(0, separatorIndex);
}

/**
 * Remove Windows' extended-length prefix from paths shown to users.
 *
 * The prefix is useful to the filesystem APIs, but it is noisy in the UI
 * (`\\\\?\\C:\\...`) and is not needed when the path is only being read.
 */
export function formatDisplayPath(path: string): string {
  return path
    .replace(/^\\\\\?\\UNC\\/i, "\\\\")
    .replace(/^\\\\\?\\/i, "");
}

export function getMediaParentPath(media: PlayerMedia): string {
  return getParentFolderPath(formatDisplayPath(media.canonicalPath));
}

export function isPlaybackComplete(
  positionMs: number,
  durationMs: number,
  completed = false,
): boolean {
  if (completed || durationMs <= 0 || positionMs <= 0) {
    return completed;
  }

  if (durationMs <= 120_000) {
    return positionMs / durationMs * 100 >= COMPLETION_PERCENTAGE;
  }

  const remainingMs = Math.max(0, durationMs - positionMs);
  const tailThresholdMs = Math.min(
    Math.max(durationMs * 0.05, COMPLETION_REMAINING_MIN_MS),
    COMPLETION_REMAINING_MAX_MS,
  );
  return remainingMs <= tailThresholdMs;
}

export function shouldOfferResume(
  state: PlaybackResumeState | null,
): boolean {
  if (!state) {
    return false;
  }

  return state.positionMs > RESUME_THRESHOLD_MS;
}

export function formatStatus(status: string): string {
  switch (status) {
    case "loading":
      return "Loading";
    case "playing":
      return "Playing";
    case "paused":
      return "Paused";
    case "buffering":
      return "Buffering";
    case "ended":
      return "Ended";
    case "error":
      return "Playback error";
    default:
      return "Ready";
  }
}
