import type { AppSettings } from "../../types";

export function settingsEqual(left: AppSettings, right: AppSettings): boolean {
  return left.lastFolder === right.lastFolder &&
    left.lastOpenedMedia === right.lastOpenedMedia &&
    left.viewMode === right.viewMode &&
    left.libraryBrowseMode === right.libraryBrowseMode &&
    left.includeRecycleBin === right.includeRecycleBin &&
    left.equalizerGains.every((gain, index) => gain === right.equalizerGains[index]) &&
    left.audioNoiseReduction === right.audioNoiseReduction &&
    left.audioDialogueClarity === right.audioDialogueClarity &&
    left.skipAnimation === right.skipAnimation &&
    left.upscalePreset === right.upscalePreset &&
    left.density === right.density &&
    left.thumbnailSize === right.thumbnailSize &&
    left.sortField === right.sortField &&
    left.sortDirection === right.sortDirection &&
    left.theme === right.theme;
}

export function errorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") {
    return null;
  }

  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

export function errorMessage(error: unknown, fallback: string): string {
  if (!error || typeof error !== "object") {
    return fallback;
  }

  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && message.trim().length > 0
    ? message
    : fallback;
}

export function describeSettingsError(
  error: unknown,
  action: "load" | "save" | "clear",
): string {
  const code = errorCode(error);

  if (action === "clear") {
    if (code === "database") {
      return "Luna could not clear local history because the database is unavailable. Try again.";
    }
    return errorMessage(error, "Luna could not clear history. Try again.");
  }

  switch (code) {
    case "invalid_settings":
      return "One or more preference values are not supported. Restore the visible values and try again.";
    case "database":
      return action === "load"
        ? "Saved preferences could not be read. The controls below use the current app values."
        : "Saved preferences could not be written. Your current choices are still shown; try saving again.";
    case "access_denied":
      return "Luna could not access its local preferences. Check app permissions and try again.";
    default:
      return errorMessage(
        error,
        action === "load"
          ? "Preferences could not be loaded."
          : "Preferences could not be saved. Try again.",
      );
  }
}
