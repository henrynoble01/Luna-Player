import { useCallback, useEffect, useRef } from "react";
import type { MutableRefObject } from "react";
import { useLocation, useNavigate } from "react-router";

import { tauriPlaybackService } from "../features/player";
import type { PlayerMedia } from "../features/player";
import {
  ackExternalFileOpen,
  chooseFolder,
  listDirectory,
  normalizeCommandError,
  onExternalFileOpened,
  readMediaMetadata,
  readyExternalFileOpen,
  startLibraryScan,
} from "../services/tauriApi";
import type {
  AppSettings,
  CommandError,
  ExternalFileOpenedEvent,
  MediaItem,
  NavigationRoute,
} from "../types";
import {
  folderRoute,
  playerNavigationState,
  playerReturnTo,
  playerRoute,
  ROUTE_PATHS,
  routeFromPathname,
} from "./routes";
import { directoryOptions } from "./appConstants";

export interface UseNavigationCommandsOptions {
  selectedMedia: PlayerMedia | null;
  settingsRef: MutableRefObject<AppSettings>;
  setCurrentFolder: (path: string | null) => void;
  clearStaleFolder: () => void;
  setSelectedMedia: (media: PlayerMedia | null) => void;
  setQueue: (queue: PlayerMedia[]) => void;
  clearPlayer: () => void;
  persistSettings: (settings: AppSettings) => Promise<void>;
  onError: (error: CommandError) => void;
}

export interface NavigationCommandsController {
  isPlayerRoute: boolean;
  openFolder: (path: string, targetRoute?: "videos" | "folders") => Promise<void>;
  openFile: (path: string) => Promise<void>;
  openMedia: (media: MediaItem, playableMedia?: MediaItem[]) => Promise<void>;
  navigateToRoute: (route: NavigationRoute) => void;
  navigateToFolder: (path: string) => void;
  chooseAndOpenFolder: (targetRoute?: "videos" | "folders") => Promise<void>;
  selectFolder: (path: string) => Promise<void>;
  closePlayer: () => void;
  selectPlayerMedia: (media: PlayerMedia) => void;
  handleDirectMediaLoaded: (media: PlayerMedia) => void;
  handleBeforeRouteChange: (route: NavigationRoute) => void;
}

export function useNavigationCommands({
  selectedMedia,
  settingsRef,
  setCurrentFolder,
  clearStaleFolder,
  setSelectedMedia,
  setQueue,
  clearPlayer,
  persistSettings,
  onError,
}: UseNavigationCommandsOptions): NavigationCommandsController {
  const location = useLocation();
  const navigate = useNavigate();
  const handledExternalIdsRef = useRef(new Set<number>());

  const selectFolder = useCallback(async (path: string) => {
    const nextSettings = { ...settingsRef.current, lastFolder: path };
    setCurrentFolder(path);
    clearStaleFolder();
    try {
      await persistSettings(nextSettings);
    } catch (error: unknown) {
      onError(normalizeCommandError(error));
    }
  }, [clearStaleFolder, onError, persistSettings, setCurrentFolder, settingsRef]);

  const closeActivePlayer = useCallback(() => {
    if (!selectedMedia) return;
    void tauriPlaybackService.playbackClose().catch(() => undefined);
    clearPlayer();
  }, [clearPlayer, selectedMedia]);

  const navigateToRoute = useCallback((nextRoute: NavigationRoute) => {
    const resolvedRoute = nextRoute === "home" ? "videos" : nextRoute;
    closeActivePlayer();
    navigate(ROUTE_PATHS[resolvedRoute]);
    if (resolvedRoute === "videos") {
      void startLibraryScan().catch(() => undefined);
    }
  }, [closeActivePlayer, navigate]);

  const handleBeforeRouteChange = useCallback((nextRoute: NavigationRoute) => {
    closeActivePlayer();
    if (nextRoute === "videos") {
      void startLibraryScan().catch(() => undefined);
    }
  }, [closeActivePlayer]);

  const navigateToFolder = useCallback((path: string) => {
    void selectFolder(path);
    navigate(folderRoute(path));
  }, [navigate, selectFolder]);

  const openFolder = useCallback(async (
    path: string,
    targetRoute: "videos" | "folders" = "videos",
  ) => {
    await listDirectory(path, directoryOptions(settingsRef.current));
    await selectFolder(path);
    navigate(targetRoute === "folders" ? folderRoute(path) : ROUTE_PATHS.videos);
  }, [navigate, selectFolder, settingsRef]);

  const chooseAndOpenFolder = useCallback(async (targetRoute?: "videos" | "folders") => {
    const path = await chooseFolder();
    if (path) {
      const currentRoute = routeFromPathname(location.pathname);
      await openFolder(path, targetRoute ?? (currentRoute === "folders" ? "folders" : "videos"));
    }
  }, [location.pathname, openFolder]);

  const openMedia = useCallback(async (media: MediaItem, playableMedia: MediaItem[] = [media]) => {
    setSelectedMedia(media);
    setQueue(playableMedia);
    navigate(playerRoute(media.canonicalPath), {
      state: playerNavigationState(`${location.pathname}${location.search}`),
    });

    const nextSettings = {
      ...settingsRef.current,
      lastOpenedMedia: media.canonicalPath,
    };
    try {
      await persistSettings(nextSettings);
    } catch (error: unknown) {
      onError(normalizeCommandError(error));
    }
  }, [location.pathname, location.search, navigate, onError, persistSettings, setQueue, setSelectedMedia, settingsRef]);

  const openFile = useCallback(async (path: string) => {
    const media = await readMediaMetadata(path);
    await openMedia(media, [media]);
  }, [openMedia]);

  const openExternalPath = useCallback(async (path: string) => {
    try {
      await listDirectory(path, directoryOptions(settingsRef.current));
      await selectFolder(path);
      navigate(folderRoute(path));
    } catch {
      await openFile(path);
    }
  }, [navigate, openFile, selectFolder, settingsRef]);

  const handleExternalFile = useCallback(async (event: ExternalFileOpenedEvent) => {
    if (handledExternalIdsRef.current.has(event.id)) return;
    handledExternalIdsRef.current.add(event.id);
    try {
      if (event.error) throw event.error;
      await openExternalPath(event.path);
    } catch (error: unknown) {
      onError(normalizeCommandError(error));
    } finally {
      await ackExternalFileOpen(event.id).catch(() => undefined);
    }
  }, [onError, openExternalPath]);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    void onExternalFileOpened((event) => {
      if (cancelled) return;
      void handleExternalFile(event);
    }).then((nextUnsubscribe) => {
      if (cancelled) nextUnsubscribe();
      else unsubscribe = nextUnsubscribe;
    }).catch(() => undefined);

    void readyExternalFileOpen()
      .then((requests) => {
        if (!cancelled) {
          for (const request of requests) void handleExternalFile(request);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [handleExternalFile]);

  const closePlayer = useCallback(() => {
    clearPlayer();
    navigate(playerReturnTo(location.state));
  }, [clearPlayer, location.state, navigate]);

  const selectPlayerMedia = useCallback((media: PlayerMedia) => {
    setSelectedMedia(media);
    navigate(playerRoute(media.canonicalPath), {
      replace: true,
      state: location.state,
    });
  }, [location.state, navigate, setSelectedMedia]);

  const handleDirectMediaLoaded = useCallback((media: PlayerMedia) => {
    setSelectedMedia(media);
    const nextSettings = {
      ...settingsRef.current,
      lastOpenedMedia: media.canonicalPath,
    };
    void persistSettings(nextSettings).catch((error: unknown) => {
      onError(normalizeCommandError(error));
    });
  }, [onError, persistSettings, setSelectedMedia, settingsRef]);

  return {
    isPlayerRoute: location.pathname === "/player",
    openFolder,
    openFile,
    openMedia,
    navigateToRoute,
    navigateToFolder,
    chooseAndOpenFolder,
    selectFolder,
    closePlayer,
    selectPlayerMedia,
    handleDirectMediaLoaded,
    handleBeforeRouteChange,
  };
}
