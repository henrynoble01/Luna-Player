import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as tauriApi from "../../services/tauriApi";
import {
  onDirectoryInvalidated,
  onLibraryScanProgress,
  onMetadataUpdated,
  onThumbnailReady,
} from "../../services/events";
import type {
  AppSettings,
  Density,
  DirectoryOptions,
  DirectorySnapshot,
  MediaItem,
  MediaReference,
  LibraryScanProgressEvent,
  SortDirection,
  SortField,
  ThumbnailPayload,
  ViewMode,
} from "../../types";
import {
  DEFAULT_LIBRARY_PREFERENCES,
  EMPTY_THUMBNAIL_STATE,
  type LibraryFailure,
  type LibraryPreferences,
  type LibraryRequestStatus,
  type LibraryRouteContext,
  type ThumbnailState,
} from "./libraryTypes";
import {
  selectPlayableMedia,
  selectVisibleDirectoryEntries,
} from "./librarySelectors";

export interface UseLibraryControllerOptions {
  initialFolderPath?: string | null;
  routeContext: LibraryRouteContext;
  globalLibrary?: boolean;
  settings: AppSettings;
  onSettingsChange: (changes: Partial<AppSettings>) => void;
}

export interface LibraryController {
  path: string | null;
  snapshot: DirectorySnapshot | null;
  status: LibraryRequestStatus;
  error: LibraryFailure | null;
  globalLibrary: boolean;
  scanProgress: LibraryScanProgressEvent | null;
  preferencesReady: boolean;
  query: string;
  sortField: SortField;
  sortDirection: SortDirection;
  viewMode: ViewMode;
  density: Density;
  thumbnailSize: number;
  visibleEntries: ReturnType<typeof selectVisibleDirectoryEntries>;
  playableMedia: MediaItem[];
  setQuery: (query: string) => void;
  setSortField: (sortField: SortField) => void;
  setSortDirection: (sortDirection: SortDirection) => void;
  setViewMode: (viewMode: ViewMode) => void;
  setDensity: (density: Density) => void;
  setThumbnailSize: (thumbnailSize: number) => void;
  navigateTo: (path: string | null) => void;
  retry: () => void;
  requestThumbnail: (media: MediaItem) => Promise<ThumbnailPayload | null>;
  getThumbnailState: (media: MediaItem) => ThumbnailState;
}

const THUMBNAIL_MIN = 96;
const THUMBNAIL_MAX = 320;
function clampThumbnailSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_LIBRARY_PREFERENCES.thumbnailSize;
  return Math.min(THUMBNAIL_MAX, Math.max(THUMBNAIL_MIN, Math.round(value)));
}

function normalizePath(path: string | null | undefined): string | null {
  if (typeof path !== "string" || path.length === 0) return null;
  return path;
}

function normalizeFailure(error: unknown, path: string | null): LibraryFailure {
  if (typeof error === "object" && error !== null) {
    const candidate = error as {
      code?: unknown;
      message?: unknown;
      path?: unknown;
    };
    return {
      code: typeof candidate.code === "string" ? candidate.code : null,
      message:
        typeof candidate.message === "string" && candidate.message.length > 0
          ? candidate.message
          : "The folder could not be opened.",
      path: typeof candidate.path === "string" ? candidate.path : path,
    };
  }

  return {
    code: null,
    message: "The folder could not be opened.",
    path,
  };
}

function preferencesFromSettings(
  settings: AppSettings | null,
): LibraryPreferences {
  return {
    viewMode: settings?.viewMode ?? DEFAULT_LIBRARY_PREFERENCES.viewMode,
    density: settings?.density ?? DEFAULT_LIBRARY_PREFERENCES.density,
    thumbnailSize: clampThumbnailSize(
      settings?.thumbnailSize ?? DEFAULT_LIBRARY_PREFERENCES.thumbnailSize,
    ),
    sortField: settings?.sortField ?? DEFAULT_LIBRARY_PREFERENCES.sortField,
    sortDirection: settings?.sortDirection ??
      DEFAULT_LIBRARY_PREFERENCES.sortDirection,
  };
}

function thumbnailCacheKey(media: MediaItem, size: number): string {
  return `${media.id}:${size}`;
}

function toMediaReference(media: MediaItem): MediaReference {
  return {
    id: media.id,
    canonicalPath: media.canonicalPath,
    sizeBytes: media.sizeBytes,
    modifiedAt: media.modifiedAt,
  };
}

export function useLibraryController({
  initialFolderPath,
  routeContext,
  globalLibrary = false,
  settings,
  onSettingsChange,
}: UseLibraryControllerOptions): LibraryController {
  const [path, setPath] = useState<string | null>(() =>
    globalLibrary ? null : normalizePath(initialFolderPath)
  );
  const [snapshot, setSnapshot] = useState<DirectorySnapshot | null>(null);
  const [status, setStatus] = useState<LibraryRequestStatus>("idle");
  const [error, setError] = useState<LibraryFailure | null>(null);
  const [scanProgress, setScanProgress] = useState<LibraryScanProgressEvent | null>(null);
  const [query, setQueryState] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [thumbnailStates, setThumbnailStates] = useState<
    Record<string, ThumbnailState>
  >({});

  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  const thumbnailCacheRef = useRef(new Map<string, ThumbnailPayload | null>());
  const thumbnailInflightRef = useRef(
    new Map<string, Promise<ThumbnailPayload | null>>(),
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const preferences = useMemo(() => preferencesFromSettings(settings), [settings]);
  const preferencesReady = true;
  const sortField = settings.sortField;
  const sortDirection = settings.sortDirection;

  useEffect(() => {
    if (globalLibrary) {
      setPath(null);
      setQueryState("");
      return;
    }
    const nextPath = normalizePath(initialFolderPath);
    setPath((
      currentPath,
    ) => (currentPath === nextPath ? currentPath : nextPath));
    setQueryState("");
  }, [globalLibrary, initialFolderPath]);

  useEffect(() => {
    if (!globalLibrary) return;

    // Pick up moves/deletions made in Explorer while the app was in the background.
    const refreshOnFocus = () => setReloadNonce((current) => current + 1);
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [globalLibrary]);

  useEffect(() => {
    let disposed = false;
    let unsubscribeMetadata: (() => void) | undefined;
    let unsubscribeThumbnail: (() => void) | undefined;
    let unsubscribeDirectory: (() => void) | undefined;
    let unsubscribeLibraryScan: (() => void) | undefined;

    if (path) {
      void tauriApi.watchDirectory(path).catch(() => undefined);
      void onDirectoryInvalidated((event) => {
        if (!disposed && event.path === path) {
          setReloadNonce((current) => current + 1);
        }
      }).then((unsubscribe) => {
        if (disposed) unsubscribe();
        else unsubscribeDirectory = unsubscribe;
      }).catch(() => undefined);
    }

    if (globalLibrary) {
      void onLibraryScanProgress((event) => {
        if (disposed) return;
        setScanProgress(event);
        if (event.completed) {
          setReloadNonce((current) => current + 1);
        }
      }).then((unsubscribe) => {
        if (disposed) unsubscribe();
        else unsubscribeLibraryScan = unsubscribe;
      }).catch(() => undefined);
    }

    void onMetadataUpdated((updatedMedia) => {
      if (disposed) return;
      setSnapshot((currentSnapshot) => {
        if (!currentSnapshot) return currentSnapshot;
        let changed = false;
        const entries = currentSnapshot.entries.map((entry) => {
          if (entry.kind !== "media" || entry.media.id !== updatedMedia.id) {
            return entry;
          }
          changed = true;
          return { kind: "media" as const, media: updatedMedia };
        });
        return changed ? { ...currentSnapshot, entries } : currentSnapshot;
      });
    }).then((unsubscribe) => {
      if (disposed) unsubscribe();
      else unsubscribeMetadata = unsubscribe;
    }).catch(() => undefined);

    void onThumbnailReady((payload) => {
      if (disposed || !payload.mediaId) return;
      const localKeyPrefix = `${payload.mediaId}:`;
      setThumbnailStates((current) => {
        const matchingKey = Object.keys(current).find((key) => key.startsWith(localKeyPrefix));
        const key = matchingKey ?? `${payload.mediaId}:${preferences.thumbnailSize}`;
        thumbnailCacheRef.current.set(key, payload);
        return {
          ...current,
          [key]: { status: "ready", payload },
        };
      });
    }).then((unsubscribe) => {
      if (disposed) unsubscribe();
      else unsubscribeThumbnail = unsubscribe;
    }).catch(() => undefined);

    return () => {
      disposed = true;
      unsubscribeMetadata?.();
      unsubscribeThumbnail?.();
      unsubscribeDirectory?.();
      unsubscribeLibraryScan?.();
    };
  }, [globalLibrary, path, preferences.thumbnailSize]);

  const setViewMode = useCallback(
    (nextViewMode: ViewMode) => {
      onSettingsChange({ viewMode: nextViewMode });
    },
    [onSettingsChange],
  );

  const setDensity = useCallback(
    (nextDensity: Density) => {
      onSettingsChange({ density: nextDensity });
    },
    [onSettingsChange],
  );

  const setThumbnailSize = useCallback(
    (nextThumbnailSize: number) => {
      onSettingsChange({ thumbnailSize: clampThumbnailSize(nextThumbnailSize) });
    },
    [onSettingsChange],
  );

  const setSortField = useCallback(
    (nextSortField: SortField) => {
      onSettingsChange({ sortField: nextSortField });
    },
    [onSettingsChange],
  );

  const setSortDirection = useCallback(
    (nextSortDirection: SortDirection) => {
      onSettingsChange({ sortDirection: nextSortDirection });
    },
    [onSettingsChange],
  );

  useEffect(() => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    if (globalLibrary) {
      setError(null);
      setStatus("loading");
      setSnapshot((currentSnapshot) =>
        currentSnapshot?.canonicalPath === "luna://all-videos"
          ? currentSnapshot
          : null,
      );

      let disposed = false;
      void tauriApi
        .listLibraryVideos()
        .then((nextSnapshot) => {
          if (disposed || requestIdRef.current !== requestId) return;
          setSnapshot(nextSnapshot);
          setStatus("ready");
          setError(null);
        })
        .catch((requestError: unknown) => {
          if (disposed || requestIdRef.current !== requestId) return;
          setSnapshot(null);
          setStatus("error");
          setError(normalizeFailure(requestError, null));
        });

      return () => {
        disposed = true;
      };
    }

    if (!path) {
      setSnapshot(null);
      setError(null);
      setStatus("idle");
      return;
    }

    setError(null);
    setStatus("loading");
    setSnapshot((currentSnapshot) =>
      currentSnapshot?.canonicalPath === path ? currentSnapshot : null
    );

    const options: DirectoryOptions = {
      query,
      sortField,
      sortDirection,
      includeImages: routeContext !== "videos",
    };

    let disposed = false;
    void tauriApi
      .listDirectory(path, options)
      .then((nextSnapshot) => {
        if (disposed || requestIdRef.current !== requestId) return;
        setSnapshot(nextSnapshot);
        setStatus("ready");
        setError(null);
      })
      .catch((requestError: unknown) => {
        if (disposed || requestIdRef.current !== requestId) return;
        setSnapshot(null);
        setStatus("error");
        setError(normalizeFailure(requestError, path));
      });

    return () => {
      disposed = true;
    };
  }, [
    globalLibrary,
    path,
    preferencesReady,
    query,
    reloadNonce,
    routeContext,
    sortDirection,
    sortField,
  ]);

  const navigateTo = useCallback((nextPath: string | null) => {
    setPath(normalizePath(nextPath));
    setQueryState("");
  }, []);

  const retry = useCallback(() => {
    setReloadNonce((current) => current + 1);
  }, []);

  const setQuery = useCallback((nextQuery: string) => {
    setQueryState(nextQuery);
  }, []);

  const thumbnailStateFor = useCallback(
    (media: MediaItem): ThumbnailState => {
      return (
        thumbnailStates[thumbnailCacheKey(media, preferences.thumbnailSize)] ??
          EMPTY_THUMBNAIL_STATE
      );
    },
    [preferences.thumbnailSize, thumbnailStates],
  );

  const requestThumbnail = useCallback(
    (media: MediaItem): Promise<ThumbnailPayload | null> => {
      if (!media.available) return Promise.resolve(null);

      const size = preferences.thumbnailSize;
      const cacheKey = thumbnailCacheKey(media, size);
      const cached = thumbnailCacheRef.current.get(cacheKey);
      if (cached !== undefined) {
        if (mountedRef.current) {
          setThumbnailStates((current) => ({
            ...current,
            [cacheKey]: {
              status: cached ? "ready" : "missing",
              payload: cached,
            },
          }));
        }
        return Promise.resolve(cached);
      }

      const inflight = thumbnailInflightRef.current.get(cacheKey);
      if (inflight) return inflight;

      if (mountedRef.current) {
        setThumbnailStates((current) => ({
          ...current,
          [cacheKey]: { status: "loading", payload: null },
        }));
      }

      const request = tauriApi
        .getThumbnail(toMediaReference(media), size, true)
        .then((payload) => {
          thumbnailCacheRef.current.set(cacheKey, payload);
          if (mountedRef.current) {
            setThumbnailStates((current) => ({
              ...current,
              [cacheKey]: {
                status: payload ? "ready" : "missing",
                payload,
              },
            }));
          }
          return payload;
        })
        .catch(() => {
          if (mountedRef.current) {
            setThumbnailStates((current) => ({
              ...current,
              [cacheKey]: { status: "error", payload: null },
            }));
          }
          return null;
        })
        .finally(() => {
          thumbnailInflightRef.current.delete(cacheKey);
        });

      thumbnailInflightRef.current.set(cacheKey, request);
      return request;
    },
    [preferences.thumbnailSize],
  );

  const visibleEntries = useMemo(
    () =>
      snapshot
        ? selectVisibleDirectoryEntries(snapshot.entries, {
          query,
          sortField,
          sortDirection,
          includeImages: routeContext !== "videos",
          routeContext,
          includeMediaFolderNames: globalLibrary,
        })
        : [],
    [globalLibrary, query, routeContext, snapshot, sortDirection, sortField],
  );

  const playableMedia = useMemo(
    () => selectPlayableMedia(visibleEntries),
    [visibleEntries],
  );

  return {
    path,
    snapshot,
    status,
    error,
    globalLibrary,
    scanProgress,
    preferencesReady,
    query,
    sortField,
    sortDirection,
    viewMode: preferences.viewMode,
    density: preferences.density,
    thumbnailSize: preferences.thumbnailSize,
    visibleEntries,
    playableMedia,
    setQuery,
    setSortField,
    setSortDirection,
    setViewMode,
    setDensity,
    setThumbnailSize,
    navigateTo,
    retry,
    requestThumbnail,
    getThumbnailState: thumbnailStateFor,
  };
}
