import type { NavigationRoute } from "../types";

export const ROUTE_PATHS: Record<NavigationRoute, string> = {
  home: "/home",
  videos: "/videos",
  folders: "/folders",
  history: "/history",
  settings: "/settings",
};

export interface PlayerNavigationState {
  returnTo: string;
}

export function playerNavigationState(returnTo: string): PlayerNavigationState {
  return { returnTo };
}

export function playerReturnTo(
  state: unknown,
  fallback = ROUTE_PATHS.videos,
): string {
  if (typeof state !== "object" || state === null) return fallback;

  const candidate = state as Partial<PlayerNavigationState>;
  return typeof candidate.returnTo === "string" &&
      candidate.returnTo.startsWith("/") &&
      !candidate.returnTo.startsWith("/player")
    ? candidate.returnTo
    : fallback;
}

export function routeFromPathname(pathname: string): NavigationRoute {
  if (pathname.startsWith("/home")) return "home";
  if (pathname.startsWith("/folders")) return "folders";
  if (pathname.startsWith("/history")) return "history";
  if (pathname.startsWith("/settings")) return "settings";
  return "videos";
}

function routeWithSearch(pathname: string, key: string, value: string): string {
  const search = new URLSearchParams({ [key]: value });
  return `${pathname}?${search.toString()}`;
}

export function folderRoute(path: string): string {
  return routeWithSearch(ROUTE_PATHS.folders, "path", path);
}

export function videosRoute(folderPath?: string | null): string {
  return folderPath ? routeWithSearch(ROUTE_PATHS.videos, "folder", folderPath) : ROUTE_PATHS.videos;
}

export function playerRoute(path: string): string {
  return routeWithSearch("/player", "path", path);
}
