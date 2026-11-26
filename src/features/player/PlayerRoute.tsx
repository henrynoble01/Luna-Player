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
  onSessionSaved?: () => void;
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
  onSessionSaved,
  completedMediaIds,
}: PlayerRouteProps) {
  const location = useLocation();
  const path = new URLSearchParams(location.search).get("path");
  // A restored route can disagree with the previous in-memory selection.
  // Never mount the old video while resolving the requested file.
  const selectedMedia = media && (!path || media.canonicalPath === path) ? media : null;
  const [loaded, setLoaded] = useState<{ path: string; media: PlayerMedia } | null>(null);
  const [failure, setFailure] = useState<{ path: string; error: unknown } | null>(null);
  const activeMedia = selectedMedia ?? (loaded?.path === path ? loaded.media : null);

  useEffect(() => {
    if (activeMedia || !path) return;

    let cancelled = false;
    setLoaded(null);
    setFailure(null);

    void readMediaMetadata(path)
      .then((nextMedia) => {
        if (cancelled) return;
        setLoaded({ path, media: nextMedia });
        onMediaLoaded(nextMedia);
      })
      .catch((error: unknown) => {
        if (!cancelled) setFailure({ path, error });
      });

    return () => {
      cancelled = true;
    };
  }, [activeMedia, onMediaLoaded, path]);

  if (!activeMedia) {
    if (failure?.path === path) {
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
      queue={queue.some((item) => item.id === activeMedia.id && item.canonicalPath === activeMedia.canonicalPath)
        ? queue : [activeMedia]}
      playbackService={playbackService}
      subscribeToPlaybackEvent={subscribeToPlaybackEvent}
      subscribeToPlaybackError={subscribeToPlaybackError}
      onClose={onClose}
      onSelectMedia={onSelectMedia}
      onMediaCompleted={onMediaCompleted}
      onSessionSaved={onSessionSaved}
      completedMediaIds={completedMediaIds}
    />
  );
}
