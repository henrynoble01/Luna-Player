import type { SVGProps } from "react";
import { Icon as SharedIcon, type IconName } from "../../components/ui/Icon";

export type LibraryIconName =
  | "arrow-down"
  | "arrow-left"
  | "arrow-up"
  | "chevron-down"
  | "chevron-right"
  | "file"
  | "folder"
  | "grid"
  | "image"
  | "list"
  | "play"
  | "refresh"
  | "search"
  | "sliders"
  | "video"
  | "warning";

const paths: Record<LibraryIconName, string> = {
  "arrow-down": "M12 5v14m0 0 6-6m-6 6-6-6",
  "arrow-left": "M19 12H5m7-7-7 7 7 7",
  "arrow-up": "M12 19V5m0 0-6 6m6-6 6 6",
  "chevron-down": "m6 9 6 6 6-6",
  "chevron-right": "m9 18 6-6-6-6",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6",
  folder:
    "M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  image:
    "M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM8 9h.01M4 17l4-4 3 3 2-2 7 6",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  play: "m8 5 11 7-11 7z",
  refresh:
    "M20 11a8.1 8.1 0 0 0-14.7-3L3 11m0 0V5m0 6h6M4 13a8.1 8.1 0 0 0 14.7 3L21 13m0 0v6m0-6h-6",
  search: "m21 21-4.35-4.35m2.35-5.65a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  sliders: "M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M1 14h6M9 8h6m2 8h6",
  video:
    "m22 8-6 4 6 4V8zM2 6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z",
  warning:
    "M10.3 3.9 2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4m0 4h.01",
};

const sharedIconNames: Partial<Record<LibraryIconName, IconName>> = {
  "arrow-left": "arrowLeft",
  "arrow-up": "arrowUp",
  "chevron-down": "chevronDown",
  "chevron-right": "chevronRight",
  folder: "folder",
  grid: "grid",
  list: "list",
  refresh: "refresh",
  search: "search",
  sliders: "sliders",
  video: "film",
  warning: "alert",
};

export function LibraryIcon({
  name,
  size = 18,
  className,
  ...props
}:
  & { name: LibraryIconName; size?: number; className?: string }
  & SVGProps<SVGSVGElement>) {
  const sharedName = sharedIconNames[name];
  if (sharedName) {
    return (
      <SharedIcon
        name={sharedName}
        className={className}
        size={size}
        {...props}
      />
    );
  }

  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height={size}
      viewBox="0 0 24 24"
      width={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      {...props}
    >
      <path d={paths[name]} />
    </svg>
  );
}
