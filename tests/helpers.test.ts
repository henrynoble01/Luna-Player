import { describe, expect, it } from "vitest";
import { mixedDirectorySnapshot } from "./fixtures";
import { completionReached, foldersBeforeMedia, isSupportedVideoExtension, resumePromptRequired } from "./helpers";

describe("QA fixtures and product contracts", () => {
  it("keeps folders before media and sorts names within each group", () => {
    const result = foldersBeforeMedia(mixedDirectorySnapshot);
    expect(result.slice(0, 2).every((item) => item.kind === "folder")).toBe(true);
    expect(result.map((item) => item.name)).toEqual(["Álbum", "Zeta clips", "a.mp4", "b.mkv", "notes.txt"]);
  });

  it("uses the resume threshold without prompting near the end", () => {
    expect(resumePromptRequired(10_001, 120_000)).toBe(true);
    expect(resumePromptRequired(5_000, 120_000)).toBe(false);
    expect(resumePromptRequired(115_000, 120_000)).toBe(false);
  });

  it("marks playback complete at the percentage or tail threshold", () => {
    expect(completionReached(95_000, 100_000)).toBe(true);
    expect(completionReached(70_000, 100_000)).toBe(false);
    expect(completionReached(71_000, 100_000)).toBe(false);
    expect(completionReached(90_000, 120_000)).toBe(false);
    expect(completionReached(90_001, 120_000)).toBe(false);
    expect(completionReached(120_000, 180_000)).toBe(false);
    expect(completionReached(150_000, 180_000)).toBe(true);
  });

  it("classifies supported extensions case-insensitively", () => {
    expect(isSupportedVideoExtension(".MKV")).toBe(true);
    expect(isSupportedVideoExtension("txt")).toBe(false);
  });
});
