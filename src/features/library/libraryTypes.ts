import type {
  Density,
  SortDirection,
  SortField,
  ThumbnailPayload,
  ViewMode,
} from "../../types";

export type LibraryRouteContext = "videos" | "folders";

export interface RecycledFolder {
  path: string;
  parent: string | null;
  wasOpen: boolean;
}

export type LibraryRequestStatus = "idle" | "loading" | "ready" | "error";

export interface LibraryFailure {
  code: string | null;
  message: string;
  path: string | null;
}

export type ThumbnailRequestStatus =
  | "idle"
  | "loading"
  | "ready"
  | "missing"
  | "error";

export interface ThumbnailState {
  status: ThumbnailRequestStatus;
  payload: ThumbnailPayload | null;
}

export type CachedThumbnails = ReadonlyMap<string, ThumbnailPayload | null>;

export interface LibraryPreferences {
  viewMode: ViewMode;
  density: Density;
  thumbnailSize: number;
  sortField: SortField;
  sortDirection: SortDirection;
}

export const DEFAULT_LIBRARY_PREFERENCES: LibraryPreferences = {
  viewMode: "grid",
  density: "comfortable",
  thumbnailSize: 176,
  sortField: "name",
  sortDirection: "asc",
};

export const EMPTY_THUMBNAIL_STATE: ThumbnailState = {
  status: "idle",
  payload: null,
};
