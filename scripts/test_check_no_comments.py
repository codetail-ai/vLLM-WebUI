import contextlib
import io
import os
import subprocess
import tempfile
import unittest
from unittest import mock

from check_no_comments import find_violations, main


def count(src):
    return len(find_violations(src, "x.py"))


def run_main(argv):
    with contextlib.redirect_stdout(io.StringIO()):
        return main(argv)


class FindViolationsTest(unittest.TestCase):
    def test_line_comment(self):
        self.assertEqual(count("x = 1\n# hi\n"), 1)

    def test_trailing_comment(self):
        self.assertEqual(count("x = 1  # hi\n"), 1)

    def test_module_docstring(self):
        self.assertEqual(count('"""doc"""\nx = 1\n'), 1)

    def test_function_and_class_docstring(self):
        src = 'def f():\n    """d"""\n    return 1\nclass C:\n    """d"""\n'
        self.assertEqual(count(src), 2)

    def test_bare_string_statement(self):
        self.assertEqual(count('x = 1\n"""note"""\n'), 1)

    def test_hash_in_strings(self):
        self.assertEqual(count('a = "#x"\nb = f"{a}#"\nc = \'http://x#y\'\n'), 0)

    def test_whitelist(self):
        src = (
            "import os  # noqa\n"
            "import sys  # noqa: F401, E402\n"
            "y = 1  # type: ignore\n"
            "z = 1  # type: ignore[attr-defined]\n"
            "w = 1  # pragma: no cover\n"
        )
        self.assertEqual(count(src), 0)

    def test_shebang_first_line_only(self):
        self.assertEqual(count("#!/usr/bin/env python3\nx = 1\n#!/not/first\n"), 1)

    def test_noqa_with_reason(self):
        self.assertEqual(count("x = 1  # noqa: BLE001 — explanation\n"), 1)

    def test_message_includes_text(self):
        violations = find_violations("# hello\n", "x.py")
        self.assertEqual(violations[0].message, "comment: # hello")
        self.assertEqual(violations[0].line, 1)

    def test_docstring_message(self):
        violations = find_violations('"""first\nsecond"""\n', "x.py")
        self.assertEqual(violations[0].message, "docstring: first")

    def test_string_statement_message(self):
        violations = find_violations('x = 1\n"note"\n', "x.py")
        self.assertEqual(violations[0].message, "string statement: note")


class MainTest(unittest.TestCase):
    def test_main_checks_untracked_file(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "a.py")
            with open(path, "w", encoding="utf-8") as f:
                f.write("# x\n")
            self.assertEqual(run_main([path]), 1)

    def test_main_clean_file(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "a.py")
            with open(path, "w", encoding="utf-8") as f:
                f.write("x = 1\n")
            self.assertEqual(run_main([path]), 0)

    def test_main_reports_missing_explicit_path(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "missing.py")
            out = io.StringIO()
            with contextlib.redirect_stderr(out), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(main([path]), 1)
            self.assertIn(f"{path}: not found", out.getvalue())

    def test_main_skips_tracked_file_deleted_from_working_tree(self):
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["git", "init", "-q", d], check=True)
            for name, text in (("gone.py", "# x\n"), ("kept.py", "x = 1\n")):
                with open(os.path.join(d, name), "w", encoding="utf-8") as f:
                    f.write(text)
            subprocess.run(["git", "-C", d, "add", "."], check=True)
            os.remove(os.path.join(d, "gone.py"))
            cwd = os.getcwd()
            os.chdir(d)
            try:
                self.assertEqual(run_main(["."]), 0)
            finally:
                os.chdir(cwd)

    def test_main_without_arguments_skips_tracked_file_deleted_from_working_tree(self):
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["git", "init", "-q", d], check=True)
            for name, text in (("gone.py", "x = 1\n"), ("kept.py", "# x\n")):
                with open(os.path.join(d, name), "w", encoding="utf-8") as f:
                    f.write(text)
            subprocess.run(["git", "-C", d, "add", "."], check=True)
            os.remove(os.path.join(d, "gone.py"))
            with mock.patch("check_no_comments.REPO_ROOT", d):
                self.assertEqual(run_main([]), 1)


if __name__ == "__main__":
    unittest.main()
