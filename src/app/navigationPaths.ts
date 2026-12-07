import type { NavigationRoute } from "../types";

/** Canonical paths for the app-level navigation routes. */
export const ROUTE_PATHS: Record<NavigationRoute, string> = {
  home: "/home",
  library: "/library",
  folders: "/folders",
  history: "/history",
  settings: "/settings",
};

export const PLAYER_PATH = "/player";
export const FOLDER_VIDEOS_PATH = `${ROUTE_PATHS.library}/folder`;

function routeWithSearch(pathname: string, key: string, value: string): string {
  const search = new URLSearchParams({ [key]: value });
  return `${pathname}?${search.toString()}`;
}

export function folderRoute(path: string): string {
  return routeWithSearch(ROUTE_PATHS.folders, "path", path);
}

export function folderVideosRoute(folderPath: string): string {
  return routeWithSearch(FOLDER_VIDEOS_PATH, "path", folderPath);
}

export function isLibraryRoutePath(path: string): boolean {
  return path === ROUTE_PATHS.library ||
    path.startsWith(`${ROUTE_PATHS.library}?`) ||
    path.startsWith(`${ROUTE_PATHS.library}#`) ||
    path === FOLDER_VIDEOS_PATH ||
    path.startsWith(`${FOLDER_VIDEOS_PATH}?`) ||
    path.startsWith(`${FOLDER_VIDEOS_PATH}#`) ||
    path === ROUTE_PATHS.folders ||
    path.startsWith(`${ROUTE_PATHS.folders}?`) ||
    path.startsWith(`${ROUTE_PATHS.folders}#`);
}

export function playerRoute(path: string): string {
  return routeWithSearch(PLAYER_PATH, "path", path);
}
