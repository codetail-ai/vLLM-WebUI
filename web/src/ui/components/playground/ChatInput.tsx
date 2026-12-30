import { ArrowUp, ImageSquare, Stop, X } from "@phosphor-icons/react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ImageAttachment, ImageRejection } from "../../../core/lib/imageAttachments";
import { Button } from "../Button";
import { colors, font, radius, sans } from "../../theme";

export function ChatInput({
  value,
  onChange,
  onSend,
  onStop,
  busy,
  canSend,
  supportsVision,
  visionPending,
  images,
  imageError,
  onAddImages,
  onRemoveImage,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void | Promise<unknown>;
  onStop: () => void;
  busy: boolean;
  canSend: boolean;
  supportsVision: boolean;
  visionPending: boolean;
  images: ImageAttachment[];
  imageError: ImageRejection | null;
  onAddImages: (files: File[]) => void | Promise<void>;
  onRemoveImage: (index: number) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        background: colors.cardAlt,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        padding: "12px 12px 12px 18px",
      }}
    >
      {images.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {images.map((image, i) => (
            <span key={`${image.name}-${i}`} style={{ position: "relative", width: 48, height: 48 }}>
              <img
                src={image.dataUrl}
                alt={image.name}
                style={{
                  width: 48,
                  height: 48,
                  objectFit: "cover",
                  borderRadius: radius.btn,
                  border: `1px solid ${colors.border}`,
                  display: "block",
                }}
              />
              <button
                type="button"
                onClick={() => onRemoveImage(i)}
                aria-label={t("playground.input.removeImage", { name: image.name })}
                style={{
                  position: "absolute",
                  top: -6,
                  right: -6,
                  width: 18,
                  height: 18,
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: colors.card,
                  border: `1px solid ${colors.borderStrong}`,
                  borderRadius: 999,
                  cursor: "pointer",
                }}
              >
                <X size={10} color={colors.textPrimary} />
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            onSend();
          }
        }}
        placeholder={t("playground.input.placeholder")}
        rows={3}
        disabled={busy || disabled}
        style={{
          background: "transparent",
          border: "none",
          outline: "none",
          color: colors.textPrimary,
          fontFamily: sans,
          fontSize: font.body,
          lineHeight: 1.5,
          resize: "none",
        }}
      />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <Button
            variant="ghost"
            disabled={!supportsVision || busy || disabled}
            onClick={() => fileRef.current?.click()}
            aria-label={t("playground.input.attach")}
            style={{ flexShrink: 0, width: 36, height: 36, padding: 0 }}
          >
            <ImageSquare size={16} color={colors.textPrimary} />
          </Button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              void onAddImages(files);
            }}
          />
          {!supportsVision ? (
            !visionPending && (
              <span style={{ fontSize: font.caps, color: colors.textSoft }}>
                {t("playground.input.noVision")}
              </span>
            )
          ) : (
            imageError && (
              <span style={{ fontSize: font.caps, color: colors.danger }}>
                {t(`playground.input.imageRejected.${imageError}`)}
              </span>
            )
          )}
        </div>
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            aria-label={t("playground.input.stop")}
            style={{
              flexShrink: 0,
              width: 36,
              height: 36,
              padding: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "transparent",
              color: colors.danger,
              border: `1px solid ${colors.danger}`,
              borderRadius: radius.btn,
              cursor: "pointer",
            }}
          >
            <Stop size={14} weight="fill" color={colors.danger} />
          </button>
        ) : (
          <Button
            variant="primary"
            disabled={!canSend || disabled}
            onClick={onSend}
            aria-label={t("playground.input.send")}
            style={{ flexShrink: 0, width: 36, height: 36, padding: 0, border: "none" }}
          >
            <ArrowUp size={16} color={colors.textOnDark} />
          </Button>
        )}
      </div>
    </div>
  );
}
