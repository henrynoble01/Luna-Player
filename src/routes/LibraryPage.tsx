import { useNavigate } from "react-router";

import { folderVideosRoute } from "../app/navigationPaths";
import {
  completedMediaIdsAtom,
  persistSettingsPatchAtom,
  settingsAtom,
} from "../app/state/appAtoms";
import { useAtomValue, useSetAtom } from "jotai";
import { useNavigationCommands } from "../app/useNavigationCommands";
import { LibraryView } from "../features/library";

export function LibraryPage() {
  const navigate = useNavigate();
  const settings = useAtomValue(settingsAtom);
  const completedMediaIds = useAtomValue(completedMediaIdsAtom);
  const persistSettingsPatch = useSetAtom(persistSettingsPatchAtom);
  const {
    openMedia,
    handleFolderRecycled,
    selectFolder,
    chooseAndOpenFolder,
  } = useNavigationCommands();

  const openVideoFolder = (path: string) => {
    void selectFolder(path);
    navigate(folderVideosRoute(path));
  };

  return (
    <LibraryView
      routeContext="videos"
      globalLibrary
      settings={settings}
      onSettingsChange={persistSettingsPatch}
      onOpenMedia={openMedia}
      onSelectFolder={selectFolder}
      onFolderRecycled={handleFolderRecycled}
      onChooseFolder={() => void chooseAndOpenFolder("folders")}
      onOpenVideoFolder={openVideoFolder}
      completedMediaIds={completedMediaIds}
    />
  );
}
