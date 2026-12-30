import ast
import io
import os
import re
import subprocess
import sys
import tokenize
from typing import NamedTuple

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

ALLOWED = re.compile(
    r"#\s*noqa(:\s*[A-Za-z0-9]+(\s*,\s*[A-Za-z0-9]+)*)?\s*"
    r"|#\s*type:\s*ignore(\[[^\]]*\])?\s*"
    r"|#\s*pragma:.*"
)

SCOPES = (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)


class Violation(NamedTuple):
    path: str
    line: int
    col: int
    message: str


def first_line(text: str) -> str:
    lines = text.strip().splitlines()
    return (lines[0] if lines else "")[:60]


def find_violations(source: str, path: str) -> list[Violation]:
    violations = []
    for tok in tokenize.generate_tokens(io.StringIO(source).readline):
        if tok.type != tokenize.COMMENT:
            continue
        if tok.start == (1, 0) and tok.string.startswith("#!"):
            continue
        if ALLOWED.fullmatch(tok.string):
            continue
        violations.append(Violation(path, tok.start[0], tok.start[1], f"comment: {tok.string}"))

    tree = ast.parse(source)
    docstrings = set()
    for node in ast.walk(tree):
        if isinstance(node, SCOPES) and node.body:
            docstrings.add(id(node.body[0]))
    for node in ast.walk(tree):
        if not isinstance(node, ast.Expr):
            continue
        value = node.value
        if not (isinstance(value, ast.Constant) and isinstance(value.value, str)):
            continue
        kind = "docstring" if id(node) in docstrings else "string statement"
        violations.append(
            Violation(
                path,
                node.lineno,
                node.col_offset,
                f"{kind}: {first_line(value.value)}",
            )
        )
    violations.sort(key=lambda v: (v.line, v.col))
    return violations


def git_py_files(dirs: list[str], cwd: str) -> list[str]:
    cmd = ["git", "ls-files", "--", *dirs]
    out = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, check=True).stdout
    return [line for line in out.splitlines() if line.endswith(".py")]


def collect(args: list[str]) -> tuple[list[str], str]:
    if not args:
        tracked = git_py_files([], REPO_ROOT)
        return [f for f in tracked if os.path.isfile(os.path.join(REPO_ROOT, f))], REPO_ROOT
    files = [a for a in args if os.path.isfile(a) and a.endswith(".py")]
    dirs = [a for a in args if os.path.isdir(a)]
    if dirs:
        tracked = git_py_files(dirs, os.getcwd())
        files += [f for f in tracked if os.path.isfile(os.path.join(os.getcwd(), f))]
    return files, os.getcwd()


def main(argv: list[str]) -> int:
    missing = [a for a in argv if not os.path.exists(a)]
    for path in missing:
        print(f"{path}: not found", file=sys.stderr)
    files, base = collect(argv)
    found = len(missing)
    for path in files:
        full = path if os.path.isabs(path) else os.path.join(base, path)
        with open(full, encoding="utf-8") as f:
            source = f.read()
        for v in find_violations(source, path):
            print(f"{v.path}:{v.line}:{v.col}: {v.message}")
            found += 1
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
