import { FileName } from "../../components/ui/FileName";
import { type RefObject, useEffect, useRef } from "react";
import type { Density, MediaItem, ViewMode } from "../../types";
import {
  formatBytes,
  formatDate,
  formatDuration,
  formatDisplayPath,
} from "./libraryFormatters";
import { LibraryIcon } from "./libraryIcons";
import type { ThumbnailState } from "./libraryTypes";
import { Check } from "lucide-react";
import { directFolderForMedia } from "./mediaGrouping";

export interface MediaMenuTarget {
  media: MediaItem;
  x: number;
  y: number;
  trigger: HTMLButtonElement;
}

export interface MediaCardInteractions {
  selectionMode?: boolean;
  onToggleSelection?: (media: MediaItem) => void;
  onContextMenu?: (target: MediaMenuTarget) => void;
}

export interface MediaResumeState {
  positionMs: number;
  durationMs: number;
}

export interface MediaCardProps extends MediaCardInteractions {
  media: MediaItem;
  viewMode?: ViewMode;
  density?: Density;
  thumbnailState: ThumbnailState;
  scrollRootRef?: RefObject<HTMLDivElement | null>;
  onRequestThumbnail: (media: MediaItem) => Promise<unknown>;
  onOpen: (media: MediaItem) => void;
  resume?: MediaResumeState | null;
  completed?: boolean;
  selected?: boolean;
  showFolderContext?: boolean;
}

function mediaKindLabel(media: MediaItem): string {
  return media.mediaType === "video" ? "Video" : "Image";
}

function metadataLabel(media: MediaItem): string {
  return [
    mediaKindLabel(media),
    formatBytes(media.sizeBytes),
    media.mediaType === "video" ? formatDuration(media.durationMs) : null,
    formatDate(media.modifiedAt, false),
    media.available ? null : "File unavailable",
  ]
    .filter((value): value is string => value !== null)
    .join(", ");
}

function placeholderLabel(media: MediaItem, state: ThumbnailState): string {
  if (!media.available) return "File unavailable";
  if (state.status === "error") return "Thumbnail unavailable";
  if (state.status === "loading") return "Loading thumbnail";
  return "No thumbnail available";
}

function thumbnailClass(viewMode: ViewMode, density: Density): string {
  if (viewMode === "list") {
    if (density === "compact") return "h-14 w-24 shrink-0";
    if (density === "large") return "h-20 w-36 shrink-0";
    return "h-16 w-28 shrink-0";
  }
  if (density === "compact") return "aspect-video";
  if (density === "large") return "aspect-4/3";
  return "aspect-video";
}

function listCardClass(density: Density): string {
  if (density === "compact") return "min-h-16";
  if (density === "large") return "min-h-24";
  return "min-h-20";
}

export function MediaCard({
  media,
  viewMode = "grid",
  density = "comfortable",
  thumbnailState,
  scrollRootRef,
  onRequestThumbnail,
  onOpen,
  resume = null,
  completed = false,
  selected = false,
  showFolderContext = false,
  selectionMode = false,
  onToggleSelection,
  onContextMenu,
}: MediaCardProps) {
  const cardRef = useRef<HTMLButtonElement>(null);
  const folderPath = showFolderContext ? formatDisplayPath(directFolderForMedia(media.canonicalPath).path) : null;
  const label = media.fileName + ", " + metadataLabel(media) + (folderPath ? ", " + folderPath : "");
  const folderContext = folderPath ? <span className="block truncate text-xs text-luna-muted" title={folderPath}>{folderPath}</span> : null;
  const isCompletedVideo = completed && media.mediaType === "video";
  const interactionProps = {
    "aria-pressed": selectionMode ? selected : undefined,
    "aria-haspopup": onContextMenu ? "menu" as const : undefined,
    onClick: () => {
      if (selectionMode) onToggleSelection?.(media);
      else if (media.available) onOpen(media);
    },
    onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => {
      if (!onContextMenu) return;
      event.preventDefault();
      event.stopPropagation();
      const trigger = event.currentTarget;
      trigger.focus();
      const bounds = trigger.getBoundingClientRect();
      onContextMenu({ media, trigger, x: event.clientX || bounds.left + 12, y: event.clientY || bounds.top + 12 });
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (!onContextMenu || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) return;
      event.preventDefault();
      const trigger = event.currentTarget;
      const bounds = trigger.getBoundingClientRect();
      onContextMenu({ media, trigger, x: bounds.left + 12, y: bounds.top + 12 });
    },
  };
  const selectionIndicator = selectionMode ? (
    <span aria-hidden="true" className={"absolute left-2 top-2 z-10 flex size-5 items-center justify-center rounded-md border shadow-sm " +
      (selected ? "border-luna-accent bg-luna-accent text-black" : "border-white/70 bg-black/60")}>
      {selected && <Check size={14} strokeWidth={3} />}
    </span>
  ) : null;
  const selectionClass = selected ? " ring-2 ring-inset ring-luna-accent" : "";

  useEffect(() => {
    const element = cardRef.current;
    if (!element || !media.available) return;
    if (
      ["loading", "ready", "missing", "error"].includes(thumbnailState.status)
    ) return;

    const request = () => {
      void onRequestThumbnail(media);
    };

    if (typeof IntersectionObserver === "undefined") {
      request();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          request();
          observer.disconnect();
        }
      },
      {
        root: scrollRootRef?.current ?? null,
        rootMargin: "240px",
      },
    );
    observer.observe(element);

    return () => observer.disconnect();
  }, [media, onRequestThumbnail, scrollRootRef, thumbnailState.status]);

  const hasResume = resume !== null &&
    resume.durationMs > 0 &&
    resume.positionMs > 0 &&
    Number.isFinite(resume.positionMs) &&
    Number.isFinite(resume.durationMs);
  const resumePercent = hasResume
    ? Math.min(100, Math.max(0, (resume.positionMs / resume.durationMs) * 100))
    : 0;
  const showThumbnail = thumbnailState.status === "ready" &&
    Boolean(thumbnailState.payload?.src);
  const placeholderClass =
    "flex h-full w-full items-center justify-center text-luna-dim" +
    (thumbnailState.status === "loading" ? " animate-pulse" : "");

  if (viewMode === "list") {
    return (
      <button
        aria-label={label}
        aria-disabled={!media.available && !selectionMode}
        className={"group flex w-full items-center gap-3 rounded-xl border border-transparent px-2 py-2 text-left transition-colors hover:border-luna-border hover:bg-luna-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent " +
          listCardClass(density) +
          (isCompletedVideo ? " opacity-60 grayscale-[.25] transition-[filter,opacity] hover:opacity-90 hover:grayscale-0" : "") +
          (!media.available ? " cursor-not-allowed opacity-60" : "") + selectionClass}
        data-media-id={media.id}
        {...interactionProps}
        ref={cardRef}
        title={showFolderContext ? formatDisplayPath(media.canonicalPath) : media.fileName}
        type="button"
      >
        <span
          className={thumbnailClass(viewMode, density) +
            " relative overflow-hidden rounded-lg bg-luna-canvas"}
        >
          {selectionIndicator}
          {showThumbnail
            ? (
              <img
                alt=""
                className="h-full w-full object-cover"
                draggable={false}
                src={thumbnailState.payload?.src}
              />
            )
            : (
              <span
                aria-label={placeholderLabel(media, thumbnailState)}
                className={placeholderClass}
                role="img"
              >
                <LibraryIcon
                  name={media.mediaType === "video" ? "video" : "image"}
                  size={22}
                />
              </span>
            )}
          {media.mediaType === "video" && media.durationMs !== null
            ? (
              <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
                {formatDuration(media.durationMs)}
              </span>
            )
            : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-luna-text">
            <FileName name={media.fileName} />
          </span>
          {folderContext}
          <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-luna-muted">
            <span>{formatBytes(media.sizeBytes)}</span>
            <span>{formatDate(media.modifiedAt, false)}</span>
          </span>
        </span>
        {media.available
          ? (
            <LibraryIcon
              name="chevron-right"
              size={17}
              className="shrink-0 text-luna-dim"
            />
          )
          : (
            <span className="shrink-0 rounded-md bg-luna-warning/10 px-2 py-1 text-xs text-luna-warning">
              Missing
            </span>
          )}
      </button>
    );
  }

  return (
    <button
      aria-label={label}
      aria-disabled={!media.available && !selectionMode}
      className={"group flex w-full flex-col overflow-hidden rounded-2xl border border-luna-border bg-luna-surface text-left shadow-sm transition hover:-translate-y-0.5 hover:border-luna-accent/40 hover:bg-luna-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent" +
        (isCompletedVideo ? " opacity-60 grayscale-[.25] transition-[filter,opacity] hover:opacity-90 hover:grayscale-0" : "") +
        (!media.available ? " cursor-not-allowed opacity-60" : "") + selectionClass}
      data-media-id={media.id}
      {...interactionProps}
      ref={cardRef}
      title={showFolderContext ? formatDisplayPath(media.canonicalPath) : media.fileName}
      type="button"
    >
      <span
        className={thumbnailClass(viewMode, density) +
          " relative block w-full overflow-hidden bg-luna-canvas"}
      >
        {selectionIndicator}
        {showThumbnail
          ? (
            <img
              alt=""
              className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
              draggable={false}
              src={thumbnailState.payload?.src}
            />
          )
          : (
            <span
              aria-label={placeholderLabel(media, thumbnailState)}
              className={placeholderClass}
              role="img"
            >
              <LibraryIcon
                name={media.mediaType === "video" ? "video" : "image"}
                size={34}
              />
            </span>
          )}
        {media.mediaType === "video" && media.durationMs !== null
          ? (
            <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
              {formatDuration(media.durationMs)}
            </span>
          )
          : null}
        {!media.available
          ? (
            <span className="absolute inset-x-2 bottom-2 rounded bg-luna-error/85 px-2 py-1 text-center text-[10px] font-medium text-white">
              File unavailable
            </span>
          )
          : null}
      </span>
      <span className="w-full min-w-0 space-y-2 p-3">
        <span className="block truncate text-sm font-semibold text-luna-text">
          <FileName name={media.fileName} />
        </span>
        {folderContext}
        <span className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-luna-muted">
          <span>{formatBytes(media.sizeBytes)}</span>
          <span>{formatDate(media.modifiedAt, false)}</span>
        </span>
        {hasResume
          ? (
            <span
              aria-label={"Resume progress " + Math.round(resumePercent) +
                " percent"}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={resumePercent}
              className="block h-1 overflow-hidden rounded-full bg-luna-border"
              role="progressbar"
            >
              <span
                className="block h-full rounded-full bg-luna-accent"
                style={{ width: String(resumePercent) + "%" }}
              />
            </span>
          )
          : null}
      </span>
    </button>
  );
}
