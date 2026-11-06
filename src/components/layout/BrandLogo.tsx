import { cn } from "../ui/cn";

export interface BrandLogoProps {
  collapsed?: boolean;
  className?: string;
}

export function BrandLogo({ collapsed = false, className }: BrandLogoProps) {
  if (collapsed) {
    return (
      <svg
        viewBox="0 0 512 512"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="Luma Player"
        role="img"
        className={cn("size-9 shrink-0 text-luna-text", className)}
      >
        <g transform="translate(256, 256)">
          <circle cx="0" cy="0" r="230" fill="none" stroke="currentColor" strokeWidth="44" />
          <path d="M -74 -120 L 127 0 L -74 120 Z" fill="currentColor" />
        </g>
      </svg>
    );
  }

  return (
    <svg
      viewBox="280 90 690 430"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Luma Player"
      role="img"
      className={cn("h-12 w-28 shrink-0 text-luna-text", className)}
    >
      {/* Play icon */}
      <g transform="translate(600, 210)">
        <circle cx="0" cy="0" r="100" fill="none" stroke="currentColor" strokeWidth="19" />
        <path d="M -32 -52 L 55 0 L -32 52 Z" fill="currentColor" />
      </g>

      {/* Wordmark */}
      <g fill="currentColor" stroke="currentColor">
        {/* L */}
        <rect x="300" y="400" width="15" height="80" />
        <rect x="329" y="465" width="34" height="15" />

        {/* uma */}
        <text
          x="372"
          y="480"
          fontFamily="Titillium Web, Arial, Helvetica, sans-serif"
          fontWeight="700"
          fontSize="115"
          stroke="none"
        >
          uma
        </text>

        {/* P */}
        <rect x="628" y="400" width="15" height="80" />
        <path d="M 657 400 A 28 22 0 0 1 657 444" fill="none" strokeWidth="15" strokeLinecap="round" />

        {/* layer */}
        <text
          x="693"
          y="480"
          fontFamily="Titillium Web, Arial, Helvetica, sans-serif"
          fontWeight="700"
          fontSize="115"
          stroke="none"
        >
          layer
        </text>
      </g>
    </svg>
  );
}
