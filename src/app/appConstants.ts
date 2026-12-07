import type { AppSettings, DirectoryOptions, Theme } from "../types";

export const DEFAULT_SETTINGS: AppSettings = {
  lastFolder: null,
  lastOpenedMedia: null,
  viewMode: "grid",
  libraryBrowseMode: "folders",
  includeRecycleBin: false,
  equalizerGains: [0, 0, 0, 0, 0],
  upscalePreset: "off",
  audioNoiseReduction: false,
  audioDialogueClarity: false,
  skipAnimation: true,
  density: "comfortable",
  thumbnailSize: 220,
  sortField: "name",
  sortDirection: "asc",
  theme: "system",
};

export function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;

  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.classList.toggle("light", theme === "light");
}

export function directoryOptions(settings: AppSettings): DirectoryOptions {
  return {
    query: "",
    sortField: settings.sortField,
    sortDirection: settings.sortDirection,
    includeImages: true,
  };
}
