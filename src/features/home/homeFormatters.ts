import type { HistoryItem } from "../../types";

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Keep progress rendering safe for missing, corrupt, and zero-duration media. */
export function getProgressPercent(item: HistoryItem): number {
  if (item.playback.completed) {
    return 100;
  }

  const candidateDurationMs = item.playback.durationMs > 0
    ? item.playback.durationMs
    : item.media.durationMs ?? 0;
  const durationMs = Number.isFinite(candidateDurationMs)
    ? candidateDurationMs
    : 0;

  if (durationMs <= 0) {
    return 0;
  }

  const positionMs = Number.isFinite(item.playback.positionMs)
    ? Math.max(0, Math.min(item.playback.positionMs, durationMs))
    : 0;
  return Math.round((positionMs / durationMs) * 100);
}

export function formatDuration(durationMs: number | null | undefined): string {
  if (
    durationMs === null || durationMs === undefined ||
    !Number.isFinite(durationMs) || durationMs <= 0
  ) {
    return "Unknown duration";
  }

  const totalSeconds = Math.floor(durationMs / SECOND_MS);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${
      String(seconds).padStart(2, "0")
    }`;
  }

  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function playbackActionLabel(item: HistoryItem): string {
  const { completed, positionMs } = item.playback;
  return !completed && Number.isFinite(positionMs) && positionMs > 0
    ? "Resume at " + formatDuration(positionMs)
    : "Play";
}

/** Return a locale-independent label so a missing or malformed timestamp never becomes "Invalid Date". */
export function formatLastPlayedAt(
  value: string | null | undefined,
  now = Date.now(),
): string {
  if (!value) {
    return "Unknown time";
  }

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    return "Unknown time";
  }

  const elapsed = Math.max(0, now - timestamp);
  if (elapsed < MINUTE_MS) {
    return "Just now";
  }
  if (elapsed < HOUR_MS) {
    return `${Math.floor(elapsed / MINUTE_MS)} min ago`;
  }
  if (elapsed < DAY_MS) {
    return `${Math.floor(elapsed / HOUR_MS)} hr ago`;
  }
  if (elapsed < 2 * DAY_MS) {
    return "Yesterday";
  }
  if (elapsed < 7 * DAY_MS) {
    return `${Math.floor(elapsed / DAY_MS)} days ago`;
  }

  return `Played ${new Date(timestamp).toISOString().slice(0, 10)}`;
}

export function formatFileSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    return "Unknown size";
  }

  if (sizeBytes < 1_024) {
    return `${sizeBytes} B`;
  }
  if (sizeBytes < 1_024 * 1_024) {
    return `${Math.round(sizeBytes / 1_024)} KB`;
  }
  if (sizeBytes < 1_024 * 1_024 * 1_024) {
    return `${(sizeBytes / (1_024 * 1_024)).toFixed(1)} MB`;
  }

  return `${(sizeBytes / (1_024 * 1_024 * 1_024)).toFixed(1)} GB`;
}
