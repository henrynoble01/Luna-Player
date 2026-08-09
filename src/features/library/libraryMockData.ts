import type { DirectorySnapshot, MediaItem } from "../../types";

const MOCK_UPDATED_AT = "2025-01-15T12:00:00.000Z";

function mockMedia(
  rootPath: string,
  id: string,
  fileName: string,
  mediaType: MediaItem["mediaType"],
  sizeBytes: number,
  durationMs: number | null,
  width: number,
  height: number,
): MediaItem {
  return {
    id,
    canonicalPath: `${rootPath}\\${fileName}`,
    fileName,
    extension: fileName.split(".").pop() ?? "",
    mediaType,
    sizeBytes,
    modifiedAt: MOCK_UPDATED_AT,
    durationMs,
    width,
    height,
    thumbnailKey: `${id}-thumbnail`,
    available: true,
    updatedAt: MOCK_UPDATED_AT,
  };
}

/** Deterministic fixtures for isolated UI development and selector tests. */
export function createLibraryMockSnapshot(
  canonicalPath = "C:\\LunaFixtures",
): DirectorySnapshot {
  const video = mockMedia(
    canonicalPath,
    "fixture-video",
    "A sample video.mp4",
    "video",
    128_000_000,
    92_000,
    1920,
    1080,
  );
  const image = mockMedia(
    canonicalPath,
    "fixture-image",
    "A still image.jpg",
    "image",
    4_200_000,
    null,
    2400,
    1600,
  );

  return {
    canonicalPath,
    parentPath: "C:\\",
    breadcrumbs: [
      { name: "This PC", path: "C:\\" },
      { name: "LunaFixtures", path: canonicalPath },
    ],
    entries: [
      {
        kind: "folder",
        name: "Clips",
        canonicalPath: `${canonicalPath}\\Clips`,
        modifiedAt: MOCK_UPDATED_AT,
      },
      { kind: "media", media: video },
      { kind: "media", media: image },
    ],
    totalEntries: 3,
    scannedAt: MOCK_UPDATED_AT,
  };
}

export const LIBRARY_MOCK_SNAPSHOT = createLibraryMockSnapshot();
