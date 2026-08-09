import { useLocation } from "react-router";

import { useAppContext } from "../app/AppContext";
import { LibraryView } from "../features/library";

export function FoldersPage() {
  const location = useLocation();
  const {
    currentFolder,
    settings,
    persistSettingsPatch,
    openMedia,
    navigateToFolder,
    navigateToRoute,
    chooseAndOpenFolder,
    completedMediaIds,
  } = useAppContext();
  const folderPath = new URLSearchParams(location.search).get("path");

  return (
    <LibraryView
      initialFolderPath={folderPath ?? currentFolder}
      routeContext="folders"
      settings={settings}
      onSettingsChange={persistSettingsPatch}
      onOpenMedia={openMedia}
      onSelectFolder={navigateToFolder}
      onNavigateBack={() => navigateToRoute("videos")}
      onNavigateUp={navigateToFolder}
      onChooseFolder={() => void chooseAndOpenFolder("folders")}
      completedMediaIds={completedMediaIds}
    />
  );
}
