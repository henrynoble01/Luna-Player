import {
  formatDisplayPath,
  formatDuration,
  getMediaParentPath,
} from "./playerFormatters";
import type { PlayerMedia } from "./playerTypes";

export interface PlayerQueueProps {
  queue: readonly PlayerMedia[];
  currentMediaId: string;
  onSelectMedia?: (media: PlayerMedia) => void;
  completedMediaIds?: ReadonlySet<string>;
}

export function PlayerQueue({
  queue,
  currentMediaId,
  onSelectMedia,
  completedMediaIds,
}: PlayerQueueProps) {
  return (
    <aside className="lp-player-queue" aria-label="Playback queue">
      <div className="lp-player-queue-header">
        <div>
          <p className="lp-player-eyebrow">Up next</p>
          <h2>Queue</h2>
        </div>
        <span>{queue.length}</span>
      </div>
      <ol className="lp-player-queue-list">
        {queue.map((item, index) => {
          const isCurrent = item.id === currentMediaId;
          const isCompleted = completedMediaIds?.has(item.id) ?? false;
          const parentPath = getMediaParentPath(item);
          const displayPath = formatDisplayPath(item.canonicalPath);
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
                  <span title={parentPath || displayPath}>
                    {parentPath || displayPath}
                  </span>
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
}
