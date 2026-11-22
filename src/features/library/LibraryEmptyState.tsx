import { Button } from "../../components/ui/Button";
import { LibraryIcon } from "./libraryIcons";

export type LibraryEmptyStateKind =
  | "no-folder-selected"
  | "folder-empty"
  | "library-no-matches"
  | "query-no-matches"
  | "no-supported-media"
  | "no-videos-found";

export interface LibraryEmptyStateProps {
  kind: LibraryEmptyStateKind;
  onChooseFolder?: () => void;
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
  "library-no-matches": {
    title: "No matches in your library",
    description: "Try another filename or folder name.",
    icon: "search",
  },
  "query-no-matches": {
    title: "No matches in this folder",
    description:
      "Try another name or clear the search to see this folder.",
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
      "Choose a folder on this device or connect a drive with videos.",
    icon: "video",
  },
};

export function LibraryEmptyState({
  kind,
  onChooseFolder,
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
      {(kind === "no-folder-selected" || kind === "no-videos-found") && onChooseFolder && (
        <Button className="mt-5" variant="primary" onClick={onChooseFolder}>
          <LibraryIcon name="folder" size={16} />
          Choose folder
        </Button>
      )}
    </section>
  );
}
