import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useStore } from "jotai";
import { folderMediaMeasurementsAtom, libraryMediaMeasurementsAtom } from "./libraryState";
import type { Density, MediaItem, ViewMode } from "../../types";
import { MediaCard, type MediaCardInteractions } from "./MediaCard";
import { LibraryIcon } from "./libraryIcons";
import type { MediaGroup } from "./mediaGrouping";
import { formatDisplayPath } from "./libraryFormatters";
import type { ThumbnailState } from "./libraryTypes";
import { useScrollMargin } from "./useScrollMargin";
import { gridColumnCount } from "./gridLayout";

export interface MediaGridProps extends MediaCardInteractions {
  media: MediaItem[];
  viewMode: ViewMode;
  density: Density;
  thumbnailSize?: number;
  groups?: MediaGroup[];
  scrollRootRef?: RefObject<HTMLDivElement | null>;
  mediaScrollRef?: RefObject<HTMLDivElement | null>;
  measurementScope?: string;
  onOpenMedia: (media: MediaItem) => void;
  onRequestThumbnail: (media: MediaItem) => Promise<unknown>;
  getThumbnailState: (media: MediaItem) => ThumbnailState;
  completedMediaIds?: ReadonlySet<string>;
  lastPlayedMediaId?: string;
  selectedMediaIds?: ReadonlySet<string>;
  fillAvailableHeight?: boolean;
  initialScrollOffset?: number;
  showFolderContext?: boolean;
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

function rowEstimate(density: Density): number {
  if (density === "compact") return 174;
  if (density === "large") return 302;
  return 252;
}

type GridRow =
  | { type: "group"; key: string; group: MediaGroup }
  | { type: "media"; key: string; media: MediaItem[] };

function buildRows(
  media: readonly MediaItem[],
  columns: number,
  groups: readonly MediaGroup[] | undefined,
): GridRow[] {
  if (!groups) {
    const rows: GridRow[] = [];
    for (let index = 0; index < media.length; index += columns) {
      rows.push({
        type: "media",
        key: `media-row-${index}`,
        media: media.slice(index, index + columns),
      });
    }
    return rows;
  }

  return groups.flatMap((group) => {
    const rows: GridRow[] = [
      { type: "group", key: `group-${group.key}`, group },
    ];
    for (let index = 0; index < group.media.length; index += columns) {
      rows.push({
        type: "media",
        key: `media-row-${group.key}-${index}`,
        media: group.media.slice(index, index + columns),
      });
    }
    return rows;
  });
}

export function MediaGrid({
  media,
  viewMode,
  density,
  thumbnailSize = 176,
  groups,
  scrollRootRef,
  mediaScrollRef,
  measurementScope,
  onOpenMedia,
  onRequestThumbnail,
  getThumbnailState,
  completedMediaIds,
  lastPlayedMediaId,
  selectedMediaIds,
  fillAvailableHeight = false,
  initialScrollOffset,
  showFolderContext = false,
  selectionMode,
  onToggleSelection,
  onContextMenu,
}: MediaGridProps) {
  const localScrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollRef = scrollRootRef ?? mediaScrollRef ?? localScrollRef;
  const store = useStore();
  const measurementsAtom = measurementScope ? folderMediaMeasurementsAtom : libraryMediaMeasurementsAtom;
  const rememberScroll = initialScrollOffset !== undefined;
  const [savedMeasurements] = useState(() => {
    const cached = rememberScroll ? store.get(measurementsAtom) : null;
    return cached?.scope === measurementScope ? cached : null;
  });
  const width = useElementWidth(scrollRef, savedMeasurements?.width);
  const scrollMargin = useScrollMargin(scrollRootRef, contentRef);
  const columns = gridColumnCount(width, density, thumbnailSize);
  const layout = `grid:${density}:${columns}:${thumbnailSize}`;
  const previousLayout = useRef(layout);
  const rows = useMemo(
    () => buildRows(media, columns, groups),
    [columns, groups, media],
  );
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    initialOffset: initialScrollOffset ?? 0,
    initialMeasurementsCache: savedMeasurements?.layout === layout ? savedMeasurements.rows : [],
    scrollMargin,
    estimateSize: (index) =>
      rows[index]?.type === "group" ? 58 : rowEstimate(density),
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 8,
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
    return () => store.set(measurementsAtom, { scope: measurementScope, width, layout, rows: virtualizer.takeSnapshot() });
  }, [layout, measurementScope, measurementsAtom, rememberScroll, store, virtualizer, width]);

  if (media.length === 0) return null;

  const virtualRows = virtualizer.getVirtualItems();

  return (
    <section
      aria-labelledby='library-media-heading'
      className={
        fillAvailableHeight ? "flex min-h-0 flex-1 flex-col gap-2" : "space-y-2"
      }
    >
      <div className='flex shrink-0 items-center justify-between gap-3'>
        <h2
          className='text-xs font-semibold uppercase tracking-[0.14em] text-luna-muted'
          id='library-media-heading'
        >
          {showFolderContext ? "Videos" : "Media"}{" "}
          <span className='font-normal text-luna-dim'>
            ({media.length})
          </span>
        </h2>
      </div>
      <div
        aria-label={showFolderContext ? "All videos" : "Media in this directory"}
        className={
          scrollRootRef
            ? "min-h-56"
            : (fillAvailableHeight
                ? "min-h-0 flex-1"
                : "h-[min(64vh,46rem)] min-h-56") +
              " overflow-auto rounded-2xl border border-luna-border bg-luna-canvas p-2 [overflow-anchor:none]" +
              (lastPlayedMediaId ? " pb-20" : "")
        }
        ref={scrollRootRef ? undefined : scrollRef}
        role='region'
      >
        <div
          ref={contentRef}
          className='relative'
          role='list'
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualRows.map((row) => {
            const content = rows[row.index];
            if (!content) return null;

            return (
              <div
                className='absolute left-0 top-0 w-full px-1 pb-3'
                data-index={row.index}
                key={row.key}
                role='listitem'
                ref={virtualizer.measureElement}
                style={{
                  transform:
                    "translateY(" +
                    String(row.start - virtualizer.options.scrollMargin) +
                    "px)",
                }}
              >
                {content.type === "group" ? (
                  <div className='flex items-center gap-2 px-1 pb-2 pt-1'>
                    <span
                      className='text-luna-accent'
                      aria-hidden='true'
                    >
                      <LibraryIcon name='folder' size={17} />
                    </span>
                    <div className='min-w-0'>
                      <h3
                        className='truncate text-sm font-semibold text-luna-text'
                        title={content.group.folderName}
                      >
                        {content.group.folderName}
                      </h3>
                      <p className='truncate text-xs text-luna-muted'>
                        {(content.group.folderPath
                          ? formatDisplayPath(content.group.folderPath)
                          : null) ?? "Folder unavailable"}{" "}
                        · {content.group.media.length}{" "}
                        {content.group.media.length === 1 ? "video" : "videos"}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div
                    className='grid gap-3'
                    style={{
                      gridTemplateColumns:
                        "repeat(" + String(columns) + ", minmax(0, 1fr))",
                    }}
                  >
                    {content.media.map((item) => (
                      <MediaCard
                        density={density}
                        key={item.id}
                        media={item}
                        showFolderContext={showFolderContext}
                        onOpen={onOpenMedia}
                        onRequestThumbnail={onRequestThumbnail}
                        scrollRootRef={scrollRef}
                        thumbnailState={getThumbnailState(item)}
                        completed={completedMediaIds?.has(item.id)}
                        selected={selectedMediaIds?.has(item.id)}
                        lastPlayed={lastPlayedMediaId === item.id}
                        selectionMode={selectionMode}
                        onToggleSelection={onToggleSelection}
                        onContextMenu={onContextMenu}
                        viewMode={viewMode}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
