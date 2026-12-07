import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useStore } from "jotai";
import { folderMediaMeasurementsAtom, libraryMediaMeasurementsAtom } from "./libraryState";
import type { Density, MediaItem } from "../../types";
import { MediaCard, type MediaCardInteractions } from "./MediaCard";
import { LibraryIcon } from "./libraryIcons";
import type { MediaGroup } from "./mediaGrouping";
import { formatDisplayPath } from "./libraryFormatters";
import type { ThumbnailState } from "./libraryTypes";
import { useScrollMargin } from "./useScrollMargin";

export interface MediaListProps extends MediaCardInteractions {
  media: MediaItem[];
  density: Density;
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

function rowEstimate(density: Density): number {
  if (density === "compact") return 66;
  if (density === "large") return 98;
  return 82;
}

export function MediaList({
  media,
  density,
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
}: MediaListProps) {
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
  const layout = `list:${density}`;
  const previousLayout = useRef(layout);
  const scrollMargin = useScrollMargin(scrollRootRef, contentRef);
  const rows = groups
    ? groups.flatMap((group) => [
      { type: "group" as const, key: `group-${group.key}`, group },
      ...group.media.map((item) => ({ type: "media" as const, key: item.id, item })),
    ])
    : media.map((item) => ({ type: "media" as const, key: item.id, item }));
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    initialOffset: initialScrollOffset ?? 0,
    initialMeasurementsCache: savedMeasurements?.layout === layout ? savedMeasurements.rows : [],
    scrollMargin,
    estimateSize: (index) => rows[index]?.type === "group"
      ? 58
      : rowEstimate(density),
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 12,
  });

  useEffect(() => {
    if (previousLayout.current === layout) return;
    previousLayout.current = layout;
    virtualizer.measure();
  }, [layout, virtualizer]);

  useLayoutEffect(() => {
    if (!rememberScroll) return;
    return () => store.set(measurementsAtom, { scope: measurementScope, width: 0, layout, rows: virtualizer.takeSnapshot() });
  }, [layout, measurementScope, measurementsAtom, rememberScroll, store, virtualizer]);

  if (media.length === 0) return null;

  return (
    <section aria-labelledby="library-media-heading" className={fillAvailableHeight ? "flex min-h-0 flex-1 flex-col gap-2" : "space-y-2"}>
      <div className="flex shrink-0 items-center justify-between gap-3">
        <h2
          className="text-xs font-semibold uppercase tracking-[0.14em] text-luna-muted"
          id="library-media-heading"
        >
          {showFolderContext ? "Videos" : "Media"}{" "}
          <span className="font-normal text-luna-dim">
            ({media.length})
          </span>
        </h2>
      </div>
      <div
        aria-label={showFolderContext ? "All videos" : "Media in this directory"}
        className={scrollRootRef
          ? "min-h-56"
          : (fillAvailableHeight ? "min-h-0 flex-1" : "h-[min(70vh,50rem)] min-h-56") +
            " overflow-auto rounded-2xl border border-luna-border bg-luna-surface p-2 [overflow-anchor:none]" +
            (lastPlayedMediaId ? " pb-20" : "")}
        ref={scrollRootRef ? undefined : scrollRef}
        role="region"
      >
        <div ref={contentRef}>
          <ul
            className="relative m-0 list-none p-0"
            style={{ height: virtualizer.getTotalSize() }}
          >
            {virtualizer.getVirtualItems().map((row) => {
              const content = rows[row.index];
              if (!content) return null;

              if (content.type === "group") {
                return (
                  <li
                    className="absolute left-0 top-0 w-full border-b border-luna-border/60 px-2 py-2"
                    data-index={row.index}
                    key={row.key}
                    ref={virtualizer.measureElement}
                    style={{ transform: "translateY(" + String(row.start - virtualizer.options.scrollMargin) + "px)" }}
                  >
                    <h3
                      className="truncate text-sm font-semibold text-luna-text"
                      title={content.group.folderName}
                    >
                      <span className="inline-flex items-center gap-2">
                        <LibraryIcon name="folder" size={16} />
                        {content.group.folderName}
                      </span>
                      <span className="ml-2 text-xs font-normal text-luna-muted">
                        {content.group.media.length} {content.group.media.length === 1 ? "video" : "videos"}
                      </span>
                    </h3>
                    <p className="mt-1 truncate text-xs text-luna-muted">
                      {(content.group.folderPath ? formatDisplayPath(content.group.folderPath) : null) ?? "Folder unavailable"}
                    </p>
                  </li>
                );
              }

              const item = content.item;
              return (
                <li
                  className="absolute left-0 top-0 w-full border-b border-luna-border/60 last:border-b-0"
                  data-index={row.index}
                  key={row.key}
                  ref={virtualizer.measureElement}
                  style={{ transform: "translateY(" + String(row.start - virtualizer.options.scrollMargin) + "px)" }}
                >
                  <MediaCard
                    density={density}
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
                    viewMode="list"
                  />
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
