import { getPreferences } from "../services/tauriApi";
import type { AppSettings } from "../types";
import { DEFAULT_SETTINGS } from "./appConstants";

export async function loadAppSettings(): Promise<AppSettings> {
  return { ...DEFAULT_SETTINGS, ...await getPreferences() };
}
