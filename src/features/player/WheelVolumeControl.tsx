import { useEffect, useRef, useState, type CSSProperties } from "react";

import { clampVolume, MAX_VOLUME, NORMAL_VOLUME, volumeLabel } from "./playerFormatters";
import { PlayerIcon } from "./PlayerIcon";

const DISPLAY_MS = 1_200;
const EXIT_MS = 180;

/** Temporary control for wheel adjustments, separate from the toolbar popover. */
export function WheelVolumeControl({ volume, activity, enabled, onVolumeChange }: {
  volume: number;
  activity: number;
  enabled: boolean;
  onVolumeChange: (volume: number) => void;
}) {
  const level = clampVolume(volume);
  const previous = useRef({ level, activity, enabled });
  const pointerFocus = useRef(false);
  const [visible, setVisible] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const interacting = hovered || focused || dragging;

  useEffect(() => {
    const changed = previous.current.level !== level || previous.current.activity !== activity;
    const wasEnabled = previous.current.enabled;
    previous.current = { level, activity, enabled };
    if (!enabled) {
      setVisible(false); setHovered(false); setFocused(false); setDragging(false);
      pointerFocus.current = false;
      return;
    }
    // Opening a file restores volume too; show feedback only after it is ready.
    if (changed && wasEnabled) { setVisible(true); setLeaving(false); }
  }, [activity, enabled, level]);

  useEffect(() => {
    if (!visible || interacting) { setLeaving(false); return; }
    const fade = setTimeout(() => setLeaving(true), DISPLAY_MS);
    const dismiss = setTimeout(() => setVisible(false), DISPLAY_MS + EXIT_MS);
    return () => { clearTimeout(fade); clearTimeout(dismiss); };
  }, [activity, interacting, level, visible]);

  if (!visible || !enabled) return null;

  return (
    <div className={`lp-player-wheel-volume${leaving ? " is-leaving" : ""}`}
      role="group" aria-label="Mouse volume control" data-player-overlay data-player-overlay-rounded data-player-volume-wheel
      data-player-hold-open={interacting || undefined}
      data-boosted={level > NORMAL_VOLUME || undefined}
      style={{ "--wheel-volume": `${level / MAX_VOLUME * 100}%` } as CSSProperties}
      onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
      onPointerDownCapture={() => { pointerFocus.current = true; setFocused(false); }}
      onKeyDownCapture={() => { pointerFocus.current = false; setFocused(true); }}
      onFocusCapture={() => setFocused(!pointerFocus.current)}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
      <PlayerIcon name={level === 0 ? "mute" : "volume"} size={20} />
      <div className="lp-player-wheel-volume-slider">
        <div className="lp-player-wheel-volume-rail" aria-hidden="true">
          <div className="lp-player-wheel-volume-fill" />
          <div className="lp-player-wheel-volume-thumb" />
          <span className="lp-player-wheel-volume-normal" aria-hidden="true">100</span>
        </div>
        <input type="range" min={0} max={MAX_VOLUME} step={1} value={level}
          aria-label="Mouse volume" aria-orientation="vertical" aria-valuetext={volumeLabel(level)}
          title="Scroll or drag to adjust volume"
          onChange={(event) => onVolumeChange(Number(event.currentTarget.value))}
          onPointerDown={(event) => {
            setDragging(true);
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)}
          onLostPointerCapture={() => setDragging(false)} />
      </div>
      <output aria-label="Volume level" aria-live="polite">{level}<span>%</span></output>
    </div>
  );
}
