import { describe, expect, it } from "vitest";

import {
  folderRoute,
  playerNavigationState,
  playerReturnTo,
  playerRoute,
  routeFromPathname,
  ROUTE_PATHS,
  videosRoute,
} from "../../src/app/routes";

describe("application routes", () => {
  it("maps paths to the active navigation route", () => {
    expect(routeFromPathname("/videos")).toBe("videos");
    expect(routeFromPathname("/folders?path=C%3A%5CMedia")).toBe("folders");
    expect(routeFromPathname("/history")).toBe("history");
    expect(routeFromPathname("/settings")).toBe("settings");
    expect(routeFromPathname("/player?path=movie.mp4")).toBe("videos");
    expect(routeFromPathname("/unknown")).toBe("videos");
  });

  it("encodes opaque filesystem paths in query parameters", () => {
    const folder = folderRoute("C:\\Users\\Luna\\My Videos");
    const player = playerRoute("C:\\Users\\Luna\\movie #1.mp4");
    const videos = videosRoute("C:\\Users\\Luna\\My Videos");

    expect(folder.startsWith(`${ROUTE_PATHS.folders}?path=`)).toBe(true);
    expect(new URLSearchParams(folder.split("?")[1]).get("path")).toBe("C:\\Users\\Luna\\My Videos");
    expect(new URLSearchParams(player.split("?")[1]).get("path")).toBe("C:\\Users\\Luna\\movie #1.mp4");
    expect(videos.startsWith(`${ROUTE_PATHS.videos}?folder=`)).toBe(true);
    expect(new URLSearchParams(videos.split("?")[1]).get("folder")).toBe("C:\\Users\\Luna\\My Videos");
  });

  it("preserves a safe player return route and falls back for invalid state", () => {
    const returnTo = videosRoute("C:\\Users\\Luna\\My Videos");

    expect(playerReturnTo(playerNavigationState(returnTo))).toBe(returnTo);
    expect(playerReturnTo({ returnTo: "/player?path=other.mp4" })).toBe(
      ROUTE_PATHS.videos,
    );
    expect(playerReturnTo({ returnTo: "https://example.com" })).toBe(
      ROUTE_PATHS.videos,
    );
    expect(playerReturnTo(null)).toBe(ROUTE_PATHS.videos);
  });
});
