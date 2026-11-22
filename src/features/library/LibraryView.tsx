import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useStore } from "jotai";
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
import { groupMediaByDirectFolder } from "./mediaGrouping";
import { sortDirectoryEntries } from "./librarySelectors";
import { displayFolderName } from "./libraryFormatters";
import type { LibraryRouteContext } from "./libraryTypes";
import { libraryScrollOffsetAtom, libraryVideoScrollOffsetAtom } from "./libraryState";
import { useLibraryController } from "./useLibraryController";
import { useMediaActions } from "./useMediaActions";
import { MediaActions } from "./MediaActions";

export interface LibraryViewProps {
  /** Path returned by the composition layer; React treats it as opaque. */
  initialFolderPath?: string | null;
  /** Opens a media item and supplies the visible ordered video queue. */
  onOpenMedia: (media: MediaItem, playableMedia: MediaItem[]) => void;
  /** Updates the app's current folder when a card or breadcrumb is opened. */
  onSelectFolder: (path: string) => void;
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
  const store = useStore();
  const allVideos = globalLibrary && settings.libraryBrowseMode === "all";
  const scrollOffsetAtom = allVideos ? libraryVideoScrollOffsetAtom : libraryScrollOffsetAtom;
  const [initialScrollOffset] = useState(() => globalLibrary ? store.get(scrollOffsetAtom) : 0);
  useLayoutEffect(() => {
    const scrollRoot = libraryScrollRef.current;
    if (!globalLibrary || !scrollRoot) return;
    return () => store.set(scrollOffsetAtom, scrollRoot.scrollTop);
  }, [globalLibrary, scrollOffsetAtom, store]);

  const controller = useLibraryController({
    initialFolderPath,
    routeContext,
    globalLibrary,
    settings,
    onSettingsChange,
  });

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

  const handleOpenMedia = useCallback(
    (mediaItem: MediaItem) => {
      onOpenMedia(mediaItem, controller.playableMedia);
    },
    [controller.playableMedia, onOpenMedia],
  );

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
  const folderName =
  displayFolderName(lastBreadcrumbName) || displayFolderName(controller.path);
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

  const pageHeader = showPageHeader && (
    <div className="flex items-baseline justify-between gap-4">
      <h1 className="truncate text-xl font-semibold" title={pageTitle}>{pageTitle}</h1>
      <span className="shrink-0 text-sm tabular-nums text-luna-muted" role="status">{countLabel}</span>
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
            ? "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto [overflow-anchor:none]"
            : fillAvailableHeight
            ? "flex min-h-0 flex-1 flex-col gap-4"
            : "flex flex-col gap-4"
        }
        ref={libraryScrollRef}
      >
        {globalLibrary && topBarContent ? createPortal(pageHeader, topBarContent) : pageHeader}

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
                  thumbnailSize={controller.thumbnailSize}
                  initialScrollOffset={initialScrollOffset}
                  onOpenFolder={handleOpenVideoFolder}
                  scrollRootRef={libraryScrollRef}
                  viewMode={controller.viewMode}
                />
              ) : (
                <>
                  {controller.viewMode === "list" ? (
                    <FolderGrid
                      density={controller.density}
                      folders={folders}
                      thumbnailSize={controller.thumbnailSize}
                      onOpenFolder={handleOpenFolder}
                      scrollRootRef={
                        globalLibrary ? libraryScrollRef : undefined
                      }
                      viewMode='list'
                    />
                  ) : (
                    <FolderGrid
                      density={controller.density}
                      folders={folders}
                      thumbnailSize={controller.thumbnailSize}
                      onOpenFolder={handleOpenFolder}
                      scrollRootRef={
                        globalLibrary ? libraryScrollRef : undefined
                      }
                      viewMode='grid'
                    />
                  )}

                  {controller.viewMode === "list" ? (
                    <MediaList
                      initialScrollOffset={allVideos ? initialScrollOffset : undefined}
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
                      initialScrollOffset={allVideos ? initialScrollOffset : undefined}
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
    </section>
  );
}

export default LibraryView;
