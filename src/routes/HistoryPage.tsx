import { useAppContext } from "../app/AppContext";
import { HistoryView } from "../features/history";

export function HistoryPage() {
  const {
    openMedia,
    navigateToRoute,
    refreshRevision,
    bumpRefreshRevision,
    refreshCompletedMedia,
  } = useAppContext();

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
