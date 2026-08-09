import { createBrowserRouter, Navigate } from "react-router";

import App from "./App";
import { ROUTE_PATHS } from "./app/routes";
import { FoldersPage } from "./routes/FoldersPage";
import { HistoryPage } from "./routes/HistoryPage";
import { HomePage } from "./routes/HomePage";
import { PlayerPage } from "./routes/PlayerPage";
import { SettingsPage } from "./routes/SettingsPage";
import { VideosPage } from "./routes/VideosPage";

export const router = createBrowserRouter([
  {
    path: "/",
    element: <App />,
    children: [
      { index: true, element: <Navigate to={ROUTE_PATHS.videos} replace /> },
      { path: "home", element: <HomePage /> },
      { path: "videos", element: <VideosPage /> },
      { path: "folders", element: <FoldersPage /> },
      { path: "history", element: <HistoryPage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "player", element: <PlayerPage /> },
      { path: "*", element: <Navigate to={ROUTE_PATHS.videos} replace /> },
    ],
  },
]);
