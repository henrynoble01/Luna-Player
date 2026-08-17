import { getPreferences } from "../services/tauriApi";
import type { AppSettings } from "../types";

export async function loadAppSettings(): Promise<AppSettings> {
  return getPreferences();
}
