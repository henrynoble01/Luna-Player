import { describe, expect, it } from "vitest";

import type { PlayerMedia } from "../../src/features/player/playerTypes";
import { sortPlayerQueue } from "../../src/features/player/queueSorting";

function media(
  id: string,
  fileName: string,
  durationMs: number | null,
  modifiedAt: string,
): PlayerMedia {
  return {
    id,
    canonicalPath: `C:\\Videos\\${fileName}`,
    fileName,
    extension: "mp4",
    mediaType: "video",
    sizeBytes: 1,
    modifiedAt,
    durationMs,
    width: null,
    height: null,
    thumbnailKey: null,
    available: true,
    updatedAt: modifiedAt,
  };
}

describe("player queue sorting", () => {
  const queue = [
    media("two", "clip-2.mp4", 120_000, "2026-08-02T00:00:00.000Z"),
    media("one", "clip-1.mp4", null, "2026-08-03T00:00:00.000Z"),
    media("ten", "clip-10.mp4", 60_000, "2026-08-01T00:00:00.000Z"),
  ];

  it("keeps playlist order without mutating the source queue", () => {
    const sorted = sortPlayerQueue(queue, "playlist", "desc");

    expect(sorted.map((item) => item.id)).toEqual(["two", "one", "ten"]);
    expect(queue.map((item) => item.id)).toEqual(["two", "one", "ten"]);
    expect(sorted).not.toBe(queue);
  });

  it("sorts names naturally and keeps unknown durations last", () => {
    expect(sortPlayerQueue(queue, "name", "asc").map((item) => item.fileName))
      .toEqual(["clip-1.mp4", "clip-2.mp4", "clip-10.mp4"]);
    expect(sortPlayerQueue(queue, "duration", "asc").map((item) => item.id))
      .toEqual(["ten", "two", "one"]);
    expect(sortPlayerQueue(queue, "duration", "desc").map((item) => item.id))
      .toEqual(["two", "ten", "one"]);
  });

  it("supports newest-first modified date sorting", () => {
    expect(sortPlayerQueue(queue, "modified", "desc").map((item) => item.id))
      .toEqual(["one", "two", "ten"]);
  });
});
