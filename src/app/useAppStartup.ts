import { useEffect } from "react";
import { useAtomValue, useSetAtom } from "jotai";

import {
  getDefaultMediaFolder,
  listDirectory,
  startLibraryScan,
  watchDirectory,
} from "../services/tauriApi";
import {
  acceptSettingsAtom,
  currentFolderAtom,
  persistSettingsAtom,
  refreshPlaybackHistoryAtom,
  reportCommandErrorAtom,
  staleFolderAtom,
  startupLoadingAtom,
} from "./state/appAtoms";
import { directoryOptions } from "./appConstants";
import { loadAppSettings } from "./useAppSettings";

export function useAppStartup(): void {
  const startupLoading = useAtomValue(startupLoadingAtom);
  const acceptSettings = useSetAtom(acceptSettingsAtom);
  const setCurrentFolder = useSetAtom(currentFolderAtom);
  const setStaleFolder = useSetAtom(staleFolderAtom);
  const setStartupLoading = useSetAtom(startupLoadingAtom);
  const persistSettings = useSetAtom(persistSettingsAtom);
  const refreshPlaybackHistory = useSetAtom(refreshPlaybackHistoryAtom);
  const reportCommandError = useSetAtom(reportCommandErrorAtom);

  useEffect(() => {
    let cancelled = false;
    setStartupLoading(true);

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
            void watchDirectory(initialFolder).catch(() => undefined);
            await listDirectory(initialFolder, directoryOptions(loadedSettings));
            setCurrentFolder(initialFolder);

            if (!savedFolder) {
              const nextSettings = { ...loadedSettings, lastFolder: initialFolder };
              try {
                await persistSettings(nextSettings);
              } catch (error: unknown) {
                if (!cancelled) reportCommandError(error);
              }
            }
          } catch {
            if (!cancelled && savedFolder) setStaleFolder(savedFolder);
          }
        }
      } catch (error: unknown) {
        if (!cancelled) reportCommandError(error);
      } finally {
        if (!cancelled) setStartupLoading(false);
      }
    };

    void restore();
    return () => {
      cancelled = true;
    };
  }, [acceptSettings, persistSettings, reportCommandError, setCurrentFolder, setStartupLoading, setStaleFolder]);

  useEffect(() => {
    if (startupLoading) return;
    void startLibraryScan().catch(() => undefined);
    void refreshPlaybackHistory();
  }, [refreshPlaybackHistory, startupLoading]);
}
