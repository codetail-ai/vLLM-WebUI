import { describe, expect, it } from "vitest";
import {
  VLLM_FLAG_CATALOG,
  RESERVED_FLAGS,
  catalogFor,
  joinArgs,
  parseArgs,
  serializeArgs,
} from "./vllmFlags";

describe("parseArgs", () => {
  it("pairs a flag with the value after it", () => {
    expect(parseArgs("--dtype bfloat16")).toEqual([{ flag: "--dtype", value: "bfloat16" }]);
  });
  it("a bool flag (directly followed by another flag) has an empty value", () => {
    expect(parseArgs("--enforce-eager --dtype auto")).toEqual([
      { flag: "--enforce-eager", value: "" },
      { flag: "--dtype", value: "auto" },
    ]);
  });
  it("an empty string returns an empty array", () => {
    expect(parseArgs("")).toEqual([]);
  });
  it("does not split on whitespace inside quotes and strips the outer quotes", () => {
    expect(parseArgs(`--a '{"k": true}' --b "x y"`)).toEqual([
      { flag: "--a", value: '{"k": true}' },
      { flag: "--b", value: "x y" },
    ]);
  });
  it("splits --flag=value when the value needs quoting, so reserializing does not lose the quotes", () => {
    expect(parseArgs(`'--a={"k": true}' --b=1`)).toEqual([
      { flag: "--a", value: '{"k": true}' },
      { flag: "--b=1", value: "" },
    ]);
  });
});

describe("tokens beyond a flag's first value", () => {
  it.each([
    "--lora-modules a=/x b=/y --enforce-eager",
    "-tp 2 --enforce-eager",
    "--enforce-eager -tp 2",
    "--stop a 'b c' --dtype auto",
    "--offset -1 --dtype auto",
  ])("keeps every token of %s", (raw) => {
    expect(serializeArgs(parseArgs(raw))).toBe(raw);
  });
  it("shows an extra value as its own row", () => {
    expect(parseArgs("--lora-modules a=/x b=/y")).toEqual([
      { flag: "--lora-modules", value: "a=/x" },
      { flag: "b=/y", value: "" },
    ]);
  });
});

describe("serializeArgs", () => {
  it("round-trips consistently (values mixed with bool flags)", () => {
    const raw = "--dtype bfloat16 --enforce-eager";
    expect(serializeArgs(parseArgs(raw))).toBe(raw);
  });
  it("skips rows with an empty flag", () => {
    expect(serializeArgs([{ flag: "", value: "x" }, { flag: "--dtype", value: "auto" }])).toBe("--dtype auto");
  });
  it("quotes values that contain whitespace", () => {
    expect(serializeArgs([{ flag: "--foo", value: "a b" }])).toBe("--foo 'a b'");
  });
  it.each(['{"k":true}', '{"k": true}', `it's "ok"`, "a\\b", "{", '{"k'])(
    "value %s is unchanged after serializing and parsing",
    (value) => {
      const rows = [{ flag: "--foo", value }, { flag: "--bar", value: "" }];
      expect(parseArgs(serializeArgs(rows))).toEqual(rows);
    },
  );
  it.each([`'{"k": true}'`, `'{"k":true}'`, '"a b"'])(
    "does not add quotes again when the user pastes the already quoted value %s",
    (value) => {
      expect(serializeArgs([{ flag: "--foo", value }])).toBe(`--foo ${value}`);
    },
  );
});

describe("joinArgs", () => {
  it("JSON values are restored after joining the tokens stored by the backend", () => {
    const raw = joinArgs(["--a", '{"k": true}', "--b", "auto"]);
    expect(raw).toBe(`--a '{"k": true}' --b auto`);
    expect(serializeArgs(parseArgs(raw))).toBe(raw);
  });
});

describe("catalog invariants", () => {
  it("catalogFor finds a listed flag", () => {
    expect(catalogFor("--dtype")?.value.kind).toBe("enum");
    expect(catalogFor("--not-a-flag")).toBeUndefined();
  });
  it("the catalog must not list managed or control parameters", () => {
    for (const entry of VLLM_FLAG_CATALOG) {
      expect(RESERVED_FLAGS.has(entry.flag)).toBe(false);
    }
  });
});

import coreEn from "../i18n/en.json";

describe("description keys in VLLM_FLAG_CATALOG", () => {
  it("every entry's descriptionKey has text in the core locale file", () => {
    const flags = coreEn.flags as Record<string, string>;
    for (const entry of VLLM_FLAG_CATALOG) {
      const leaf = entry.descriptionKey.replace(/^flags\./, "");
      expect(flags[leaf], `missing ${entry.descriptionKey}`).toBeTruthy();
    }
  });
});
