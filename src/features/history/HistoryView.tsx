import { createPortal } from "react-dom";
import { FileName } from "../../components/ui/FileName";
import { TopBarContentContext } from "../../components/layout/TopBarContentContext";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type {
  CommandError,
  HistoryItem,
  MediaItem,
  NavigationRoute,
} from "../../types";
import {
  clearHistory,
  getHistory,
  removeHistory,
} from "../../services/tauriApi";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  ProgressBar,
  Skeleton,
} from "../../components/ui";
import { SectionHeader } from "../../components/layout";
import {
  formatDuration,
  formatLastPlayedAt,
  getProgressPercent,
  playbackActionLabel,
} from "../home/homeFormatters";
import { formatDisplayPath } from "../library/libraryFormatters";
import { sortHistoryRecentFirst } from "./historySelectors";

export interface HistoryViewProps {
  onOpenMedia: (media: MediaItem) => void | Promise<void>;
  onNavigate: (route: NavigationRoute) => void;
  onHistoryCleared?: () => void | Promise<void>;
  onHistoryChanged?: () => void | Promise<void>;
}

function getErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") {
    return null;
  }

  const code = (error as Partial<CommandError>).code;
  return typeof code === "string" ? code : null;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (!error || typeof error !== "object") {
    return fallback;
  }

  const message = (error as Partial<CommandError>).message;
  return typeof message === "string" && message.trim().length > 0
    ? message
    : fallback;
}

function describeHistoryError(error: unknown): string {
  switch (getErrorCode(error)) {
    case "not_found":
      return "Some history entries point to files that are no longer available. You can remove those entries below.";
    case "access_denied":
      return "History could not be read because the local database was not accessible.";
    case "database":
      return "Luna could not read local history. Try again; your media files are not affected.";
    default:
      return getErrorMessage(
        error,
        "History could not be refreshed. Try again.",
      );
  }
}

function describeMutationError(error: unknown, action: string): string {
  switch (getErrorCode(error)) {
    case "database":
      return `Luna could not ${action} because local history is unavailable. Try again.`;
    case "not_found":
      return "That history entry is already unavailable. Refresh and try again.";
    case "access_denied":
      return "Luna could not change local history because access was denied.";
    default:
      return getErrorMessage(error, `Luna could not ${action}. Try again.`);
  }
}

function describeOpenError(error: unknown): string {
  switch (getErrorCode(error)) {
    case "not_found":
      return "That file is no longer available. Remove the entry or reconnect the drive.";
    case "access_denied":
      return "Luna could not open that file because access was denied.";
    case "unsupported_media":
      return "That file is not supported by the playback engine.";
    case "playback":
      return "Playback could not start for that file. Try another item or check the file itself.";
    default:
      return getErrorMessage(
        error,
        "Luna could not open that media. Try again.",
      );
  }
}

function HistoryItemCard({
  item,
  onOpenMedia,
  onRemove,
  isRemoving,
}: {
  item: HistoryItem;
  onOpenMedia: HistoryViewProps["onOpenMedia"];
  onRemove: (mediaId: string) => void;
  isRemoving: boolean;
}) {
  const progress = getProgressPercent(item);
  const available = item.media.available;
  const action = playbackActionLabel(item);
  const path = formatDisplayPath(item.media.canonicalPath);

  return (
    <Card className="flex flex-col gap-4 p-4 md:flex-row md:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <h3 className="font-medium" aria-label={item.media.fileName}>
              <FileName name={item.media.fileName} />
            </h3>
            <p
              className="mt-1 truncate text-sm text-luna-muted"
              title={path}
            >
              {path}
            </p>
          </div>
          <time
            className="shrink-0 text-xs text-luna-muted"
            dateTime={item.playback.lastPlayedAt ?? undefined}
          >
            {formatLastPlayedAt(item.playback.lastPlayedAt)}
          </time>
        </div>

        <div className="mt-4 space-y-2">
          <ProgressBar value={progress} max={100} label="Playback progress" />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-luna-muted">
            <span>
              {available ? `${progress}% played` : "File unavailable"}
            </span>
            <span>
              {formatDuration(item.playback.positionMs)} of {formatDuration(
                item.playback.durationMs || item.media.durationMs,
              )}
            </span>
          </div>
        </div>

        {!available && (
          <p className="mt-3 text-sm text-luna-warning" role="status">
            The file may have been moved, deleted, or left on a disconnected
            drive.
          </p>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap gap-2 md:flex-col md:items-stretch">
        <Button
          type="button"
          variant="primary"
          disabled={!available}
          aria-label={available ? action + " " + item.media.fileName : item.media.fileName + " is unavailable"}
          onClick={() => {
            void onOpenMedia(item.media);
          }}
        >
          {available ? action : "Unavailable"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={isRemoving}
          aria-label={`Remove ${item.media.fileName} from history`}
          onClick={() => onRemove(item.media.id)}
        >
          {isRemoving ? "Removing…" : "Remove"}
        </Button>
      </div>
    </Card>
  );
}

function HistoryLoadingState() {
  return (
    <div className="space-y-3" aria-label="Loading history">
      {["history-skeleton-1", "history-skeleton-2", "history-skeleton-3"].map((
        key,
      ) => (
        <Card key={key} className="space-y-3 p-4">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-2 w-full" />
        </Card>
      ))}
    </div>
  );
}

export function HistoryView(
  { onOpenMedia, onNavigate, onHistoryCleared, onHistoryChanged }: HistoryViewProps,
) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<CommandError | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState(false);
  const [isClearDialogOpen, setIsClearDialogOpen] = useState(false);
  const requestVersion = useRef(0);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    setIsLoading(true);
    setLoadError(null);

    try {
      const nextItems = await getHistory();
      if (version !== requestVersion.current) {
        return;
      }

      setItems(sortHistoryRecentFirst(nextItems));
    } catch (error: unknown) {
      if (version !== requestVersion.current) {
        return;
      }

      setLoadError(error as CommandError);
    } finally {
      if (version === requestVersion.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();
    return () => {
      mountedRef.current = false;
      requestVersion.current += 1;
    };
  }, [refresh]);

  const openMedia = async (media: MediaItem) => {
    setMutationError(null);
    try {
      await onOpenMedia(media);
    } catch (error: unknown) {
      if (mountedRef.current) {
        setMutationError(describeOpenError(error));
      }
    }
  };

  const handleRemove = async (mediaId: string) => {
    if (removingId) {
      return;
    }

    setMutationError(null);
    setRemovingId(mediaId);
    try {
      await removeHistory(mediaId);
      if (!mountedRef.current) {
        return;
      }
      await refresh();
      if (mountedRef.current) {
        await onHistoryChanged?.();
      }
    } catch (error: unknown) {
      if (mountedRef.current) {
        setMutationError(
          describeMutationError(error, "remove that history entry"),
        );
      }
    } finally {
      if (mountedRef.current) {
        setRemovingId(null);
      }
    }
  };

  const handleClearHistory = async () => {
    if (isClearing) {
      return;
    }

    setMutationError(null);
    setIsClearing(true);
    try {
      await clearHistory();
      if (!mountedRef.current) {
        return;
      }
      setIsClearDialogOpen(false);
      await refresh();
      if (mountedRef.current) {
        await onHistoryCleared?.();
        await onHistoryChanged?.();
      }
    } catch (error: unknown) {
      if (mountedRef.current) {
        setMutationError(describeMutationError(error, "clear history"));
      }
    } finally {
      if (mountedRef.current) {
        setIsClearing(false);
      }
    }
  };

  const topBar = useContext(TopBarContentContext);
  const header = (
    <div className="flex items-center justify-between gap-4">
      <h1 className="text-xl font-semibold">History</h1>
      <Button variant="ghost" size="sm" disabled={items.length === 0 || isClearing}
        onClick={() => setIsClearDialogOpen(true)}>Clear all history</Button>
    </div>
  );
  return (
    <section className="space-y-6 px-4 py-6 sm:px-6 lg:px-8" aria-label="History">
      {topBar ? createPortal(header, topBar) : header}
      {mutationError && (
        <div
          className="flex items-start justify-between gap-4 rounded-lg border border-luna-danger/30 bg-luna-danger/5 p-4 text-sm"
          role="alert"
        >
          <p>{mutationError}</p>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setMutationError(null)}
            aria-label="Dismiss message"
          >
            Dismiss
          </Button>
        </div>
      )}

      {loadError && (
        <div role="alert">
          <ErrorState
            title="History could not be refreshed"
            description={describeHistoryError(loadError)}
            action={
              <Button
                type="button"
                variant="secondary"
                onClick={() => void refresh()}
              >
                Try again
              </Button>
            }
          />
        </div>
      )}

      {isLoading && items.length === 0
        ? <HistoryLoadingState />
        : items.length > 0
        ? (
          <section aria-label="History items" className="space-y-4">
            <SectionHeader
              title={`${items.length} ${items.length === 1 ? "item" : "items"}`}
            />
            <div
              className="space-y-3"
              role="list"
              aria-label="Playback history"
            >
              {items.map((item) => (
                <div key={item.media.id} role="listitem">
                  <HistoryItemCard
                    item={item}
                    onOpenMedia={openMedia}
                    onRemove={(mediaId) => void handleRemove(mediaId)}
                    isRemoving={removingId === item.media.id}
                  />
                </div>
              ))}
            </div>
          </section>
        )
        : (
          <Card className="p-8">
            <EmptyState
              title="Your history is empty"
              description="Videos you play will appear here with their last position and play time."
              action={
                <Button
                  type="button"
                  variant="secondary"
                onClick={() => onNavigate("library")}
              >
                Back to library
                </Button>
              }
            />
          </Card>
        )}

      <ConfirmDialog
        open={isClearDialogOpen}
        title="Clear all history?"
        description="This removes saved playback history and resume positions from this device. Your media files and preferences will stay untouched."
        confirmLabel={isClearing ? "Clearing…" : "Clear history"}
        cancelLabel="Keep history"
        confirmVariant="danger"
        confirming={isClearing}
        onConfirm={() => void handleClearHistory()}
        onClose={() => {
          if (!isClearing) {
            setIsClearDialogOpen(false);
          }
        }}
      />
    </section>
  );
}
