import { useCallback, useLayoutEffect, useRef, useState } from "react";

// Lists show at most this many rows; the rest scroll
export const MAX_VISIBLE_ROWS = 7;

// A <ul>/<ol> that shows at most 7 rows and scrolls the rest.
// Rows can be different heights, so the height limit is measured: it ends where the 7th row ends.
// While there's more below, the bottom edge fades out to hint that it scrolls.
export default function ScrollList({ as: Tag = "ul", className = "", label, children, ...rest }) {
  const ref = useRef(null);
  const [maxHeight, setMaxHeight] = useState(null);
  const [atEnd, setAtEnd] = useState(true);

  const measure = useCallback(() => {
    const list = ref.current;
    if (!list) return;
    if (list.children.length <= MAX_VISIBLE_ROWS) {
      setMaxHeight(null);
      setAtEnd(true);
      return;
    }
    const lastShown = list.children[MAX_VISIBLE_ROWS - 1].getBoundingClientRect();
    const top = list.getBoundingClientRect().top;
    const padBottom = parseFloat(getComputedStyle(list).paddingBottom) || 0;
    setMaxHeight(Math.ceil(lastShown.bottom - top + list.scrollTop + padBottom));
    setAtEnd(list.scrollTop + list.clientHeight >= list.scrollHeight - 2);
  }, []);

  // Re-measure after every render (rows added or removed) and whenever the list changes size
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [measure]);

  const scrolls = maxHeight !== null;
  return (
    <Tag
      ref={ref}
      className={`${className} scroll-list${scrolls ? " is-scrollable" : ""}${scrolls && !atEnd ? " has-more" : ""}`}
      style={scrolls ? { maxHeight } : undefined}
      onScroll={scrolls ? measure : undefined}
      // A scrolling list can be focused and scrolled with the arrow keys
      tabIndex={scrolls ? 0 : undefined}
      aria-label={scrolls ? label : undefined}
      {...rest}
    >
      {children}
    </Tag>
  );
}
