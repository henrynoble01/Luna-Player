import { useAppContext } from "../app/AppContext";
import {
  PlayerRoute,
  tauriPlaybackErrorSubscriber,
  tauriPlaybackEventSubscriber,
  tauriPlaybackService,
} from "../features/player";

export function PlayerPage() {
  const {
    selectedMedia,
    queue,
    handleDirectMediaLoaded,
    closePlayer,
    selectPlayerMedia,
    handleMediaCompleted,
    completedMediaIds,
  } = useAppContext();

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
      completedMediaIds={completedMediaIds}
    />
  );
}
