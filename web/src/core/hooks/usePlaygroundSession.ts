import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listDeployments, type DeploymentOut } from "../api/deployments";
import { ApiError } from "../api/http";
import { readChatStream, type ChatUsage } from "../api/openaiStream";
import { subscribeDeploymentEvents } from "../api/useDeploymentStream";
import { sendChat, sendChatOnce, type ChatMessage, type ChatRequest } from "../api/playground";
import { fetchRecipes } from "../api/recipes";
import {
  buildUserContent,
  readAsDataUrl,
  validateImage,
  type ImageAttachment,
  type ImageRejection,
} from "../lib/imageAttachments";
import { splitThinkTags } from "../lib/thinkTags";

const DEFAULT_SYSTEM_PROMPT = "";

export type SamplingKey = "temperature" | "topP" | "maxTokens";
export type Sampling = Record<SamplingKey, number | null>;

export const CUSTOM_STARTS: Record<SamplingKey, number> = {
  temperature: 0.7,
  topP: 0.9,
  maxTokens: 1024,
};

const DEFAULT_SAMPLING: Sampling = { temperature: null, topP: null, maxTokens: null };

export interface AssistantStats {
  tokens: number | null;
  seconds: number;
  speed: number | null;
  ttftMs: number | null;
}

export interface Turn {
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  streaming?: boolean;
  streamSpeed?: number | null;
  stats?: AssistantStats;
  interrupted?: boolean;
  finishReason?: string | null;
  errorKey?: string;
  errorDetail?: string | null;
  stopped?: boolean;
  reasoningMs?: number;
  maxTokensCustom?: boolean;
  images?: ImageAttachment[];
}

interface SessionTotals {
  totalTokens: number;
  lastSeconds: number | null;
}

const EMPTY_SESSION: SessionTotals = { totalTokens: 0, lastSeconds: null };

function joinReasoning(a: string, b: string): string {
  return [a, b].filter(Boolean).join("\n\n");
}

export interface PlaygroundSessionState {
  running: DeploymentOut[];
  selectedId: string | null;
  turns: Turn[];
  input: string;
  busy: boolean;
  isPending: boolean;
  hasError: boolean;
  systemPrompt: string;
  systemPromptChanged: boolean;
  sampling: Sampling;
  stream: boolean;
  session: { totalTokens: number; lastSeconds: number | null };
  stoppedDeployment: DeploymentOut | null;
  canRetry: boolean;
  pendingSwitchId: string | null;
  images: ImageAttachment[];
  imageError: ImageRejection | null;
  supportsVision: boolean;
  visionPending: boolean;
  actions: {
    setInput: (value: string) => void;
    setSystemPrompt: (value: string) => void;
    setSampling: (key: SamplingKey, value: number | null) => void;
    resetSampling: () => void;
    setStream: (value: boolean) => void;
    select: (id: string) => void;
    confirmSwitch: () => void;
    cancelSwitch: () => void;
    addImages: (files: File[]) => Promise<void>;
    removeImage: (index: number) => void;
    send: () => Promise<void>;
    stop: () => void;
    retryTurn: () => Promise<void>;
    clearSession: () => void;
    retry: () => void;
  };
}

export function usePlaygroundSession(
  preferredDeploymentId: string | null,
): PlaygroundSessionState {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [session, setSession] = useState<SessionTotals>(EMPTY_SESSION);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [sessionPrompt, setSessionPrompt] = useState<string | null>(null);
  const [sampling, setSamplingState] = useState<Sampling>(DEFAULT_SAMPLING);
  const [stream, setStream] = useState(true);
  const [pendingSwitchId, setPendingSwitchId] = useState<string | null>(null);
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [imageError, setImageError] = useState<ImageRejection | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);
  const epochRef = useRef(0);

  const queryClient = useQueryClient();
  const listQuery = useQuery({ queryKey: ["deployments"], queryFn: listDeployments });
  const running = useMemo(
    () => (listQuery.data ?? []).filter((d) => d.status === "running"),
    [listQuery.data],
  );
  const selected = running.find((d) => d.id === selectedId) ?? null;
  const preferenceSettled = useRef(false);
  const lastSelectedRef = useRef<DeploymentOut | null>(null);
  if (selected) lastSelectedRef.current = selected;
  const stoppedDeployment =
    selectedId !== null && !selected && turns.length > 0 && lastSelectedRef.current?.id === selectedId
      ? lastSelectedRef.current
      : null;

  const refreshList = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["deployments"] });
  }, [queryClient]);

  const selectedRunningId = selected?.id ?? null;
  useEffect(() => {
    if (!selectedRunningId) return;
    return subscribeDeploymentEvents(selectedRunningId, (evt) => {
      if (evt.status !== "running") refreshList();
    });
  }, [selectedRunningId, refreshList]);

  const recipesQuery = useQuery({ queryKey: ["recipes"], queryFn: fetchRecipes });
  const recipe = recipesQuery.data?.recipes.find((r) => r.id === selected?.recipe_id);
  const supportsVision =
    !!recipe?.tasks.includes("multimodal") &&
    !selected?.engine_overrides?.extra_args.includes("--language-model-only");

  useEffect(() => {
    if (supportsVision) return;
    setImages([]);
    setImageError(null);
  }, [supportsVision]);

  const clearSession = useCallback(() => {
    epochRef.current += 1;
    if (abortRef.current) {
      stoppedRef.current = true;
      abortRef.current.abort();
      abortRef.current = null;
      setBusy(false);
    }
    setTurns([]);
    setSession(EMPTY_SESSION);
    setSessionPrompt(null);
    setPendingSwitchId(null);
  }, []);

  useEffect(
    () => () => {
      epochRef.current += 1;
      stoppedRef.current = true;
      abortRef.current?.abort();
    },
    [],
  );

  const { refetch: refetchList } = listQuery;
  const retry = useCallback(() => {
    void refetchList();
  }, [refetchList]);

  const hasTurns = turns.length > 0;
  useEffect(() => {
    if (hasTurns) preferenceSettled.current = true;
    const preferred = running.find((d) => d.id === preferredDeploymentId);
    const applyPreference = preferred !== undefined && !preferenceSettled.current;
    if (applyPreference) preferenceSettled.current = true;
    if (selectedId && !applyPreference && running.some((d) => d.id === selectedId)) return;
    if (selectedId && hasTurns) return;
    setSelectedId((preferred ?? running[0])?.id ?? null);
    clearSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listQuery.data, hasTurns]);

  useEffect(() => {
    if (pendingSwitchId !== null && !running.some((d) => d.id === pendingSwitchId)) {
      setPendingSwitchId(null);
    }
  }, [running, pendingSwitchId]);

  const select = useCallback(
    (id: string) => {
      if (busy) return;
      if (id === selectedId) return;
      if (turns.length > 0) {
        setPendingSwitchId(id);
        return;
      }
      preferenceSettled.current = true;
      setSelectedId(id);
    },
    [busy, selectedId, turns.length],
  );

  const confirmSwitch = useCallback(() => {
    if (busy || pendingSwitchId === null) return;
    if (!running.some((d) => d.id === pendingSwitchId)) {
      setPendingSwitchId(null);
      return;
    }
    setSelectedId(pendingSwitchId);
    clearSession();
  }, [busy, pendingSwitchId, running, clearSession]);

  const cancelSwitch = useCallback(() => setPendingSwitchId(null), []);

  const addImages = useCallback(
    async (files: File[]) => {
      let count = images.length;
      let rejection: ImageRejection | null = null;
      const accepted: File[] = [];
      for (const file of files) {
        const reason = validateImage(file, count);
        if (reason) {
          rejection ??= reason;
          continue;
        }
        accepted.push(file);
        count += 1;
      }
      const added = await Promise.all(
        accepted.map(async (file) => ({ name: file.name, dataUrl: await readAsDataUrl(file) })),
      );
      setImages((prev) => [...prev, ...added]);
      setImageError(rejection);
    },
    [images.length],
  );

  const removeImage = useCallback(
    (index: number) => setImages((prev) => prev.filter((_, i) => i !== index)),
    [],
  );

  const setSampling = useCallback(
    (key: SamplingKey, value: number | null) => setSamplingState((prev) => ({ ...prev, [key]: value })),
    [],
  );
  const resetSampling = useCallback(() => setSamplingState(DEFAULT_SAMPLING), []);

  const updateLastTurn = useCallback(
    (patch: Partial<Turn>) =>
      setTurns((prev) => {
        const next = [...prev];
        next[next.length - 1] = { ...next[next.length - 1], ...patch };
        return next;
      }),
    [],
  );

  const submit = useCallback(async (text: string, attached: ImageAttachment[], base: Turn[]) => {
    if (!selected) return;
    const history: ChatMessage[] = [];
    if (systemPrompt.trim()) {
      history.push({ role: "system", content: systemPrompt.trim() });
    }
    for (let i = 0; i + 1 < base.length; i += 2) {
      const [user, reply] = [base[i], base[i + 1]];
      if (reply.errorKey || !reply.content) continue;
      history.push({ role: "user", content: buildUserContent(user.content, user.images ?? []) });
      history.push({ role: "assistant", content: reply.content });
    }
    history.push({ role: "user", content: buildUserContent(text, attached) });

    const epoch = epochRef.current;
    const patchReply = (patch: Partial<Turn>) => {
      if (epochRef.current === epoch) updateLastTurn(patch);
    };
    setBusy(true);
    setSessionPrompt((prev) => prev ?? systemPrompt.trim());
    setTurns((prev) => [
      ...prev.slice(0, base.length),
      attached.length > 0 ? { role: "user", content: text, images: attached } : { role: "user", content: text },
      {
        role: "assistant",
        content: "",
        streaming: true,
        streamSpeed: null,
        maxTokensCustom: sampling.maxTokens !== null,
      },
    ]);
    const request: ChatRequest = { deployment_id: selected.id, messages: history, stream };
    if (sampling.temperature !== null) request.temperature = sampling.temperature;
    if (sampling.topP !== null) request.top_p = sampling.topP;
    if (sampling.maxTokens !== null) request.max_tokens = sampling.maxTokens;
    const started = performance.now();
    const controller = new AbortController();
    abortRef.current = controller;
    stoppedRef.current = false;
    try {
      let content: string;
      let reasoning: string;
      let usage: ChatUsage | null;
      let interrupted = false;
      let finishReason: string | null;
      let errorDetail: string | null = null;
      let ttftMs: number | null = null;
      let reasoningMs: number | undefined;
      if (stream) {
        let reasoningStartedAt: number | null = null;
        const body = await sendChat(request, controller.signal);
        const result = await readChatStream(body, (partial, chunkCount, apiReasoning) => {
          const now = performance.now();
          const split = splitThinkTags(partial);
          const thought = joinReasoning(apiReasoning, split.reasoning);
          if (thought && reasoningStartedAt === null) reasoningStartedAt = now;
          if (split.answer && reasoningStartedAt !== null && reasoningMs === undefined) {
            reasoningMs = now - reasoningStartedAt;
          }
          const elapsed = (now - started) / 1000;
          patchReply({
            content: split.answer.trimStart(),
            reasoning: thought,
            reasoningMs,
            streamSpeed: elapsed > 0 ? Math.round(chunkCount / elapsed) : null,
          });
        });
        const split = splitThinkTags(result.content);
        content = split.answer.trimStart();
        reasoning = joinReasoning(result.reasoning, split.reasoning);
        if (reasoningMs === undefined && reasoning && reasoningStartedAt !== null) {
          reasoningMs = performance.now() - reasoningStartedAt;
        }
        usage = result.usage;
        interrupted = result.interrupted;
        finishReason = result.finishReason;
        errorDetail = result.errorMessage;
        ttftMs = result.firstDeltaAt !== null ? result.firstDeltaAt - started : null;
      } else {
        const completion = await sendChatOnce(request, controller.signal);
        const message = completion.choices?.[0]?.message;
        const split = splitThinkTags(message?.content ?? "");
        content = split.answer.trimStart();
        reasoning = joinReasoning(
          message?.reasoning ?? message?.reasoning_content ?? "",
          split.reasoning,
        );
        usage = completion.usage ?? null;
        finishReason = completion.choices?.[0]?.finish_reason ?? null;
        interrupted = finishReason === "abort";
      }
      const seconds = (performance.now() - started) / 1000;
      const tokens = usage?.completion_tokens ?? null;
      const stoppedByUser = stoppedRef.current;
      patchReply({
        content,
        reasoning,
        reasoningMs,
        streaming: false,
        interrupted: stoppedByUser ? false : interrupted,
        stopped: stoppedByUser,
        finishReason,
        errorDetail,
        stats: {
          tokens,
          seconds,
          speed: tokens != null && seconds > 0 ? Math.round(tokens / seconds) : null,
          ttftMs,
        },
      });
      if (!stoppedByUser && epochRef.current === epoch) {
        setSession((prev) => ({
          totalTokens: prev.totalTokens + (usage?.total_tokens ?? 0),
          lastSeconds: seconds,
        }));
      }
    } catch (err) {
      if (stoppedRef.current) {
        patchReply({
          streaming: false,
          stopped: true,
          stats: {
            tokens: null,
            seconds: (performance.now() - started) / 1000,
            speed: null,
            ttftMs: null,
          },
        });
      } else {
        const errorKey = err instanceof ApiError ? err.key : "unknown";
        patchReply({
          streaming: false,
          errorKey,
          errorDetail: err instanceof ApiError ? err.upstreamMessage : null,
        });
        if (errorKey === "playground.deployment_not_running") refreshList();
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  }, [selected, systemPrompt, sampling, stream, updateLastTurn, refreshList]);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || busy || !selected) return;
    setInput("");
    setImages([]);
    setImageError(null);
    await submit(text, images, turns);
  }, [input, busy, selected, images, turns, submit]);

  const lastTurn = turns[turns.length - 1];
  const canRetry =
    !busy && !stoppedDeployment && lastTurn?.role === "assistant" && (!!lastTurn.errorKey || !!lastTurn.interrupted);

  const retryTurn = useCallback(async () => {
    if (!canRetry) return;
    const user = turns[turns.length - 2];
    await submit(user.content, user.images ?? [], turns.slice(0, -2));
  }, [canRetry, turns, submit]);

  const stop = useCallback(() => {
    if (!abortRef.current) return;
    stoppedRef.current = true;
    abortRef.current.abort();
  }, []);

  const actions = useMemo(
    () => ({
      setInput,
      setSystemPrompt,
      setSampling,
      resetSampling,
      setStream,
      select,
      confirmSwitch,
      cancelSwitch,
      addImages,
      removeImage,
      send,
      stop,
      retryTurn,
      clearSession,
      retry,
    }),
    [
      setSampling, resetSampling, select, confirmSwitch, cancelSwitch, addImages, removeImage,
      send, stop, retryTurn, clearSession, retry,
    ],
  );

  return {
    running,
    selectedId,
    turns,
    input,
    busy,
    isPending: listQuery.isPending,
    hasError: listQuery.isError && listQuery.data === undefined,
    systemPrompt,
    systemPromptChanged: sessionPrompt !== null && sessionPrompt !== systemPrompt.trim(),
    sampling,
    stream,
    session,
    stoppedDeployment,
    canRetry,
    pendingSwitchId,
    images,
    imageError,
    supportsVision,
    visionPending: recipesQuery.isPending,
    actions,
  };
}
