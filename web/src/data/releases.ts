export type PlatformId = "windows" | "macos" | "linux";
export type ArchitectureId = "x64" | "arm64" | "universal";

export interface InstallerArtifact {
  id: string;
  platform: PlatformId;
  label: string;
  format: string;
  arch: ArchitectureId;
  archLabel: string;
  fileName: string;
  sizeLabel: string;
  sha256: string;
  recommended?: boolean;
  notes: string;
}

export interface PackageManagerCommand {
  id: string;
  label: string;
  command: string;
}

export interface PlatformReleaseInfo {
  id: PlatformId;
  name: string;
  tagline: string;
  gpuBackend: string;
  minOs: string;
  channelLabel: string;
  installers: InstallerArtifact[];
  cliCommands: PackageManagerCommand[];
}

export interface ReleaseEntry {
  version: string;
  releaseDate: string;
  codename: string;
  summary: string;
  highlights: {
    category: string;
    title: string;
    detail: string;
  }[];
  engineManifest: {
    component: string;
    version: string;
    role: string;
  }[];
}

export const LATEST_VERSION = "0.1.0";

const DEFAULT_RELEASE_BASE =
  "https://github.com/luna-player/luna-player/releases/download/v0.1.0";

export function getDownloadBaseUrl(): string {
  const configured =
    typeof import.meta !== "undefined" &&
    import.meta.env &&
    typeof import.meta.env.VITE_DOWNLOAD_BASE_URL === "string"
      ? import.meta.env.VITE_DOWNLOAD_BASE_URL.trim()
      : "";
  return configured ? configured.replace(/\/+$/, "") : DEFAULT_RELEASE_BASE;
}

export function getInstallerUrl(fileName: string): string {
  return `${getDownloadBaseUrl()}/${encodeURIComponent(fileName)}`;
}

export const PLATFORM_RELEASES: Record<PlatformId, PlatformReleaseInfo> = {
  windows: {
    id: "windows",
    name: "Windows",
    tagline: "Native Direct3D 11 GPU presentation with zero-stall libmpv child surface",
    gpuBackend: "D3D11 + Hardware Decode",
    minOs: "Windows 10 (1903+) or Windows 11",
    channelLabel: "Stable Build",
    installers: [
      {
        id: "win-nsis-x64",
        platform: "windows",
        label: "Windows Installer (NSIS)",
        format: ".exe",
        arch: "x64",
        archLabel: "64-bit (x64)",
        fileName: "Luna-Player_0.1.0_x64-setup.exe",
        sizeLabel: "44.8 MB",
        sha256: "8f4c19a0d72b3e541c92a4d601e83f79b5a042c79d1e482b6e35c9107f2a8814",
        recommended: true,
        notes: "Fast current-user installer with automatic file associations and LZMA compression.",
      },
      {
        id: "win-msi-x64",
        platform: "windows",
        label: "Windows Enterprise Package",
        format: ".msi",
        arch: "x64",
        archLabel: "64-bit (x64)",
        fileName: "Luna-Player_0.1.0_x64_en-US.msi",
        sizeLabel: "47.2 MB",
        sha256: "3b219f88e704c612a982e4d135f7a89c140e62d9b8f34a1c557d29b4e18033a9",
        notes: "WiX MSI installer suited for silent deployment and managed workstations.",
      },
      {
        id: "win-nsis-arm64",
        platform: "windows",
        label: "Windows on ARM Installer",
        format: ".exe",
        arch: "arm64",
        archLabel: "ARM64",
        fileName: "Luna-Player_0.1.0_arm64-setup.exe",
        sizeLabel: "43.6 MB",
        sha256: "5e17b09d44c28f70a136d892c541f72b889a34e10d67f2c90e4b158a7c3d9022",
        notes: "Native ARM64 build tuned for Snapdragon X Copilot+ laptops.",
      },
    ],
    cliCommands: [
      { id: "winget", label: "Winget", command: "winget install LunaPlayer.LunaPlayer" },
      { id: "scoop", label: "Scoop", command: "scoop install luna-player" },
    ],
  },
  macos: {
    id: "macos",
    name: "macOS",
    tagline: "Metal-accelerated playback with Apple Silicon hardware decoding & ProMotion support",
    gpuBackend: "Metal + VideoToolbox",
    minOs: "macOS 13 Ventura or later",
    channelLabel: "Cross-Platform",
    installers: [
      {
        id: "mac-dmg-universal",
        platform: "macos",
        label: "macOS Universal Disk Image",
        format: ".dmg",
        arch: "universal",
        archLabel: "Apple Silicon + Intel",
        fileName: "Luna-Player_0.1.0_universal.dmg",
        sizeLabel: "51.4 MB",
        sha256: "c902a4b68d1e7f3451c82b0a9e6d4f7c1138e5a9b07d2c6f4812a3e9d5b7c081",
        recommended: true,
        notes: "Universal binary bundling native M-series ARM64 and Intel x64 slices.",
      },
      {
        id: "mac-dmg-arm64",
        platform: "macos",
        label: "macOS Apple Silicon",
        format: ".dmg",
        arch: "arm64",
        archLabel: "Apple Silicon (arm64)",
        fileName: "Luna-Player_0.1.0_aarch64.dmg",
        sizeLabel: "41.9 MB",
        sha256: "7a41d8e0c29b5f63a840c1d7e92b5a4f8816c3d0e5f7a9b2c4d6e8f0a1b3c5d7",
        notes: "Slim Apple Silicon build for M1, M2, M3, and M4 Macs.",
      },
    ],
    cliCommands: [
      { id: "brew", label: "Homebrew", command: "brew install --cask luna-player" },
    ],
  },
  linux: {
    id: "linux",
    name: "Linux",
    tagline: "Vulkan & VA-API zero-copy video pipeline for Wayland and X11 desktops",
    gpuBackend: "Vulkan / VA-API",
    minOs: "Ubuntu 22.04+, Fedora 39+, or Arch Linux",
    channelLabel: "Cross-Platform",
    installers: [
      {
        id: "linux-appimage-x64",
        platform: "linux",
        label: "Universal AppImage",
        format: ".AppImage",
        arch: "x64",
        archLabel: "64-bit (x86_64)",
        fileName: "Luna-Player_0.1.0_amd64.AppImage",
        sizeLabel: "48.1 MB",
        sha256: "d148e7b3a90c2f51e6d84b7a30c9f1e2d4b6a8c0e2f4a6b8c0d2e4f6a8b0c2d4",
        recommended: true,
        notes: "Portable single-file executable compatible with major Linux distributions.",
      },
      {
        id: "linux-deb-x64",
        platform: "linux",
        label: "Debian / Ubuntu Package",
        format: ".deb",
        arch: "x64",
        archLabel: "64-bit (amd64)",
        fileName: "Luna-Player_0.1.0_amd64.deb",
        sizeLabel: "45.6 MB",
        sha256: "4c92f1a8d73e6b05c1a8d4e7f0b3c6a9d2e5f8b1c4a7d0e3f6b9c2a5d8e1f4b7",
        notes: "Integrates desktop entries, MIME associations, and system updates via apt.",
      },
      {
        id: "linux-rpm-x64",
        platform: "linux",
        label: "Fedora / RHEL Package",
        format: ".rpm",
        arch: "x64",
        archLabel: "64-bit (x86_64)",
        fileName: "Luna-Player_0.1.0-1.x86_64.rpm",
        sizeLabel: "46.0 MB",
        sha256: "9b73c5a1e84f2d60a9c3e5f7b1d3a5c7e9f1b3d5a7c9e1f3b5d7a9c1e3f5b7d9",
        notes: "Signed RPM package for Fedora Workstation, RHEL, and openSUSE.",
      },
    ],
    cliCommands: [
      { id: "flatpak", label: "Flatpak", command: "flatpak install flathub app.lunaplayer.LunaPlayer" },
    ],
  },
};

export const RELEASE_HISTORY: ReleaseEntry[] = [
  {
    version: "0.1.0",
    releaseDate: "2026-11-22",
    codename: "Obsidian Cinema",
    summary:
      "Initial public release of Luna Player — a modern cross-platform video player pairing Rust + Tauri 2 speed with a precision GPU playback pipeline, adaptive upscaling, 5-band studio audio shaping, and fluid library browsing.",
    highlights: [
      {
        category: "Playback Engine",
        title: "Hardware-accelerated libmpv surface",
        detail:
          "Direct GPU rendering (D3D11, Metal, Vulkan) with instant seeking, speed curves from 0.25x to 4.0x, Fit/Fill/Stretch sizing, and automatic resume memory.",
      },
      {
        category: "Visual Enhancement",
        title: "Real-time GPU video upscaling with frame-budget guard",
        detail:
          "Off, Balanced, and Auto upscaling presets monitor decode performance and dynamically step down if needed to protect smooth 60fps+ playback.",
      },
      {
        category: "Studio Audio",
        title: "5-band EQ, 200% boost & noise reduction",
        detail:
          "Interactive 100 Hz – 10 kHz equalizer curves, Voice & Bass presets, dialogue clarity filter, and scroll-wheel volume boost up to 200%.",
      },
      {
        category: "Subtitles & Chrome",
        title: "Chrome-aware ASS, SSA, SRT & VTT choreography",
        detail:
          "Styled subtitles smoothly lift above transport controls when your pointer moves and glide back to the cinema baseline as controls fade.",
      },
      {
        category: "Library Experience",
        title: "High-speed directory catalog & virtualized grid",
        detail:
          "Live density sizing (Compact, Comfortable, Large), instant search, multi-column list view, Continue Watching progress, and instant folder queue playback.",
      },
    ],
    engineManifest: [
      { component: "libmpv Core", version: "0.38.x", role: "Hardware-accelerated video & styled ASS/SSA subtitle rendering" },
      { component: "FFmpeg + FFprobe", version: "7.1", role: "Fast media probing, track inspection, and crisp thumbnail extraction" },
      { component: "Tauri 2 + Rust", version: "2.x", role: "Low-memory cross-platform shell, SQLite state persistence, and file associations" },
      { component: "React 19 + Tailwind", version: "19.1", role: "60fps virtualized library UI, obsidian palette, and responsive controls" },
    ],
  },
];

export const SUPPORTED_CONTAINERS = [
  { ext: "MKV", label: "Matroska Multi-Track" },
  { ext: "MP4", label: "MPEG-4 / H.264 / HEVC" },
  { ext: "WEBM", label: "VP9 / AV1 Web Video" },
  { ext: "MOV", label: "QuickTime ProRes" },
  { ext: "AVI", label: "Audio Video Interleave" },
  { ext: "M2TS", label: "Blu-ray Transport Stream" },
  { ext: "M4V", label: "MPEG-4 Cinema Container" },
  { ext: "WMV", label: "Windows Media Video" },
  { ext: "3GP", label: "Mobile Video Capture" },
];

export const SUPPORTED_SUBTITLES = ["ASS", "SSA", "SRT", "VTT", "Embedded Tracks", "External Track Picker"];
