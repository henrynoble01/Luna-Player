import type {
  DirectoryEntry,
  DirectorySnapshot,
  MediaItem,
  SortDirection,
  SortField,
} from "../../types";
import type { LibraryRouteContext } from "./libraryTypes";
import { directFolderForMedia } from "./mediaGrouping";

const nameCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function updateSnapshotMedia(
  snapshot: DirectorySnapshot | null,
  media: MediaItem,
): DirectorySnapshot | null {
  if (!snapshot) return snapshot;
  let changed = false;
  const entries = snapshot.entries.map((entry) => {
    if (entry.kind !== "media" || entry.media.id !== media.id) return entry;
    changed = true;
    return { kind: "media" as const, media };
  });
  return changed ? { ...snapshot, entries } : snapshot;
}

type SortValue = string | number | null;

function finiteNumberOrNull(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

function isUnknownSortValue(value: SortValue | undefined): boolean {
  return value === null || value === undefined || value === "" ||
    (typeof value === "number" && !Number.isFinite(value));
}

function normalizedQuery(value: string): string {
  return value.trim().normalize("NFKC").toLocaleLowerCase();
}

function entryName(entry: DirectoryEntry): string {
  return entry.kind === "folder" ? entry.name : entry.media.fileName;
}

function entryPath(entry: DirectoryEntry): string {
  return entry.kind === "folder"
    ? entry.canonicalPath
    : entry.media.canonicalPath;
}

const recycleBinDirectory = /(?:^|[\\/])\$recycle\.bin(?:[\\/]|$)/i;

export function isLibraryPathVisible(path: string, includeRecycleBin: boolean): boolean {
  return includeRecycleBin || !recycleBinDirectory.test(path);
}

// A scan or cached catalog read can finish after the preference was switched off.
export function visibleLibrarySnapshot(
  snapshot: DirectorySnapshot | null, includeRecycleBin: boolean,
): DirectorySnapshot | null {
  if (!snapshot || includeRecycleBin) return snapshot;
  const entries = snapshot.entries.filter((entry) => isLibraryPathVisible(entryPath(entry), includeRecycleBin));
  if (entries.length === snapshot.entries.length) return snapshot;
  return { ...snapshot, entries, totalEntries: entries.length };
}

function sortValue(entry: DirectoryEntry, field: SortField): SortValue {
  switch (field) {
    case "name":
      return entryName(entry);
    case "date":
      return entry.kind === "folder"
        ? entry.modifiedAt
        : entry.media.modifiedAt;
    case "size":
      return entry.kind === "folder"
        ? null
        : finiteNumberOrNull(entry.media.sizeBytes);
    case "duration":
      return entry.kind === "folder"
        ? null
        : finiteNumberOrNull(entry.media.durationMs);
    case "type":
      return entry.kind === "folder"
        ? "folder"
        : `${entry.media.mediaType}:${entry.media.extension}`;
    default:
      return entryName(entry);
  }
}

function compareSortValues(left: SortValue, right: SortValue): number {
  const leftUnknown = isUnknownSortValue(left);
  const rightUnknown = isUnknownSortValue(right);

  // Unknown values are always last. This keeps a descending duration/size
  // sort useful without making folders jump to the top unexpectedly.
  if (leftUnknown && rightUnknown) return 0;
  if (leftUnknown) return 1;
  if (rightUnknown) return -1;

  if (typeof left === "string" && typeof right === "string") {
    return nameCollator.compare(left, right);
  }

  if (typeof left !== "number" || typeof right !== "number") {
    return nameCollator.compare(String(left), String(right));
  }

  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function compareEntries(
  left: DirectoryEntry,
  right: DirectoryEntry,
  field: SortField,
  direction: SortDirection,
): number {
  const leftValue = sortValue(left, field);
  const rightValue = sortValue(right, field);
  const valueComparison = compareSortValues(leftValue, rightValue);
  if (valueComparison !== 0) {
    const leftUnknown = isUnknownSortValue(leftValue);
    const rightUnknown = isUnknownSortValue(rightValue);
    if (leftUnknown || rightUnknown) return valueComparison;
    return direction === "asc" ? valueComparison : -valueComparison;
  }

  const nameComparison = nameCollator.compare(
    entryName(left),
    entryName(right),
  );
  if (nameComparison !== 0) return nameComparison;

  return nameCollator.compare(entryPath(left), entryPath(right));
}

/** Matches entry names, optionally including the folder displayed in Library. */
export function entryMatchesQuery(
  entry: DirectoryEntry,
  query: string,
  includeMediaFolderNames = false,
): boolean {
  const needle = normalizedQuery(query);
  if (!needle) return true;

  const haystack = entry.kind === "folder"
    ? entry.name
    : `${entry.media.fileName} ${entry.media.extension}`;

  if (normalizedQuery(haystack).includes(needle)) return true;

  return includeMediaFolderNames && entry.kind === "media" &&
    normalizedQuery(directFolderForMedia(entry.media.canonicalPath).name).includes(needle);
}

/** Filters only the entries already returned for the current directory. */
export function filterDirectoryEntries(
  entries: readonly DirectoryEntry[],
  query: string,
  includeImages = true,
  routeContext: LibraryRouteContext = "folders",
  includeMediaFolderNames = false,
): DirectoryEntry[] {
  return entries.filter((entry) => {
    if (routeContext === "videos" && entry.kind === "folder") return false;
    if (
      entry.kind === "media" &&
      !includeImages &&
      entry.media.mediaType === "image"
    ) {
      return false;
    }
    return entryMatchesQuery(entry, query, includeMediaFolderNames);
  });
}

/** Sorts defensively when a backend response needs a local fallback. */
export function sortDirectoryEntries<T extends DirectoryEntry>(
  entries: readonly T[],
  field: SortField,
  direction: SortDirection,
): T[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => {
      const comparison = compareEntries(
        left.entry,
        right.entry,
        field,
        direction,
      );
      return comparison !== 0 ? comparison : left.index - right.index;
    })
    .map(({ entry }) => entry);
}

/** Groups folders before media while retaining each group's sort order. */
export function groupDirectoryEntries(entries: readonly DirectoryEntry[]): {
  folders: DirectoryEntry[];
  media: DirectoryEntry[];
} {
  const folders: DirectoryEntry[] = [];
  const media: DirectoryEntry[] = [];

  for (const entry of entries) {
    if (entry.kind === "folder") folders.push(entry);
    else media.push(entry);
  }

  return { folders, media };
}

/** Selects the visible result while keeping the folder-before-media contract. */
export function selectVisibleDirectoryEntries(
  entries: readonly DirectoryEntry[],
  options: {
    query: string;
    sortField: SortField;
    sortDirection: SortDirection;
    includeImages: boolean;
    routeContext?: LibraryRouteContext;
    includeMediaFolderNames?: boolean;
  },
): DirectoryEntry[] {
  const filtered = filterDirectoryEntries(
    entries,
    options.query,
    options.includeImages,
    options.routeContext,
    options.includeMediaFolderNames,
  );
  const sorted = sortDirectoryEntries(
    filtered,
    options.sortField,
    options.sortDirection,
  );
  const grouped = groupDirectoryEntries(sorted);
  return [...grouped.folders, ...grouped.media];
}

/** Returns the ordered video queue for the current visible directory result. */
export function selectPlayableMedia(
  entries: readonly DirectoryEntry[],
): MediaItem[] {
  return entries.flatMap((entry) => {
    if (
      entry.kind !== "media" || entry.media.mediaType !== "video" ||
      !entry.media.available
    ) {
      return [];
    }
    return [entry.media];
  });
}

export function getDirectoryEntryName(entry: DirectoryEntry): string {
  return entryName(entry);
}
