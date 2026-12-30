import { useCallback, useEffect, useRef, useState } from "react";

function copyWithField(text: string): boolean {
  const focused = document.activeElement as HTMLElement | null;
  const host = focused?.closest('[role="dialog"]') ?? document.body;
  const field = document.createElement("textarea");
  field.value = text;
  field.style.position = "fixed";
  field.style.top = "0";
  field.style.opacity = "0";
  host.appendChild(field);
  field.focus({ preventScroll: true });
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    focused?.focus({ preventScroll: true });
    field.remove();
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyWithField(text);
  }
}

export function useCopyFeedback(resetMs = 2000) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(
    async (id: string, text: string) => {
      if (!(await copyText(text))) return;
      setCopiedId(id);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopiedId(null), resetMs);
    },
    [resetMs],
  );

  return { copiedId, copy };
}
