import { useCallback, useEffect, useState } from "react";

import { getHistory, onPlaybackEvent } from "../services/tauriApi";
import type { PlayerMedia } from "../features/player";

export interface PlayerSessionController {
  selectedMedia: PlayerMedia | null;
  queue: PlayerMedia[];
  completedMediaIds: ReadonlySet<string>;
  refreshRevision: number;
  setSelectedMedia: (media: PlayerMedia | null) => void;
  setQueue: (queue: PlayerMedia[]) => void;
  clearPlayer: () => void;
  refreshCompletedMedia: () => Promise<void>;
  handleMediaCompleted: (mediaId: string) => void;
  bumpRefreshRevision: () => void;
}

export function usePlayerSession(): PlayerSessionController {
  const [selectedMedia, setSelectedMedia] = useState<PlayerMedia | null>(null);
  const [queue, setQueue] = useState<PlayerMedia[]>([]);
  const [completedMediaIds, setCompletedMediaIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [refreshRevision, setRefreshRevision] = useState(0);

  const refreshCompletedMedia = useCallback(async () => {
    try {
      const history = await getHistory();
      setCompletedMediaIds(new Set(
        history
          .filter((item) => item.playback.completed)
          .map((item) => item.media.id),
      ));
    } catch {
      // Playback and library rendering remain usable when history is unavailable.
    }
  }, []);

  const handleMediaCompleted = useCallback((mediaId: string) => {
    setCompletedMediaIds((current) => {
      if (current.has(mediaId)) return current;
      return new Set(current).add(mediaId);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    void onPlaybackEvent((event) => {
      if (!cancelled && event.type === "ended") {
        setRefreshRevision((revision) => revision + 1);
        if (event.mediaId) {
          handleMediaCompleted(event.mediaId);
        }
      }
    }).then((nextUnsubscribe) => {
      if (cancelled) nextUnsubscribe();
      else unsubscribe = nextUnsubscribe;
    }).catch(() => undefined);

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [handleMediaCompleted]);

  const clearPlayer = useCallback(() => {
    setSelectedMedia(null);
    setQueue([]);
  }, []);

  const bumpRefreshRevision = useCallback(() => {
    setRefreshRevision((revision) => revision + 1);
  }, []);

  return {
    selectedMedia,
    queue,
    completedMediaIds,
    refreshRevision,
    setSelectedMedia,
    setQueue,
    clearPlayer,
    refreshCompletedMedia,
    handleMediaCompleted,
    bumpRefreshRevision,
  };
}
