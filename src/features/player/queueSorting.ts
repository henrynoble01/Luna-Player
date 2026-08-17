import type { PlayerMedia } from "./playerTypes";

export type QueueSortField = "playlist" | "name" | "duration" | "modified";
export type QueueSortDirection = "asc" | "desc";

const nameCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function parsedTimestamp(value: string): number | null {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function compareNullableNumbers(
  left: number | null,
  right: number | null,
  direction: QueueSortDirection,
): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return (left - right) * (direction === "asc" ? 1 : -1);
}

/** Sorts a copy so the caller's queue order remains unchanged. */
export function sortPlayerQueue(
  queue: readonly PlayerMedia[],
  field: QueueSortField,
  direction: QueueSortDirection,
): PlayerMedia[] {
  const indexedQueue = queue.map((item, index) => ({ item, index }));

  if (field === "playlist") {
    return indexedQueue.map(({ item }) => item);
  }

  indexedQueue.sort((left, right) => {
    let comparison = 0;

    if (field === "name") {
      comparison = nameCollator.compare(left.item.fileName, right.item.fileName) *
        (direction === "asc" ? 1 : -1);
    } else if (field === "duration") {
      comparison = compareNullableNumbers(
        left.item.durationMs,
        right.item.durationMs,
        direction,
      );
    } else {
      comparison = compareNullableNumbers(
        parsedTimestamp(left.item.modifiedAt),
        parsedTimestamp(right.item.modifiedAt),
        direction,
      );
    }

    return comparison === 0
      ? left.index - right.index
      : comparison;
  });

  return indexedQueue.map(({ item }) => item);
}
