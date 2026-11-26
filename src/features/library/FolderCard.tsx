import type { Density, FolderItem, ViewMode } from "../../types";
import { formatDate } from "./libraryFormatters";
import { LibraryIcon } from "./libraryIcons";
import { LibraryItemTitle } from "./LibraryItemTitle";
import { contextMenuTrigger, type FolderMenuTarget } from "./contextMenuTrigger";

export interface FolderCardProps {
  folder: FolderItem;
  viewMode?: ViewMode;
  density?: Density;
  lastPlayed?: boolean;
  onOpen: (folder: FolderItem) => void;
  onContextMenu?: (target: FolderMenuTarget) => void;
}

function listCardClass(density: Density): string {
  if (density === "compact") return "min-h-14";
  if (density === "large") return "min-h-20";
  return "min-h-16";
}

function gridCardClass(density: Density): string {
  if (density === "compact") return "min-h-16 p-3";
  if (density === "large") return "min-h-28 p-5";
  return "min-h-20 p-4";
}

export function FolderCard({
  folder,
  viewMode = "grid",
  density = "comfortable",
  lastPlayed = false,
  onOpen,
  onContextMenu,
}: FolderCardProps) {
  const modifiedLabel = formatDate(folder.modifiedAt);
  const detailLabel = typeof folder.mediaCount === "number"
    ? `${folder.mediaCount} ${folder.mediaCount === 1 ? "video" : "videos"}`
    : modifiedLabel;
  const label = "Folder " + folder.name + ", " + detailLabel;
  const menuProps = contextMenuTrigger(
    onContextMenu && folder.canonicalPath !== "__unknown-folder__"
      ? (anchor) => onContextMenu({ ...anchor, folder })
      : undefined,
  );

  if (viewMode === "list") {
    return (
      <button
        aria-label={label}
        aria-description={lastPlayed ? "Last played" : undefined}
        data-last-played={lastPlayed || undefined}
        {...menuProps}
        className={"group flex w-full items-center gap-3 rounded-xl border border-transparent px-3 py-2 text-left transition-colors hover:border-luna-border hover:bg-luna-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent " +
          listCardClass(density)}
        data-path={folder.canonicalPath}
        onClick={() => onOpen(folder)}
        title={folder.name}
        type="button"
      >
        <span className="flex w-6 shrink-0 items-center justify-center text-luna-muted">
          <LibraryIcon name="folder" size={21} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-luna-text">
            <LibraryItemTitle lastPlayed={lastPlayed}>{folder.name}</LibraryItemTitle>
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
      aria-description={lastPlayed ? "Last played" : undefined}
      data-last-played={lastPlayed || undefined}
      {...menuProps}
      className={"group flex w-full items-center gap-3 rounded-lg border border-luna-border bg-luna-surface text-left transition-colors hover:border-luna-border-strong hover:bg-luna-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent " +
        gridCardClass(density)}
      data-path={folder.canonicalPath}
      onClick={() => onOpen(folder)}
      title={folder.name}
      type="button"
    >
      <span className="shrink-0 text-luna-muted">
        <LibraryIcon name="folder" size={20} />
      </span>
      <span className="block min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-luna-text">
          <LibraryItemTitle lastPlayed={lastPlayed}>{folder.name}</LibraryItemTitle>
        </span>
        <span className="mt-1 block truncate text-xs text-luna-muted">
          {detailLabel}
        </span>
      </span>
    </button>
  );
}
