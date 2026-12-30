import { ChatCircle } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { usePlaygroundSession } from "../../core/hooks/usePlaygroundSession";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { ErrorAlert } from "../components/ErrorAlert";
import { Modal } from "../components/Modal";
import { AppShell } from "../components/Sidebar";
import { ChatInput } from "../components/playground/ChatInput";
import { DeploymentPicker } from "../components/playground/DeploymentPicker";
import { MessageList } from "../components/playground/MessageList";
import { ParamsPanel } from "../components/playground/ParamsPanel";
import { colors, font, mono, sans } from "../theme";


export default function PlaygroundPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const bottomRef = useRef<HTMLDivElement>(null);
  const {
    running, selectedId, turns, input, busy, isPending, hasError,
    systemPrompt, systemPromptChanged, sampling, stream, session, canRetry, pendingSwitchId,
    stoppedDeployment,
    images, imageError, supportsVision, visionPending, actions,
  } = usePlaygroundSession(params.get("deployment"));
  const pendingSwitch = running.find((d) => d.id === pendingSwitchId) ?? null;

  useEffect(() => {
    if (bottomRef.current && typeof bottomRef.current.scrollIntoView === "function") {
      bottomRef.current.scrollIntoView();
    }
  }, [turns]);

  return (
    <AppShell>
      <div style={{ height: "100dvh", display: "flex", flexDirection: "column" }}>
        <header
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "14px 32px",
            borderBottom: `1px solid ${colors.border}`,
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <h1 style={{ fontWeight: 600, fontSize: font.title, margin: 0, color: colors.textPrimary }}>
              {t("playground.title")}
            </h1>
            <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
              {t("playground.subtitle")}
            </span>
          </div>
          {(running.length > 0 || stoppedDeployment) && (
            <Button variant="ghost" disabled={turns.length === 0} onClick={actions.clearSession}>
              {t("playground.clear")}
            </Button>
          )}
        </header>
        {running.length === 0 && !stoppedDeployment ? (
          hasError ? (
            <ErrorAlert
              message={t("playground.error")}
              onRetry={actions.retry}
              style={{ justifyContent: "center", padding: "80px 0" }}
            />
          ) : (
            !isPending && (
              <EmptyState
                icon={ChatCircle}
                title={t("playground.empty.title")}
                body={t("playground.empty.body")}
                action={{ label: t("playground.empty.cta"), onClick: () => navigate("/deployments") }}
              />
            )
          )
        ) : (
          <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
            <section
              style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "12px 32px",
                  borderBottom: `1px solid ${colors.border}`,
                  flexShrink: 0,
                }}
              >
                <DeploymentPicker
                  deployments={stoppedDeployment ? [stoppedDeployment, ...running] : running}
                  stoppedId={stoppedDeployment?.id ?? null}
                  selectedId={selectedId}
                  onSelect={actions.select}
                  disabled={busy}
                />
                {turns.length > 0 && (
                  <span
                    style={{
                      display: "flex",
                      gap: 6,
                      fontFamily: mono,
                      fontSize: font.caps,
                      color: colors.textSecondary,
                    }}
                  >
                    {session.lastSeconds !== null && (
                      <>
                        <span>
                          {t("playground.meta.lastLatency", { seconds: session.lastSeconds.toFixed(1) })}
                        </span>
                        <span aria-hidden>·</span>
                      </>
                    )}
                    <span>{t("playground.meta.tokens", { count: session.totalTokens })}</span>
                  </span>
                )}
              </div>
              <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "28px 32px" }}>
                <div style={{ maxWidth: 760, margin: "0 auto" }}>
                  <MessageList turns={turns} onRetry={canRetry ? actions.retryTurn : undefined} />
                  <div ref={bottomRef} />
                </div>
              </div>
              <div style={{ padding: "0 32px 28px", flexShrink: 0 }}>
                <div style={{ maxWidth: 760, margin: "0 auto" }}>
                  {stoppedDeployment && (
                    <p
                      role="status"
                      style={{ margin: "0 0 10px", fontSize: font.caps, color: colors.textSecondary }}
                    >
                      {t("playground.stopped", { name: stoppedDeployment.served_model_name })}
                    </p>
                  )}
                  <ChatInput
                    value={input}
                    onChange={actions.setInput}
                    onSend={actions.send}
                    onStop={actions.stop}
                    busy={busy}
                    canSend={!!input.trim()}
                    supportsVision={supportsVision}
                    visionPending={visionPending}
                    images={images}
                    imageError={imageError}
                    onAddImages={actions.addImages}
                    onRemoveImage={actions.removeImage}
                    disabled={!!stoppedDeployment}
                  />
                </div>
              </div>
            </section>
            <div style={{ flexShrink: 0, borderLeft: `1px solid ${colors.border}`, overflowY: "auto" }}>
              <ParamsPanel
                systemPrompt={systemPrompt}
                onSystemPrompt={actions.setSystemPrompt}
                promptChanged={systemPromptChanged}
                sampling={sampling}
                onSampling={actions.setSampling}
                onReset={actions.resetSampling}
                stream={stream}
                onStream={actions.setStream}
              />
            </div>
          </div>
        )}
      </div>
      <Modal
        open={pendingSwitch !== null}
        onClose={actions.cancelSwitch}
        title={t("playground.switch.title")}
        width={460}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 24 }}>
          <span style={{ fontFamily: sans, fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
            {t("playground.switch.title")}
          </span>
          <span style={{ fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
            {t("playground.switch.body", { name: pendingSwitch?.served_model_name ?? "" })}
          </span>
          <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={actions.cancelSwitch}>
              {t("playground.switch.cancel")}
            </Button>
            <Button variant="dangerSolid" onClick={actions.confirmSwitch}>
              {t("playground.switch.confirm")}
            </Button>
          </div>
        </div>
      </Modal>
    </AppShell>
  );
}
