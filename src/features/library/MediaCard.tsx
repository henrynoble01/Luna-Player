import { type RefObject, useEffect, useRef } from "react";
import type { Density, MediaItem, ViewMode } from "../../types";
import {
  formatBytes,
  formatDate,
  formatDuration,
  formatResolution,
} from "./libraryFormatters";
import { LibraryIcon } from "./libraryIcons";
import type { ThumbnailState } from "./libraryTypes";

export interface MediaResumeState {
  positionMs: number;
  durationMs: number;
}

export interface MediaCardProps {
  media: MediaItem;
  viewMode?: ViewMode;
  density?: Density;
  thumbnailState: ThumbnailState;
  scrollRootRef?: RefObject<HTMLDivElement | null>;
  onRequestThumbnail: (media: MediaItem) => Promise<unknown>;
  onOpen: (media: MediaItem) => void;
  resume?: MediaResumeState | null;
  completed?: boolean;
}

function mediaKindLabel(media: MediaItem): string {
  return media.mediaType === "video" ? "Video" : "Image";
}

function metadataLabel(media: MediaItem): string {
  return [
    mediaKindLabel(media),
    formatResolution(media.width, media.height),
    formatBytes(media.sizeBytes),
    media.mediaType === "video" ? formatDuration(media.durationMs) : null,
    formatDate(media.modifiedAt),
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
  if (density === "large") return "aspect-[4/3]";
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
}: MediaCardProps) {
  const cardRef = useRef<HTMLButtonElement>(null);
  const label = media.fileName + ", " + metadataLabel(media);
  const isCompletedVideo = completed && media.mediaType === "video";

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
    "flex h-full w-full items-center justify-center text-[var(--luna-subtle)]" +
    (thumbnailState.status === "loading" ? " animate-pulse" : "");

  if (viewMode === "list") {
    return (
      <button
        aria-label={label}
        aria-disabled={!media.available}
        className={"group flex w-full items-center gap-3 rounded-xl border border-transparent px-2 py-2 text-left transition-colors hover:border-[var(--luna-border)] hover:bg-[var(--luna-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--luna-accent)] " +
          listCardClass(density) +
          (isCompletedVideo ? " opacity-60 grayscale-[.25] transition-[filter,opacity] hover:opacity-90 hover:grayscale-0" : "") +
          (!media.available ? " cursor-not-allowed opacity-60" : "")}
        data-media-id={media.id}
        onClick={() => {
          if (media.available) onOpen(media);
        }}
        ref={cardRef}
        title={media.canonicalPath}
        type="button"
      >
        <span
          className={thumbnailClass(viewMode, density) +
            " relative overflow-hidden rounded-lg bg-[var(--luna-bg)]"}
        >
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
          <span className="block truncate text-sm font-medium text-[var(--luna-text)]">
            {media.fileName}
          </span>
          <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-[var(--luna-muted)]">
            <span>{mediaKindLabel(media)}</span>
            <span>{formatResolution(media.width, media.height)}</span>
            <span>{formatBytes(media.sizeBytes)}</span>
            <span>{formatDate(media.modifiedAt)}</span>
          </span>
        </span>
        {media.available
          ? (
            <LibraryIcon
              name="chevron-right"
              size={17}
              className="shrink-0 text-[var(--luna-subtle)]"
            />
          )
          : (
            <span className="shrink-0 rounded-md bg-[var(--luna-warning)]/10 px-2 py-1 text-xs text-[var(--luna-warning)]">
              Missing
            </span>
          )}
      </button>
    );
  }

  return (
    <button
      aria-label={label}
      aria-disabled={!media.available}
      className={"group flex w-full flex-col overflow-hidden rounded-2xl border border-[var(--luna-border)] bg-[var(--luna-surface)] text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[var(--luna-accent)]/40 hover:bg-[var(--luna-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--luna-accent)]" +
        (isCompletedVideo ? " opacity-60 grayscale-[.25] transition-[filter,opacity] hover:opacity-90 hover:grayscale-0" : "") +
        (!media.available ? " cursor-not-allowed opacity-60" : "")}
      data-media-id={media.id}
      onClick={() => {
        if (media.available) onOpen(media);
      }}
      ref={cardRef}
      title={media.canonicalPath}
      type="button"
    >
      <span
        className={thumbnailClass(viewMode, density) +
          " relative block w-full overflow-hidden bg-[var(--luna-bg)]"}
      >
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
        <span className="absolute left-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-white">
          {mediaKindLabel(media)}
        </span>
        {media.mediaType === "video" && media.durationMs !== null
          ? (
            <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
              {formatDuration(media.durationMs)}
            </span>
          )
          : null}
        {!media.available
          ? (
            <span className="absolute inset-x-2 bottom-2 rounded bg-[var(--luna-error)]/85 px-2 py-1 text-center text-[10px] font-medium text-white">
              File unavailable
            </span>
          )
          : null}
      </span>
      <span className="min-w-0 space-y-2 p-3">
        <span className="block truncate text-sm font-semibold text-[var(--luna-text)]">
          {media.fileName}
        </span>
        <span className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-[var(--luna-muted)]">
          <span>{formatResolution(media.width, media.height)}</span>
          <span>{formatBytes(media.sizeBytes)}</span>
          <span>{formatDate(media.modifiedAt)}</span>
        </span>
        {hasResume
          ? (
            <span
              aria-label={"Resume progress " + Math.round(resumePercent) +
                " percent"}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={resumePercent}
              className="block h-1 overflow-hidden rounded-full bg-[var(--luna-border)]"
              role="progressbar"
            >
              <span
                className="block h-full rounded-full bg-[var(--luna-accent)]"
                style={{ width: String(resumePercent) + "%" }}
              />
            </span>
          )
          : null}
      </span>
    </button>
  );
}
