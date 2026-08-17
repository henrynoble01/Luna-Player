import { useAtomValue, useSetAtom } from "jotai";

import {
  bumpRefreshRevisionAtom,
  refreshCompletedMediaAtom,
  refreshRevisionAtom,
} from "../app/state/appAtoms";
import { useNavigationCommands } from "../app/useNavigationCommands";
import { HistoryView } from "../features/history";

export function HistoryPage() {
  const refreshRevision = useAtomValue(refreshRevisionAtom);
  const bumpRefreshRevision = useSetAtom(bumpRefreshRevisionAtom);
  const refreshCompletedMedia = useSetAtom(refreshCompletedMediaAtom);
  const { openMedia, navigateToRoute } = useNavigationCommands();

  return (
    <HistoryView
      key={`history-${refreshRevision}`}
      onOpenMedia={openMedia}
      onNavigate={navigateToRoute}
      onHistoryCleared={bumpRefreshRevision}
      onHistoryChanged={refreshCompletedMedia}
    />
  );
}
