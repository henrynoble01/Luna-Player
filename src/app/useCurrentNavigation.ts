import { useMatches } from "react-router";

import type { NavigationRoute } from "../types";

export interface NavigationHandle {
  route: NavigationRoute;
  title: string;
}

export interface CurrentNavigation {
  route: NavigationRoute;
  title: string;
}

const FALLBACK_NAVIGATION: CurrentNavigation = {
  route: "library",
  title: "Library",
};

function isNavigationHandle(handle: unknown): handle is NavigationHandle {
  if (!handle || typeof handle !== "object") return false;

  const candidate = handle as Partial<NavigationHandle>;
  return typeof candidate.route === "string" &&
    typeof candidate.title === "string";
}

export function useCurrentNavigation(): CurrentNavigation {
  const matches = useMatches();

  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const handle = matches[index].handle;
    if (isNavigationHandle(handle)) return handle;
  }

  return FALLBACK_NAVIGATION;
}
