import { describe, expect, it } from "vitest";
import {
  displayFolderName,
  formatBytes,
  formatDate,
  formatDisplayPath,
  formatDuration,
  formatResolution,
} from "../../src/features/library/libraryFormatters";

describe("libraryFormatters", () => {
  it("formats bytes, duration, resolution, and dates safely", () => {
    expect(formatBytes(1024)).toBe("1.00 KB");
    expect(formatBytes(null)).toBe("Size unavailable");
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(null)).toBe("Duration unavailable");
    expect(formatResolution(1920, 1080)).toBe("1920 × 1080");
    expect(formatResolution(null, null)).toBe("Resolution unavailable");
    expect(formatDate(null)).toBe("Date unavailable");
  });

  it("removes Windows extended-length prefix from display paths", () => {
    expect(
      formatDisplayPath(
        "\\\\?\\C:\\Users\\cadap\\Downloads\\anime\\Kage no Jitsuryokusha ni Naritakute s2",
      ),
    ).toBe(
      "C:\\Users\\cadap\\Downloads\\anime\\Kage no Jitsuryokusha ni Naritakute s2",
    );
    expect(formatDisplayPath("\\\\?\\UNC\\server\\share\\anime")).toBe(
      "\\\\server\\share\\anime",
    );
    expect(formatDisplayPath("C:\\Videos\\anime")).toBe("C:\\Videos\\anime");
    expect(formatDisplayPath(null)).toBe("");
  });

  it("extracts clean folder names without extended-length prefixes or trailing slashes", () => {
    expect(
      displayFolderName(
        "\\\\?\\C:\\Users\\cadap\\Downloads\\anime\\Kage no Jitsuryokusha ni Naritakute s2",
      ),
    ).toBe("Kage no Jitsuryokusha ni Naritakute s2");
    expect(
      displayFolderName(
        "\\\\?\\C:\\Users\\cadap\\Downloads\\anime\\Kage no Jitsuryokusha ni Naritakute s2\\",
      ),
    ).toBe("Kage no Jitsuryokusha ni Naritakute s2");
    expect(
      displayFolderName(
        "C:\\Users\\cadap\\Downloads\\anime\\Kage no Jitsuryokusha ni Naritakute s2",
      ),
    ).toBe("Kage no Jitsuryokusha ni Naritakute s2");
    expect(
      displayFolderName(
        "/home/user/Downloads/anime/Kage no Jitsuryokusha ni Naritakute s2",
      ),
    ).toBe("Kage no Jitsuryokusha ni Naritakute s2");
    expect(displayFolderName("\\\\?\\C:\\")).toBe("C:\\");
    expect(displayFolderName("C:\\")).toBe("C:\\");
    expect(displayFolderName("/")).toBe("/");
    expect(displayFolderName(null)).toBe("");
  });
});
