export interface DemoMediaItem {
  id: string;
  fileName: string;
  folderName: string;
  folderPath: string;
  extension: string;
  durationMs: number;
  sizeBytes: number;
  resolution: string;
  codec: string;
  fps: number;
  resumePositionMs?: number;
  completed?: boolean;
  palette: [string, string, string];
  sceneTag: string;
}

export interface DemoFolder {
  id: string;
  name: string;
  path: string;
  mediaCount: number;
  totalDurationLabel: string;
  accent: string;
}

export const DEMO_FOLDERS: DemoFolder[] = [
  {
    id: "folder-cinema",
    name: "Cinema Masters 4K",
    path: "Cinema Masters 4K",
    mediaCount: 4,
    totalDurationLabel: "2h 18m",
    accent: "#a9dcff",
  },
  {
    id: "folder-animation",
    name: "Animation & Styled ASS",
    path: "Animation & Styled ASS",
    mediaCount: 3,
    totalDurationLabel: "1h 14m",
    accent: "#6cdaa7",
  },
  {
    id: "folder-studio",
    name: "Studio Mastering Reels",
    path: "Studio Mastering Reels",
    mediaCount: 3,
    totalDurationLabel: "46m",
    accent: "#f3c978",
  },
];

export const DEMO_MEDIA: DemoMediaItem[] = [
  {
    id: "media-orbital-horizon",
    fileName: "Orbital_Horizon_4K_HDR_Master.mkv",
    folderName: "Cinema Masters 4K",
    folderPath: "Cinema Masters 4K",
    extension: "mkv",
    durationMs: 2_658_000, // 44:18
    sizeBytes: 4_820_000_000,
    resolution: "3840x2160",
    codec: "HEVC 10-bit",
    fps: 60,
    resumePositionMs: 862_000, // 14:22
    palette: ["#091829", "#1d4e78", "#a9dcff"],
    sceneTag: "Deep Space Odyssey",
  },
  {
    id: "media-neon-rain",
    fileName: "Tokyo_Neon_Rain_DolbyAtmos.mp4",
    folderName: "Cinema Masters 4K",
    folderPath: "Cinema Masters 4K",
    extension: "mp4",
    durationMs: 1_945_000, // 32:25
    sizeBytes: 3_190_000_000,
    resolution: "3840x2160",
    codec: "AV1 HDR",
    fps: 60,
    resumePositionMs: 1_120_000,
    palette: ["#190a24", "#4a1b6d", "#7fc4ee"],
    sceneTag: "Cyberpunk Rain",
  },
  {
    id: "media-glacier-drift",
    fileName: "Arctic_Glacier_TimeLapse_RAW.mov",
    folderName: "Cinema Masters 4K",
    folderPath: "Cinema Masters 4K",
    extension: "mov",
    durationMs: 1_124_000, // 18:44
    sizeBytes: 2_450_000_000,
    resolution: "3840x2160",
    codec: "ProRes 422",
    fps: 60,
    completed: true,
    palette: ["#071c22", "#164e63", "#bae6fd"],
    sceneTag: "Nordic Horizons",
  },
  {
    id: "media-starlight-anime",
    fileName: "Starlight_Chronicles_EP04_ASS.mkv",
    folderName: "Animation & Styled ASS",
    folderPath: "Animation & Styled ASS",
    extension: "mkv",
    durationMs: 1_440_000, // 24:00
    sizeBytes: 1_380_000_000,
    resolution: "1920x1080",
    codec: "H.264 Hi10P",
    fps: 24,
    resumePositionMs: 540_000,
    palette: ["#10132e", "#3730a3", "#9edbff"],
    sceneTag: "Styled ASS Anime",
  },
  {
    id: "media-solaris-cut",
    fileName: "Solaris_Directors_Cut_Remaster.webm",
    folderName: "Studio Mastering Reels",
    folderPath: "Studio Mastering Reels",
    extension: "webm",
    durationMs: 1_710_000, // 28:30
    sizeBytes: 1_920_000_000,
    resolution: "2560x1440",
    codec: "VP9 Profile 2",
    fps: 60,
    completed: true,
    palette: ["#241409", "#78350f", "#f3c978"],
    sceneTag: "Amber Analog Film",
  },
  {
    id: "media-acoustic-session",
    fileName: "Midnight_Orchestra_Acoustic_7.1.m2ts",
    folderName: "Studio Mastering Reels",
    folderPath: "Studio Mastering Reels",
    extension: "m2ts",
    durationMs: 1_068_000, // 17:48
    sizeBytes: 2_890_000_000,
    resolution: "3840x2160",
    codec: "HEVC",
    fps: 60,
    palette: ["#091f18", "#115e46", "#6cdaa7"],
    sceneTag: "Studio Soundstage",
  },
];

export const DEMO_AUDIO_TRACKS = [
  { id: 1, label: "English · Studio Master (5.1 PCM)", language: "eng", codec: "PCM 24-bit" },
  { id: 2, label: "English · Director Commentary (Stereo)", language: "eng", codec: "AAC 320k" },
  { id: 3, label: "Isolated Film Score (Lossless)", language: "zxx", codec: "FLAC" },
];

export const DEMO_SUBTITLE_TRACKS = [
  { id: 1, label: "English (Styled ASS · Font & Motion)", format: "ASS" as const, language: "eng" },
  { id: 2, label: "English (Clean SRT)", format: "SRT" as const, language: "eng" },
  { id: 3, label: "Director Notes (WebVTT)", format: "VTT" as const, language: "eng" },
  { id: 4, label: "Japanese (SSA)", format: "SSA" as const, language: "jpn" },
];

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) {
    return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  }
  if (bytes >= 1_000_000) {
    return `${Math.round(bytes / 1_000_000)} MB`;
  }
  return `${Math.round(bytes / 1000)} KB`;
}
