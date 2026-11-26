import type { ReactNode } from "react";

export function LibraryItemTitle({ children, lastPlayed }: { children: ReactNode; lastPlayed: boolean }) {
  if (!lastPlayed) return children;
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      <span className="min-w-0 flex-[1_1_6rem] truncate">{children}</span>
      <span className="shrink-0 text-[11px] font-semibold text-luna-accent">Last played</span>
    </span>
  );
}
