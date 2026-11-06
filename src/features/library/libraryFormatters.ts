export function formatBytes(bytes: number | null | undefined): string {
  if (
    bytes === null || bytes === undefined || !Number.isFinite(bytes) ||
    bytes < 0
  ) {
    return "Size unavailable";
  }

  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = -1;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const precision = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(precision)} ${units[unitIndex]}`;
}

export function formatDuration(durationMs: number | null | undefined): string {
  if (
    durationMs === null ||
    durationMs === undefined ||
    !Number.isFinite(durationMs) ||
    durationMs < 0
  ) {
    return "Duration unavailable";
  }

  const totalSeconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${
      String(seconds).padStart(2, "0")
    }`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatResolution(
  width: number | null,
  height: number | null,
): string {
  if (
    width === null ||
    height === null ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return "Resolution unavailable";
  }
  return `${width} × ${height}`;
}

export function formatDate(
  value: string | null | undefined,
  includeTime = true,
): string {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: includeTime ? "short" : undefined,
  }).format(date);
}

/**
 * Remove Windows' extended-length prefix from paths shown to users or used in navigation.
 * (`\\?\C:\...` -> `C:\...`, `\\?\UNC\server\share` -> `\\server\share`)
 */
export function formatDisplayPath(path: string | null | undefined): string {
  if (!path) return "";
  return path
    .replace(/^\\\\\?\\UNC\\/i, "\\\\")
    .replace(/^\\\\\?\\/i, "");
}

/**
 * Extract the user-facing folder name from a folder or file path,
 * stripping Windows extended-length prefixes.
 */
export function displayFolderName(path: string | null | undefined): string {
  if (!path) return "";
  const clean = formatDisplayPath(path).replace(/[\\/]+$/, "");
  if (!clean) return path.startsWith("/") ? "/" : "";
  if (/^[A-Za-z]:$/.test(clean)) return `${clean}\\`;
  const separator = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  if (separator < 0) return clean;
  const name = clean.slice(separator + 1);
  return name || clean;
}

