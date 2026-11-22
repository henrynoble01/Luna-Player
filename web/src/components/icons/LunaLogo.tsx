import type { HTMLAttributes } from "react";

export function LunaMark({
  className = "size-7",
  ...props
}: HTMLAttributes<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <g transform="translate(256, 256)">
        <circle
          cx="0"
          cy="0"
          r="214"
          stroke="currentColor"
          strokeWidth="44"
        />
        <path d="M -70 -114 L 122 0 L -70 114 Z" fill="currentColor" />
      </g>
    </svg>
  );
}
