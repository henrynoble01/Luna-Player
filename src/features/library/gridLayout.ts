import type { Density } from "../../types";
import { DEFAULT_LIBRARY_PREFERENCES } from "./libraryTypes";

export function gridColumnCount(width: number, density: Density, thumbnailSize: number): number {
  const baseCardWidth = density === "compact" ? 152 : density === "large" ? 256 : 204;
  const defaultSize = DEFAULT_LIBRARY_PREFERENCES.thumbnailSize;
  const requestedSize = Number.isFinite(thumbnailSize) ? Math.max(96, thumbnailSize) : defaultSize;
  // Scale the density preset instead of using it as a floor that cancels smaller slider values.
  const cardWidth = baseCardWidth * requestedSize / defaultSize;
  return Math.max(1, Math.floor(width / cardWidth));
}
