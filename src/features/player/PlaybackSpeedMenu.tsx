import { useEffect, useId, useRef, useState } from "react";

export const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export interface PlaybackSpeedMenuProps {
  speed: number;
  disabled?: boolean;
  onSpeedChange: (speed: number) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function PlaybackSpeedMenu({
  speed,
  disabled = false,
  onSpeedChange,
  open: controlledOpen,
  onOpenChange,
}: PlaybackSpeedMenuProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const selectedIndex = Math.max(0, PLAYBACK_SPEEDS.findIndex((value) => value === speed));
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex);
  const selected = useRef(selectedIndex);
  selected.current = selectedIndex;
  const setOpen = (value: boolean) => { setInternalOpen(value); onOpenChange?.(value); };
  const dismiss = useRef(() => setOpen(false));
  dismiss.current = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    options.current[selected.current]?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) dismiss.current();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  return (
    <div ref={root} className="lp-player-speed-control" data-player-hold-open={open || undefined}
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
        } else if (open && event.key === "Tab" && event.shiftKey) {
          event.preventDefault(); setOpen(false); trigger.current?.focus();
        }
      }}>
      <button ref={trigger} type="button"
        className="lp-player-icon-button lp-player-shortcut lp-player-speed-trigger"
        disabled={disabled} aria-label="Playback speed" title={`Playback speed: ${speed}×`}
        aria-haspopup="menu" aria-expanded={open} aria-controls={menuId}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault(); setOpen(true);
          }
        }}>
        <span>{speed}×</span>
      </button>
      {open && <div id={menuId} className="lp-player-speed-popover" role="menu" aria-label="Playback speed options" data-player-overlay
        onKeyDown={(event) => {
          const index = options.current.findIndex((option) => option === document.activeElement);
          const offsets: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 };
          let next = event.key === "Home" ? 0 : event.key === "End" ? PLAYBACK_SPEEDS.length - 1 : null;
          if (event.key in offsets) next = (index + offsets[event.key] + PLAYBACK_SPEEDS.length) % PLAYBACK_SPEEDS.length;
          if (next !== null) { event.preventDefault(); event.stopPropagation(); options.current[next]?.focus(); }
        }}>
        {PLAYBACK_SPEEDS.map((value, index) => <button key={value} ref={(element) => { options.current[index] = element; }}
          type="button" role="menuitemradio" aria-checked={speed === value} tabIndex={index === focusedIndex ? 0 : -1}
          onFocus={() => setFocusedIndex(index)}
          onClick={() => { onSpeedChange(value); setOpen(false); trigger.current?.focus(); }}>
          {value}×
        </button>)}
      </div>}
    </div>
  );
}
