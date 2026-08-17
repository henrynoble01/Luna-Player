import { useAtomValue } from "jotai";

import { refreshRevisionAtom } from "../app/state/appAtoms";
import { useNavigationCommands } from "../app/useNavigationCommands";
import { HomeView } from "../features/home";

export function HomePage() {
  const refreshRevision = useAtomValue(refreshRevisionAtom);
  const {
    openFolder,
    openFile,
    openMedia,
    navigateToRoute,
  } = useNavigationCommands();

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
