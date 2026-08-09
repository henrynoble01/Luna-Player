import { useCallback, useEffect, useState } from "react";

import {
  getDefaultMediaFolder,
  listDirectory,
  normalizeCommandError,
  startLibraryScan,
} from "../services/tauriApi";
import type { AppSettings, CommandError } from "../types";
import { directoryOptions } from "./appConstants";
import { loadAppSettings } from "./useAppSettings";

export interface UseAppStartupOptions {
  acceptSettings: (settings: AppSettings) => void;
  persistSettings: (settings: AppSettings) => Promise<void>;
  refreshCompletedMedia: () => Promise<void>;
  onError: (error: CommandError) => void;
}

export interface AppStartupController {
  currentFolder: string | null;
  staleFolder: string | null;
  startupLoading: boolean;
  setCurrentFolder: (path: string | null) => void;
  clearStaleFolder: () => void;
}

export function useAppStartup({
  acceptSettings,
  persistSettings,
  refreshCompletedMedia,
  onError,
}: UseAppStartupOptions): AppStartupController {
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [staleFolder, setStaleFolder] = useState<string | null>(null);
  const [startupLoading, setStartupLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const restore = async () => {
      try {
        const loadedSettings = await loadAppSettings();
        if (cancelled) return;

        acceptSettings(loadedSettings);

        const savedFolder = loadedSettings.lastFolder;
        let initialFolder = savedFolder;
        if (!initialFolder) {
          try {
            initialFolder = await getDefaultMediaFolder();
          } catch {
            initialFolder = null;
          }
        }

        if (savedFolder) {
          setCurrentFolder(savedFolder);
        }

        if (initialFolder) {
          try {
            await listDirectory(initialFolder, directoryOptions(loadedSettings));
            setCurrentFolder(initialFolder);

            if (!savedFolder) {
              const nextSettings = { ...loadedSettings, lastFolder: initialFolder };
              try {
                await persistSettings(nextSettings);
              } catch (error: unknown) {
                if (!cancelled) onError(normalizeCommandError(error));
              }
            }
          } catch {
            if (!cancelled && savedFolder) setStaleFolder(savedFolder);
          }
        }
      } catch (error: unknown) {
        if (!cancelled) onError(normalizeCommandError(error));
      } finally {
        if (!cancelled) setStartupLoading(false);
      }
    };

    void restore();
    return () => {
      cancelled = true;
    };
  }, [acceptSettings, onError, persistSettings]);

  useEffect(() => {
    if (startupLoading) return;
    void startLibraryScan().catch(() => undefined);
    void refreshCompletedMedia();
  }, [refreshCompletedMedia, startupLoading]);

  const clearStaleFolder = useCallback(() => {
    setStaleFolder(null);
  }, []);

  return {
    currentFolder,
    staleFolder,
    startupLoading,
    setCurrentFolder,
    clearStaleFolder,
  };
}
