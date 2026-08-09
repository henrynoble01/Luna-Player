import type { LibraryScanProgressEvent } from "../../types";

export interface LibraryLoadingStateProps {
  compact?: boolean;
  globalScan?: boolean;
  progress?: LibraryScanProgressEvent | null;
}

export function LibraryLoadingState(
  { compact = false, globalScan = false, progress = null }: LibraryLoadingStateProps,
) {
  if (compact) {
    return (
      <div
        aria-live="polite"
        className="flex items-center gap-2 rounded-xl border border-[var(--luna-border)] bg-[var(--luna-surface)] px-3 py-2 text-sm text-[var(--luna-muted)]"
        role="status"
      >
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--luna-border)] border-t-[var(--luna-accent)]" />
        {globalScan
          ? progress?.currentRoot
            ? `Scanning ${progress.currentRoot} — ${progress.mediaFound} videos found`
            : "Scanning all installed and attached drives…"
          : "Refreshing folder…"}
      </div>
    );
  }

  return (
    <section
      aria-busy="true"
      aria-live="polite"
      className="space-y-4"
      role="status"
    >
      <div className="flex items-center gap-3 text-sm text-[var(--luna-muted)]">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--luna-border)] border-t-[var(--luna-accent)]" />
        {globalScan
          ? progress?.currentRoot
            ? `Scanning ${progress.currentRoot} — ${progress.mediaFound} videos found`
            : "Scanning all installed and attached drives…"
          : "Scanning folder…"}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, index) => (
          <div
            className="overflow-hidden rounded-2xl border border-[var(--luna-border)] bg-[var(--luna-surface)]"
            key={index}
          >
            <div className="aspect-video animate-pulse bg-[var(--luna-hover)]" />
            <div className="space-y-2 p-3">
              <div className="h-4 w-4/5 animate-pulse rounded bg-[var(--luna-hover)]" />
              <div className="h-3 w-2/5 animate-pulse rounded bg-[var(--luna-hover)]" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
