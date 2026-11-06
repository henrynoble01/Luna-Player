import { LibraryIcon } from "./libraryIcons";
import type { LibraryFailure } from "./libraryTypes";

export interface LibraryErrorStateProps {
  error: LibraryFailure;
  onRetry: () => void;
  onChooseFolder?: () => void;
}

export function LibraryErrorState({
  error,
  onRetry,
  onChooseFolder,
}: LibraryErrorStateProps) {
  return (
    <section
      aria-labelledby="library-error-title"
      className="flex min-h-72 flex-col items-center justify-center rounded-2xl border border-luna-error/30 bg-luna-error/5 px-6 py-12 text-center"
      role="alert"
    >
      <span className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-luna-error/10 text-luna-error">
        <LibraryIcon name="warning" size={24} />
      </span>
      <h2
        className="text-base font-semibold text-luna-text"
        id="library-error-title"
      >
        This folder is unavailable
      </h2>
      <p className="mt-2 max-w-xl text-sm leading-6 text-luna-muted">
        {error.message}{" "}
        Choose another folder or retry when the drive is available again.
      </p>
      {error.path
        ? (
          <code
            className="mt-3 max-w-full truncate rounded-lg bg-luna-canvas px-3 py-2 text-xs text-luna-dim"
            title={error.path}
          >
            {error.path}
          </code>
        )
        : null}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-luna-accent px-3.5 text-sm font-medium text-luna-text shadow-sm transition hover:bg-luna-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent focus-visible:ring-offset-2 focus-visible:ring-offset-luna-canvas"
          onClick={onRetry}
          type="button"
        >
          <LibraryIcon name="refresh" size={15} />
          Retry
        </button>
        {onChooseFolder
          ? (
            <button
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-luna-border bg-luna-surface px-3.5 text-sm font-medium text-luna-text transition hover:border-luna-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent"
              onClick={onChooseFolder}
              type="button"
            >
              <LibraryIcon name="folder" size={15} />
              Choose another folder
            </button>
          )
          : null}
      </div>
    </section>
  );
}
