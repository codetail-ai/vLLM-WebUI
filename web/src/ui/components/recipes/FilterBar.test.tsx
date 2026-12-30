import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { defaultFilters, type RecipeFilters } from "../../../core/lib/filter";
import { FilterBar } from "./FilterBar";
import { radius } from "../../theme";
import { renderWithProviders } from "../../../test/render";

const props = {
  filters: defaultFilters,
  families: ["Qwen", "OpenAI"],
  taskCounts: { text: 12, multimodal: 5 },
  compatToggleDisabled: false,
  from: 1,
  to: 2,
  total: 2,
};

describe("FilterBar", () => {
  it("renders the search box and filter controls with the control radius token", () => {
    renderWithProviders(<FilterBar {...props} onChange={vi.fn()} />);
    const familySelect = screen.getByLabelText("All families");
    expect(familySelect).toHaveStyle({ borderRadius: `${radius.btn}px` });
    const search = screen.getByPlaceholderText("Search model, provider, or HF id…");
    expect(search.parentElement).toHaveStyle({ borderRadius: `${radius.btn}px` });
  });

  it("offers a task filter with counts", async () => {
    const onChange = vi.fn();
    renderWithProviders(<FilterBar {...props} onChange={onChange} />);
    const taskSelect = screen.getByLabelText("All tasks");
    expect(screen.getByRole("option", { name: "Text (12)" })).toBeInTheDocument();
    await userEvent.selectOptions(taskSelect, "multimodal");
    expect(onChange).toHaveBeenCalledWith({ ...defaultFilters, task: "multimodal" });
  });

  describe("search text while the URL lags behind", () => {
    function renderLagging() {
      const pushed: RecipeFilters[] = [];
      let commit: (next: RecipeFilters) => void = () => {};
      function Host() {
        const [filters, setFilters] = useState<RecipeFilters>(defaultFilters);
        commit = setFilters;
        return <FilterBar {...props} filters={filters} onChange={(next) => pushed.push(next)} />;
      }
      renderWithProviders(<Host />);
      return {
        pushed,
        search: screen.getByRole("searchbox"),
        commit: (next: RecipeFilters) => act(() => commit(next)),
      };
    }

    it("keeps every typed character when older values are committed late", async () => {
      const { pushed, search, commit } = renderLagging();
      await userEvent.type(search, "qw");
      expect(search).toHaveValue("qw");
      commit(pushed[0]);
      expect(search).toHaveValue("qw");
      await userEvent.type(search, "en");
      commit(pushed[1]);
      expect(search).toHaveValue("qwen");
      commit(pushed[3]);
      expect(search).toHaveValue("qwen");
      expect(pushed.map((f) => f.search)).toEqual(["q", "qw", "qwe", "qwen"]);
    });

    it("keeps the caret in place when inserting in the middle", async () => {
      const { pushed, search, commit } = renderLagging();
      await userEvent.type(search, "qwen");
      commit(pushed[3]);
      await userEvent.type(search, "XY", { initialSelectionStart: 1, initialSelectionEnd: 1 });
      expect(search).toHaveValue("qXYwen");
    });

    it("pushes composed text once, when the composition ends", () => {
      const { pushed, search } = renderLagging();
      fireEvent.compositionStart(search);
      fireEvent.change(search, { target: { value: "ㄊ" } });
      fireEvent.change(search, { target: { value: "ㄊㄨㄥ" } });
      expect(search).toHaveValue("ㄊㄨㄥ");
      expect(pushed).toEqual([]);
      fireEvent.change(search, { target: { value: "通" } });
      fireEvent.compositionEnd(search);
      fireEvent.change(search, { target: { value: "通義" } });
      expect(pushed.map((f) => f.search)).toEqual(["通", "通義"]);
    });

    it("follows a search value that was changed from outside", async () => {
      const { pushed, search, commit } = renderLagging();
      await userEvent.type(search, "qwen");
      commit(pushed[3]);
      commit(defaultFilters);
      expect(search).toHaveValue("");
      commit({ ...defaultFilters, search: "gpt" });
      expect(search).toHaveValue("gpt");
    });

    it("keeps the typed text when another filter changes before the URL catches up", async () => {
      const { pushed, search } = renderLagging();
      await userEvent.type(search, "qwen");
      await userEvent.selectOptions(screen.getByLabelText("All families"), "Qwen");
      expect(pushed.at(-1)).toEqual({ ...defaultFilters, search: "qwen", family: "Qwen" });
    });
  });
});
