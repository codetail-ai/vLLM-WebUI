import { describe, expect, it } from "vitest";
import { splitThinkTags } from "./thinkTags";

const split = (reasoning: string, answer: string) => ({ reasoning, answer });

describe("splitThinkTags", () => {
  it("treats content without tags as the answer", () => {
    expect(splitThinkTags("hello")).toEqual(split("", "hello"));
    expect(splitThinkTags("   ")).toEqual(split("", "   "));
  });

  it("splits a complete think block and trims around it", () => {
    expect(splitThinkTags("<think>\nstep 1\n</think>\n\nfinal")).toEqual(split("step 1", "final"));
    expect(splitThinkTags("  \n<think>a</think>b")).toEqual(split("a", "b"));
  });

  it("keeps everything as reasoning while the block is still open", () => {
    expect(splitThinkTags("<think>still thin")).toEqual(split("still thin", ""));
    expect(splitThinkTags("<think>")).toEqual(split("", ""));
  });

  it("shows nothing while only part of the opening tag has arrived", () => {
    expect(splitThinkTags("<")).toEqual(split("", ""));
    expect(splitThinkTags(" <thin")).toEqual(split("", ""));
  });

  it("handles an opening tag already supplied by the chat template", () => {
    expect(splitThinkTags("reason\n</think>\nreply")).toEqual(split("reason", "reply"));
  });

  it("ignores a think tag that appears inside the answer", () => {
    expect(splitThinkTags("wrap it in <think> tags")).toEqual(split("", "wrap it in <think> tags"));
  });
});
