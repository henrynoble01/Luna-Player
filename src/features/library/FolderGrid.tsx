import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useStore } from "jotai";
import type { Density, FolderItem, ViewMode } from "../../types";
import { FolderCard } from "./FolderCard";
import { libraryGridMeasurementsAtom } from "./libraryState";
import { useScrollMargin } from "./useScrollMargin";

export interface FolderGridProps {
  folders: FolderItem[];
  viewMode: ViewMode;
  density: Density;
  scrollRootRef?: RefObject<HTMLDivElement | null>;
  initialScrollOffset?: number;
  onOpenFolder: (folder: FolderItem) => void;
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

function columnCount(width: number, density: Density): number {
  const minimumCardWidth = density === "compact"
    ? 152
    : density === "large"
    ? 256
    : 204;
  return Math.max(
    1,
    Math.floor(Math.max(width, minimumCardWidth) / minimumCardWidth),
  );
}

function rowEstimate(viewMode: ViewMode, density: Density): number {
  if (viewMode === "list") {
    if (density === "compact") return 64;
    if (density === "large") return 88;
    return 72;
  }
  if (density === "compact") return 174;
  if (density === "large") return 250;
  return 216;
}

export function FolderGrid({
  folders,
  viewMode,
  density,
  scrollRootRef,
  initialScrollOffset,
  onOpenFolder,
}: FolderGridProps) {
  const localScrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollRef = scrollRootRef ?? localScrollRef;
  const store = useStore();
  const rememberScroll = initialScrollOffset !== undefined;
  const [savedMeasurements] = useState(() =>
    rememberScroll ? store.get(libraryGridMeasurementsAtom) : null,
  );
  const width = useElementWidth(scrollRef, savedMeasurements?.width);
  const scrollMargin = useScrollMargin(scrollRootRef, contentRef);
  const columns = columnCount(width, density);
  const layout = `${viewMode}:${density}:${columns}`;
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

  useEffect(() => {
    if (previousLayout.current === layout) return;
    previousLayout.current = layout;
    virtualizer.measure();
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
      <div className="flex items-center justify-between gap-3">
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
          ? "min-h-40"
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
                      onOpen={onOpenFolder}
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
                    className="absolute left-0 top-0 w-full px-1 pb-3"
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
                          key={folder.canonicalPath}
                          onOpen={onOpenFolder}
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
