import { describe, it, expect, vi } from "vitest"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { findViolations, main } from "./check-no-comments.mjs"

const count = (src, name) => findViolations(src, name).length

describe("findViolations", () => {
  it("flags a line comment", () => {
    expect(count("const a = 1\n// hi\n", "a.ts")).toBe(1)
  })

  it("flags block and jsdoc comments", () => {
    expect(count("/** d */\nfunction f() { return /* x */ 1 }\n", "a.ts")).toBe(2)
  })

  it("ignores slashes inside literals", () => {
    const src = "const u = \"http://x\"\nconst r = /\\/\\//\nconst t = `${u}//b`\nconst s = '/* no */'\n"
    expect(count(src, "a.ts")).toBe(0)
  })

  it("ignores slashes in jsx text", () => {
    expect(count("export const A = () => <p>// not a comment</p>\n", "a.tsx")).toBe(0)
  })

  it("ignores urls in jsx attributes", () => {
    expect(count("export const A = () => <a href=\"http://x\">x</a>\n", "a.tsx")).toBe(0)
  })

  it("flags a jsx comment", () => {
    expect(count("export const A = () => <div>{/* c */}</div>\n", "a.tsx")).toBe(1)
  })

  it("allows whitelisted directives", () => {
    const src = [
      "// eslint-disable-next-line react-hooks/exhaustive-deps",
      "f()",
      "/// <reference types=\"vite/client\" />",
      "// @ts-expect-error",
      "const x: number = \"s\"",
      "import(/* @vite-ignore */ p)",
      "/* eslint-disable no-console */",
      "",
    ].join("\n")
    expect(count(src, "a.ts")).toBe(0)
  })

  it("flags a directive with a reason", () => {
    expect(count("// eslint-disable-next-line x -- why\nf()\n", "a.ts")).toBe(1)
  })

  it("reports position and message", () => {
    const [v] = findViolations("const a = 1\n  // hi\n", "a.ts")
    expect(v.line).toBe(2)
    expect(v.col).toBe(3)
    expect(v.message).toBe("comment: // hi")
  })
})

describe("main", () => {
  it("checks an explicit untracked file", () => {
    const path = join(mkdtempSync(join(tmpdir(), "ncc-")), "a.ts")
    writeFileSync(path, "// x\nconst a = 1\n")
    expect(main([path])).toBe(1)
  })

  it("reports a missing explicit path", () => {
    const path = join(mkdtempSync(join(tmpdir(), "ncc-")), "missing.ts")
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      expect(main([path])).toBe(1)
      expect(error).toHaveBeenCalledWith(`${path}: not found`)
    } finally {
      error.mockRestore()
    }
  })

  it("skips a tracked file deleted from the working tree", () => {
    const dir = mkdtempSync(join(tmpdir(), "ncc-"))
    execFileSync("git", ["init", "-q", dir])
    writeFileSync(join(dir, "gone.ts"), "// x\n")
    writeFileSync(join(dir, "kept.ts"), "const a = 1\n")
    execFileSync("git", ["-C", dir, "add", "."])
    rmSync(join(dir, "gone.ts"))
    expect(main([dir])).toBe(0)
  })
})

describe("main without arguments", () => {
  it("skips tracked files deleted from the working tree", () => {
    const root = mkdtempSync(join(tmpdir(), "ncc-"))
    const web = join(root, "web")
    const here = dirname(fileURLToPath(import.meta.url))
    mkdirSync(join(web, "scripts"), { recursive: true })
    mkdirSync(join(root, "e2e"))
    copyFileSync(join(here, "check-no-comments.mjs"), join(web, "scripts/check-no-comments.mjs"))
    symlinkSync(join(here, "../node_modules"), join(web, "node_modules"))
    writeFileSync(join(web, "gone.ts"), "const a = 1\n")
    writeFileSync(join(web, "kept.ts"), "const a = 1\n")
    writeFileSync(join(root, "e2e/gone.ts"), "const a = 1\n")
    execFileSync("git", ["init", "-q", root])
    execFileSync("git", ["-C", root, "add", "web/gone.ts", "web/kept.ts", "e2e/gone.ts"])
    rmSync(join(web, "gone.ts"))
    rmSync(join(root, "e2e/gone.ts"))
    const run = () => execFileSync("node", ["scripts/check-no-comments.mjs"], { cwd: web, stdio: "pipe" })
    expect(run).not.toThrow()
    writeFileSync(join(web, "kept.ts"), "// x\n")
    expect(run).toThrow()
  })
})

describe("checker sources", () => {
  it.each(["./check-no-comments.mjs", "./check-no-comments.test.mjs"])("%s has no comments", (name) => {
    const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), name), "utf-8")
    expect(findViolations(text, "x.ts")).toHaveLength(0)
  })
})
