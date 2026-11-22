import { useEffect, useState } from "react";

interface ShortcutSpec {
  id: string;
  keyLabel: string;
  matchKeys: string[];
  action: string;
  feedback: string;
}

const SHORTCUTS: ShortcutSpec[] = [
  {
    id: "space",
    keyLabel: "Space",
    matchKeys: [" ", "Spacebar"],
    action: "Play / Pause",
    feedback: "Pause playback or continue from the current frame",
  },
  {
    id: "fullscreen",
    keyLabel: "F / F11",
    matchKeys: ["f", "F", "F11"],
    action: "Toggle Fullscreen",
    feedback: "Expands native GPU surface edge-to-edge",
  },
  {
    id: "mute",
    keyLabel: "M",
    matchKeys: ["m", "M"],
    action: "Mute / Restore",
    feedback: "Preserves your exact boost volume level",
  },
  {
    id: "seek-back",
    keyLabel: "←",
    matchKeys: ["ArrowLeft"],
    action: "Seek -10s",
    feedback: "Move back ten seconds",
  },
  {
    id: "seek-fwd",
    keyLabel: "→",
    matchKeys: ["ArrowRight"],
    action: "Seek +10s",
    feedback: "Move forward ten seconds",
  },
  {
    id: "vol-up",
    keyLabel: "↑ / Wheel",
    matchKeys: ["ArrowUp"],
    action: "Volume +5%",
    feedback: "Smoothly scales from 0% up to 200% overdrive",
  },
  {
    id: "vol-down",
    keyLabel: "↓",
    matchKeys: ["ArrowDown"],
    action: "Volume -5%",
    feedback: "Stepped software gain reduction",
  },
  {
    id: "escape",
    keyLabel: "Esc",
    matchKeys: ["Escape"],
    action: "Dismiss / Exit",
    feedback: "Closes popovers first, then fullscreen, then player",
  },
];

export function ShortcutKeyboard() {
  const [activeId, setActiveId] = useState<string>("space");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const match = SHORTCUTS.find((item) => item.matchKeys.includes(event.key));
      if (match) {
        setActiveId(match.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const current = SHORTCUTS.find((item) => item.id === activeId) ?? SHORTCUTS[0];

  return (
    <div className="lab-section">
      <div className="lab-controls">
        <div>
          <h2 className="lab-title">Keyboard shortcuts</h2>
          <p>Select a key to see its action in the desktop player.</p>
        </div>
        <div className="rounded-xl border border-luna-accent/35 bg-luna-accent-soft px-4 py-2.5 text-right">
          <p className="text-xs font-semibold text-luna-accent">{current.action}</p>
          <p className="text-[11px] text-luna-text">{current.feedback}</p>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {SHORTCUTS.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveId(item.id)}
              className={`flex flex-col items-start justify-between rounded-xl border p-3 text-left transition ${
                active
                  ? "border-luna-accent bg-luna-accent-soft shadow-sm"
                  : "border-luna-border bg-luna-surface-raised hover:border-luna-border-strong"
              }`}
            >
              <kbd
                className={`rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${
                  active
                    ? "border-luna-accent bg-luna-accent text-black"
                    : "border-luna-border-strong bg-luna-surface text-luna-text"
                }`}
              >
                {item.keyLabel}
              </kbd>
              <span className="mt-2.5 text-xs font-medium text-luna-text">{item.action}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
