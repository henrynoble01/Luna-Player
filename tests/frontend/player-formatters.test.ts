import { describe, expect, it } from "vitest";
import {
  clampPosition,
  clampSpeed,
  clampVolume,
  formatDisplayPath,
  formatDuration,
  formatPercentage,
  getParentFolderPath,
  isPlaybackComplete,
  shouldOfferResume,
} from "../../src/features/player/playerFormatters";

const resumeState = {
  mediaId: "video-1",
  positionMs: 120_000,
  durationMs: 3_600_000,
  completed: false,
  lastPlayedAt: null,
  playCount: 1,
  lastAudioTrack: null,
  lastSubtitleTrack: null,
};

describe("player playback contracts", () => {
  it("offers resume beyond the threshold regardless of watched status", () => {
    expect(shouldOfferResume(resumeState)).toBe(true);
    expect(shouldOfferResume({ ...resumeState, positionMs: 10_000 })).toBe(false);
    expect(shouldOfferResume({ ...resumeState, positionMs: 3_500_000 })).toBe(true);
    expect(shouldOfferResume({ ...resumeState, completed: true })).toBe(true);
    expect(shouldOfferResume({ ...resumeState, positionMs: 3_560_000 })).toBe(true);
  });

  it("marks long media complete by percentage or remaining tail", () => {
    expect(isPlaybackComplete(3_420_000, 3_600_000)).toBe(false);
    expect(isPlaybackComplete(3_560_000, 3_600_000)).toBe(true);
    expect(isPlaybackComplete(1_000, 3_600_000)).toBe(false);
  });

  it("clamps controls and formats time predictably", () => {
    expect(clampVolume(140)).toBe(140);
    expect(clampVolume(250)).toBe(200);
    expect(clampVolume(Number.NaN)).toBe(0);
    expect(clampVolume(-1)).toBe(0);
    expect(clampSpeed(4)).toBe(4);
    expect(clampSpeed(0.25)).toBe(0.25);
    expect(clampPosition(5_000, 2_000)).toBe(2_000);
    expect(formatDuration(3_661_000)).toBe("1:01:01");
    expect(formatDuration(null)).toBe("--:--");
    expect(formatPercentage(30_000, 60_000)).toBe(50);
  });

  it("preserves Windows drive roots and trims parent paths", () => {
    expect(getParentFolderPath("C:\\Media\\Season 1\\clip.mp4")).toBe("C:\\Media\\Season 1");
    expect(getParentFolderPath("C:\\clip.mp4")).toBe("C:\\");
    expect(getParentFolderPath("\\\\server\\share\\clip.mp4")).toBe("\\\\server\\share");
  });

  it("removes Windows extended-length prefixes from display paths", () => {
    expect(formatDisplayPath("\\\\?\\C:\\Users\\Public\\Videos\\clip.mp4"))
      .toBe("C:\\Users\\Public\\Videos\\clip.mp4");
    expect(formatDisplayPath("\\\\?\\UNC\\server\\share\\clip.mp4"))
      .toBe("\\\\server\\share\\clip.mp4");
  });
});
