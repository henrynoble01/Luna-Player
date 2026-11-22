import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import type { ArchitectureId, PlatformId } from "../data/releases";

export interface DetectedVisitorPlatform {
  platform: PlatformId;
  arch: ArchitectureId;
}

export function parsePlatformFromUserAgent(
  userAgent: string | null | undefined,
  chPlatform?: string | null | undefined,
): DetectedVisitorPlatform {
  const combined = `${chPlatform ?? ""} ${userAgent ?? ""}`.toLowerCase();

  let platform: PlatformId = "windows";
  if (combined.includes("mac os") || combined.includes("macintosh") || combined.includes("darwin")) {
    platform = "macos";
  } else if (
    combined.includes("linux") ||
    combined.includes("x11") ||
    combined.includes("ubuntu") ||
    combined.includes("fedora")
  ) {
    platform = "linux";
  } else if (combined.includes("windows")) {
    platform = "windows";
  }

  let arch: ArchitectureId = "x64";
  if (platform === "macos") {
    arch = combined.includes("arm") || combined.includes("apple") ? "arm64" : "universal";
  } else if (combined.includes("arm64") || combined.includes("aarch64")) {
    arch = "arm64";
  }

  return { platform, arch };
}

export function detectClientPlatform(): DetectedVisitorPlatform {
  if (typeof navigator === "undefined") {
    return { platform: "windows", arch: "x64" };
  }
  return parsePlatformFromUserAgent(navigator.userAgent, navigator.platform);
}

export const getVisitorPlatform = createServerFn({ method: "GET" }).handler(async () => {
  const userAgent = getRequestHeader("user-agent");
  const secPlatform = getRequestHeader("sec-ch-ua-platform");
  return parsePlatformFromUserAgent(userAgent, secPlatform);
});
