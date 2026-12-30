import { describe, expect, it } from "vitest";
import { buildUserContent, IMAGE_MAX_BYTES, IMAGE_MAX_COUNT, readAsDataUrl, validateImage } from "./imageAttachments";

describe("validateImage", () => {
  it("accepts PNG, JPEG and WebP within the limits", () => {
    for (const type of ["image/png", "image/jpeg", "image/webp"]) {
      expect(validateImage({ type, size: IMAGE_MAX_BYTES }, IMAGE_MAX_COUNT - 1)).toBeNull();
    }
  });

  it("rejects other formats first", () => {
    expect(validateImage({ type: "image/gif", size: IMAGE_MAX_BYTES + 1 }, IMAGE_MAX_COUNT)).toBe("type");
  });

  it("rejects files over the size limit", () => {
    expect(validateImage({ type: "image/jpeg", size: IMAGE_MAX_BYTES + 1 }, 0)).toBe("size");
  });

  it("rejects once the maximum number of images is attached", () => {
    expect(validateImage({ type: "image/png", size: 1 }, IMAGE_MAX_COUNT)).toBe("count");
  });
});

describe("readAsDataUrl", () => {
  it("encodes a blob as a data URL", async () => {
    const url = await readAsDataUrl(new Blob(["hi"], { type: "image/png" }));
    expect(url).toBe("data:image/png;base64,aGk=");
  });
});

describe("buildUserContent", () => {
  it("returns the plain text when nothing is attached", () => {
    expect(buildUserContent("hello", [])).toBe("hello");
  });

  it("puts the text first, then one image part per attachment", () => {
    const images = [
      { name: "a.png", dataUrl: "data:image/png;base64,QQ==" },
      { name: "b.jpg", dataUrl: "data:image/jpeg;base64,Qg==" },
    ];
    expect(buildUserContent("look", images)).toEqual([
      { type: "text", text: "look" },
      { type: "image_url", image_url: { url: "data:image/png;base64,QQ==" } },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,Qg==" } },
    ]);
  });
});
