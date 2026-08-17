import { useEffect } from "react";
import { useSetAtom } from "jotai";

import { onPlaybackEvent } from "../services/tauriApi";
import {
  bumpRefreshRevisionAtom,
  handleMediaCompletedAtom,
} from "./state/appAtoms";

export function usePlayerSession(): void {
  const handleMediaCompleted = useSetAtom(handleMediaCompletedAtom);
  const bumpRefreshRevision = useSetAtom(bumpRefreshRevisionAtom);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    void onPlaybackEvent((event) => {
      if (!cancelled && event.type === "ended") {
        bumpRefreshRevision();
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
  }, [bumpRefreshRevision, handleMediaCompleted]);
}
