import { useAtomValue, useSetAtom } from "jotai";
import { useLocation } from "react-router";

import {
  completedMediaIdsAtom,
  currentFolderAtom,
  persistSettingsPatchAtom,
  settingsAtom,
} from "../app/state/appAtoms";
import { useNavigationCommands } from "../app/useNavigationCommands";
import { LibraryView } from "../features/library";

export function FoldersPage() {
  const location = useLocation();
  const currentFolder = useAtomValue(currentFolderAtom);
  const settings = useAtomValue(settingsAtom);
  const completedMediaIds = useAtomValue(completedMediaIdsAtom);
  const persistSettingsPatch = useSetAtom(persistSettingsPatchAtom);
  const {
    openMedia,
    handleFolderRecycled,
    navigateToFolder,
    chooseAndOpenFolder,
  } = useNavigationCommands();
  const folderPath = new URLSearchParams(location.search).get("path");

  return (
    <LibraryView
      initialFolderPath={folderPath ?? currentFolder}
      routeContext="folders"
      settings={settings}
      onSettingsChange={persistSettingsPatch}
      onOpenMedia={openMedia}
      onSelectFolder={navigateToFolder}
      onFolderRecycled={handleFolderRecycled}
      onChooseFolder={() => void chooseAndOpenFolder("folders")}
      completedMediaIds={completedMediaIds}
    />
  );
}
