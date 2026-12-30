import type { ContentPart } from "../api/playground";

export type ImageAttachment = { name: string; dataUrl: string };
export type ImageRejection = "type" | "size" | "count";

const ACCEPTED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_MAX_COUNT = 3;

export function validateImage(file: { type: string; size: number }, attachedCount: number): ImageRejection | null {
  if (!ACCEPTED_TYPES.has(file.type)) return "type";
  if (file.size > IMAGE_MAX_BYTES) return "size";
  return attachedCount < IMAGE_MAX_COUNT ? null : "count";
}

export function readAsDataUrl(blob: Blob): Promise<string> {
  const reader = new FileReader();
  const done = new Promise<string>((resolve, reject) => {
    reader.addEventListener("load", () => resolve(reader.result as string));
    reader.addEventListener("error", () => reject(reader.error));
  });
  reader.readAsDataURL(blob);
  return done;
}

export function buildUserContent(text: string, images: ImageAttachment[]): string | ContentPart[] {
  if (images.length === 0) return text;
  const parts: ContentPart[] = [{ type: "text", text }];
  for (const { dataUrl } of images) parts.push({ type: "image_url", image_url: { url: dataUrl } });
  return parts;
}
