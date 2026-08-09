import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../ui/cn";

export interface ContentFrameProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  width?: "standard" | "wide" | "full";
  flush?: boolean;
}

const widthClasses: Record<NonNullable<ContentFrameProps["width"]>, string> = {
  standard: "max-w-7xl",
  wide: "max-w-[100rem]",
  full: "max-w-none",
};

export function ContentFrame({ children, className, width = "standard", flush = false, ...props }: ContentFrameProps) {
  return (
    <div
      className={cn(
        "mx-auto min-h-full w-full",
        widthClasses[width],
        flush ? null : "px-4 py-6 sm:px-6 sm:py-8 lg:px-8",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
