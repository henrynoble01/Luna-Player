import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Density, MediaItem, ViewMode } from "../../types";
import { MediaCard } from "./MediaCard";
import { LibraryIcon } from "./libraryIcons";
import type { MediaGroup } from "./mediaGrouping";
import type { ThumbnailState } from "./libraryTypes";
import { useScrollMargin } from "./useScrollMargin";

export interface MediaGridProps {
  media: MediaItem[];
  viewMode: ViewMode;
  density: Density;
  thumbnailSize?: number;
  groups?: MediaGroup[];
  scrollRootRef?: RefObject<HTMLDivElement | null>;
  onOpenMedia: (media: MediaItem) => void;
  onRequestThumbnail: (media: MediaItem) => Promise<unknown>;
  getThumbnailState: (media: MediaItem) => ThumbnailState;
  completedMediaIds?: ReadonlySet<string>;
}

function useElementWidth(ref: RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);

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

function columnCount(
  width: number,
  density: Density,
  thumbnailSize: number,
): number {
  const minimumCardWidth = density === "compact"
    ? 152
    : density === "large"
    ? 256
    : 204;
  const requestedWidth = Number.isFinite(thumbnailSize)
    ? Math.max(96, thumbnailSize)
    : minimumCardWidth;
  const cardWidth = Math.max(minimumCardWidth, requestedWidth);
  return Math.max(
    1,
    Math.floor(Math.max(width, cardWidth) / cardWidth),
  );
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
    const rows: GridRow[] = [{ type: "group", key: `group-${group.key}`, group }];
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
  onOpenMedia,
  onRequestThumbnail,
  getThumbnailState,
  completedMediaIds,
}: MediaGridProps) {
  const localScrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollRef = scrollRootRef ?? localScrollRef;
  const width = useElementWidth(scrollRef);
  const scrollMargin = useScrollMargin(scrollRootRef, contentRef);
  const columns = columnCount(width, density, thumbnailSize);
  const rows = useMemo(
    () => buildRows(media, columns, groups),
    [columns, groups, media],
  );
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    scrollMargin,
    estimateSize: (index) => rows[index]?.type === "group"
      ? 58
      : rowEstimate(density),
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 8,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [columns, density, thumbnailSize, virtualizer]);

  if (media.length === 0) return null;

  const virtualRows = virtualizer.getVirtualItems();

  return (
    <section aria-labelledby="library-media-heading" className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2
          className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--luna-muted)]"
          id="library-media-heading"
        >
          Media{" "}
          <span className="font-normal text-[var(--luna-subtle)]">
            ({media.length})
          </span>
        </h2>
      </div>
      <div
        aria-label="Media in this directory"
        className={scrollRootRef
          ? "min-h-[14rem]"
          : "h-[min(64vh,46rem)] min-h-[14rem] overflow-auto rounded-2xl border border-[var(--luna-border)] bg-[var(--luna-bg)] p-2"}
        ref={scrollRootRef ? undefined : localScrollRef}
        role="region"
      >
        <div
          ref={contentRef}
          className="relative"
          role="list"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualRows.map((row) => {
            const content = rows[row.index];
            if (!content) return null;

            return (
              <div
                className="absolute left-0 top-0 w-full px-1 pb-3"
                data-index={row.index}
                key={row.key}
                role="listitem"
                ref={virtualizer.measureElement}
                style={{ transform: "translateY(" + String(row.start - virtualizer.options.scrollMargin) + "px)" }}
              >
                {content.type === "group"
                  ? (
                    <div className="flex items-center gap-2 px-1 pb-2 pt-1">
                      <span className="text-[var(--luna-accent)]" aria-hidden="true">
                        <LibraryIcon name="folder" size={17} />
                      </span>
                      <div className="min-w-0">
                        <h3
                          className="truncate text-sm font-semibold text-[var(--luna-text)]"
                          title={content.group.folderPath ?? content.group.folderName}
                        >
                          {content.group.folderName}
                        </h3>
                        <p className="truncate text-xs text-[var(--luna-muted)]">
                          {content.group.folderPath ?? "Folder unavailable"} · {content.group.media.length} {content.group.media.length === 1 ? "video" : "videos"}
                        </p>
                      </div>
                    </div>
                  )
                  : (
                    <div
                      className="grid gap-3"
                      style={{
                        gridTemplateColumns: "repeat(" + String(columns) +
                          ", minmax(0, 1fr))",
                      }}
                    >
                      {content.media.map((item) => (
                        <MediaCard
                          density={density}
                          key={item.id}
                          media={item}
                          onOpen={onOpenMedia}
                          onRequestThumbnail={onRequestThumbnail}
                          scrollRootRef={scrollRef}
                          thumbnailState={getThumbnailState(item)}
                          completed={completedMediaIds?.has(item.id)}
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
