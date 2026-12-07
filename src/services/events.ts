import { listen } from "@tauri-apps/api/event";

import type {
  ExternalFileOpenedEvent,
  DirectoryInvalidatedEvent,
  LibraryScanProgressEvent,
  MediaItem,
  MetadataUpdatedEvent,
  PlaybackErrorEvent,
  PlaybackEvent,
  PlaybackAudioState,
  PlaybackUpscaleState,
  ScanProgressEvent,
  ThumbnailReadyEvent,
} from "../types";
import { normalizeCommandError } from "./tauriApi";

export type Unsubscribe = () => void;

type EventHandler<T> = (payload: T) => void;

async function subscribe<T>(eventName: string, handler: EventHandler<T>): Promise<Unsubscribe> {
  try {
    const unlisten = await listen<T>(eventName, (event) => handler(event.payload));
    let active = true;

    return () => {
      if (active) {
        active = false;
        unlisten();
      }
    };
  } catch (error: unknown) {
    throw normalizeCommandError(error);
  }
}

export function onScanProgress(handler: EventHandler<ScanProgressEvent>): Promise<Unsubscribe> {
  return subscribe("scan_progress", handler);
}

export function onLibraryScanProgress(
  handler: EventHandler<LibraryScanProgressEvent>,
): Promise<Unsubscribe> {
  return subscribe("library_scan_progress", handler);
}

export function onLibraryCatalogBatch(handler: EventHandler<MediaItem[]>): Promise<Unsubscribe> {
  return subscribe("library_catalog_batch", handler);
}

export function onMetadataUpdated(handler: EventHandler<MetadataUpdatedEvent>): Promise<Unsubscribe> {
  return subscribe("metadata_updated", handler);
}

export function onThumbnailReady(handler: EventHandler<ThumbnailReadyEvent>): Promise<Unsubscribe> {
  return subscribe("thumbnail_ready", handler);
}

export function onPlaybackEvent(handler: EventHandler<PlaybackEvent>): Promise<Unsubscribe> {
  return subscribe("playback_event", handler);
}

export function onPlaybackAudioChanged(handler: EventHandler<PlaybackAudioState>): Promise<Unsubscribe> {
  return subscribe("playback_audio_changed", handler);
}

export function onPlaybackUpscaleChanged(
  handler: EventHandler<PlaybackUpscaleState>,
): Promise<Unsubscribe> {
  return subscribe("playback_upscale_changed", handler);
}

export function onPlaybackAudioFlush(handler: () => void): Promise<Unsubscribe> {
  return subscribe("playback_flush_audio", handler);
}

export function onPlaybackError(handler: EventHandler<PlaybackErrorEvent>): Promise<Unsubscribe> {
  return subscribe("playback_error", handler);
}

export function onPlaybackPointerActivity(handler: EventHandler<"move" | "press" | "doublePress">): Promise<Unsubscribe> {
  return subscribe("playback_pointer_activity", handler);
}

export function onExternalFileOpened(
  handler: EventHandler<ExternalFileOpenedEvent>,
): Promise<Unsubscribe> {
  return subscribe("external_file_opened", handler);
}

export function onDirectoryInvalidated(
  handler: EventHandler<DirectoryInvalidatedEvent>,
): Promise<Unsubscribe> {
  return subscribe("directory_invalidated", handler);
}
