import { useCallback } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { useLocation, useNavigate } from "react-router";

import {
  completedMediaIdsAtom,
  currentFolderAtom,
  persistSettingsPatchAtom,
  settingsAtom,
} from "../app/state/appAtoms";
import { folderVideosRoute } from "../app/navigationPaths";
import { useNavigationCommands } from "../app/useNavigationCommands";
import { LibraryView } from "../features/library";

export function FolderVideosPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentFolder = useAtomValue(currentFolderAtom);
  const settings = useAtomValue(settingsAtom);
  const completedMediaIds = useAtomValue(completedMediaIdsAtom);
  const persistSettingsPatch = useSetAtom(persistSettingsPatchAtom);
  const {
    openMedia,
    handleFolderRecycled,
    selectFolder,
    chooseAndOpenFolder,
  } = useNavigationCommands();
  const folderPath = new URLSearchParams(location.search).get("path");

  const openFolder = useCallback((path: string) => {
    void selectFolder(path);
    navigate(folderVideosRoute(path));
  }, [navigate, selectFolder]);

  return (
    <LibraryView
      initialFolderPath={folderPath ?? currentFolder}
      routeContext="videos"
      settings={settings}
      onSettingsChange={persistSettingsPatch}
      onOpenMedia={openMedia}
      onSelectFolder={openFolder}
      onFolderRecycled={handleFolderRecycled}
      onChooseFolder={() => void chooseAndOpenFolder("folderVideos")}
      completedMediaIds={completedMediaIds}
    />
  );
}
