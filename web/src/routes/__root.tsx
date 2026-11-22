import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AppUiProvider } from "../components/context/AppUiContext";
import { DownloadModal } from "../components/download/DownloadModal";
import { SiteFooter } from "../components/layout/SiteFooter";
import { SiteNavbar } from "../components/layout/SiteNavbar";
import { detectClientPlatform, getVisitorPlatform } from "../server/platform";
import appCss from "../styles/app.css?url";

export const Route = createRootRoute({
  loader: async () => {
    try {
      return await getVisitorPlatform();
    } catch {
      return detectClientPlatform();
    }
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Luna Player — Desktop video player" },
      {
        name: "description",
        content:
          "Play your video collection with Luna Player. Explore picture settings, tune audio and find installers for Windows, macOS and Linux.",
      },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/svg+xml", href: "/assets/luna_player_mark.svg" },
    ],
  }),
  component: RootComponent,
});

function RootComponent() {
  const loaderData = Route.useLoaderData();

  return (
    <RootDocument>
      <AppUiProvider initialPlatform={loaderData?.platform ?? "windows"}>
        <div className="flex min-h-screen flex-col bg-luna-canvas text-luna-text">
          <SiteNavbar />
          <main className="flex-1">
            <Outlet />
          </main>
          <SiteFooter />
          <DownloadModal />
        </div>
      </AppUiProvider>
    </RootDocument>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      <body className="bg-luna-canvas text-luna-text antialiased">
        {children}
        <Scripts />
      </body>
    </html>
  );
}
