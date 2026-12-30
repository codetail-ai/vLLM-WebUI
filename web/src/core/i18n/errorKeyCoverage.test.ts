/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import coreEn from "./en.json";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCAN_DIRS = [
  join(__dirname, "../hooks"),
  join(__dirname, "../lib"),
];

function resolveKey(path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (node, seg) =>
        typeof node === "object" && node !== null
          ? (node as Record<string, unknown>)[seg]
          : undefined,
      coreEn,
    );
}

interface Found {
  key: string;
  file: string;
  line: number;
}

function collectLiterals(file: string): Found[] {
  const text = readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);
  const found: Found[] = [];

  const pushStrings = (node: ts.Node) => {
    if (ts.isStringLiteral(node)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      found.push({ key: node.text, file, line });
      return;
    }
    node.forEachChild(pushStrings);
  };

  const walk = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === "errorKey") {
      pushStrings(node.initializer);
    }
    if (
      ts.isCallExpression(node) &&
      /^set[A-Za-z]*ErrorKey$/.test(node.expression.getText(source))
    ) {
      for (const arg of node.arguments) pushStrings(arg);
    }
    node.forEachChild(walk);
  };

  walk(source);
  return found;
}

function scanAll(): Found[] {
  return SCAN_DIRS.flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => name.endsWith(".ts") && !name.includes(".test."))
      .flatMap((name) => collectLiterals(join(dir, name))),
  );
}

describe("core errorKey coverage", () => {
  it("the scan finds something, so a broken scanner cannot pass silently", () => {
    expect(scanAll().length).toBeGreaterThan(0);
  });

  it("every literal errorKey resolves to text in core/i18n/en.json", () => {
    const missing = scanAll().filter(
      (f) => typeof resolveKey(`errors.${f.key}`) !== "string",
    );
    expect(
      missing.map((f) => `${f.file.split("/src/")[1]}:${f.line} → errors.${f.key}`),
    ).toEqual([]);
  });

  it("errorKey literals must not include the errors. prefix", () => {
    const prefixed = scanAll().filter((f) => f.key.startsWith("errors."));
    expect(prefixed.map((f) => `${f.file.split("/src/")[1]}:${f.line} → ${f.key}`)).toEqual([]);
  });
});
