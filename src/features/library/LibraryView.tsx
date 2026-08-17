import { useCallback, useMemo, useRef } from "react";
import type { AppSettings, DirectoryEntry, FolderItem, MediaItem } from "../../types";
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
import type { LibraryRouteContext } from "./libraryTypes";
import { useLibraryController } from "./useLibraryController";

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
    if (query.trim().length > 0 && snapshotEntries.length > 0 && visibleEntries.length === 0) {
      return "query-no-matches";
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

export function LibraryView({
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
}: LibraryViewProps) {
  const libraryScrollRef = useRef<HTMLDivElement>(null);
  const controller = useLibraryController({
    initialFolderPath,
    routeContext,
    globalLibrary,
    settings,
    onSettingsChange,
  });

  const folders = useMemo<FolderItem[]>(
    () =>
      controller.visibleEntries
        .filter(isFolderEntry)
        .map((entry) => entry),
    [controller.visibleEntries],
  );
  const media = useMemo<MediaItem[]>(
    () =>
      controller.visibleEntries
        .filter(isMediaEntry)
        .map((entry) => entry.media),
    [controller.visibleEntries],
  );
  const mediaGroups = useMemo(
    () => (globalLibrary ? groupMediaByDirectFolder(media) : undefined),
    [globalLibrary, media],
  );
  const videoFolders = useMemo<FolderItem[]>(
    () => mediaGroups?.map((group) => ({
      kind: "folder",
      name: group.folderName,
      canonicalPath: group.folderPath ?? group.key,
      modifiedAt: null,
      mediaCount: group.media.length,
    })) ?? [],
    [mediaGroups],
  );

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
      onOpenMedia(
        mediaItem,
        controller.playableMedia,
      );
    },
    [controller.playableMedia, onOpenMedia],
  );

  const handleOpenVideoFolder = useCallback((folder: FolderItem) => {
    if (onOpenVideoFolder) {
      onOpenVideoFolder(folder.canonicalPath);
      return;
    }

    navigateToFolder(folder.canonicalPath);
  }, [navigateToFolder, onOpenVideoFolder]);

  const emptyKind = emptyStateKind(
    controller.path,
    controller.snapshot?.entries ?? [],
    controller.visibleEntries,
    controller.query,
    routeContext,
    globalLibrary,
  );
  const hasVisibleEntries = controller.visibleEntries.length > 0;
  const showInitialLoading = !controller.snapshot &&
    (controller.status === "loading" ||
      (Boolean(controller.path) && !controller.preferencesReady));
  const showEmptyState = controller.status === "ready" ||
    (controller.status === "idle" && !controller.path);
  const title = globalLibrary
    ? "Library"
    : routeContext === "videos"
    ? "Videos"
    : "Folders";
  const folderName =
    controller.snapshot && controller.snapshot.breadcrumbs.length > 0
      ? controller.snapshot
        .breadcrumbs[controller.snapshot.breadcrumbs.length - 1]?.name
      : controller.path;
  const pageTitle = globalLibrary ? "Choose a folder" : folderName ?? "Choose a folder";

  return (
    <section
      className="flex min-h-full flex-col text-[var(--luna-text)]"
      aria-label={title}
    >
      <div
        className={globalLibrary
          ? "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto"
          : "flex flex-col gap-4"}
        ref={libraryScrollRef}
      >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--luna-accent)]">
            {title}
          </p>
          <h1
            className="mt-1 truncate text-2xl font-semibold tracking-tight"
            title={pageTitle}
          >
            {pageTitle}
          </h1>
        </div>
        {controller.snapshot
          ? (
            <p className="text-xs text-[var(--luna-muted)]">
              {globalLibrary
                ? `${controller.snapshot.totalEntries} ${controller.snapshot.totalEntries === 1 ? "video" : "videos"}`
                : `${controller.snapshot.totalEntries} ${controller.snapshot.totalEntries === 1 ? "entry" : "entries"}`}
            </p>
          )
          : null}
      </div>

      <LibraryToolbar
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

      <div className="min-h-0 flex-1 space-y-4">
        {controller.status === "loading" && controller.snapshot
          ? <LibraryLoadingState compact />
          : null}

        {globalLibrary && controller.scanProgress && !controller.scanProgress.completed
          ? <LibraryLoadingState
            compact
            globalScan
            progress={controller.scanProgress}
          />
          : null}

        {showInitialLoading
          ? <LibraryLoadingState globalScan={globalLibrary} progress={controller.scanProgress} />
          : null}

        {controller.status === "error" && controller.error
          ? (
            <LibraryErrorState
              error={controller.error}
              onChooseFolder={onChooseFolder}
              onRetry={controller.retry}
            />
          )
          : null}

        {showEmptyState && !hasVisibleEntries
          ? (
            <LibraryEmptyState
              kind={emptyKind}
              onChooseFolder={onChooseFolder}
              onClearQuery={() => controller.setQuery("")}
              query={controller.query}
            />
          )
          : null}

        {showEmptyState && hasVisibleEntries
          ? (
            <div className="space-y-5">
              {globalLibrary
                ? (
                  <FolderGrid
                    density={controller.density}
                    folders={videoFolders}
                    onOpenFolder={handleOpenVideoFolder}
                    scrollRootRef={globalLibrary ? libraryScrollRef : undefined}
                    viewMode={controller.viewMode}
                  />
                )
                : (
                  <>
                    {controller.viewMode === "list"
                      ? (
                        <FolderGrid
                          density={controller.density}
                          folders={folders}
                          onOpenFolder={handleOpenFolder}
                          scrollRootRef={globalLibrary ? libraryScrollRef : undefined}
                          viewMode="list"
                        />
                      )
                      : (
                        <FolderGrid
                          density={controller.density}
                          folders={folders}
                          onOpenFolder={handleOpenFolder}
                          scrollRootRef={globalLibrary ? libraryScrollRef : undefined}
                          viewMode="grid"
                        />
                      )}

                    {controller.viewMode === "list"
                      ? (
                        <MediaList
                          density={controller.density}
                          getThumbnailState={controller.getThumbnailState}
                          media={media}
                          onOpenMedia={handleOpenMedia}
                          onRequestThumbnail={controller.requestThumbnail}
                          scrollRootRef={globalLibrary ? libraryScrollRef : undefined}
                          completedMediaIds={completedMediaIds}
                        />
                      )
                      : (
                        <MediaGrid
                          density={controller.density}
                          getThumbnailState={controller.getThumbnailState}
                          media={media}
                          onOpenMedia={handleOpenMedia}
                          onRequestThumbnail={controller.requestThumbnail}
                          scrollRootRef={globalLibrary ? libraryScrollRef : undefined}
                          thumbnailSize={controller.thumbnailSize}
                          completedMediaIds={completedMediaIds}
                          viewMode="grid"
                        />
                      )}
                  </>
                )}
            </div>
          )
          : null}
      </div>
      </div>
    </section>
  );
}

export default LibraryView;
