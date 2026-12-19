"""Tests for smoke.py: its checks of Git's output, and a whole run against this computer's Git, which a stand-in
program presents as a runtime's.

Run with: python3 -B -m unittest discover --start-directory wasdengine/git --pattern 'test_*.py'
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from typing import List, Tuple

SPEC = importlib.util.spec_from_file_location("git_smoke", os.path.join(os.path.dirname(os.path.abspath(__file__)), "smoke.py"))
assert SPEC is not None and SPEC.loader is not None
smoke = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(smoke)

SYSTEM_GIT = shutil.which("git")


def run_smoke(*args: str) -> Tuple[int, str]:
    stderr = io.StringIO()
    with contextlib.redirect_stderr(stderr):
        status = smoke.main(list(args))
    return status, stderr.getvalue()


class CheckTest(unittest.TestCase):
    def test_reports_release_accepts_git_and_git_for_windows_builds_of_the_release(self) -> None:
        self.assertTrue(smoke.reports_release("git version 2.56.1", "2.56.1"))
        self.assertTrue(smoke.reports_release("git version 2.56.1.windows.1", "2.56.1"))
        self.assertFalse(smoke.reports_release("git version 2.56.10", "2.56.1"))
        self.assertFalse(smoke.reports_release("git version 2.56.1.windows.x", "2.56.1"))
        self.assertFalse(smoke.reports_release("git version 2.56.1 (Apple Git-155)", "2.56.1"))

    def test_isolated_environment_reads_no_git_configuration_and_only_system_folders(self) -> None:
        environment = smoke.isolated_environment("/home/smoke")
        self.assertEqual(environment["GIT_CONFIG_NOSYSTEM"], "1")
        self.assertEqual(environment["GIT_CONFIG_GLOBAL"], os.devnull)
        self.assertEqual(environment["PATH"], smoke.system_path())
        self.assertNotIn("GIT_DIR", environment)

    def test_read_runtime_requires_the_executable_and_git_fields(self) -> None:
        with tempfile.TemporaryDirectory() as runtime:
            with open(os.path.join(runtime, "runtime.json"), "w", encoding="utf-8") as stream:
                json.dump({"executable": "bin/git"}, stream)
            status, error = run_smoke("--runtime", runtime, "--work", os.path.join(runtime, "work"))
        self.assertEqual(status, 1)
        self.assertIn("names no executable and git", error)


@unittest.skipIf(SYSTEM_GIT is None or os.name == "nt", "needs a Git on PATH and a POSIX shell")
class WholeRunTest(unittest.TestCase):
    def setUp(self) -> None:
        self.root = tempfile.mkdtemp(prefix="git-smoke-test-")
        self.addCleanup(shutil.rmtree, self.root)
        assert SYSTEM_GIT is not None
        version = subprocess.run([SYSTEM_GIT, "--version"], capture_output=True, text=True, check=True).stdout.split()
        self.git = version[2]
        self.runtime = os.path.join(self.root, "runtime")
        os.makedirs(os.path.join(self.runtime, "bin"))
        os.makedirs(os.path.join(self.runtime, "libexec", "git-core"))

    def stand_in(self, release: str, exec_path: str) -> None:
        """Write bin/git, which answers --version and --exec-path as a runtime's Git would and runs this computer's Git
        for everything else."""
        lines: List[str] = [
            f"#!{sys.executable}",
            "import os, sys",
            f"if sys.argv[1:] == ['--version']: print({f'git version {release}'!r}); sys.exit(0)",
            f"if sys.argv[1:] == ['--exec-path']: print({exec_path!r}); sys.exit(0)",
            f"os.execv({SYSTEM_GIT!r}, [{SYSTEM_GIT!r}, *sys.argv[1:]])",
        ]
        path = os.path.join(self.runtime, "bin", "git")
        with open(path, "w", encoding="utf-8") as stream:
            stream.write("\n".join(lines) + "\n")
        os.chmod(path, 0o755)

    def test_a_git_that_keeps_names_and_clones_passes(self) -> None:
        self.stand_in(self.git, os.path.join(self.runtime, "libexec", "git-core"))
        status, error = run_smoke("--runtime", self.runtime, "--work", os.path.join(self.root, "work"), "--executable", "bin/git", "--git", self.git)
        self.assertEqual(status, 0, error)
        self.assertIn("passed", error)

    def test_another_release_or_an_exec_path_outside_the_runtime_fails(self) -> None:
        self.stand_in("2.0.0", os.path.join(self.runtime, "libexec", "git-core"))
        status, error = run_smoke("--runtime", self.runtime, "--work", os.path.join(self.root, "work"), "--executable", "bin/git", "--git", self.git)
        self.assertEqual(status, 1)
        self.assertIn(f"git --version printed 'git version 2.0.0', not Git {self.git}", error)
        self.stand_in(self.git, self.root)
        status, error = run_smoke("--runtime", self.runtime, "--work", os.path.join(self.root, "work"), "--executable", "bin/git", "--git", self.git)
        self.assertEqual(status, 1)
        self.assertIn("which is outside the runtime", error)


if __name__ == "__main__":
    unittest.main()
