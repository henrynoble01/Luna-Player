import { memo } from "react";
import { formatDuration } from "./playerFormatters";
import type { PlayerMedia } from "./playerTypes";
import type { QueueSortDirection, QueueSortField } from "./queueSorting";

export interface PlayerQueueProps {
  queue: readonly PlayerMedia[];
  currentMediaId: string;
  onSelectMedia?: (media: PlayerMedia) => void;
  completedMediaIds?: ReadonlySet<string>;
  sortField?: QueueSortField;
  sortDirection?: QueueSortDirection;
  onSortFieldChange?: (field: QueueSortField) => void;
  onSortDirectionChange?: () => void;
}

// Last played can supply the entire library. Transport and overlay changes
// should not traverse every item in that queue.
export const PlayerQueue = memo(function PlayerQueue({
  queue,
  currentMediaId,
  onSelectMedia,
  completedMediaIds,
  sortField = "playlist",
  sortDirection = "asc",
  onSortFieldChange,
  onSortDirectionChange,
}: PlayerQueueProps) {
  return (
    <aside className="lp-player-queue" aria-label="Playback queue">
      <div className="lp-player-queue-header">
        <div>
          <h2>In this folder</h2>
        </div>
        <span>{queue.length}</span>
      </div>
      <div className="lp-player-queue-toolbar">
        <label className="lp-player-queue-sort">
          <span>Sort by</span>
          <select
            aria-label="Sort queue by"
            value={sortField}
            onChange={(event) =>
              onSortFieldChange?.(event.currentTarget.value as QueueSortField)}
          >
            <option value="playlist">Playlist order</option>
            <option value="name">Name</option>
            <option value="duration">Duration</option>
            <option value="modified">Modified date</option>
          </select>
        </label>
        <button
          type="button"
          className="lp-player-queue-sort-direction"
          aria-label={sortDirection === "asc"
            ? "Sort queue ascending"
            : "Sort queue descending"}
          title={sortDirection === "asc"
            ? "Sort queue descending"
            : "Sort queue ascending"}
          disabled={sortField === "playlist" || !onSortDirectionChange}
          onClick={onSortDirectionChange}
        >
          {sortDirection === "asc" ? "↑" : "↓"}
        </button>
      </div>
      <ol className="lp-player-queue-list">
        {queue.map((item, index) => {
          const isCurrent = item.id === currentMediaId;
          const isCompleted = completedMediaIds?.has(item.id) ?? false;
          const itemLabel = `${index + 1}. ${item.fileName}${
            isCurrent ? ", currently playing" : ""
          }`;

          return (
            <li
              key={item.id}
              className={[
                isCurrent ? "is-current" : null,
                isCompleted ? "is-completed" : null,
              ].filter(Boolean).join(" ") || undefined}
            >
              <button
                type="button"
                className="lp-player-queue-item"
                disabled={isCurrent || !onSelectMedia}
                onClick={() =>
                  onSelectMedia?.(item)}
                aria-current={isCurrent ? "true" : undefined}
                aria-label={itemLabel}
                title={item.fileName}
              >
                <span className="lp-player-queue-index" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="lp-player-queue-copy">
                  <strong>{item.fileName}</strong>
                </span>
                <span className="lp-player-queue-duration">
                  {formatDuration(item.durationMs)}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
});
