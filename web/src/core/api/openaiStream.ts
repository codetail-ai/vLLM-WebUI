export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ChatStreamResult {
  content: string;
  reasoning: string;
  usage: ChatUsage | null;
  interrupted: boolean;
  finishReason: string | null;
  errorMessage: string | null;
  chunkCount: number;
  firstDeltaAt: number | null;
}

interface SseChunk {
  choices?: {
    delta?: { content?: string; reasoning?: string; reasoning_content?: string };
    finish_reason?: string | null;
  }[];
  usage?: ChatUsage | null;
  error?: { key?: string; message?: string };
}

export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  onProgress: (partial: string, chunkCount: number, reasoning: string) => void,
): Promise<ChatStreamResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let reasoning = "";
  let usage: ChatUsage | null = null;
  let chunkCount = 0;
  let firstDeltaAt: number | null = null;
  let sawDone = false;
  let interrupted = false;
  let finishReason: string | null = null;
  let errorMessage: string | null = null;

  const handleLine = (line: string) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") {
      sawDone = true;
      return;
    }
    let parsed: SseChunk;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    if (parsed.error) {
      interrupted = true;
      if (!parsed.error.key && parsed.error.message) errorMessage = parsed.error.message;
      return;
    }
    const reason = parsed.choices?.[0]?.finish_reason;
    if (typeof reason === "string") finishReason = reason;
    const delta = parsed.choices?.[0]?.delta;
    const thought = delta?.reasoning ?? delta?.reasoning_content;
    if (thought || delta?.content) {
      reasoning += thought ?? "";
      content += delta?.content ?? "";
      chunkCount += 1;
      firstDeltaAt ??= performance.now();
      onProgress(content, chunkCount, reasoning);
    }
    if (parsed.usage) usage = parsed.usage;
  };

  for (;;) {
    let read: ReadableStreamReadResult<Uint8Array>;
    try {
      read = await reader.read();
    } catch {
      interrupted = true;
      break;
    }
    if (read.done) break;
    buffer += decoder.decode(read.value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) handleLine(line.trim());
    if (interrupted) break;
  }
  if (buffer.trim()) handleLine(buffer.trim());
  return {
    content,
    reasoning,
    usage,
    interrupted: interrupted || !sawDone || finishReason === "abort",
    finishReason,
    errorMessage,
    chunkCount,
    firstDeltaAt,
  };
}
