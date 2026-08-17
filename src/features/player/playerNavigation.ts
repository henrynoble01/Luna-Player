import {
  isLibraryRoutePath,
  ROUTE_PATHS,
} from "../../app/navigationPaths";

export interface PlayerNavigationState {
  returnTo: string;
}

export function playerNavigationState(returnTo: string): PlayerNavigationState {
  return { returnTo };
}

export function playerReturnTo(
  state: unknown,
  fallback = ROUTE_PATHS.library,
): string {
  if (typeof state !== "object" || state === null) return fallback;

  const candidate = state as Partial<PlayerNavigationState>;
  return typeof candidate.returnTo === "string" &&
      isLibraryRoutePath(candidate.returnTo)
    ? candidate.returnTo
    : fallback;
}
