import { createBrowserRouter, Navigate } from "react-router";

import App from "./App";
import { ROUTE_PATHS } from "./app/navigationPaths";
import type { NavigationHandle } from "./app/useCurrentNavigation";
import { FoldersPage } from "./routes/FoldersPage";
import { HistoryPage } from "./routes/HistoryPage";
import { HomePage } from "./routes/HomePage";
import { FolderVideosPage } from "./routes/FolderVideosPage";
import { LibraryPage } from "./routes/LibraryPage";
import { PlayerPage } from "./routes/PlayerPage";
import { SettingsPage } from "./routes/SettingsPage";

export const router = createBrowserRouter([
  {
    path: "/",
    element: <App />,
    children: [
      { index: true, element: <Navigate to={ROUTE_PATHS.library} replace /> },
      {
        path: "home",
        element: <HomePage />,
        handle: { route: "home", title: "Home" } satisfies NavigationHandle,
      },
      {
        path: "library",
        element: <LibraryPage />,
        handle: { route: "library", title: "Library" } satisfies NavigationHandle,
      },
      {
        path: "library/folder",
        element: <FolderVideosPage />,
        handle: { route: "library", title: "Videos" } satisfies NavigationHandle,
      },
      {
        path: "folders",
        element: <FoldersPage />,
        handle: { route: "folders", title: "Folders" } satisfies NavigationHandle,
      },
      {
        path: "history",
        element: <HistoryPage />,
        handle: { route: "history", title: "History" } satisfies NavigationHandle,
      },
      {
        path: "settings",
        element: <SettingsPage />,
        handle: { route: "settings", title: "Settings" } satisfies NavigationHandle,
      },
      { path: "player", element: <PlayerPage /> },
      { path: "*", element: <Navigate to={ROUTE_PATHS.library} replace /> },
    ],
  },
]);
