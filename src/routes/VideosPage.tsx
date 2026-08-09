import { useLocation, useNavigate } from "react-router";

import { useAppContext } from "../app/AppContext";
import { LibraryView } from "../features/library";
import { videosRoute } from "../app/routes";

export function VideosPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    settings,
    persistSettingsPatch,
    openMedia,
    selectFolder,
    navigateToRoute,
    navigateToFolder,
    chooseAndOpenFolder,
    completedMediaIds,
  } = useAppContext();
  const folderPath = new URLSearchParams(location.search).get("folder");

  return (
    <LibraryView
      initialFolderPath={folderPath}
      routeContext="videos"
      globalLibrary
      settings={settings}
      onSettingsChange={persistSettingsPatch}
      onOpenMedia={openMedia}
      onSelectFolder={selectFolder}
      onNavigateBack={() => navigateToRoute("videos")}
      onNavigateUp={navigateToFolder}
      onChooseFolder={() => void chooseAndOpenFolder("folders")}
      onVideoFolderChange={(path) => navigate(videosRoute(path), { replace: true })}
      completedMediaIds={completedMediaIds}
    />
  );
}
