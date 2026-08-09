export type MediaItem = {
  id: string;
  name: string;
  path: string;
  kind: "folder" | "video" | "image";
  extension?: string;
  sizeBytes?: number;
  durationMs?: number;
  modifiedAt?: string;
  available?: boolean;
};

export type PlaybackEvent =
  | { type: "loaded"; durationMs: number }
  | { type: "playing" }
  | { type: "paused"; positionMs: number }
  | { type: "timeUpdated"; positionMs: number; durationMs: number }
  | { type: "buffering"; active: boolean }
  | { type: "ended" }
  | { type: "error"; code: string; message: string };

export type PlaybackState = {
  mediaId: string;
  positionMs: number;
  durationMs: number;
  completed: boolean;
  lastPlayedAt: string;
};

export type SettingsState = {
  lastFolder: string | null;
  viewMode: "list" | "grid";
  density: "compact" | "comfortable" | "large";
  sortField: "name" | "date" | "size" | "duration" | "type";
  sortDirection: "asc" | "desc";
  theme: "system" | "light" | "dark";
};

export const unicodeLongMedia: MediaItem = {
  id: "unicode-long-video",
  name: "旅行 — Семейный фильм — مرحبا — 2026 final cut.mp4",
  path: "C:\\Users\\QA\\Videos\\旅行\\Семейный фильм\\مرحبا — 2026 final cut.mp4",
  kind: "video",
  extension: "mp4",
  sizeBytes: 4_294_967_296,
  durationMs: 7_203_000,
  modifiedAt: "2026-07-30T14:20:00.000Z",
  available: true,
};

export const networkLikeMedia: MediaItem = {
  id: "unc-network-video",
  name: "shared recording.webm",
  path: "\\\\media-server\\qa-share\\shared recording.webm",
  kind: "video",
  extension: "webm",
  sizeBytes: 12_345_678,
  durationMs: 420_000,
  modifiedAt: "2026-08-02T11:00:00.000Z",
  available: true,
};

export const mixedDirectorySnapshot: MediaItem[] = [
  { id: "folder-z", name: "Zeta clips", path: "C:\\Media\\Zeta clips", kind: "folder" },
  { id: "video-b", name: "b.mkv", path: "C:\\Media\\b.mkv", kind: "video", extension: "mkv" },
  { id: "folder-a", name: "Álbum", path: "C:\\Media\\Álbum", kind: "folder" },
  { id: "video-a", name: "a.mp4", path: "C:\\Media\\a.mp4", kind: "video", extension: "mp4" },
  { id: "unsupported", name: "notes.txt", path: "C:\\Media\\notes.txt", kind: "image", extension: "txt" },
];

export const largeDirectorySnapshot: MediaItem[] = Array.from({ length: 2_500 }, (_, index) => ({
  id: `video-${index}`,
  name: `clip-${String(index).padStart(4, "0")}.mp4`,
  path: `C:\\Media\\clip-${String(index).padStart(4, "0")}.mp4`,
  kind: "video" as const,
  extension: "mp4",
  sizeBytes: 10_000_000 + index,
  durationMs: 60_000 + index,
  available: true,
}));

export const playbackEvents: PlaybackEvent[] = [
  { type: "loaded", durationMs: 3_600_000 },
  { type: "playing" },
  { type: "timeUpdated", positionMs: 12_500, durationMs: 3_600_000 },
  { type: "paused", positionMs: 12_500 },
  { type: "ended" },
];

export const resumeState: PlaybackState = {
  mediaId: unicodeLongMedia.id,
  positionMs: 120_000,
  durationMs: 3_600_000,
  completed: false,
  lastPlayedAt: "2026-08-01T09:00:00.000Z",
};

export const historyStates = [
  {
    mediaId: unicodeLongMedia.id,
    positionMs: 120_000,
    durationMs: 3_600_000,
    completed: false,
    lastPlayedAt: "2026-08-01T09:00:00.000Z",
  },
  {
    mediaId: networkLikeMedia.id,
    positionMs: 420_000,
    durationMs: 420_000,
    completed: true,
    lastPlayedAt: "2026-07-31T18:30:00.000Z",
  },
] satisfies PlaybackState[];

export const defaultSettings: SettingsState = {
  lastFolder: null,
  viewMode: "grid",
  density: "comfortable",
  sortField: "name",
  sortDirection: "asc",
  theme: "system",
};

export const commandErrors = {
  notFound: { code: "not_found", message: "The media file could not be found." },
  accessDenied: { code: "access_denied", message: "Access to the selected path was denied." },
  unsupported: { code: "unsupported_media", message: "The media format is not supported." },
  database: { code: "database_error", message: "The playback database is unavailable." },
} as const;
