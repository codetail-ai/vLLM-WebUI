import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import ts from "typescript"

const WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const RULES = String.raw`[A-Za-z0-9@][\w@/.-]*`
const ALLOWED = [
  new RegExp(String.raw`//\s*(eslint|oxlint)-disable[\w-]*(\s+${RULES}(\s*,\s*${RULES})*)?\s*`),
  new RegExp(String.raw`/\*\s*(eslint|oxlint)-(disable|enable)[\w-]*(\s+${RULES}(\s*,\s*${RULES})*)?\s*\*/`),
  /\/\/\/\s*<reference\b.*\/>\s*/,
  /\/\/\s*@ts-expect-error\s*/,
  /\/\*\s*@vite-ignore\s*\*\//,
]

const isAllowed = (text) => ALLOWED.some((re) => re.test(text) && text.match(re)[0] === text)

function leaves(node, sourceFile, out) {
  if (ts.isJSDoc(node)) return
  const children = node.getChildren(sourceFile)
  if (children.length === 0) {
    out.push(node)
    return
  }
  for (const child of children) leaves(child, sourceFile, out)
}

export function findViolations(sourceText, fileName) {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, kind)
  const tokens = []
  leaves(sourceFile, sourceFile, tokens)
  const isJsxText = (t) => t !== undefined && t.kind === ts.SyntaxKind.JsxText

  const ranges = new Map()
  const collect = (list) => {
    for (const r of list ?? []) ranges.set(r.pos, r)
  }
  tokens.forEach((token, i) => {
    if (isJsxText(token)) return
    collect(ts.getLeadingCommentRanges(sourceText, token.pos))
    if (!isJsxText(tokens[i + 1])) collect(ts.getTrailingCommentRanges(sourceText, token.end))
  })

  const violations = []
  for (const r of [...ranges.values()].sort((a, b) => a.pos - b.pos)) {
    const text = sourceText.slice(r.pos, r.end)
    if (isAllowed(text)) continue
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(r.pos)
    const head = text.split(/\r?\n/)[0].slice(0, 60)
    violations.push({ file: fileName, line: line + 1, col: character + 1, message: `comment: ${head}` })
  }
  return violations
}

const isTsFile = (p) => p.endsWith(".ts") || p.endsWith(".tsx")

function gitTsFiles(pathspecs, cwd) {
  const out = execFileSync("git", ["ls-files", "--", ...pathspecs], { cwd, encoding: "utf-8" })
  return out.split("\n").filter(isTsFile)
}

function collect(args) {
  if (args.length === 0) {
    const files = gitTsFiles([".", "../e2e"], WEB_DIR).filter((f) => existsSync(join(WEB_DIR, f)))
    return { files, base: WEB_DIR }
  }
  const cwd = process.cwd()
  const files = args.filter((a) => existsSync(a) && statSync(a).isFile() && isTsFile(a))
  const dirs = args.filter((a) => existsSync(a) && statSync(a).isDirectory())
  for (const dir of dirs) {
    files.push(...gitTsFiles(["."], dir).map((f) => join(dir, f)).filter((f) => existsSync(isAbsolute(f) ? f : join(cwd, f))))
  }
  return { files, base: cwd }
}

export function main(argv) {
  const missing = argv.filter((a) => !existsSync(a))
  for (const path of missing) console.error(`${path}: not found`)
  const { files, base } = collect(argv)
  let found = missing.length
  for (const file of files) {
    const full = isAbsolute(file) ? file : join(base, file)
    for (const v of findViolations(readFileSync(full, "utf-8"), file)) {
      console.log(`${v.file}:${v.line}:${v.col}: ${v.message}`)
      found += 1
    }
  }
  return found > 0 ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)))
}
