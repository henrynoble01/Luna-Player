import type { MediaItem } from "../../types";
import { displayFolderName, formatDisplayPath } from "./libraryFormatters";

export interface MediaGroup {
  key: string;
  folderName: string;
  folderPath: string | null;
  media: MediaItem[];
}

interface DirectFolder {
  key: string;
  name: string;
  path: string | null;
}

function parentPathFromMediaPath(mediaPath: string): string | null {
  const trimmed = mediaPath.replace(/[\\/]+$/, "");
  const separator = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (separator < 0) return null;

  const parent = trimmed.slice(0, separator);
  // Keep a drive root absolute when navigating to a video stored at its root.
  if (/^[A-Za-z]:$/.test(formatDisplayPath(parent))) return trimmed.slice(0, separator + 1);
  if (parent.length > 0) return parent;

  // Keep a POSIX root recognizable instead of presenting an empty group name.
  return trimmed.startsWith("/") ? "/" : null;
}

export function folderKey(folderPath: string): string {
  const path = formatDisplayPath(folderPath);
  const windows = /^[A-Za-z]:/.test(path) || /^(?:\\\\|\/\/)/.test(path);
  const normalized = windows ? path.replace(/\//g, "\\").toLowerCase() : path;
  return normalized.replace(/[\\/]+$/, "") || "/";
}

export function directFolderForMedia(mediaPath: string): DirectFolder {
  const path = parentPathFromMediaPath(mediaPath);
  if (!path) {
    return { key: "__unknown-folder__", name: "Unknown folder", path: null };
  }

  return { key: folderKey(path), name: displayFolderName(path), path };
}

/** Groups global-catalog media by the folder immediately containing each file. */
export function groupMediaByDirectFolder(
  media: readonly MediaItem[],
): MediaGroup[] {
  const groups = new Map<string, MediaGroup>();

  for (const item of media) {
    const folder = directFolderForMedia(item.canonicalPath);
    const existing = groups.get(folder.key);
    if (existing) {
      existing.media.push(item);
      continue;
    }

    groups.set(folder.key, {
      key: folder.key,
      folderName: folder.name,
      folderPath: folder.path,
      media: [item],
    });
  }

  return [...groups.values()];
}
