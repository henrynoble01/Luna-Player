import { atom } from "jotai";

import type { PlayerMedia } from "../../features/player/playerTypes";
import { directFolderForMedia } from "../../features/library/mediaGrouping";
import { isLibraryPathVisible } from "../../features/library/librarySelectors";
import {
  getHistory,
  normalizeCommandError,
  savePreferences,
} from "../../services/tauriApi";
import type {
  AppSettings,
  CommandError,
  EqualizerGains,
  HistoryItem,
  VideoUpscalePreset,
} from "../../types";
import { DEFAULT_SETTINGS } from "../appConstants";

export const currentFolderAtom = atom<string | null>(null);
export const staleFolderAtom = atom<string | null>(null);
export const startupLoadingAtom = atom(true);

export const settingsAtom = atom<AppSettings>(DEFAULT_SETTINGS);
export const themeAtom = atom((get) => get(settingsAtom).theme);

export const selectedMediaAtom = atom<PlayerMedia | null>(null);
export const queueAtom = atom<PlayerMedia[]>([]);
export const completedMediaIdsAtom = atom<ReadonlySet<string>>(new Set<string>());
const playbackHistoryAtom = atom<readonly HistoryItem[]>([]);
const historyReadRevisionAtom = atom(0);
const includeRecycleBinAtom = atom((get) => get(settingsAtom).includeRecycleBin);
export const lastPlayedTargetsAtom = atom((get) => {
  const includeRecycleBin = get(includeRecycleBinAtom);
  const byFolder = new Map<string, HistoryItem>();
  let latest: HistoryItem | undefined;
  // getHistory returns newest first, including completed rewatches.
  for (const item of get(playbackHistoryAtom)) {
    const { media } = item;
    if (media.mediaType !== "video" || !media.available || !isLibraryPathVisible(media.canonicalPath, includeRecycleBin)) continue;
    latest ??= item;
    const folder = directFolderForMedia(media.canonicalPath);
    if (folder.path && !byFolder.has(folder.key)) byFolder.set(folder.key, item);
  }
  return { latest, byFolder };
});
export const refreshRevisionAtom = atom(0);

export const commandErrorAtom = atom<CommandError | null>(null);

const settingsWriteChainAtom = atom<Promise<void>>(Promise.resolve());

export const acceptSettingsAtom = atom(
  null,
  (_get, set, nextSettings: AppSettings) => {
    set(settingsAtom, nextSettings);
  },
);

export const persistSettingsAtom = atom(
  null,
  async (get, set, nextSettings: AppSettings) => {
    set(settingsAtom, nextSettings);

    const write = get(settingsWriteChainAtom)
      .catch(() => undefined)
      .then(() => savePreferences(nextSettings));
    set(settingsWriteChainAtom, write.catch(() => undefined));
    await write;
  },
);

/** Merge at write time so async navigation cannot restore stale preferences. */
export const persistSettingsChangesAtom = atom(
  null,
  async (get, set, changes: Partial<AppSettings>) => {
    await set(persistSettingsAtom, { ...get(settingsAtom), ...changes });
  },
);

export const persistSettingsPatchAtom = atom(
  null,
  async (_get, set, changes: Partial<AppSettings>) => {
    try {
      await set(persistSettingsChangesAtom, changes);
    } catch (error: unknown) {
      set(commandErrorAtom, normalizeCommandError(error));
    }
  },
);

export const equalizerSaveStatusAtom = atom<"saved" | "saving" | "error">("saved");
const equalizerSaveRevisionAtom = atom(0);

/** Autosave independently of the player component's mount/unmount lifecycle. */
export const persistEqualizerGainsAtom = atom(
  null,
  async (get, set, update: EqualizerGains | ((current: EqualizerGains) => EqualizerGains)) => {
    const gains = typeof update === "function" ? update(get(settingsAtom).equalizerGains) : update;
    const revision = get(equalizerSaveRevisionAtom) + 1;
    set(equalizerSaveRevisionAtom, revision);
    set(equalizerSaveStatusAtom, "saving");
    try {
      await set(persistSettingsChangesAtom, { equalizerGains: gains });
      if (get(equalizerSaveRevisionAtom) === revision) set(equalizerSaveStatusAtom, "saved");
    } catch {
      // Preference errors belong to the equalizer; keep playback running.
      if (get(equalizerSaveRevisionAtom) === revision) set(equalizerSaveStatusAtom, "error");
    }
  },
);

export const upscaleSaveStatusAtom = atom<"saved" | "saving" | "error">("saved");
const upscaleSaveRevisionAtom = atom(0);

/** Autosave video upscaling preset independently of component mount/unmount. */
export const persistUpscalePresetAtom = atom(
  null,
  async (get, set, preset: VideoUpscalePreset) => {
    const revision = get(upscaleSaveRevisionAtom) + 1;
    set(upscaleSaveRevisionAtom, revision);
    set(upscaleSaveStatusAtom, "saving");
    try {
      await set(persistSettingsChangesAtom, { upscalePreset: preset });
      if (get(upscaleSaveRevisionAtom) === revision) set(upscaleSaveStatusAtom, "saved");
    } catch {
      // Keep playback running if persistence fails; UpscaleControl shows the warning.
      if (get(upscaleSaveRevisionAtom) === revision) set(upscaleSaveStatusAtom, "error");
    }
  },
);

export const audioCleanupSaveStatusAtom = atom<"saved" | "saving" | "error">("saved");
const audioCleanupSaveRevisionAtom = atom(0);

/** Autosave audio cleanup toggles independently of component mount/unmount. */
export const persistAudioCleanupAtom = atom(
  null,
  async (
    get,
    set,
    changes: Partial<Pick<AppSettings, "audioNoiseReduction" | "audioDialogueClarity">>,
  ) => {
    const revision = get(audioCleanupSaveRevisionAtom) + 1;
    set(audioCleanupSaveRevisionAtom, revision);
    set(audioCleanupSaveStatusAtom, "saving");
    try {
      await set(persistSettingsChangesAtom, changes);
      if (get(audioCleanupSaveRevisionAtom) === revision) set(audioCleanupSaveStatusAtom, "saved");
    } catch {
      if (get(audioCleanupSaveRevisionAtom) === revision) set(audioCleanupSaveStatusAtom, "error");
    }
  },
);

export const refreshPlaybackHistoryAtom = atom(null, async (get, set) => {
  const revision = get(historyReadRevisionAtom) + 1;
  set(historyReadRevisionAtom, revision);
  try {
    const history = await getHistory();
    if (get(historyReadRevisionAtom) !== revision) return;
    set(completedMediaIdsAtom, new Set(
      history
        .filter((item) => item.playback.completed)
        .map((item) => item.media.id),
    ));
    set(playbackHistoryAtom, history);
  } catch {
    // Playback and library rendering remain usable when history is unavailable.
  }
});

export const handleMediaCompletedAtom = atom(
  null,
  (_get, set, mediaId: string) => {
    set(completedMediaIdsAtom, (current: ReadonlySet<string>) => {
      if (current.has(mediaId)) return current;
      return new Set(current).add(mediaId);
    });
  },
);

export const bumpRefreshRevisionAtom = atom(null, (_get, set) => {
  set(refreshRevisionAtom, (revision) => revision + 1);
});

export const clearPlayerAtom = atom(null, (_get, set) => {
  set(selectedMediaAtom, null);
  set(queueAtom, []);
});

export const reportCommandErrorAtom = atom(null, (_get, set, error: unknown) => {
  set(commandErrorAtom, normalizeCommandError(error));
});

export const clearCommandErrorAtom = atom(null, (_get, set) => {
  set(commandErrorAtom, null);
});
