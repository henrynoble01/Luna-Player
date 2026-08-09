import { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";

import {
  getPreferences,
  normalizeCommandError,
  savePreferences,
} from "../services/tauriApi";
import type { AppSettings, CommandError } from "../types";
import { DEFAULT_SETTINGS } from "./appConstants";

export interface UseAppSettingsOptions {
  onError: (error: CommandError) => void;
}

export interface AppSettingsController {
  settings: AppSettings;
  settingsRef: MutableRefObject<AppSettings>;
  acceptSettings: (settings: AppSettings) => void;
  persistSettings: (settings: AppSettings) => Promise<void>;
  persistSettingsPatch: (changes: Partial<AppSettings>) => void;
}

export function useAppSettings({ onError }: UseAppSettingsOptions): AppSettingsController {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef(settings);
  const settingsWriteRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const acceptSettings = useCallback((nextSettings: AppSettings) => {
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
  }, []);

  const persistSettings = useCallback(async (nextSettings: AppSettings) => {
    acceptSettings(nextSettings);
    const write = settingsWriteRef.current
      .catch(() => undefined)
      .then(() => savePreferences(nextSettings));
    settingsWriteRef.current = write.catch(() => undefined);
    await write;
  }, [acceptSettings]);

  const persistSettingsPatch = useCallback(
    (changes: Partial<AppSettings>) => {
      void persistSettings({ ...settingsRef.current, ...changes }).catch((error: unknown) => {
        onError(normalizeCommandError(error));
      });
    },
    [onError, persistSettings],
  );

  return {
    settings,
    settingsRef,
    acceptSettings,
    persistSettings,
    persistSettingsPatch,
  };
}

export async function loadAppSettings(): Promise<AppSettings> {
  return getPreferences();
}
