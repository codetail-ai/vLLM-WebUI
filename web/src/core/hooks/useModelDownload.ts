import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../api/http";
import { keyOf } from "../i18n/errors";
import {
  cancelDownload as cancelDownloadRequest,
  deleteDownload as deleteDownloadRequest,
  findDownload,
  precheck,
  redownloadDownload,
  retryDownload,
  startDownload,
  submitToken as submitDownloadToken,
  type DownloadOut,
  type DownloadUser,
  type PrecheckResult,
} from "../api/models";
import { useDownloadStream } from "../api/useDownloadStream";

export interface ModelDownloadState {
  download: DownloadOut | null | undefined;
  liveEvent: ReturnType<typeof useDownloadStream>;
  status: string | undefined;
  bytesDone: number | undefined;
  bytesTotal: number | undefined;
  speedBps: number | null;
  etaSeconds: number | null;
  precheckResult: PrecheckResult | null;
  source: "hf" | "modelscope";
  useLocalPath: boolean;
  tokenSubmitting: boolean;
  redownloadOpen: boolean;
  queuePosition: number | null;
  deleteOpen: boolean;
  deleteErrorKey: string | null;
  deleteUsers: DownloadUser[];
  canCancel: boolean;
  awaitingStart: boolean;
  precheckErrorKey: string | null;
  tokenErrorKey: string | null;
  actionErrorKey: string | null;
  actionUsers: DownloadUser[];
  actions: {
    setSource: (source: "hf" | "modelscope") => void;
    beginDownload: (source: "hf" | "modelscope") => Promise<void>;
    retryStart: () => Promise<void>;
    submitToken: (token: string) => Promise<void>;
    resume: () => Promise<void>;
    redownload: () => Promise<void>;
    cancelDownload: () => Promise<boolean>;
    toggleLocalPath: () => void;
    registerLocal: (row: DownloadOut) => void;
    openRedownload: () => void;
    closeRedownload: () => void;
    deleteDownload: () => Promise<boolean>;
    openDelete: () => void;
    closeDelete: () => void;
    clearActionError: () => void;
  };
}

const RATE_WINDOW_MS = 10_000;
const NO_RATE = { speedBps: null, etaSeconds: null };

interface RateSample {
  at: number;
  bytes: number;
}

function usersOf(error: unknown): DownloadUser[] {
  const users = error instanceof ApiError ? error.body?.deployments : undefined;
  return Array.isArray(users) ? (users as DownloadUser[]) : [];
}

export function useModelDownload(
  recipeId: string,
  variantName: string,
  canUseModelScope: boolean | undefined,
  modelScopeOnly = false,
): ModelDownloadState {
  const [download, setDownload] = useState<DownloadOut | null | undefined>(undefined);
  const [precheckResult, setPrecheckResult] = useState<PrecheckResult | null>(null);
  const [pickedSource, setSource] = useState<"hf" | "modelscope" | null>(null);
  const source = pickedSource ?? (modelScopeOnly ? "modelscope" : "hf");
  const [useLocalPath, setUseLocalPath] = useState(false);
  const [tokenSubmitting, setTokenSubmitting] = useState(false);
  const [redownloadOpen, setRedownloadOpen] = useState(false);
  const [precheckErrorKey, setPrecheckErrorKey] = useState<string | null>(null);
  const [tokenErrorKey, setTokenErrorKey] = useState<string | null>(null);
  const [actionErrorKey, setActionErrorKey] = useState<string | null>(null);
  const [actionUsers, setActionUsers] = useState<DownloadUser[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteErrorKey, setDeleteErrorKey] = useState<string | null>(null);
  const [deleteUsers, setDeleteUsers] = useState<DownloadUser[]>([]);
  const existingChecked = useRef(false);
  const autoStarted = useRef(false);
  const [deleted, setDeleted] = useState(false);

  const lookup = useCallback(async () => {
    setPrecheckErrorKey(null);
    try {
      setDownload(await findDownload(recipeId, variantName));
    } catch (error) {
      setPrecheckErrorKey(keyOf(error));
    }
  }, [recipeId, variantName]);

  useEffect(() => {
    if (!recipeId || !variantName || existingChecked.current) return;
    existingChecked.current = true;
    void lookup();
  }, [recipeId, variantName, lookup]);

  const beginDownload = useCallback(
    async (chosenSource: "hf" | "modelscope") => {
      setPrecheckErrorKey(null);
      const args = { recipe_id: recipeId, variant_name: variantName, source: chosenSource };
      try {
        const result = await precheck(args).catch((error: unknown) => {
          if (error instanceof ApiError && error.key === "models.gated") return null;
          throw error;
        });
        if (result) setPrecheckResult(result);
        if (result && !result.fits) return;
        setDownload(await startDownload(args));
      } catch (error) {
        setPrecheckResult(null);
        setPrecheckErrorKey(keyOf(error));
      }
    },
    [recipeId, variantName],
  );

  const retryStart = useCallback(
    () => (download === undefined ? lookup() : beginDownload(source)),
    [download, lookup, beginDownload, source],
  );

  useEffect(() => {
    if (autoStarted.current || useLocalPath || canUseModelScope !== false) return;
    if (download !== null) return;
    autoStarted.current = true;
    void beginDownload("hf");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [download, useLocalPath, canUseModelScope]);

  const liveEvent = useDownloadStream(download ?? null, download);
  const status = liveEvent?.status ?? download?.status;

  const rateSamples = useRef<RateSample[]>([]);
  const [rate, setRate] = useState<{ speedBps: number | null; etaSeconds: number | null }>(
    NO_RATE,
  );
  useEffect(() => {
    if (liveEvent?.status !== "downloading") {
      rateSamples.current = [];
      setRate(NO_RATE);
      return;
    }
    const now = Date.now();
    const samples = rateSamples.current;
    const last = samples[samples.length - 1];
    if (last && liveEvent.bytes_done < last.bytes) samples.length = 0;
    samples.push({ at: now, bytes: liveEvent.bytes_done });
    while (samples.length > 2 && now - samples[0].at > RATE_WINDOW_MS) samples.shift();
    const seconds = (now - samples[0].at) / 1000;
    if (seconds < 1) {
      setRate(NO_RATE);
      return;
    }
    const speedBps = (liveEvent.bytes_done - samples[0].bytes) / seconds;
    const remaining = liveEvent.bytes_total - liveEvent.bytes_done;
    setRate({ speedBps, etaSeconds: speedBps > 0 ? remaining / speedBps : null });
  }, [liveEvent]);

  const submitToken = useCallback(
    async (token: string) => {
      if (!download) return;
      setTokenSubmitting(true);
      try {
        setDownload(await submitDownloadToken(download.id, token));
        setTokenErrorKey(null);
      } catch (error) {
        setTokenErrorKey(keyOf(error));
      } finally {
        setTokenSubmitting(false);
      }
    },
    [download],
  );

  const resume = useCallback(async () => {
    if (!download) return;
    setActionErrorKey(null);
    try {
      setDownload(await retryDownload(download.id));
    } catch (error) {
      setActionErrorKey(keyOf(error));
    }
  }, [download]);

  const redownload = useCallback(async () => {
    if (!download) return;
    setActionErrorKey(null);
    try {
      setDownload(await redownloadDownload(download.id));
    } catch (error) {
      setActionErrorKey(keyOf(error));
      setActionUsers(usersOf(error));
    } finally {
      setRedownloadOpen(false);
    }
  }, [download]);

  const cancelDownload = useCallback(async () => {
    if (!download) return true;
    setActionErrorKey(null);
    try {
      await cancelDownloadRequest(download.id);
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const current = await findDownload(recipeId, variantName).catch(() => undefined);
        if (current === null) return true;
        if (current) {
          setDownload(current);
          if (current.status === "canceled") return true;
          if (current.status === "completed" || current.status === "failed") return false;
        }
      }
      setActionErrorKey(keyOf(error));
      return false;
    }
  }, [download, recipeId, variantName]);

  const toggleLocalPath = useCallback(() => setUseLocalPath((current) => !current), []);
  const registerLocal = useCallback((row: DownloadOut) => {
    setDownload(row);
    setUseLocalPath(false);
    setPrecheckResult(null);
    setPrecheckErrorKey(null);
  }, []);
  const openRedownload = useCallback(() => setRedownloadOpen(true), []);
  const closeRedownload = useCallback(() => setRedownloadOpen(false), []);

  const deleteDownload = useCallback(async () => {
    if (!download) return false;
    setDeleteErrorKey(null);
    setDeleteUsers([]);
    try {
      await deleteDownloadRequest(download.id);
    } catch (error) {
      setDeleteErrorKey(keyOf(error));
      setDeleteUsers(usersOf(error));
      return false;
    }
    autoStarted.current = true;
    setDeleted(true);
    setDeleteOpen(false);
    setPrecheckResult(null);
    setDownload(null);
    return true;
  }, [download]);
  const openDelete = useCallback(() => {
    setDeleteErrorKey(null);
    setDeleteUsers([]);
    setDeleteOpen(true);
  }, []);
  const closeDelete = useCallback(() => setDeleteOpen(false), []);
  const clearActionError = useCallback(() => setActionErrorKey(null), []);

  const actions = useMemo(
    () => ({
      setSource,
      beginDownload,
      retryStart,
      submitToken,
      resume,
      redownload,
      cancelDownload,
      toggleLocalPath,
      registerLocal,
      openRedownload,
      closeRedownload,
      deleteDownload,
      openDelete,
      closeDelete,
      clearActionError,
    }),
    [
      beginDownload, retryStart, submitToken, resume, redownload, cancelDownload,
      toggleLocalPath, registerLocal, openRedownload, closeRedownload,
      deleteDownload, openDelete, closeDelete, clearActionError,
    ],
  );

  return {
    download,
    liveEvent,
    status,
    bytesDone: liveEvent?.bytes_done ?? download?.bytes_done,
    bytesTotal: liveEvent?.bytes_total ?? download?.bytes_total,
    speedBps: rate.speedBps,
    etaSeconds: rate.etaSeconds,
    precheckResult,
    source,
    useLocalPath,
    tokenSubmitting,
    redownloadOpen,
    queuePosition: status === "pending" ? (liveEvent?.queue_position ?? null) : null,
    deleteOpen,
    deleteErrorKey,
    deleteUsers,
    awaitingStart: download === null && (canUseModelScope === true || deleted),
    canCancel: Boolean(download) && status !== "completed" && status !== "canceled",
    precheckErrorKey,
    tokenErrorKey,
    actionErrorKey,
    actionUsers,
    actions,
  };
}
