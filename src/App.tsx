import { useCallback, useLayoutEffect, useState } from "react";
import { Outlet } from "react-router";

import { AppContext } from "./app/AppContext";
import { applyTheme } from "./app/appConstants";
import { useNavigationCommands } from "./app/useNavigationCommands";
import { useAppSettings } from "./app/useAppSettings";
import { useAppStartup } from "./app/useAppStartup";
import { usePlayerSession } from "./app/usePlayerSession";
import { AppShell } from "./components/layout";
import { Button, ErrorState, LoadingState } from "./components/ui";
import type { CommandError } from "./types";

function App() {
  const [startupError, setStartupError] = useState<CommandError | null>(null);
  const handleError = useCallback((error: CommandError) => {
    setStartupError(error);
  }, []);

  const settingsController = useAppSettings({ onError: handleError });
  const playerSession = usePlayerSession();
  const startup = useAppStartup({
    acceptSettings: settingsController.acceptSettings,
    persistSettings: settingsController.persistSettings,
    refreshCompletedMedia: playerSession.refreshCompletedMedia,
    onError: handleError,
  });
  const navigation = useNavigationCommands({
    selectedMedia: playerSession.selectedMedia,
    settingsRef: settingsController.settingsRef,
    setCurrentFolder: startup.setCurrentFolder,
    clearStaleFolder: startup.clearStaleFolder,
    setSelectedMedia: playerSession.setSelectedMedia,
    setQueue: playerSession.setQueue,
    clearPlayer: playerSession.clearPlayer,
    persistSettings: settingsController.persistSettings,
    onError: handleError,
  });

  useLayoutEffect(() => {
    applyTheme(settingsController.settings.theme);
  }, [settingsController.settings.theme]);

  const content = startup.startupLoading
    ? <LoadingState label="Restoring your Luna library" />
    : startupError && !startup.currentFolder
    ? (
      <ErrorState
        title="Luna could not restore its local state"
        description={startupError.message}
        action={
          <Button
            type="button"
            variant="primary"
            onClick={() => setStartupError(null)}
          >
            Continue
          </Button>
        }
      />
    )
    : <Outlet />;

  // AppShell owns activeRoute/useLocation semantics; useAppNavigation handles
  // external-file recovery with ackExternalFileOpen(event.id).
  return (
    <AppContext.Provider
      value={{
        currentFolder: startup.currentFolder,
        selectedMedia: playerSession.selectedMedia,
        queue: playerSession.queue,
        completedMediaIds: playerSession.completedMediaIds,
        settings: settingsController.settings,
        refreshRevision: playerSession.refreshRevision,
        openFolder: navigation.openFolder,
        openFile: navigation.openFile,
        openMedia: navigation.openMedia,
        navigateToRoute: navigation.navigateToRoute,
        navigateToFolder: navigation.navigateToFolder,
        chooseAndOpenFolder: navigation.chooseAndOpenFolder,
        selectFolder: navigation.selectFolder,
        persistSettingsPatch: settingsController.persistSettingsPatch,
        acceptSettings: settingsController.acceptSettings,
        persistSettings: settingsController.persistSettings,
        refreshCompletedMedia: playerSession.refreshCompletedMedia,
        handleMediaCompleted: playerSession.handleMediaCompleted,
        bumpRefreshRevision: playerSession.bumpRefreshRevision,
        closePlayer: navigation.closePlayer,
        selectPlayerMedia: navigation.selectPlayerMedia,
        handleDirectMediaLoaded: navigation.handleDirectMediaLoaded,
      }}
    >
      <AppShell
        onBeforeRouteChange={navigation.handleBeforeRouteChange}
        playerMode={navigation.isPlayerRoute}
        title={navigation.isPlayerRoute && playerSession.selectedMedia
          ? playerSession.selectedMedia.fileName
          : undefined}
        sidebarFooter={startup.staleFolder
          ? (
            <p
              className="px-3 text-xs leading-5 text-luna-warning"
              title={startup.staleFolder}
            >
              Saved folder unavailable
            </p>
          )
          : undefined}
      >
        {startup.staleFolder && !navigation.isPlayerRoute && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-luna-warning/30 bg-luna-warning/5 px-4 py-3 text-sm">
            <span className="text-luna-warning">
              The saved folder is unavailable. Choose another folder to continue.
            </span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void navigation.chooseAndOpenFolder("folders")}
            >
              Choose folder
            </Button>
          </div>
        )}
        {content}
      </AppShell>
    </AppContext.Provider>
  );
}

export default App;
