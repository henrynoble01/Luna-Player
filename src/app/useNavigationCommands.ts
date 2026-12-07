import { useCallback, useEffect, useRef } from "react";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { folderKey } from "../features/library/mediaGrouping";
import type { RecycledFolder } from "../features/library/libraryTypes";
import { useLocation, useNavigate } from "react-router";

import { tauriPlaybackService } from "../features/player";
import type { PlayerMedia } from "../features/player";
import {
  ackExternalFileOpen,
  chooseFolder,
  listDirectory,
  onExternalFileOpened,
  readMediaMetadata,
  readyExternalFileOpen,
  startLibraryScan,
} from "../services/tauriApi";
import type { ExternalFileOpenedEvent, MediaItem, NavigationRoute } from "../types";
import { directoryOptions } from "./appConstants";
import {
  FOLDER_VIDEOS_PATH,
  folderRoute,
  folderVideosRoute,
  PLAYER_PATH,
  playerRoute,
  ROUTE_PATHS,
} from "./navigationPaths";
import { useCurrentNavigation } from "./useCurrentNavigation";
import {
  clearPlayerAtom,
  currentFolderAtom,
  persistSettingsChangesAtom,
  queueAtom,
  reportCommandErrorAtom,
  selectedMediaAtom,
  settingsAtom,
  staleFolderAtom,
} from "./state/appAtoms";
import {
  playerNavigationState,
  playerReturnTo,
} from "../features/player/playerNavigation";

export interface UseNavigationCommandsOptions {
  subscribeToExternalFileOpen?: boolean;
}

type FolderOpenTarget = "library" | "folderVideos" | "folders";

export interface NavigationCommandsController {
  isPlayerRoute: boolean;
  openFolder: (path: string, targetRoute?: FolderOpenTarget) => Promise<void>;
  openFile: (path: string) => Promise<void>;
  openMedia: (media: MediaItem, playableMedia?: MediaItem[]) => Promise<void>;
  navigateToRoute: (route: NavigationRoute) => void;
  navigateToFolder: (path: string) => void;
  handleFolderRecycled: (folder: RecycledFolder) => void;
  chooseAndOpenFolder: (targetRoute?: FolderOpenTarget) => Promise<void>;
  selectFolder: (path: string) => Promise<void>;
  closePlayer: () => void;
  selectPlayerMedia: (media: PlayerMedia) => void;
  handleDirectMediaLoaded: (media: PlayerMedia) => void;
  handleBeforeRouteChange: (route: NavigationRoute) => void;
}

export function useNavigationCommands({
  subscribeToExternalFileOpen = false,
}: UseNavigationCommandsOptions = {}): NavigationCommandsController {
  const location = useLocation();
  const navigate = useNavigate();
  const store = useStore();
  const currentNavigation = useCurrentNavigation();
  const handledExternalIdsRef = useRef(new Set<number>());
  const settings = useAtomValue(settingsAtom);
  const selectedMedia = useAtomValue(selectedMediaAtom);
  const setCurrentFolder = useSetAtom(currentFolderAtom);
  const setStaleFolder = useSetAtom(staleFolderAtom);
  const setSelectedMedia = useSetAtom(selectedMediaAtom);
  const setQueue = useSetAtom(queueAtom);
  const clearPlayer = useSetAtom(clearPlayerAtom);
  const persistSettings = useSetAtom(persistSettingsChangesAtom);
  const reportCommandError = useSetAtom(reportCommandErrorAtom);

  const selectFolder = useCallback(async (path: string | null) => {
    setCurrentFolder(path);
    setStaleFolder(null);
    try {
      await persistSettings({ lastFolder: path });
    } catch (error: unknown) {
      reportCommandError(error);
    }
  }, [persistSettings, reportCommandError, setCurrentFolder, setStaleFolder]);

  const closeActivePlayer = useCallback(() => {
    if (!selectedMedia) return;
    void tauriPlaybackService.playbackClose().catch(() => undefined);
    clearPlayer();
  }, [clearPlayer, selectedMedia]);

  const handleBeforeRouteChange = useCallback((nextRoute: NavigationRoute) => {
    closeActivePlayer();
    if (nextRoute === "library" && location.pathname !== FOLDER_VIDEOS_PATH) {
      void startLibraryScan().catch(() => undefined);
    }
  }, [closeActivePlayer, location.pathname]);

  const navigateToRoute = useCallback((nextRoute: NavigationRoute) => {
    const resolvedRoute = nextRoute === "home" ? "library" : nextRoute;
    handleBeforeRouteChange(resolvedRoute);
    navigate(ROUTE_PATHS[resolvedRoute]);
  }, [handleBeforeRouteChange, navigate]);

  const navigateToFolder = useCallback((path: string) => {
    void selectFolder(path);
    navigate(folderRoute(path));
  }, [navigate, selectFolder]);

  const handleFolderRecycled = useCallback(({ path, parent, wasOpen }: RecycledFolder) => {
    const saved = store.get(currentFolderAtom);
    const removed = folderKey(path);
    const savedKey = saved && folderKey(saved);
    if (wasOpen || savedKey === removed || savedKey?.startsWith(removed + "\\")) {
      void selectFolder(parent);
    }
    if (wasOpen) navigate(parent ? folderRoute(parent) : ROUTE_PATHS.library, { replace: true });
  }, [navigate, selectFolder, store]);

  const openFolder = useCallback(async (
    path: string,
    targetRoute: FolderOpenTarget = "library",
  ) => {
    await listDirectory(path, directoryOptions(settings));
    await selectFolder(path);
    const destination = targetRoute === "folders"
      ? folderRoute(path)
      : targetRoute === "folderVideos"
      ? folderVideosRoute(path)
      : ROUTE_PATHS.library;
    navigate(destination);
  }, [navigate, selectFolder, settings]);

  const chooseAndOpenFolder = useCallback(async (targetRoute?: FolderOpenTarget) => {
    const path = await chooseFolder();
    if (path) {
      await openFolder(
        path,
        targetRoute ??
          (currentNavigation.route === "folders" ? "folders" : "library"),
      );
    }
  }, [currentNavigation.route, openFolder]);

  const openMedia = useCallback(async (media: MediaItem, playableMedia: MediaItem[] = [media]) => {
    setSelectedMedia(media);
    setQueue(playableMedia);
    navigate(playerRoute(media.canonicalPath), {
      state: playerNavigationState(`${location.pathname}${location.search}`),
    });

    try {
      await persistSettings({ lastOpenedMedia: media.canonicalPath });
    } catch (error: unknown) {
      reportCommandError(error);
    }
  }, [location.pathname, location.search, navigate, persistSettings, reportCommandError, setQueue, setSelectedMedia]);

  const openFile = useCallback(async (path: string) => {
    const media = await readMediaMetadata(path);
    await openMedia(media, [media]);
  }, [openMedia]);

  const openExternalPath = useCallback(async (path: string) => {
    try {
      await listDirectory(path, directoryOptions(settings));
      await selectFolder(path);
      navigate(folderRoute(path));
    } catch {
      await openFile(path);
    }
  }, [navigate, openFile, selectFolder, settings]);

  const handleExternalFile = useCallback(async (event: ExternalFileOpenedEvent) => {
    if (handledExternalIdsRef.current.has(event.id)) return;
    handledExternalIdsRef.current.add(event.id);
    try {
      if (event.error) throw event.error;
      await openExternalPath(event.path);
    } catch (error: unknown) {
      reportCommandError(error);
    } finally {
      await ackExternalFileOpen(event.id).catch(() => undefined);
    }
  }, [openExternalPath, reportCommandError]);

  useEffect(() => {
    if (!subscribeToExternalFileOpen) return undefined;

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
  }, [handleExternalFile, subscribeToExternalFileOpen]);

  const closePlayer = useCallback(() => {
    const destination = playerReturnTo(location.state);
    // Commit the browsing route before clearing the selection so the outgoing
    // player cannot paint its empty loading state during the navigation.
    void navigate(destination, { flushSync: true });
    clearPlayer();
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
    setQueue((current) => current.some((item) => item.id === media.id && item.canonicalPath === media.canonicalPath)
      ? current : [media]);
    void persistSettings({ lastOpenedMedia: media.canonicalPath }).catch((error: unknown) => {
      reportCommandError(error);
    });
  }, [persistSettings, reportCommandError, setQueue, setSelectedMedia]);

  return {
    isPlayerRoute: location.pathname === PLAYER_PATH,
    openFolder,
    openFile,
    openMedia,
    navigateToRoute,
    navigateToFolder,
    handleFolderRecycled,
    chooseAndOpenFolder,
    selectFolder,
    closePlayer,
    selectPlayerMedia,
    handleDirectMediaLoaded,
    handleBeforeRouteChange,
  };
}
