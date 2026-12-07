import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useAtomValue, useStore } from "jotai";
import { lastPlayedTargetsAtom } from "../../app/state/appAtoms";
import { createPortal } from "react-dom";
import { TopBarContentContext } from "../../components/layout/TopBarContentContext";
import type {
  AppSettings,
  DirectoryEntry,
  FolderItem,
  MediaItem,
} from "../../types";
import { FolderGrid } from "./FolderGrid";
import {
  LibraryEmptyState,
  type LibraryEmptyStateKind,
} from "./LibraryEmptyState";
import { LibraryErrorState } from "./LibraryErrorState";
import { LibraryLoadingState } from "./LibraryLoadingState";
import { LibraryToolbar } from "./LibraryToolbar";
import { MediaGrid } from "./MediaGrid";
import { MediaList } from "./MediaList";
import { directFolderForMedia, folderKey, groupMediaByDirectFolder } from "./mediaGrouping";
import { sortDirectoryEntries } from "./librarySelectors";
import { displayFolderName, formatDuration } from "./libraryFormatters";
import { LibraryIcon } from "./libraryIcons";
import type { LibraryRouteContext, RecycledFolder } from "./libraryTypes";
import { libraryScrollOffsetAtom, libraryVideoScrollOffsetAtom, playbackBrowseViewAtom } from "./libraryState";
import { useLibraryController } from "./useLibraryController";
import { useMediaActions } from "./useMediaActions";
import { MediaActions } from "./MediaActions";
import { FolderActions } from "./FolderActions";
import { buttonAnchor, contextMenuTrigger, type MenuAnchor } from "./contextMenuTrigger";
import { IconButton } from "../../components/ui/IconButton";
import { Ellipsis } from "lucide-react";

export interface LibraryViewProps {
  /** Path returned by the composition layer; React treats it as opaque. */
  initialFolderPath?: string | null;
  /** Opens a media item and supplies the visible ordered video queue. */
  onOpenMedia: (media: MediaItem, playableMedia: MediaItem[]) => void;
  /** Updates the app's current folder when a card or breadcrumb is opened. */
  onSelectFolder: (path: string) => void;
  onFolderRecycled?: (folder: RecycledFolder) => void;
  /** Optional route context supplied by the app shell. */
  routeContext?: LibraryRouteContext;
  /** When true, Library renders the catalog indexed across all mounted drives. */
  globalLibrary?: boolean;
  /** Opens the native folder picker owned by the composition layer. */
  onChooseFolder?: () => void;
  /** Opens a folder from the global video catalog. */
  onOpenVideoFolder?: (path: string) => void;
  /** Media IDs whose playback has reached completion. */
  completedMediaIds?: ReadonlySet<string>;
  settings: AppSettings;
  onSettingsChange: (changes: Partial<AppSettings>) => void;
}

function isFolderEntry(
  entry: DirectoryEntry,
): entry is Extract<DirectoryEntry, { kind: "folder" }> {
  return entry.kind === "folder";
}

function isMediaEntry(
  entry: DirectoryEntry,
): entry is Extract<DirectoryEntry, { kind: "media" }> {
  return entry.kind === "media";
}

function emptyStateKind(
  path: string | null,
  snapshotEntries: readonly DirectoryEntry[],
  visibleEntries: readonly DirectoryEntry[],
  query: string,
  routeContext: LibraryRouteContext,
  globalLibrary: boolean,
): LibraryEmptyStateKind {
  if (globalLibrary) {
    if (
      query.trim().length > 0 &&
      snapshotEntries.length > 0 &&
      visibleEntries.length === 0
    ) {
      return "library-no-matches";
    }
    return "no-videos-found";
  }
  if (!path) return "no-folder-selected";
  if (snapshotEntries.length === 0) return "folder-empty";
  if (query.trim().length > 0 && visibleEntries.length === 0) {
    return "query-no-matches";
  }
  if (
    routeContext === "videos" &&
    visibleEntries.every((entry) => entry.kind !== "media")
  ) {
    return "no-supported-media";
  }
  if (visibleEntries.length === 0) return "no-supported-media";
  return "folder-empty";
}

export function LibraryView(props: LibraryViewProps) {
  const browseButtonRef = useRef<HTMLButtonElement>(null);
  const restoreBrowseFocus = useRef(false);
  useLayoutEffect(() => {
    if (restoreBrowseFocus.current) {
      browseButtonRef.current?.focus();
      restoreBrowseFocus.current = false;
    }
  }, [props.settings.libraryBrowseMode]);
  return <LibraryContent key={props.globalLibrary ? props.settings.libraryBrowseMode ?? "folders" : "directory"}
    {...props} browseButtonRef={browseButtonRef} onSettingsChange={(changes) => {
      if (changes.libraryBrowseMode && changes.libraryBrowseMode !== props.settings.libraryBrowseMode) {
        restoreBrowseFocus.current = document.activeElement === browseButtonRef.current;
      }
      props.onSettingsChange(changes);
    }} />;
}

function LibraryContent({
  initialFolderPath = null,
  onOpenMedia,
  onSelectFolder,
  onFolderRecycled,
  routeContext = "folders",
  globalLibrary = false,
  onChooseFolder,
  onOpenVideoFolder,
  completedMediaIds,
  settings,
  onSettingsChange,
  browseButtonRef,
}: LibraryViewProps & { browseButtonRef: RefObject<HTMLButtonElement | null> }) {
  const topBarContent = useContext(TopBarContentContext);
  const libraryScrollRef = useRef<HTMLDivElement>(null);
  const mediaScrollRef = useRef<HTMLDivElement>(null);
  const libraryOffsetAtOpen = useRef<number | null>(null);
  const store = useStore();
  const allVideos = globalLibrary && settings.libraryBrowseMode === "all";
  const scrollOffsetAtom = allVideos ? libraryVideoScrollOffsetAtom : libraryScrollOffsetAtom;
  const [initialScrollOffset] = useState(() => globalLibrary ? store.get(scrollOffsetAtom) : 0);
  const initialScope = globalLibrary ? "library" : initialFolderPath ? `${routeContext}:${folderKey(initialFolderPath)}` : null;
  const [returnView] = useState(() => {
    const saved = store.get(playbackBrowseViewAtom);
    return saved?.scope === initialScope ? saved : null;
  });
  const pendingRestore = useRef(returnView);
  useLayoutEffect(() => {
    const scrollRoot = libraryScrollRef.current;
    if (!globalLibrary || !scrollRoot) return;
    return () => store.set(scrollOffsetAtom, libraryOffsetAtOpen.current ?? scrollRoot.scrollTop);
  }, [globalLibrary, scrollOffsetAtom, store]);

  const controller = useLibraryController({
    initialFolderPath,
    initialFolderQuery: globalLibrary ? undefined : returnView?.query,
    initialFolderSnapshot: returnView?.snapshot ?? undefined,
    initialThumbnails: returnView?.thumbnails,
    routeContext,
    globalLibrary,
    settings,
    onSettingsChange,
  });
  const folderScope = !globalLibrary && controller.path ? `${routeContext}:${folderKey(controller.path)}` : null;
  const scope = globalLibrary ? "library" : folderScope;
  const savedView = pendingRestore.current?.scope === scope &&
    pendingRestore.current.query === controller.query ? pendingRestore.current : null;
  const mediaOffset = allVideos ? initialScrollOffset : folderScope ? savedView?.mediaOffset ?? 0 : undefined;
  const measurementScope = folderScope ? `${folderScope}:${controller.query}` : undefined;

  const { latest, byFolder } = useAtomValue(lastPlayedTargetsAtom);
  const lastPlayedFolderKey = latest ? directFolderForMedia(latest.media.canonicalPath).key : undefined;
  const folderTarget = controller.path ? byFolder.get(folderKey(controller.path)) : undefined;
  const target = globalLibrary ? latest : folderTarget;
  const playLabel = target && (target.playback.positionMs > 0
    ? `Resume ${target.media.fileName} at ${formatDuration(target.playback.positionMs)}`
    : `Play ${target.media.fileName}`);

  const folders = useMemo<FolderItem[]>(
    () => controller.visibleEntries.filter(isFolderEntry).map((entry) => entry),
    [controller.visibleEntries],
  );
  const media = useMemo<MediaItem[]>(
    () =>
      controller.visibleEntries
        .filter(isMediaEntry)
        .map((entry) => entry.media),
    [controller.visibleEntries],
  );
  const videoFolders = useMemo(() => {
    if (!globalLibrary || allVideos) return [];
    const grouped = groupMediaByDirectFolder(media).map<FolderItem>((group) => ({
      kind: "folder",
      name: group.folderName,
      canonicalPath: group.folderPath ?? group.key,
      modifiedAt: null,
      mediaCount: group.media.length,
    }));
    return controller.sortField === "name"
      ? sortDirectoryEntries(grouped, "name", controller.sortDirection)
      : grouped;
  }, [allVideos, globalLibrary, media, controller.sortField, controller.sortDirection]);

  const navigateToFolder = useCallback(
    (path: string) => {
      controller.navigateTo(path);
      onSelectFolder(path);
    },
    [controller.navigateTo, onSelectFolder],
  );

  const handleOpenFolder = useCallback(
    (folder: FolderItem) => {
      navigateToFolder(folder.canonicalPath);
    },
    [navigateToFolder],
  );

  const rememberPlaybackPosition = useCallback(() => {
    if (globalLibrary) {
      libraryOffsetAtOpen.current = libraryScrollRef.current?.scrollTop ?? 0;
    }
    if (scope) {
      store.set(playbackBrowseViewAtom, {
        scope,
        query: controller.query,
        mediaOffset: mediaScrollRef.current?.scrollTop ?? 0,
        pageOffset: libraryScrollRef.current?.closest("main")?.scrollTop ?? 0,
        snapshot: globalLibrary ? null : controller.snapshot,
        thumbnails: controller.cachedThumbnails,
      });
    }
  }, [controller.cachedThumbnails, controller.query, controller.snapshot, globalLibrary, scope, store]);

  const handleOpenMedia = useCallback((mediaItem: MediaItem) => {
    rememberPlaybackPosition();
    onOpenMedia(mediaItem, controller.playableMedia);
  }, [controller.playableMedia, onOpenMedia, rememberPlaybackPosition]);

  const handleOpenVideoFolder = useCallback(
    (folder: FolderItem) => {
      if (onOpenVideoFolder) {
        onOpenVideoFolder(folder.canonicalPath);
        return;
      }

      navigateToFolder(folder.canonicalPath);
    },
    [navigateToFolder, onOpenVideoFolder],
  );

  const mediaActions = useMediaActions({
    media,
    folders: globalLibrary ? videoFolders : folders,
    scope: controller.path,
    onOpen: handleOpenMedia,
    onRefresh: controller.retry,
  });

  const emptyKind = emptyStateKind(
    controller.path,
    controller.snapshot?.entries ?? [],
    controller.visibleEntries,
    controller.query,
    routeContext,
    globalLibrary,
  );
  const hasVisibleEntries = controller.visibleEntries.length > 0;
  const showInitialLoading =
    !controller.snapshot &&
    (controller.status === "loading" ||
      (globalLibrary && controller.status === "idle") ||
      (Boolean(controller.path) && !controller.preferencesReady));
  const showEntries =
    (globalLibrary && Boolean(controller.snapshot)) ||
    controller.status === "ready" ||
    (!globalLibrary && controller.status === "idle" && !controller.path);
  useLayoutEffect(() => {
    if (!savedView || !showEntries || !hasVisibleEntries) return;
    if (!globalLibrary) {
      const page = libraryScrollRef.current?.closest("main");
      if (page) page.scrollTop = savedView.pageOffset;
    }
    pendingRestore.current = null;
    if (store.get(playbackBrowseViewAtom) === savedView) store.set(playbackBrowseViewAtom, null);
  }, [globalLibrary, hasVisibleEntries, savedView, showEntries, store]);
  const title = globalLibrary
    ? "Library"
    : routeContext === "videos"
      ? "Videos"
      : "Folders";
  const lastBreadcrumbName = controller.snapshot?.breadcrumbs.length
    ? controller.snapshot.breadcrumbs[
        controller.snapshot.breadcrumbs.length - 1
      ]?.name
    : null;
  const folderName = displayFolderName(controller.path) || displayFolderName(lastBreadcrumbName);
  const pageTitle = globalLibrary ? "Library" : folderName || "Choose a folder";
  const showPageHeader = globalLibrary || routeContext !== "videos";
  const fillAvailableHeight = !globalLibrary && routeContext === "videos";
  const filtering = Boolean(controller.query.trim());
  const scanning = globalLibrary && controller.scanProgress && !controller.scanProgress.completed;
  const count = filtering ? controller.visibleEntries.length : controller.snapshot?.totalEntries;
  let countLabel = "";
  if (count !== undefined) {
    if (globalLibrary && !allVideos && count > 0) {
      const folderCount = videoFolders.length;
      countLabel = folderCount + (folderCount === 1 ? " folder" : " folders") +
        " · " + count + (filtering ? " matching" : "") + (count === 1 ? " video" : " videos");
    } else if (filtering) countLabel = count + (count === 1 ? " match" : " matches");
    else if (globalLibrary) countLabel = count + (count === 1 ? " video" : " videos");
    else countLabel = count + (count === 1 ? " entry" : " entries");
  }

  const openCurrentMenu = (anchor: MenuAnchor) => {
    if (!controller.path) return;
    mediaActions.openFolderMenu({ ...anchor, current: true,
      folder: { kind: "folder", name: pageTitle, canonicalPath: controller.path, modifiedAt: null } });
  };
  const pageHeader = (
    <div className="flex min-w-0 items-center gap-2">
      <h1 className={showPageHeader ? "truncate text-xl font-semibold" : "truncate text-lg font-semibold tracking-[-0.02em]"} title={pageTitle}>{pageTitle}</h1>
      {!globalLibrary && controller.path && <IconButton size="sm" label={`Folder actions for ${pageTitle}`}
        {...contextMenuTrigger(openCurrentMenu)}
        aria-expanded={Boolean(mediaActions.folderMenu?.current)}
        onClick={(event) => openCurrentMenu(buttonAnchor(event.currentTarget))}>
        <Ellipsis size={18} aria-hidden="true" />
      </IconButton>}
      {showPageHeader && <span className="ml-auto shrink-0 text-sm tabular-nums text-luna-muted" role="status">{countLabel}</span>}
    </div>
  );

  return (
    <section
      className={"flex flex-col text-luna-text " +
        (globalLibrary || fillAvailableHeight ? "min-h-0 flex-1" : "min-h-full") + " px-4 py-4 sm:px-6 lg:px-8"}
      aria-label={showPageHeader ? title : pageTitle}
    >
      <div
        className={
          globalLibrary
            ? "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto [overflow-anchor:none]" + (target ? " pb-20" : "")
            : fillAvailableHeight
            ? "flex min-h-0 flex-1 flex-col gap-4"
            : "flex flex-col gap-4" + (target ? " pb-20" : "")
        }
        ref={libraryScrollRef}
      >
        {(globalLibrary || fillAvailableHeight) && topBarContent ? createPortal(pageHeader, topBarContent) : pageHeader}

        <LibraryToolbar
          globalLibrary={globalLibrary}
          browseButtonRef={browseButtonRef}
          browseMode={settings.libraryBrowseMode}
          onBrowseModeChange={(libraryBrowseMode) => onSettingsChange({ libraryBrowseMode })}
          density={controller.density}
          onDensityChange={controller.setDensity}
          onQueryChange={controller.setQuery}
          onSortDirectionChange={controller.setSortDirection}
          onSortFieldChange={controller.setSortField}
          onThumbnailSizeChange={controller.setThumbnailSize}
          onViewModeChange={controller.setViewMode}
          query={controller.query}
          sortDirection={controller.sortDirection}
          sortField={controller.sortField}
          thumbnailSize={controller.thumbnailSize}
          viewMode={controller.viewMode}
        />

        {!showPageHeader && filtering && <p className="text-sm text-luna-muted" role="status">{countLabel}</p>}
        <MediaActions actions={mediaActions} />
        <FolderActions key={controller.path} menu={mediaActions.folderMenu} closeMenu={mediaActions.closeMenu}
          open={globalLibrary ? handleOpenVideoFolder : handleOpenFolder} reveal={mediaActions.reveal}
          onRecycled={(folder) => {
            onFolderRecycled?.(folder);
            if (!folder.wasOpen) controller.retry();
          }} />

        <div className={fillAvailableHeight ? "flex min-h-0 flex-1 flex-col gap-4" : "min-h-0 flex-1 space-y-4"}>
          {!globalLibrary && controller.status === "loading" && controller.snapshot ? (
            <LibraryLoadingState compact />
          ) : null}

          {scanning && !showInitialLoading ? (
            <LibraryLoadingState
              compact
              globalScan
              progress={controller.scanProgress}
            />
          ) : null}

          {showInitialLoading ? (
            <LibraryLoadingState
              globalScan={globalLibrary}
              progress={controller.scanProgress}
            />
          ) : null}

          {controller.status === "error" && controller.error ? (
            <LibraryErrorState
              error={controller.error}
              onChooseFolder={onChooseFolder}
              onRetry={controller.retry}
            />
          ) : null}

          {showEntries && !hasVisibleEntries && controller.status !== "error" && !(scanning && emptyKind === "no-videos-found") ? (
            <LibraryEmptyState
              kind={emptyKind}
              onChooseFolder={onChooseFolder}
            />
          ) : null}

          {showEntries && hasVisibleEntries ? (
            <div className={fillAvailableHeight ? "flex min-h-0 flex-1 flex-col gap-5" : "space-y-5"}>
              {globalLibrary && !allVideos ? (
                <FolderGrid
                  density={controller.density}
                  hideHeading
                  folders={videoFolders}
                  lastPlayedFolderKey={lastPlayedFolderKey}
                  thumbnailSize={controller.thumbnailSize}
                  initialScrollOffset={initialScrollOffset}
                  onOpenFolder={handleOpenVideoFolder}
                  onContextMenu={mediaActions.openFolderMenu}
                  scrollRootRef={libraryScrollRef}
                  viewMode={controller.viewMode}
                />
              ) : (
                <>
                  {controller.viewMode === "list" ? (
                    <FolderGrid
                      density={controller.density}
                      folders={folders}
                      lastPlayedFolderKey={lastPlayedFolderKey}
                      thumbnailSize={controller.thumbnailSize}
                      onOpenFolder={handleOpenFolder}
                      onContextMenu={mediaActions.openFolderMenu}
                      scrollRootRef={
                        globalLibrary ? libraryScrollRef : undefined
                      }
                      viewMode='list'
                    />
                  ) : (
                    <FolderGrid
                      density={controller.density}
                      folders={folders}
                      lastPlayedFolderKey={lastPlayedFolderKey}
                      thumbnailSize={controller.thumbnailSize}
                      onOpenFolder={handleOpenFolder}
                      onContextMenu={mediaActions.openFolderMenu}
                      scrollRootRef={
                        globalLibrary ? libraryScrollRef : undefined
                      }
                      viewMode='grid'
                    />
                  )}

                  {controller.viewMode === "list" ? (
                    <MediaList
                      lastPlayedMediaId={target?.media.id}
                      initialScrollOffset={mediaOffset}
                      mediaScrollRef={mediaScrollRef}
                      measurementScope={measurementScope}
                      showFolderContext={allVideos}
                      fillAvailableHeight={fillAvailableHeight}
                      {...mediaActions.cardInteractions}
                      density={controller.density}
                      getThumbnailState={controller.getThumbnailState}
                      media={media}
                      onOpenMedia={handleOpenMedia}
                      onRequestThumbnail={controller.requestThumbnail}
                      scrollRootRef={
                        globalLibrary ? libraryScrollRef : undefined
                      }
                      completedMediaIds={completedMediaIds}
                    />
                  ) : (
                    <MediaGrid
                      lastPlayedMediaId={target?.media.id}
                      initialScrollOffset={mediaOffset}
                      mediaScrollRef={mediaScrollRef}
                      measurementScope={measurementScope}
                      showFolderContext={allVideos}
                      fillAvailableHeight={fillAvailableHeight}
                      {...mediaActions.cardInteractions}
                      density={controller.density}
                      getThumbnailState={controller.getThumbnailState}
                      media={media}
                      onOpenMedia={handleOpenMedia}
                      onRequestThumbnail={controller.requestThumbnail}
                      scrollRootRef={
                        globalLibrary ? libraryScrollRef : undefined
                      }
                      thumbnailSize={controller.thumbnailSize}
                      completedMediaIds={completedMediaIds}
                      viewMode='grid'
                    />
                  )}
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
      {target && (
        <button
          type="button"
          aria-label={playLabel}
          title={playLabel}
          className="fixed bottom-5 right-5 z-20 grid size-14 place-items-center rounded-full bg-luna-accent text-luna-on-accent shadow-lg transition-colors hover:bg-luna-accent-strong focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-luna-accent sm:bottom-6 sm:right-8"
          onClick={() => {
            const queue = controller.playableMedia;
            rememberPlaybackPosition();
            onOpenMedia(target.media, queue.some((item) => item.id === target.media.id) ? queue : [target.media]);
          }}
        >
          <LibraryIcon name="play" size={24} fill="currentColor" />
        </button>
      )}
    </section>
  );
}

export default LibraryView;
