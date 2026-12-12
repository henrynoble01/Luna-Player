import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import * as tauriApi from "../../services/tauriApi";
import {
  onDirectoryInvalidated,
  onMetadataUpdated,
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
  type CachedThumbnails,
  type LibraryFailure,
  type LibraryPreferences,
  type LibraryRequestStatus,
  type LibraryRouteContext,
  type ThumbnailRequestStatus,
  type ThumbnailState,
} from "./libraryTypes";
import {
  selectPlayableMedia,
  selectVisibleDirectoryEntries,
  updateSnapshotMedia,
  visibleLibrarySnapshot,
} from "./librarySelectors";
import {
  libraryCatalogAtom,
  libraryQueryAtom,
  libraryScanProgressAtom,
  loadLibraryCatalogAtom,
} from "./libraryState";

export interface UseLibraryControllerOptions {
  initialFolderQuery?: string;
  initialFolderPath?: string | null;
  initialFolderSnapshot?: DirectorySnapshot;
  initialThumbnails?: CachedThumbnails;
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
  requestThumbnail: (media: MediaItem, signal?: AbortSignal) => Promise<ThumbnailPayload | null>;
  getThumbnailState: (media: MediaItem) => ThumbnailState;
  cachedThumbnails: CachedThumbnails;
}

const THUMBNAIL_MIN = 96;
const THUMBNAIL_MAX = 320;
const THUMBNAIL_CACHE_ENTRIES = 128;
const THUMBNAIL_CACHE_CHARS = 8 * 1024 * 1024;
const THUMBNAIL_STATUS_ENTRIES = 256;
const THUMBNAIL_RETRY_DELAYS = [250, 1_000, 3_000, 8_000];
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

function rememberThumbnail(cache: Map<string, ThumbnailPayload>, key: string, payload: ThumbnailPayload) {
  cache.delete(key);
  cache.set(key, payload);
  let chars = Array.from(cache.values()).reduce((total, entry) => total + entry.src.length, 0);
  for (const [oldest, entry] of cache) {
    if (cache.size <= THUMBNAIL_CACHE_ENTRIES && chars <= THUMBNAIL_CACHE_CHARS) break;
    cache.delete(oldest);
    chars -= entry.src.length;
  }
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
  initialFolderQuery = "",
  initialFolderSnapshot,
  initialThumbnails,
  routeContext,
  globalLibrary = false,
  settings,
  onSettingsChange,
}: UseLibraryControllerOptions): LibraryController {
  const [path, setPath] = useState<string | null>(() =>
    globalLibrary ? null : normalizePath(initialFolderPath)
  );
  const [folderSnapshot, setSnapshot] = useState<DirectorySnapshot | null>(initialFolderSnapshot ?? null);
  const [folderStatus, setStatus] = useState<LibraryRequestStatus>(initialFolderSnapshot ? "ready" : "idle");
  const [folderError, setError] = useState<LibraryFailure | null>(null);
  const [folderQuery, setFolderQuery] = useState(initialFolderQuery);
  const [libraryQuery, setLibraryQuery] = useAtom(libraryQueryAtom);
  const catalog = useAtomValue(libraryCatalogAtom);
  const scanProgress = useAtomValue(libraryScanProgressAtom);
  const loadCatalog = useSetAtom(loadLibraryCatalogAtom);
  const sourceSnapshot = globalLibrary ? catalog.snapshot : folderSnapshot;
  const snapshot = useMemo(() => visibleLibrarySnapshot(sourceSnapshot, settings.includeRecycleBin),
    [sourceSnapshot, settings.includeRecycleBin]);
  const status = globalLibrary ? catalog.status : folderStatus;
  const error = globalLibrary ? catalog.error : folderError;
  const query = globalLibrary ? libraryQuery : folderQuery;
  const [reloadNonce, setReloadNonce] = useState(0);
  const [thumbnailCache] = useState(() => new Map(initialThumbnails));
  const [thumbnailStatuses, setThumbnailStatuses] = useState(new Map<string, ThumbnailRequestStatus>());

  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  const refreshOnReturn = useRef(initialFolderSnapshot && {
    path: normalizePath(initialFolderPath),
    query: initialFolderQuery,
  });
  const thumbnailInflightRef = useRef(
    new Map<string, { visibility: { signal?: AbortSignal }; promise: Promise<ThumbnailPayload | null> }>(),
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
      return;
    }
    const nextPath = normalizePath(initialFolderPath);
    setPath((
      currentPath,
    ) => (currentPath === nextPath ? currentPath : nextPath));
    setFolderQuery(initialFolderQuery);
  }, [globalLibrary, initialFolderPath, initialFolderQuery]);

  useEffect(() => {
    if (globalLibrary) void loadCatalog("initial");
  }, [globalLibrary, loadCatalog]);

  useEffect(() => {
    if (globalLibrary) return;

    let disposed = false;
    let unsubscribeMetadata: (() => void) | undefined;
    let unsubscribeDirectory: (() => void) | undefined;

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

    void onMetadataUpdated((updatedMedia) => {
      if (disposed) return;
      setSnapshot((current) => updateSnapshotMedia(current, updatedMedia));
    }).then((unsubscribe) => {
      if (disposed) unsubscribe();
      else unsubscribeMetadata = unsubscribe;
    }).catch(() => undefined);

    return () => {
      disposed = true;
      unsubscribeMetadata?.();
      unsubscribeDirectory?.();
    };
  }, [globalLibrary, path]);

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
    if (globalLibrary) return;

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    if (!path) {
      setSnapshot(null);
      setError(null);
      setStatus("idle");
      return;
    }

    const returnView = refreshOnReturn.current;
    const refreshInBackground = returnView?.path === path && returnView.query === folderQuery;
    if (!refreshInBackground) {
      refreshOnReturn.current = undefined;
      setError(null);
      setStatus("loading");
      setSnapshot((currentSnapshot) =>
        currentSnapshot?.canonicalPath === path ? currentSnapshot : null
      );
    }

    const options: DirectoryOptions = {
      query: folderQuery,
      sortField,
      sortDirection,
      includeImages: routeContext !== "videos",
    };

    let disposed = false;
    void tauriApi
      .listDirectory(path, options)
      .then((nextSnapshot) => {
        if (disposed || requestIdRef.current !== requestId) return;
        refreshOnReturn.current = undefined;
        setSnapshot(nextSnapshot);
        setStatus("ready");
        setError(null);
      })
      .catch((requestError: unknown) => {
        if (disposed || requestIdRef.current !== requestId) return;
        refreshOnReturn.current = undefined;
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
    folderQuery,
    reloadNonce,
    routeContext,
    settings.includeRecycleBin,
    sortDirection,
    sortField,
  ]);

  const navigateTo = useCallback((nextPath: string | null) => {
    setPath(normalizePath(nextPath));
    setFolderQuery("");
  }, []);

  const retry = useCallback(() => {
    if (globalLibrary) void loadCatalog("refresh");
    else setReloadNonce((current) => current + 1);
  }, [globalLibrary, loadCatalog]);

  const thumbnailStateFor = useCallback(
    (media: MediaItem): ThumbnailState => {
      const key = thumbnailCacheKey(media, preferences.thumbnailSize);
      const cached = thumbnailCache.get(key);
      if (cached) return { status: "ready", payload: cached };
      const status = thumbnailStatuses.get(key);
      return status ? { status, payload: null } : EMPTY_THUMBNAIL_STATE;
    },
    [preferences.thumbnailSize, thumbnailCache, thumbnailStatuses],
  );

  const setThumbnailStatus = useCallback((key: string, status: ThumbnailRequestStatus) => {
    if (!mountedRef.current) return;
    setThumbnailStatuses((current) => {
      const next = new Map(current);
      next.delete(key);
      if (status !== "ready" && status !== "idle") next.set(key, status);
      if (next.size > THUMBNAIL_STATUS_ENTRIES) next.delete(next.keys().next().value!);
      return next;
    });
  }, []);

  const requestThumbnail = useCallback(
    (media: MediaItem, signal?: AbortSignal): Promise<ThumbnailPayload | null> => {
      if (!media.available) return Promise.resolve(null);

      const size = preferences.thumbnailSize;
      const key = thumbnailCacheKey(media, size);
      const cached = thumbnailCache.get(key);
      if (cached) {
        thumbnailCache.delete(key);
        thumbnailCache.set(key, cached);
        return Promise.resolve(cached);
      }

      const inflight = thumbnailInflightRef.current.get(key);
      if (inflight) {
        inflight.visibility.signal = signal;
        return inflight.promise;
      }

      setThumbnailStatus(key, "loading");
      const visibility = { signal };
      const reference = toMediaReference(media);
      const load = async () => {
        let retriedTimeout = false;
        for (let attempt = 0; mountedRef.current && !visibility.signal?.aborted; attempt++) {
          try {
            const payload = await tauriApi.getThumbnail(reference, size);
            if (payload && mountedRef.current) rememberThumbnail(thumbnailCache, key, payload);
            setThumbnailStatus(key, payload ? "ready" : "missing");
            return payload;
          } catch (error) {
            const code = tauriApi.normalizeCommandError(error).code;
            const delay = THUMBNAIL_RETRY_DELAYS[attempt];
            if (!delay || (code !== "thumbnail_busy" && (code !== "thumbnail_timeout" || retriedTimeout))) {
              setThumbnailStatus(key, "error");
              return null;
            }
            if (code === "thumbnail_timeout") retriedTimeout = true;
            await new Promise<void>((resolve) => setTimeout(resolve, delay));
          }
        }
        setThumbnailStatus(key, "idle");
        return null;
      };
      const promise = load().finally(() => thumbnailInflightRef.current.delete(key));
      thumbnailInflightRef.current.set(key, { visibility, promise });
      return promise;
    },
    [preferences.thumbnailSize, setThumbnailStatus, thumbnailCache],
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
    scanProgress: globalLibrary ? scanProgress : null,
    preferencesReady,
    query,
    sortField,
    sortDirection,
    viewMode: preferences.viewMode,
    density: preferences.density,
    thumbnailSize: preferences.thumbnailSize,
    visibleEntries,
    playableMedia,
    setQuery: globalLibrary ? setLibraryQuery : setFolderQuery,
    setSortField,
    setSortDirection,
    setViewMode,
    setDensity,
    setThumbnailSize,
    navigateTo,
    retry,
    requestThumbnail,
    getThumbnailState: thumbnailStateFor,
    cachedThumbnails: thumbnailCache,
  };
}
