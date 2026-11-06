import type { Density, FolderItem, ViewMode } from "../../types";
import { formatDate } from "./libraryFormatters";
import { LibraryIcon } from "./libraryIcons";

export interface FolderCardProps {
  folder: FolderItem;
  viewMode?: ViewMode;
  density?: Density;
  onOpen: (folder: FolderItem) => void;
}

function listCardClass(density: Density): string {
  if (density === "compact") return "min-h-14";
  if (density === "large") return "min-h-20";
  return "min-h-16";
}

function gridCardClass(density: Density): string {
  if (density === "compact") return "min-h-28 p-3";
  if (density === "large") return "min-h-36 p-5";
  return "min-h-32 p-4";
}

export function FolderCard({
  folder,
  viewMode = "grid",
  density = "comfortable",
  onOpen,
}: FolderCardProps) {
  const modifiedLabel = formatDate(folder.modifiedAt);
  const detailLabel = typeof folder.mediaCount === "number"
    ? `${folder.mediaCount} ${folder.mediaCount === 1 ? "video" : "videos"}`
    : modifiedLabel;
  const label = "Folder " + folder.name + ", " + detailLabel;

  if (viewMode === "list") {
    return (
      <button
        aria-label={label}
        className={"group flex w-full items-center gap-3 rounded-xl border border-transparent px-3 py-2 text-left transition-colors hover:border-luna-border hover:bg-luna-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent " +
          listCardClass(density)}
        data-path={folder.canonicalPath}
        onClick={() => onOpen(folder)}
        title={folder.name}
        type="button"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-luna-accent/12 text-luna-accent">
          <LibraryIcon name="folder" size={21} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-luna-text">
            {folder.name}
          </span>
          <span className="mt-0.5 block truncate text-xs text-luna-muted">
            {detailLabel}
          </span>
        </span>
        <LibraryIcon
          name="chevron-right"
          size={17}
          className="shrink-0 text-luna-dim transition-transform group-hover:translate-x-0.5"
        />
      </button>
    );
  }

  return (
    <button
      aria-label={label}
      className={"group flex w-full flex-col items-start justify-between rounded-2xl border border-luna-border bg-luna-surface text-left shadow-sm transition hover:-translate-y-0.5 hover:border-luna-accent/40 hover:bg-luna-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent " +
        gridCardClass(density)}
      data-path={folder.canonicalPath}
      onClick={() => onOpen(folder)}
      title={folder.name}
      type="button"
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-luna-accent/12 text-luna-accent">
        <LibraryIcon name="folder" size={24} />
      </span>
      <span className="mt-4 block w-full min-w-0">
        <span className="block truncate text-sm font-semibold text-luna-text">
          {folder.name}
        </span>
        <span className="mt-1 block truncate text-xs text-luna-muted">
          {detailLabel}
        </span>
      </span>
    </button>
  );
}
