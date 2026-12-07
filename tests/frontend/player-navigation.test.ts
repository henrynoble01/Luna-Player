import { describe, expect, it } from "vitest";

import {
  playerNavigationState,
  playerReturnTo,
} from "../../src/features/player/playerNavigation";
import { folderRoute, folderVideosRoute, ROUTE_PATHS } from "../../src/app/navigationPaths";

describe("player navigation state", () => {
  it("returns the player to the library folder page", () => {
    const returnTo = folderVideosRoute("C:\\Users\\Luna\\My Videos");

    expect(playerReturnTo(playerNavigationState(returnTo))).toBe(returnTo);
    const folders = folderRoute("C:\\Users\\Luna\\My Videos");
    expect(playerReturnTo(playerNavigationState(folders))).toBe(folders);
    expect(playerReturnTo(playerNavigationState("/home"))).toBe(
      ROUTE_PATHS.library,
    );
    expect(playerReturnTo(playerNavigationState("/history"))).toBe(
      ROUTE_PATHS.library,
    );
    expect(playerReturnTo({ returnTo: "/player?path=other.mp4" })).toBe(
      ROUTE_PATHS.library,
    );
    expect(playerReturnTo({ returnTo: "https://example.com" })).toBe(
      ROUTE_PATHS.library,
    );
    expect(playerReturnTo(null)).toBe(ROUTE_PATHS.library);
  });
});
