import { useEffect } from "react";
import { useSetAtom } from "jotai";

import { onDirectoryInvalidated, onLibraryCatalogBatch, onLibraryScanProgress, onMetadataUpdated } from "../../services/events";
import type { MediaItem } from "../../types";
import { updateSnapshotMedia } from "./librarySelectors";
import { applyLibraryVideosAtom, libraryCatalogAtom, libraryScanProgressAtom, loadLibraryCatalogAtom } from "./libraryState";

/** Listen at the app level so the catalog also picks up changes while browsing a folder. */
export function useLibraryCatalogUpdates(): void {
  const loadCatalog = useSetAtom(loadLibraryCatalogAtom);
  const setCatalog = useSetAtom(libraryCatalogAtom);
  const setScanProgress = useSetAtom(libraryScanProgressAtom);
  const applyVideos = useSetAtom(applyLibraryVideosAtom);

  useEffect(() => {
    let disposed = false;
    let batch: MediaItem[] = [];
    let batchTimer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      clearTimeout(batchTimer);
      batchTimer = undefined;
      if (batch.length) applyVideos(batch);
      batch = [];
    };
    const refresh = () => {
      if (!disposed) {
        flush();
        void loadCatalog("refresh");
      }
    };

    const subscriptions = [
      onLibraryScanProgress((event) => {
        if (disposed) return;
        setScanProgress(event);
        if (event.completed) refresh();
      }),
      onLibraryCatalogBatch((videos) => {
        if (disposed) return;
        batch.push(...videos);
        batchTimer ??= setTimeout(flush, 100);
      }),
      onDirectoryInvalidated(refresh),
      onMetadataUpdated((media) => {
        if (disposed) return;
        setCatalog((current) => {
          const snapshot = updateSnapshotMedia(current.snapshot, media);
          return snapshot === current.snapshot ? current : { ...current, snapshot };
        });
      }),
    ].map((subscription) => subscription.catch(() => undefined));

    // Explorer can change files in directories that aren't being watched.
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      clearTimeout(batchTimer);
      window.removeEventListener("focus", refresh);
      for (const subscription of subscriptions) {
        void subscription.then((unsubscribe) => unsubscribe?.());
      }
    };
  }, [applyVideos, loadCatalog, setCatalog, setScanProgress]);
}
