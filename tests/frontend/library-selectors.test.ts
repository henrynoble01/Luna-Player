import { describe, expect, it } from "vitest";
import type { DirectoryEntry, MediaItem } from "../../src/types";
import { largeDirectorySnapshot, unicodeLongMedia } from "../fixtures";
import {
  entryMatchesQuery,
  groupDirectoryEntries,
  selectVisibleDirectoryEntries,
  sortDirectoryEntries,
} from "../../src/features/library/librarySelectors";
import { groupMediaByDirectFolder } from "../../src/features/library/mediaGrouping";

function mediaEntry(overrides: Partial<MediaItem> = {}): DirectoryEntry {
  return {
    kind: "media",
    media: {
      id: "media-id",
      canonicalPath: "C:\\Media\\clip.mp4",
      fileName: "clip.mp4",
      extension: "mp4",
      mediaType: "video",
      sizeBytes: 100,
      modifiedAt: "2026-08-01T00:00:00.000Z",
      durationMs: 60_000,
      width: null,
      height: null,
      thumbnailKey: null,
      available: true,
      updatedAt: "2026-08-01T00:00:00.000Z",
      ...overrides,
    },
  };
}

describe("library selectors", () => {
  it("filters Unicode names and keeps folders before media", () => {
    const entries: DirectoryEntry[] = [
      mediaEntry({
        id: unicodeLongMedia.id,
        canonicalPath: unicodeLongMedia.path,
        fileName: unicodeLongMedia.name,
      }),
      { kind: "folder", name: "旅行", canonicalPath: "C:\\Media\\旅行", modifiedAt: null },
    ];

    expect(entryMatchesQuery(entries[0], "семейный".normalize("NFKC"))).toBe(true);
    const visible = selectVisibleDirectoryEntries(entries, {
      query: "",
      sortField: "name",
      sortDirection: "asc",
      includeImages: true,
    });
    expect(visible[0].kind).toBe("folder");
  });

  it("puts unknown duration values last in descending sorts", () => {
    const entries: DirectoryEntry[] = [
      mediaEntry({ id: "unknown", fileName: "unknown.mp4", durationMs: null }),
      mediaEntry({ id: "large", fileName: "large.mp4", durationMs: 9_000 }),
    ];
    const sorted = sortDirectoryEntries(entries, "duration", "desc");
    expect(sorted.map((entry) => entry.kind === "media" && entry.media.id)).toEqual([
      "large",
      "unknown",
    ]);
  });

  it("handles a thousands-entry fixture without mutating the input", () => {
    const entries = largeDirectorySnapshot.map((item, index) =>
      mediaEntry({
        id: item.id,
        fileName: item.name,
        canonicalPath: item.path,
        sizeBytes: item.sizeBytes,
        durationMs: item.durationMs ?? null,
        updatedAt: item.modifiedAt ?? "2026-08-01T00:00:00.000Z",
        modifiedAt: item.modifiedAt ?? "2026-08-01T00:00:00.000Z",
        available: index !== 17,
      }),
    );
    const originalFirst = entries[0];
    const visible = selectVisibleDirectoryEntries(entries, {
      query: "clip-02",
      sortField: "name",
      sortDirection: "asc",
      includeImages: false,
      routeContext: "videos",
    });
    expect(visible.length).toBe(100);
    expect(entries[0]).toBe(originalFirst);
    expect(groupDirectoryEntries(visible).folders).toHaveLength(0);
  });

  it("groups global videos by their immediate containing folder", () => {
    const media = [
      mediaEntry({ id: "one", canonicalPath: "C:\\Library\\Shows\\one.mp4" }).media,
      mediaEntry({ id: "two", canonicalPath: "C:\\Library\\Shows\\two.mp4" }).media,
      mediaEntry({ id: "three", canonicalPath: "C:\\Library\\Movies\\three.mp4" }).media,
    ];

    const groups = groupMediaByDirectFolder(media);

    expect(groups.map((group) => group.folderName)).toEqual(["Shows", "Movies"]);
    expect(groups.map((group) => group.media.map((item) => item.id))).toEqual([
      ["one", "two"],
      ["three"],
    ]);
    expect(groups[0]?.folderPath).toBe("C:\\Library\\Shows");
  });
});
