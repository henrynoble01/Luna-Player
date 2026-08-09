import type { SVGProps } from "react";

export type PlayerIconName =
  | "arrowLeft"
  | "arrowRight"
  | "back"
  | "check"
  | "chevronDown"
  | "fullscreen"
  | "fullscreenExit"
  | "mute"
  | "next"
  | "pause"
  | "play"
  | "previous"
  | "skipBackward"
  | "skipForward"
  | "volume";

interface PlayerIconProps extends SVGProps<SVGSVGElement> {
  name: PlayerIconName;
  size?: number;
}

export function PlayerIcon({ name, size = 20, ...props }: PlayerIconProps) {
  const commonProps = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    focusable: false,
    ...props,
  };

  switch (name) {
    case "arrowLeft":
      return (
        <svg {...commonProps}>
          <path d="m15 18-6-6 6-6" />
        </svg>
      );
    case "arrowRight":
      return (
        <svg {...commonProps}>
          <path d="m9 18 6-6-6-6" />
        </svg>
      );
    case "back":
      return (
        <svg {...commonProps}>
          <path d="m15 18-6-6 6-6" />
          <path d="M20 12H9" />
        </svg>
      );
    case "check":
      return (
        <svg {...commonProps}>
          <path d="m5 12 4 4L19 6" />
        </svg>
      );
    case "chevronDown":
      return (
        <svg {...commonProps}>
          <path d="m6 9 6 6 6-6" />
        </svg>
      );
    case "fullscreen":
      return (
        <svg {...commonProps}>
          <path d="M8 3H5a2 2 0 0 0-2 2v3" />
          <path d="M16 3h3a2 2 0 0 1 2 2v3" />
          <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
          <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
        </svg>
      );
    case "fullscreenExit":
      return (
        <svg {...commonProps}>
          <path d="M9 3v6H3" />
          <path d="M15 3v6h6" />
          <path d="M9 21v-6H3" />
          <path d="M15 21v-6h6" />
        </svg>
      );
    case "mute":
      return (
        <svg {...commonProps}>
          <path d="M11 5 6 9H3v6h3l5 4V5Z" />
          <path d="m19 9-6 6" />
          <path d="m13 9 6 6" />
        </svg>
      );
    case "next":
      return (
        <svg {...commonProps}>
          <path d="m5 4 10 8-10 8V4Z" />
          <path d="M19 5v14" />
        </svg>
      );
    case "pause":
      return (
        <svg {...commonProps}>
          <path d="M7 4v16" />
          <path d="M17 4v16" />
        </svg>
      );
    case "play":
      return (
        <svg {...commonProps} fill="currentColor" stroke="none">
          <path d="m7 4 13 8-13 8V4Z" />
        </svg>
      );
    case "previous":
      return (
        <svg {...commonProps}>
          <path d="m19 4-10 8 10 8V4Z" />
          <path d="M5 5v14" />
        </svg>
      );
    case "skipBackward":
      return (
        <svg {...commonProps}>
          <path d="M9 7 4 12l5 5" />
          <path d="M4 12h10a5 5 0 1 1-3.54-4.8" />
        </svg>
      );
    case "skipForward":
      return (
        <svg {...commonProps}>
          <path d="m15 7 5 5-5 5" />
          <path d="M20 12H10a5 5 0 1 1 3.54-4.8" />
        </svg>
      );
    case "volume":
      return (
        <svg {...commonProps}>
          <path d="M11 5 6 9H3v6h3l5 4V5Z" />
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18 6a8 8 0 0 1 0 12" />
        </svg>
      );
  }
}
