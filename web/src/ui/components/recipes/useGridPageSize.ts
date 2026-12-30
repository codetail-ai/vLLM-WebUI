import { useEffect, useState } from "react";

export const MIN_COLUMN_WIDTH = 360;
export const GRID_GAP = 16;

export const CARD_HEIGHT = 322;

const RESERVED_BELOW_GRID = 36 + 20 + 32;

export const MAX_PAGE_SIZE = 24;

export const DEFAULT_PAGE_SIZE = 6;

export function gridPageSize(containerWidth: number, availableHeight: number): number {
  const columns = Math.max(
    1,
    Math.floor((containerWidth + GRID_GAP) / (MIN_COLUMN_WIDTH + GRID_GAP)),
  );
  const rows = Math.max(
    1,
    Math.floor((availableHeight + GRID_GAP) / (CARD_HEIGHT + GRID_GAP)),
  );
  const capped = Math.min(columns * rows, MAX_PAGE_SIZE);
  return Math.floor(capped / columns) * columns || columns;
}

export function useGridPageSize(element: HTMLElement | null): number {
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  useEffect(() => {
    if (!element) return;

    const measure = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0) return;
      const topInDocument = rect.top + window.scrollY;
      setPageSize(gridPageSize(rect.width, window.innerHeight - topInDocument - RESERVED_BELOW_GRID));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [element]);

  return pageSize;
}
