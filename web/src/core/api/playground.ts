import { throwApiError } from "./http";
import type { ChatUsage } from "./openaiStream";

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

export interface ChatRequest {
  deployment_id: string;
  messages: ChatMessage[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  stream: boolean;
}

export interface ChatCompletion {
  choices?: {
    message?: { content?: string | null; reasoning?: string | null; reasoning_content?: string | null };
    finish_reason?: string | null;
  }[];
  usage?: ChatUsage | null;
}

function postChat(args: ChatRequest, signal?: AbortSignal): Promise<Response> {
  return fetch("/api/playground/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal,
  });
}

export async function sendChat(args: ChatRequest, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const res = await postChat(args, signal);
  if (!res.ok) await throwApiError(res);
  if (!res.body) throw new Error("empty response body");
  return res.body;
}

export async function sendChatOnce(args: ChatRequest, signal?: AbortSignal): Promise<ChatCompletion> {
  const res = await postChat(args, signal);
  if (!res.ok) await throwApiError(res);
  return res.json();
}
