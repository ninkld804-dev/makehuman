"""Tests of build.sh's check of its Godot clone: a clone of the default tag checks out the commit that the script pins,
whether --godot-ref names the tag, as the release workflow's does, or not, and whether the clone is new or an earlier
build's. Each build stops before it installs Emscripten: a stand-in git clones a folder without SConstruct and reports
the commit that the test gives it.

Run with: python3 -B -m unittest discover --start-directory wasdengine/web-template --pattern 'test_*.py'
"""

from __future__ import annotations

import os
import re
import subprocess
import tempfile
import unittest
from typing import List

BUILD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "build.sh")
OTHER = "0" * 40

# `clone ... <folder>` makes the folder, and `-C <folder> rev-parse HEAD` prints $FAKE_GODOT_HEAD.
FAKE_GIT = """#!/bin/sh
folder=
while [ "$#" -gt 0 ]; do
  case "$1" in
    -c) shift 2 ;;
    -C) folder=$2; shift 2 ;;
    clone) for last; do :; done; mkdir -p "$last"; exit 0 ;;
    rev-parse) [ -d "$folder" ] && printf '%s\\n' "$FAKE_GODOT_HEAD"; exit ;;
    *) shift ;;
  esac
done
exit 1
"""


def script_value(name: str) -> str:
    """The value that build.sh assigns to a variable on a line of its own."""
    with open(BUILD, encoding="utf-8") as script:
        found = re.search(rf"^{name}=(\S+)$", script.read(), re.MULTILINE)
    assert found is not None, f"build.sh assigns no {name}"
    return found.group(1)


TAG = script_value("godot_tag")
PINNED = script_value("godot_commit")


@unittest.skipIf(os.name == "nt", "build.sh runs on macOS and Linux only")
class GodotCloneTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.bin = os.path.join(directory.name, "bin")
        self.out = os.path.join(directory.name, "out")
        os.mkdir(self.bin)
        # build.sh asks uvx, which runs SCons, for its version before it clones, and runs uv, which installs the Python
        # that Emscripten runs under, only after its clone checks; no build gets as far as running SCons or uv.
        uvx = f"#!/bin/sh\necho 'uv {script_value('uv_version')}'\n"
        uv = "#!/bin/sh\necho \"uv stand-in: no build should run uv $*\" >&2\nexit 1\n"
        for name, text in (("git", FAKE_GIT), ("uvx", uvx), ("uv", uv)):
            with open(os.path.join(self.bin, name), "w", encoding="utf-8") as stub:
                stub.write(text)
            os.chmod(os.path.join(self.bin, name), 0o755)

    def build(self, head: str, arguments: List[str]) -> "subprocess.CompletedProcess[str]":
        env = dict(os.environ, PATH=self.bin + os.pathsep + os.environ.get("PATH", ""), FAKE_GODOT_HEAD=head)
        return subprocess.run(["bash", BUILD, "--out", self.out, *arguments], env=env, capture_output=True, text=True, timeout=60)

    def assert_passes_the_check(self, result: "subprocess.CompletedProcess[str]") -> None:
        # The stand-in clone has no SConstruct, so a build whose clone passed the check stops there.
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("has no SConstruct; it is not a Godot source tree", result.stderr)

    def test_a_new_clone_of_the_default_tag_must_check_out_the_pinned_commit(self) -> None:
        for arguments in ([], ["--godot-ref", TAG]):
            result = self.build(OTHER, arguments)
            self.assertEqual(result.returncode, 1, result.stderr)
            self.assertIn(f"the Godot tag {TAG} names {OTHER}, not the pinned commit {PINNED}", result.stderr)
            self.assertEqual(os.listdir(self.out), [])

    def test_a_reused_clone_of_the_default_tag_must_check_out_the_pinned_commit(self) -> None:
        os.makedirs(os.path.join(self.out, f"godot-{TAG}"))
        for arguments in ([], ["--godot-ref", TAG]):
            result = self.build(OTHER, arguments)
            self.assertEqual(result.returncode, 1, result.stderr)
            self.assertIn(f"does not check out {PINNED}, the pinned commit of the tag {TAG}; delete it to clone the tag again", result.stderr)

    def test_the_pinned_commit_passes_and_another_ref_pins_none(self) -> None:
        self.assert_passes_the_check(self.build(PINNED, ["--godot-ref", TAG]))
        # The second build reuses the clone that the first one left.
        self.assert_passes_the_check(self.build(PINNED, []))
        self.assert_passes_the_check(self.build(OTHER, ["--godot-ref", "master"]))


if __name__ == "__main__":
    unittest.main()
