import { useAtomValue, useSetAtom } from "jotai";

import {
  completedMediaIdsAtom,
  handleMediaCompletedAtom,
  queueAtom,
  refreshPlaybackHistoryAtom,
  selectedMediaAtom,
} from "../app/state/appAtoms";
import { useNavigationCommands } from "../app/useNavigationCommands";
import {
  PlayerRoute,
  tauriPlaybackErrorSubscriber,
  tauriPlaybackEventSubscriber,
  tauriPlaybackService,
} from "../features/player";

export function PlayerPage() {
  const selectedMedia = useAtomValue(selectedMediaAtom);
  const queue = useAtomValue(queueAtom);
  const completedMediaIds = useAtomValue(completedMediaIdsAtom);
  const handleMediaCompleted = useSetAtom(handleMediaCompletedAtom);
  const refreshPlaybackHistory = useSetAtom(refreshPlaybackHistoryAtom);
  const {
    handleDirectMediaLoaded,
    closePlayer,
    selectPlayerMedia,
  } = useNavigationCommands();

  return (
    <PlayerRoute
      media={selectedMedia}
      queue={queue}
      playbackService={tauriPlaybackService}
      subscribeToPlaybackEvent={tauriPlaybackEventSubscriber}
      subscribeToPlaybackError={tauriPlaybackErrorSubscriber}
      onMediaLoaded={handleDirectMediaLoaded}
      onClose={closePlayer}
      onSelectMedia={selectPlayerMedia}
      onMediaCompleted={handleMediaCompleted}
      onSessionSaved={refreshPlaybackHistory}
      completedMediaIds={completedMediaIds}
    />
  );
}
