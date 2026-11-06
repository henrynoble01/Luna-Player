import { createContext } from "react";

/** Portal target keeps the playback controller and its queue in one React tree. */
export const PlayerSidebarContext = createContext<HTMLDivElement | null>(null);
