import { LibraryIcon } from "./libraryIcons";

export type LibraryEmptyStateKind =
  | "no-folder-selected"
  | "folder-empty"
  | "query-no-matches"
  | "no-supported-media"
  | "no-videos-found";

export interface LibraryEmptyStateProps {
  kind: LibraryEmptyStateKind;
  query?: string;
  onChooseFolder?: () => void;
  onClearQuery?: () => void;
}

const copy: Record<
  LibraryEmptyStateKind,
  { title: string; description: string; icon: "folder" | "search" | "video" }
> = {
  "no-folder-selected": {
    title: "Choose a media folder",
    description:
      "Select a folder to browse videos, images, and subfolders in this library.",
    icon: "folder",
  },
  "folder-empty": {
    title: "This folder is empty",
    description: "There are no entries to show in the selected folder.",
    icon: "folder",
  },
  "query-no-matches": {
    title: "No matches in this folder",
    description:
      "Try a different name or clear the search to see every entry in the current directory.",
    icon: "search",
  },
  "no-supported-media": {
    title: "No supported media here",
    description:
      "This folder does not contain playable videos or supported images yet.",
    icon: "video",
  },
  "no-videos-found": {
    title: "No videos found yet",
    description:
      "Luma scans all installed and attached drives in the background. You can keep using the app while the scan finishes.",
    icon: "video",
  },
};

export function LibraryEmptyState({
  kind,
  query,
  onChooseFolder,
  onClearQuery,
}: LibraryEmptyStateProps) {
  const text = copy[kind];

  return (
    <section
      aria-labelledby="library-empty-title"
      className="flex min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-luna-border bg-luna-surface px-6 py-12 text-center"
    >
      <span className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-luna-accent/12 text-luna-accent">
        <LibraryIcon name={text.icon} size={24} />
      </span>
      <h2
        className="text-base font-semibold text-luna-text"
        id="library-empty-title"
      >
        {text.title}
      </h2>
      <p className="mt-2 max-w-lg text-sm leading-6 text-luna-muted">
        {text.description}
      </p>
      {kind === "query-no-matches" && query
        ? (
          <code
            className="mt-3 max-w-full truncate rounded-lg bg-luna-canvas px-3 py-1.5 text-xs text-luna-dim"
            title={query}
          >
            {query}
          </code>
        )
        : null}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {(kind === "no-folder-selected" || kind === "no-videos-found") && onChooseFolder
          ? (
            <button
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-luna-accent px-3.5 text-sm font-medium text-luna-text transition hover:bg-luna-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent focus-visible:ring-offset-2 focus-visible:ring-offset-luna-canvas"
              onClick={onChooseFolder}
              type="button"
            >
              <LibraryIcon name="folder" size={15} />
              Choose folder
            </button>
          )
          : null}
        {kind === "query-no-matches" && onClearQuery
          ? (
            <button
              className="inline-flex h-9 items-center rounded-lg border border-luna-border bg-luna-canvas px-3.5 text-sm font-medium text-luna-text transition hover:border-luna-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent"
              onClick={onClearQuery}
              type="button"
            >
              Clear search
            </button>
          )
          : null}
      </div>
    </section>
  );
}
