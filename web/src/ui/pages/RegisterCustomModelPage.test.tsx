import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { renderWithProviders } from "../../test/render";
import RegisterCustomModelPage from "./RegisterCustomModelPage";

function CatalogProbe() {
  return <p>catalog {useLocation().search}</p>;
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/recipes/register" element={<RegisterCustomModelPage />} />
      <Route path="/recipes" element={<CatalogProbe />} />
    </Routes>,
    { route: "/recipes/register" },
  );
}

const authOk = { method: "GET", path: "/api/auth/status", status: 200, body: {} };

describe("RegisterCustomModelPage", () => {
  it("registers a HuggingFace repo and returns to the custom tab", async () => {
    const fetchMock = mockFetch([
      authOk,
      { method: "POST", path: "/api/recipes/custom", status: 201,
        body: { id: "custom/abc", duplicate: false } },
    ]);
    renderPage();
    const submit = screen.getByRole("button", { name: "Register" });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Repo ID"), "acme/Tiny-1B");
    await userEvent.type(screen.getByLabelText("Revision (optional)"), "v1");
    await userEvent.click(submit);

    expect(await screen.findByText("catalog ?tab=custom")).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/api/recipes/custom"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      source: "hf", repo_id: "acme/Tiny-1B", revision: "v1",
    });
  });

  it("checks local weights before registering a local path", async () => {
    mockFetch([
      authOk,
      { method: "POST", path: "/api/recipes/custom/check-weights", status: 200,
        body: { state: "incomplete", missing: ["model-00002-of-00002.safetensors"] } },
    ]);
    renderPage();
    await userEvent.click(screen.getByLabelText("Local path", { selector: "input[type=radio]" }));
    expect(screen.queryByLabelText("Repo ID")).not.toBeInTheDocument();
    await userEvent.type(
      screen.getByLabelText("Local path", { selector: "input:not([type=radio])" }),
      "/models/mine",
    );
    await userEvent.click(screen.getByRole("button", { name: "Check weights" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Missing: model-00002-of-00002.safetensors",
    );
  });

  it("points to the existing entry on a duplicate", async () => {
    mockFetch([
      authOk,
      { method: "POST", path: "/api/recipes/custom", status: 200,
        body: { id: "qwen/qwen3.5-4b", duplicate: true } },
    ]);
    renderPage();
    await userEvent.type(screen.getByLabelText("Repo ID"), "Qwen/Qwen3.5-4B");
    await userEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(await screen.findByText("This model is already in the catalog.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "View it" }));
    expect(screen.getByText("catalog ?q=qwen%2Fqwen3.5-4b")).toBeInTheDocument();
  });
});
