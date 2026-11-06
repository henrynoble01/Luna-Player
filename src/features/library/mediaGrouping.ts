import type { MediaItem } from "../../types";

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
  if (parent.length > 0) return parent;

  // Keep a POSIX root recognizable instead of presenting an empty group name.
  return trimmed.startsWith("/") ? "/" : null;
}

export function directFolderForMedia(mediaPath: string): DirectFolder {
  const path = parentPathFromMediaPath(mediaPath);
  if (!path) {
    return { key: "__unknown-folder__", name: "Unknown folder", path: null };
  }

  const trimmed = path.replace(/[\\/]+$/, "");
  const separator = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const name = separator >= 0 ? trimmed.slice(separator + 1) : trimmed;
  const displayName = name || (trimmed.match(/^[A-Za-z]:$/) ? `${trimmed}\\` : trimmed);

  // Windows paths are case-insensitive; canonical paths on other platforms
  // retain their normal case semantics.
  const isWindowsPath = /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
  const key = (isWindowsPath ? path.toLocaleLowerCase() : path).replace(/[\\/]+$/, "") || "/";
  return { key, name: displayName || "/", path };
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
