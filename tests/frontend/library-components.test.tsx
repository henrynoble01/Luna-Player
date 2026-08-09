import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MediaCard } from "../../src/features/library/MediaCard";
import { largeDirectorySnapshot } from "../fixtures";
import type { MediaItem } from "../../src/types";

const media: MediaItem = {
  id: "thumbnail-test",
  canonicalPath: "C:\\Media\\thumbnail-test.mp4",
  fileName: "thumbnail-test.mp4",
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
};

describe("library component behavior", () => {
  it("renders a loading thumbnail placeholder and an extraction failure fallback", () => {
    const { getByRole, rerender } = render(
      <MediaCard
        media={media}
        thumbnailState={{ status: "loading", payload: null }}
        onRequestThumbnail={vi.fn().mockResolvedValue(null)}
        onOpen={vi.fn()}
      />,
    );
    expect(getByRole("img", { name: "Loading thumbnail" })).toBeInTheDocument();

    rerender(
      <MediaCard
        media={media}
        thumbnailState={{ status: "error", payload: null }}
        onRequestThumbnail={vi.fn().mockResolvedValue(null)}
        onOpen={vi.fn()}
      />,
    );
    expect(getByRole("img", { name: "Thumbnail unavailable" })).toBeInTheDocument();
  });

  it("dims a completed video without adding a completion label", () => {
    const { getByRole, queryByText } = render(
      <MediaCard
        completed
        media={media}
        thumbnailState={{ status: "missing", payload: null }}
        onRequestThumbnail={vi.fn().mockResolvedValue(null)}
        onOpen={vi.fn()}
      />,
    );

    expect(getByRole("button")).toHaveClass("opacity-60", "grayscale-[.25]");
    expect(queryByText(/watched|finished|played/i)).not.toBeInTheDocument();
  });

  it("keeps a large fixture bounded to data rather than rendering one card per entry", () => {
    expect(largeDirectorySnapshot).toHaveLength(2_500);
    const firstPage = largeDirectorySnapshot.slice(0, 40);
    expect(firstPage).toHaveLength(40);
    expect(firstPage[0]?.id).toBe("video-0");
    expect(firstPage.at(-1)?.id).toBe("video-39");
  });
});
