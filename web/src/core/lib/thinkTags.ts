export type ThinkSplit = { reasoning: string; answer: string };

const OPEN_TAG = "<think>";
const CLOSE_TAG = "</think>";

export function splitThinkTags(content: string): ThinkSplit {
  const lead = content.trimStart();
  if (lead !== "" && lead.length < OPEN_TAG.length && OPEN_TAG.startsWith(lead)) {
    return { reasoning: "", answer: "" };
  }

  const opened = lead.startsWith(OPEN_TAG);
  const body = opened ? lead.slice(OPEN_TAG.length) : content;
  const closeAt = body.indexOf(CLOSE_TAG);
  if (closeAt >= 0) {
    return {
      reasoning: body.slice(0, closeAt).trim(),
      answer: body.slice(closeAt + CLOSE_TAG.length).trimStart(),
    };
  }
  return opened ? { reasoning: body.trim(), answer: "" } : { reasoning: "", answer: content };
}
