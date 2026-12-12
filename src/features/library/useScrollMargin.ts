import { type RefObject, useEffect, useState } from "react";

/** Measures the distance from a shared page scroller to a virtualized list. */
export function useScrollMargin(
  scrollRootRef: RefObject<HTMLDivElement | null> | undefined,
  contentRef: RefObject<HTMLDivElement | null>,
): number {
  const [scrollMargin, setScrollMargin] = useState(0);

  useEffect(() => {
    const root = scrollRootRef?.current;
    const content = contentRef.current;
    if (!root || !content) {
      setScrollMargin(0);
      return;
    }

    const update = () => {
      const rootBounds = root.getBoundingClientRect();
      const contentBounds = content.getBoundingClientRect();
      setScrollMargin(Math.max(
        0,
        Math.round(contentBounds.top - rootBounds.top + root.scrollTop),
      ));
    };

    update();
    const observer = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(update);
    observer?.observe(root);
    // The toolbar or a preceding folder grid can move the media list without
    // resizing the viewport or the list itself.
    if (root.firstElementChild) observer?.observe(root.firstElementChild);
    observer?.observe(content);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [contentRef, scrollRootRef]);

  return scrollRootRef ? scrollMargin : 0;
}
