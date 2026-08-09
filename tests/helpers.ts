import type { MediaItem } from "./fixtures";

export function foldersBeforeMedia(items: MediaItem[]): MediaItem[] {
  return [...items].sort((left, right) => {
    if (left.kind === "folder" && right.kind !== "folder") return -1;
    if (left.kind !== "folder" && right.kind === "folder") return 1;
    return left.name.localeCompare(right.name);
  });
}

export function resumePromptRequired(positionMs: number, durationMs: number): boolean {
  return positionMs > 10_000 && !completionReached(positionMs, durationMs);
}

export function completionReached(positionMs: number, durationMs: number): boolean {
  if (durationMs <= 0 || positionMs <= 0) {
    return false;
  }

  if (durationMs <= 120_000) {
    return positionMs / durationMs >= 0.95;
  }

  const remainingMs = Math.max(0, durationMs - positionMs);
  const tailThresholdMs = Math.min(Math.max(durationMs * 0.05, 30_000), 60_000);
  return remainingMs <= tailThresholdMs;
}

export function isSupportedVideoExtension(extension: string): boolean {
  return ["mp4", "mkv", "avi", "mov", "webm", "m4v", "wmv", "ts", "m2ts", "3gp"].includes(
    extension.replace(/^\./, "").toLowerCase(),
  );
}
