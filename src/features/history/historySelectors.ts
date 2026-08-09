import type { HistoryItem } from "../../types";

function timestampFor(item: HistoryItem): number {
  const value = item.playback.lastPlayedAt;
  if (!value) {
    return Number.NEGATIVE_INFINITY;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY;
}

/** The backend owns history persistence; this only makes a defensive display ordering copy. */
export function sortHistoryRecentFirst(items: HistoryItem[]): HistoryItem[] {
  return [...items].sort((left, right) => {
    const leftTimestamp = timestampFor(left);
    const rightTimestamp = timestampFor(right);
    if (leftTimestamp !== rightTimestamp) {
      if (rightTimestamp === Number.NEGATIVE_INFINITY) {
        return -1;
      }
      if (leftTimestamp === Number.NEGATIVE_INFINITY) {
        return 1;
      }
      return rightTimestamp - leftTimestamp;
    }

    const leftKey = `${left.media.fileName}\u0000${left.media.canonicalPath}`;
    const rightKey =
      `${right.media.fileName}\u0000${right.media.canonicalPath}`;
    return leftKey.localeCompare(rightKey);
  });
}
