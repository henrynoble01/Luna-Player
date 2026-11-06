import { createContext } from "react";

/** Lets a route render its live heading and summary in the fixed top bar. */
export const TopBarContentContext = createContext<HTMLDivElement | null>(null);
