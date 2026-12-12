import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useStore } from "jotai";
import type { Density, FolderItem, ViewMode } from "../../types";
import { FolderCard, type FolderCardProps } from "./FolderCard";
import { gridColumnCount } from "./gridLayout";
import { folderKey } from "./mediaGrouping";
import { libraryGridMeasurementsAtom } from "./libraryState";
import { DEFAULT_LIBRARY_PREFERENCES } from "./libraryTypes";
import { useScrollMargin } from "./useScrollMargin";

export interface FolderGridProps {
  folders: FolderItem[];
  lastPlayedFolderKey?: string;
  hideHeading?: boolean;
  viewMode: ViewMode;
  density: Density;
  thumbnailSize?: number;
  scrollRootRef?: RefObject<HTMLDivElement | null>;
  initialScrollOffset?: number;
  onOpenFolder: (folder: FolderItem) => void;
  onContextMenu?: FolderCardProps["onContextMenu"];
}

function useElementWidth(ref: RefObject<HTMLDivElement | null>, initialWidth = 0): number {
  const [width, setWidth] = useState(initialWidth);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const update = () => setWidth(element.clientWidth);
    update();
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}

function rowEstimate(viewMode: ViewMode, density: Density): number {
  if (viewMode === "list") {
    if (density === "compact") return 64;
    if (density === "large") return 88;
    return 72;
  }
  if (density === "compact") return 76;
  if (density === "large") return 124;
  return 92;
}

export function FolderGrid({
  folders,
  lastPlayedFolderKey,
  hideHeading = false,
  viewMode,
  density,
  thumbnailSize = DEFAULT_LIBRARY_PREFERENCES.thumbnailSize,
  scrollRootRef,
  initialScrollOffset,
  onOpenFolder,
  onContextMenu,
}: FolderGridProps) {
  const localScrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollRef = scrollRootRef ?? localScrollRef;
  const store = useStore();
  const rememberScroll = initialScrollOffset !== undefined;
  const [savedMeasurements] = useState(() =>
    rememberScroll ? store.get(libraryGridMeasurementsAtom) : null,
  );
  const width = useElementWidth(contentRef, savedMeasurements?.width);
  const scrollMargin = useScrollMargin(scrollRootRef, contentRef);
  const columns = gridColumnCount(width, density, thumbnailSize);
  const layout = `${viewMode}:${density}:${columns}:${thumbnailSize}`;
  const previousLayout = useRef(layout);
  const rowCount = viewMode === "list"
    ? folders.length
    : Math.ceil(folders.length / columns);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    initialOffset: initialScrollOffset ?? 0,
    initialMeasurementsCache: savedMeasurements?.layout === layout ? savedMeasurements.rows : [],
    estimateSize: () => rowEstimate(viewMode, density),
    scrollMargin,
    getItemKey: (index) =>
      viewMode === "list"
        ? folders[index]?.canonicalPath ?? index
        : folders[index * columns]?.canonicalPath ?? index,
    overscan: 6,
  });

  useLayoutEffect(() => {
    if (previousLayout.current === layout) return;
    previousLayout.current = layout;
    virtualizer.measure();
    // Rebuild cached positions so resizeItem compares against the reset estimates.
    virtualizer.getVirtualItems();
    // Unchanged rows won't emit another resize event after the cache is cleared.
    // Restore their actual heights before painting the new layout.
    contentRef.current?.querySelectorAll<HTMLElement>("[data-index]").forEach((row) => {
      virtualizer.resizeItem(Number(row.dataset.index), row.getBoundingClientRect().height);
    });
  }, [layout, virtualizer]);

  useLayoutEffect(() => {
    if (!rememberScroll) return;
    // Reuse measured row heights so the virtualizer doesn't adjust the saved offset on return.
    return () => store.set(libraryGridMeasurementsAtom, {
      width,
      layout,
      rows: virtualizer.takeSnapshot(),
    });
  }, [layout, rememberScroll, store, virtualizer, width]);

  if (folders.length === 0) return null;

  const virtualRows = virtualizer.getVirtualItems();

  return (
    <section aria-labelledby="library-folders-heading" className="space-y-2">
      <div className={hideHeading ? "sr-only" : "flex items-center justify-between gap-3"}>
        <h2
          className="text-xs font-semibold uppercase tracking-[0.14em] text-luna-muted"
          id="library-folders-heading"
        >
          Folders{" "}
          <span className="font-normal text-luna-dim">
            ({folders.length})
          </span>
        </h2>
      </div>
      <div
        aria-label="Folders in this directory"
        className={scrollRootRef
          ? hideHeading ? "min-h-40" : "min-h-40 rounded-2xl border border-luna-border bg-luna-surface p-2"
          : "h-[min(52vh,34rem)] min-h-40 overflow-auto rounded-2xl border border-luna-border bg-luna-surface p-2"}
        ref={scrollRootRef ? undefined : localScrollRef}
        role="region"
      >
        {viewMode === "list"
          ? (
            <div ref={contentRef}>
              <ul
                className="relative m-0 list-none p-0"
                style={{ height: virtualizer.getTotalSize() }}
              >
                {virtualRows.map((row) => {
                const folder = folders[row.index];
                if (!folder) return null;
                return (
                  <li
                    className="absolute left-0 top-0 w-full pb-1"
                    data-index={row.index}
                    key={row.key}
                    ref={virtualizer.measureElement}
                    style={{
                      transform: "translateY(" + String(row.start - virtualizer.options.scrollMargin) + "px)",
                    }}
                  >
                    <FolderCard
                      density={density}
                      folder={folder}
                      lastPlayed={lastPlayedFolderKey !== undefined && folderKey(folder.canonicalPath) === lastPlayedFolderKey}
                      onOpen={onOpenFolder}
                      onContextMenu={onContextMenu}
                      viewMode="list"
                    />
                  </li>
                );
                })}
              </ul>
            </div>
          )
          : (
            <div
              ref={contentRef}
              className="relative"
              role="list"
              style={{ height: virtualizer.getTotalSize() }}
            >
              {virtualRows.map((row) => {
                const rowFolders = folders.slice(
                  row.index * columns,
                  row.index * columns + columns,
                );
                return (
                  <div
                    className="absolute left-0 top-0 w-full pb-3"
                    data-index={row.index}
                    key={row.key}
                    role="listitem"
                    ref={virtualizer.measureElement}
                    style={{
                      transform: "translateY(" + String(row.start - virtualizer.options.scrollMargin) + "px)",
                    }}
                  >
                    <div
                      className="grid gap-3"
                      style={{
                        gridTemplateColumns: "repeat(" + String(columns) +
                          ", minmax(0, 1fr))",
                      }}
                    >
                      {rowFolders.map((folder) => (
                        <FolderCard
                          density={density}
                          folder={folder}
                          lastPlayed={lastPlayedFolderKey !== undefined && folderKey(folder.canonicalPath) === lastPlayedFolderKey}
                          key={folder.canonicalPath}
                          onOpen={onOpenFolder}
                          onContextMenu={onContextMenu}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
      </div>
    </section>
  );
}
