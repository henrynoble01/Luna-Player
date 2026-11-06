import type { ReactNode } from "react";
import { PlayerIcon } from "./PlayerIcon";
import type { PlayerMedia } from "./playerTypes";

export interface PlayerHeaderProps {
  media: PlayerMedia;
  onClose: () => void;
  isFullscreen?: boolean;
  actions?: ReactNode;
}

export function PlayerHeader(
  { media, onClose, actions }: PlayerHeaderProps,
) {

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
      </div>
      <div className="lp-player-header-actions">{actions}</div>
    </header>
  );
}
