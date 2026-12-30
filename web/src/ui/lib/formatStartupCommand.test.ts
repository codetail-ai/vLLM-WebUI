import { describe, expect, it } from "vitest";
import { formatStartupCommand } from "./formatStartupCommand";

describe("formatStartupCommand", () => {
  it("puts each flag on its own continued line", () => {
    expect(formatStartupCommand(["--model", "/models/q", "--enforce-eager"])).toBe(
      "--model /models/q \\\n  --enforce-eager",
    );
  });

  it("single-quotes arguments the shell would split or expand", () => {
    expect(formatStartupCommand(["--chat-template", "a b", "--x", "it's"])).toBe(
      "--chat-template 'a b' \\\n  --x 'it'\\''s'",
    );
  });

  it("keeps the masked api key as one token", () => {
    expect(formatStartupCommand(["--api-key=****"])).toBe("'--api-key=****'");
  });
});
