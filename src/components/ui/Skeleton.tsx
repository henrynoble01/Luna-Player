import type { HTMLAttributes } from "react";
import { cn } from "./cn";

export type SkeletonVariant = "text" | "rect" | "circle";

export interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {
  variant?: SkeletonVariant;
}

const variantClasses: Record<SkeletonVariant, string> = {
  text: "h-4 rounded-md",
  rect: "min-h-24 rounded-xl",
  circle: "rounded-full",
};

export function Skeleton({ className, variant = "rect", ...props }: SkeletonProps) {
  return <div aria-hidden="true" className={cn("animate-pulse bg-luna-surface-hover", variantClasses[variant], className)} {...props} />;
}
