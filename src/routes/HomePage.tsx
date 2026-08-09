import { HomeView } from "../features/home";
import { useAppContext } from "../app/AppContext";

export function HomePage() {
  const {
    openFolder,
    openFile,
    openMedia,
    navigateToRoute,
    refreshRevision,
  } = useAppContext();

  return (
    <HomeView
      key={`home-${refreshRevision}`}
      onOpenFolder={openFolder}
      onOpenFile={openFile}
      onOpenMedia={openMedia}
      onNavigate={navigateToRoute}
    />
  );
}
