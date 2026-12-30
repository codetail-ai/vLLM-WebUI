import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../test/render";
import { ApiAccessCard } from "./ApiAccessCard";

const writeText = vi.fn().mockResolvedValue(undefined);

const props = {
  baseUrl: "http://myhost:8100/v1",
  modelId: "qwen3.5-4b",
  apiKey: "sk-secret-key",
  onRegenerate: vi.fn(),
};

describe("ApiAccessCard", () => {
  beforeEach(() => {
    writeText.mockClear();
    Object.assign(navigator, { clipboard: { writeText } });
  });

  it("masks the key by default and reveals on toggle", () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    expect(screen.queryByText("sk-secret-key")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show key" }));
    expect(screen.getByText("sk-secret-key")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide key" }));
    expect(screen.queryByText("sk-secret-key")).toBeNull();
  });

  it("copies the real key even while masked", () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy API key" }));
    expect(writeText).toHaveBeenCalledWith("sk-secret-key");
  });

  it("copies curl and python snippets containing base URL and model", () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy curl example" }));
    expect(writeText.mock.calls[0][0]).toBe(
      [
        "curl http://myhost:8100/v1/chat/completions \\",
        '  -H "Authorization: Bearer sk-secret-key" \\',
        '  -H "Content-Type: application/json" \\',
        `  -d '{"model": "qwen3.5-4b", "messages": [{"role": "user", "content": "Hello"}]}'`,
      ].join("\n"),
    );
    fireEvent.click(screen.getByRole("button", { name: "PYTHON" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy Python example" }));
    expect(writeText.mock.calls[1][0]).toBe(
      [
        "from openai import OpenAI",
        "",
        'client = OpenAI(base_url="http://myhost:8100/v1", api_key="sk-secret-key")',
        "resp = client.chat.completions.create(",
        '    model="qwen3.5-4b",',
        '    messages=[{"role": "user", "content": "Hello"}],',
        ")",
        "print(resp.choices[0].message.content)",
      ].join("\n"),
    );
  });

  it("confirms the copy on the snippet button without disturbing the tabs", async () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy curl example" }));
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "CURL" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "PYTHON" })).toBeInTheDocument();
  });

  it("does not leak the copy confirmation across tabs", async () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy curl example" }));
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "PYTHON" }));
    expect(screen.queryByText("Copied")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy Python example" })).toHaveTextContent(
      "Copy",
    );
  });

  it("clears the copy confirmation after a moment", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderWithProviders(<ApiAccessCard {...props} />);
      fireEvent.click(screen.getByRole("button", { name: "Copy API key" }));
      expect(await screen.findByText("Copied")).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.queryByText("Copied")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders the curl snippet by default and switches to python", () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    const snippet = () => screen.getByTestId("api-snippet").textContent ?? "";
    expect(snippet()).toContain("curl http://myhost:8100/v1/chat/completions");
    expect(snippet()).not.toContain("from openai import OpenAI");
    fireEvent.click(screen.getByRole("button", { name: "PYTHON" }));
    expect(snippet()).toContain("from openai import OpenAI");
    expect(snippet()).not.toContain("curl http");
  });

  it("masks the key inside the snippet until revealed", () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    const snippet = () => screen.getByTestId("api-snippet").textContent ?? "";
    expect(snippet()).toContain("Bearer ••••••••••••");
    expect(snippet()).not.toContain("sk-secret-key");
    fireEvent.click(screen.getByRole("button", { name: "Show key" }));
    expect(snippet()).toContain("Bearer sk-secret-key");
  });

  it("renders the masked curl snippet as exact multi-line text", () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    expect(screen.getByTestId("api-snippet").textContent).toBe(
      [
        "curl http://myhost:8100/v1/chat/completions \\",
        '  -H "Authorization: Bearer ••••••••••••" \\',
        '  -H "Content-Type: application/json" \\',
        `  -d '{"model": "qwen3.5-4b", "messages": [{"role": "user", "content": "Hello"}]}'`,
      ].join("\n"),
    );
  });

  it("copies the snippet with the real key even while masked", () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy curl example" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Bearer sk-secret-key"));
    expect(screen.getByTestId("api-snippet").textContent).toContain("Bearer ••••••••••••");
  });

  it("announces the copy through the accessible name, not just the visible text", async () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy base URL" }));
    expect(await screen.findByRole("button", { name: "Copied base URL" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy base URL" })).toBeNull();
  });

  it("scopes the snippet accessible name to the tab that was actually copied", async () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy curl example" }));
    expect(await screen.findByRole("button", { name: "Copied curl example" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "PYTHON" }));
    expect(screen.getByRole("button", { name: "Copy Python example" })).toBeInTheDocument();
  });

  it("regenerate needs confirmation and warns about downtime", () => {
    const onRegenerate = vi.fn();
    renderWithProviders(<ApiAccessCard {...props} onRegenerate={onRegenerate} />);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate key" }));
    expect(onRegenerate).not.toHaveBeenCalled();
    expect(screen.getByText(/briefly unavailable/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Regenerate & restart" }));
    expect(onRegenerate).toHaveBeenCalled();
  });

  it("the horizontal scroll area of the code snippet is keyboard focusable", () => {
    renderWithProviders(<ApiAccessCard {...props} />);
    expect(screen.getByTestId("api-snippet")).toHaveAttribute("tabindex", "0");
  });
});
