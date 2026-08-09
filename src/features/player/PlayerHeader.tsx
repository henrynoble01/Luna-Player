import { formatDisplayPath, getMediaParentPath } from "./playerFormatters";
import { PlayerIcon } from "./PlayerIcon";
import type { PlayerMedia } from "./playerTypes";

export interface PlayerHeaderProps {
  media: PlayerMedia;
  onClose: () => void;
  isFullscreen?: boolean;
}

export function PlayerHeader(
  { media, onClose, isFullscreen = false }: PlayerHeaderProps,
) {
  const parentPath = getMediaParentPath(media);
  const displayPath = formatDisplayPath(media.canonicalPath);

  return (
    <header className="lp-player-header">
      <button
        type="button"
        className="lp-player-header-back lp-player-icon-button"
        onClick={onClose}
         aria-label="Back"
         title="Back (Esc)"
      >
        <PlayerIcon name="back" />
      </button>
      <div className="lp-player-title-block">
        <h1
          className="lp-player-title"
          title={media.fileName}
          aria-label={media.fileName}
        >
          {media.fileName}
        </h1>
        <p
          className="lp-player-parent-path"
          title={parentPath || displayPath}
          aria-label={parentPath || displayPath}
        >
          {parentPath || displayPath}
        </p>
      </div>
      <span
        className="lp-player-header-mode"
        aria-label={isFullscreen ? "Fullscreen mode" : "Player mode"}
      >
        {isFullscreen ? "Fullscreen" : "Player"}
      </span>
    </header>
  );
}
