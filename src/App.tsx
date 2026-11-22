import { useLayoutEffect } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { Outlet, useLocation } from "react-router";

import { applyTheme } from "./app/appConstants";
import { FOLDER_VIDEOS_PATH, ROUTE_PATHS } from "./app/navigationPaths";
import {
  clearCommandErrorAtom,
  commandErrorAtom,
  currentFolderAtom,
  selectedMediaAtom,
  staleFolderAtom,
  startupLoadingAtom,
  themeAtom,
} from "./app/state/appAtoms";
import { useNavigationCommands } from "./app/useNavigationCommands";
import { useAppStartup } from "./app/useAppStartup";
import { usePlayerSession } from "./app/usePlayerSession";
import { AppShell } from "./components/layout";
import { Button, ErrorState, LoadingState } from "./components/ui";
import { displayFolderName } from "./features/library/libraryFormatters";
import { useLibraryCatalogUpdates } from "./features/library/useLibraryCatalogUpdates";

function App() {
  const location = useLocation();
  const startupLoading = useAtomValue(startupLoadingAtom);
  const startupError = useAtomValue(commandErrorAtom);
  const currentFolder = useAtomValue(currentFolderAtom);
  const selectedMedia = useAtomValue(selectedMediaAtom);
  const staleFolder = useAtomValue(staleFolderAtom);
  const theme = useAtomValue(themeAtom);
  const clearCommandError = useSetAtom(clearCommandErrorAtom);

  useLibraryCatalogUpdates();
  useAppStartup();
  usePlayerSession();
  const navigation = useNavigationCommands({
    subscribeToExternalFileOpen: true,
  });
  const isLibraryPage = location.pathname === ROUTE_PATHS.library;
  const isSettingsPage = location.pathname === ROUTE_PATHS.settings;
  const isFolderVideosPage = location.pathname === FOLDER_VIDEOS_PATH;
  const showFolderBackButton = new URLSearchParams(location.search).has("path") &&
    (isFolderVideosPage ||
      location.pathname === ROUTE_PATHS.folders);
  const topBarBack = navigation.isPlayerRoute
    ? navigation.closePlayer
    : showFolderBackButton
    ? () => navigation.navigateToRoute("library")
    : undefined;
  const topBarBackLabel = navigation.isPlayerRoute
    ? "Back to videos"
    : showFolderBackButton
    ? "Back to library"
    : undefined;
  const folderVideosTitle = isFolderVideosPage
    ? displayFolderName(new URLSearchParams(location.search).get("path") ?? currentFolder) || "Choose a folder"
    : undefined;

  useLayoutEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const content = startupLoading
    ? <LoadingState label="Restoring your Luna library" />
    : startupError && !currentFolder
    ? (
      <ErrorState
        title="Luna could not restore its local state"
        description={startupError.message}
        action={
          <Button
            type="button"
            variant="primary"
            onClick={() => clearCommandError()}
          >
            Continue
          </Button>
        }
      />
    )
    : <Outlet />;

  return (
    <AppShell
      onBeforeRouteChange={navigation.handleBeforeRouteChange}
      playerMode={navigation.isPlayerRoute}
      customHeader={isLibraryPage || isSettingsPage || location.pathname === ROUTE_PATHS.home || location.pathname === ROUTE_PATHS.history}
      contentClassName={isLibraryPage || isFolderVideosPage ? "flex h-full min-h-0 flex-col" : undefined}
      title={navigation.isPlayerRoute && selectedMedia
        ? selectedMedia.fileName
        : folderVideosTitle}
      onBack={topBarBack}
      backLabel={topBarBackLabel}
      sidebarFooter={staleFolder
        ? (
          <p
            className="px-3 text-xs leading-5 text-luna-warning"
            title={displayFolderName(staleFolder)}
          >
            Saved folder unavailable
          </p>
        )
        : undefined}
    >
      {staleFolder && !navigation.isPlayerRoute && (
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
  );
}

export default App;
