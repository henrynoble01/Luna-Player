import { useEffect, useState } from "react";
import { useLocation } from "react-router";

import { Button, ErrorState, LoadingState } from "../../components/ui";
import { readMediaMetadata } from "../../services/tauriApi";
import type { PlayerMedia, PlaybackErrorSubscriber, PlaybackEventSubscriber, PlaybackService } from "./playerTypes";
import { PlayerView } from "./PlayerView";

export interface PlayerRouteProps {
  media: PlayerMedia | null;
  queue: readonly PlayerMedia[];
  playbackService: PlaybackService;
  subscribeToPlaybackEvent?: PlaybackEventSubscriber;
  subscribeToPlaybackError?: PlaybackErrorSubscriber;
  onMediaLoaded: (media: PlayerMedia) => void;
  onClose: () => void | Promise<void>;
  onSelectMedia: (media: PlayerMedia) => void;
  onMediaCompleted?: (mediaId: string) => void;
  completedMediaIds?: ReadonlySet<string>;
}

export function PlayerRoute({
  media,
  queue,
  playbackService,
  subscribeToPlaybackEvent,
  subscribeToPlaybackError,
  onMediaLoaded,
  onClose,
  onSelectMedia,
  onMediaCompleted,
  completedMediaIds,
}: PlayerRouteProps) {
  const location = useLocation();
  const path = new URLSearchParams(location.search).get("path");
  const [loadedMedia, setLoadedMedia] = useState<PlayerMedia | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);

  useEffect(() => {
    if (media || !path) return;

    let cancelled = false;
    setLoadedMedia(null);
    setLoadError(null);

    void readMediaMetadata(path)
      .then((nextMedia) => {
        if (cancelled) return;
        setLoadedMedia(nextMedia);
        onMediaLoaded(nextMedia);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error);
      });

    return () => {
      cancelled = true;
    };
  }, [media, onMediaLoaded, path]);

  const activeMedia = media ?? loadedMedia;
  if (!activeMedia) {
    if (loadError) {
      return (
        <ErrorState
          title="Luna could not open this media"
          description="The file may have moved, been disconnected, or is no longer supported."
          action={
            <Button type="button" variant="secondary" onClick={() => void onClose()}>
              Back to videos
            </Button>
          }
        />
      );
    }

    return <LoadingState label="Opening media" />;
  }

  return (
    <PlayerView
      media={activeMedia}
      queue={queue.length > 0 ? queue : [activeMedia]}
      playbackService={playbackService}
      subscribeToPlaybackEvent={subscribeToPlaybackEvent}
      subscribeToPlaybackError={subscribeToPlaybackError}
      onClose={onClose}
      onSelectMedia={onSelectMedia}
      onMediaCompleted={onMediaCompleted}
      completedMediaIds={completedMediaIds}
    />
  );
}
