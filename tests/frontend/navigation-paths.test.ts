import { describe, expect, it } from "vitest";

import {
  folderRoute,
  folderVideosRoute,
  playerRoute,
  ROUTE_PATHS,
} from "../../src/app/navigationPaths";

describe("navigation paths", () => {
  it("encodes opaque filesystem paths in query parameters", () => {
    const folder = folderRoute("C:\\Users\\Luna\\My Videos");
    const player = playerRoute("C:\\Users\\Luna\\movie #1.mp4");
    const folderVideos = folderVideosRoute("C:\\Users\\Luna\\My Videos");

    expect(folder.startsWith(`${ROUTE_PATHS.folders}?path=`)).toBe(true);
    expect(new URLSearchParams(folder.split("?")[1]).get("path")).toBe("C:\\Users\\Luna\\My Videos");
    expect(new URLSearchParams(player.split("?")[1]).get("path")).toBe("C:\\Users\\Luna\\movie #1.mp4");
    expect(folderVideos.startsWith(`${ROUTE_PATHS.library}/folder?path=`)).toBe(true);
    expect(new URLSearchParams(folderVideos.split("?")[1]).get("path")).toBe("C:\\Users\\Luna\\My Videos");
  });
});
