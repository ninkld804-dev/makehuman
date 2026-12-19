"""Tests for runtime.py: the plugin's source digits, runtime.json, the game app's files, and packaging, installing, and
verifying the build's archives.

Run with: python3 -B -m unittest discover --start-directory wasdengine/unreal --pattern 'test_*.py'
"""

from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import os
import plistlib
import shutil
import tempfile
import unittest
from typing import Any, Dict, List, Tuple
from unittest import mock

SPEC = importlib.util.spec_from_file_location("unreal_runtime", os.path.join(os.path.dirname(os.path.abspath(__file__)), "runtime.py"))
assert SPEC is not None and SPEC.loader is not None
runtime = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runtime)

VERSION = "5.9.0-wasd.1"
SOURCE = "0123456789abcdef"
OTHER_SOURCE = "fedcba9876543210"
REPOSITORY = "WASDEngine/WASD-Engine"
BASE_URL = f"https://github.com/{REPOSITORY}/releases/download/unreal-{VERSION}/"
RUNTIME: Dict[str, Any] = {
    "format": 1, "version": VERSION, "unreal": "5.9.0", "build": "61469031", "platform": "darwin", "arch": "arm64",
    "plugins": ["DataRegistry", "EnhancedInput", "Paper2D"], "runtimePlugins": ["DataRegistry", "EnhancedInput"],
    "gamePlugins": ["EnhancedInput"], "shaderPlugins": [],
}


def write(path: str, data: bytes, mode: int = 0o644) -> None:
    """Write a file and its folders."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as stream:
        stream.write(data)
    os.chmod(path, mode)


def make_stage(folder: str) -> None:
    """Write a build in miniature: runtime.json, a program, two engine files, and a game app's Info.plist."""
    write(os.path.join(folder, "runtime.json"), json.dumps(RUNTIME).encode())
    write(os.path.join(folder, "Engine", "Binaries", "Mac", "UnrealGame"), b"program" * 4, 0o755)
    write(os.path.join(folder, "Engine", "Config", "BaseEngine.ini"), b"[Core.System]\n")
    write(os.path.join(folder, "Engine", "Content", "Big.uasset"), b"x" * 64)
    write(os.path.join(folder, "GameApp", "Info.plist"), b"<plist/>")


def make_plugin(folder: str, text: bytes = b"{}") -> None:
    """Write a compiled plugin in miniature."""
    write(os.path.join(folder, "WasdEngine.uplugin"), text)
    write(os.path.join(folder, "Binaries", "Mac", "libUnrealEditor-WasdEngine.dylib"), b"library", 0o755)


def write_in_turn(jobs: List[Tuple[str, str, int, List[Tuple[str, int, int]]]]) -> List[Dict[str, Any]]:
    """Write the archives one after another: the processes of write_parts cannot import this copy of runtime.py."""
    return [runtime.write_part(*job) for job in jobs]


def package(stage: str, plugin: str, out: str, source: str = SOURCE, parts_from: Any = None) -> Dict[str, Any]:
    """Run the package command and read the manifest that it writes."""
    with contextlib.redirect_stderr(io.StringIO()), mock.patch.object(runtime, "write_parts", write_in_turn):
        runtime.command_package(runtime.build_parser().parse_args([
            "package", "--stage", stage, "--plugin", plugin, "--source", source, "--out", out, "--repository", REPOSITORY, "--part-bytes", "40",
            *([] if parts_from is None else ["--parts-from", parts_from]),
        ]))
    with open(os.path.join(out, f"manifest-{source}.json"), encoding="utf-8") as stream:
        manifest: Dict[str, Any] = json.load(stream)
    return manifest


def archives(folder: str) -> List[str]:
    """The archives in a folder, sorted."""
    return sorted(name for name in os.listdir(folder) if name.endswith(".tar.xz"))


class PluginSourceTest(unittest.TestCase):
    def test_hashes_the_shipped_files_by_path_size_and_bytes(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            write(os.path.join(folder, "WasdEngine.uplugin"), b"{}")
            write(os.path.join(folder, "Source", "WasdEngine", "WasdEngine.Build.cs"), b"rules")
            write(os.path.join(folder, "Binaries", "Mac", "left.dylib"), b"compiled in place")
            write(os.path.join(folder, "README.md"), b"not shipped")
            digest = hashlib.sha256()
            for path, data in (("Source/WasdEngine/WasdEngine.Build.cs", b"rules"), ("WasdEngine.uplugin", b"{}")):
                digest.update(f"{path}\0{len(data)}\0".encode() + data)
            self.assertEqual(runtime.plugin_files(folder), ["Source/WasdEngine/WasdEngine.Build.cs", "WasdEngine.uplugin"])
            self.assertEqual(runtime.plugin_source(folder), digest.hexdigest()[:16])

    def test_copies_the_shipped_files_and_prints_the_digits(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            source, copy = os.path.join(folder, "plugin"), os.path.join(folder, "copy")
            write(os.path.join(source, "WasdEngine.uplugin"), b"{}")
            write(os.path.join(source, "Intermediate", "x.o"), b"object")
            printed = io.StringIO()
            with contextlib.redirect_stdout(printed):
                runtime.command_source(runtime.build_parser().parse_args(["source", "--plugin", source, "--copy", copy]))
            self.assertEqual(printed.getvalue().strip(), runtime.plugin_source(source))
            self.assertEqual(os.listdir(copy), ["WasdEngine.uplugin"])
            with self.assertRaisesRegex(runtime.RuntimeToolError, "exists"):
                runtime.command_source(runtime.build_parser().parse_args(["source", "--plugin", source, "--copy", copy]))


class RuntimeRecordTest(unittest.TestCase):
    def test_accepts_a_build_whose_lists_name_its_plugins(self) -> None:
        self.assertEqual(runtime.parse_runtime(dict(RUNTIME), "runtime.json")["runtimePlugins"], ["DataRegistry", "EnhancedInput"])

    def test_refuses_a_list_with_a_plugin_that_the_build_lacks(self) -> None:
        with self.assertRaisesRegex(runtime.RuntimeToolError, "Niagara must also be in plugins"):
            runtime.parse_runtime({**RUNTIME, "gamePlugins": ["Niagara"]}, "runtime.json")

    def test_refuses_a_record_without_the_plugins_with_game_code(self) -> None:
        record = dict(RUNTIME)
        del record["runtimePlugins"]
        with self.assertRaises(runtime.RuntimeToolError):
            runtime.parse_runtime(record, "runtime.json")


class GameAppTest(unittest.TestCase):
    def test_keeps_the_app_files_beside_the_program_with_placeholders_for_the_game(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            game, stage = os.path.join(folder, "game"), os.path.join(folder, "stage")
            contents = os.path.join(game, "Binaries", "Mac", "WasdGame.app", "Contents")
            info = {"CFBundleExecutable": "WasdGame", "CFBundleName": "WasdGame", "CFBundleIdentifier": "com.YourCompany.WasdGame", "LSMinimumSystemVersion": "14.00"}
            write(os.path.join(contents, "Info.plist"), plistlib.dumps(info, fmt=plistlib.FMT_BINARY))
            write(os.path.join(contents, "MacOS", "WasdGame"), b"program", 0o755)
            write(os.path.join(contents, "_CodeSignature", "CodeResources"), b"signature")
            write(os.path.join(contents, "Resources", "AppIcon.icns"), b"icon")
            runtime.install_game_app(game, stage)
            self.assertEqual(sorted(os.listdir(os.path.join(stage, "GameApp"))), ["Info.plist", "Resources"])
            with open(os.path.join(stage, "GameApp", "Info.plist"), encoding="utf-8") as stream:
                text = stream.read()
            self.assertTrue(text.startswith("<?xml"))
            self.assertEqual(plistlib.loads(text.encode()), {**info, "CFBundleExecutable": "@NAME@", "CFBundleName": "@NAME@", "CFBundleIdentifier": "@IDENTIFIER@"})


class ArchivesTest(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.folder)
        self.stage, self.plugin, self.out = (os.path.join(self.folder, name) for name in ("stage", "plugin", "release"))
        make_stage(self.stage)
        make_plugin(self.plugin)

    def test_packs_the_build_in_parts_and_the_plugin_by_its_source(self) -> None:
        manifest = package(self.stage, self.plugin, self.out)
        artifact = manifest["artifacts"]["darwin-arm64"]
        self.assertEqual((manifest["version"], manifest["unreal"], artifact["build"], artifact["files"]), (VERSION, "5.9.0", "61469031", 5))
        self.assertGreater(len(artifact["parts"]), 1)
        self.assertTrue(all(part["url"].startswith(BASE_URL) for part in artifact["parts"]))
        self.assertEqual(artifact["plugin"]["url"], f"{BASE_URL}unreal-{VERSION}-darwin-arm64-plugin-{SOURCE}.tar.xz")
        with open(os.path.join(self.out, "RELEASE-NOTES.md"), encoding="utf-8") as stream:
            notes = stream.read()
        self.assertIn("a fork of Unreal Engine that WASD Engine maintains independently of Epic Games", notes)
        self.assertIn(runtime.EPIC_LICENSE_URL, notes)

    def test_installs_the_build_with_the_plugin_in_the_folder_of_its_source(self) -> None:
        package(self.stage, self.plugin, self.out)
        root = os.path.join(self.folder, "runtime")
        with contextlib.redirect_stdout(io.StringIO()) as printed:
            runtime.command_install(runtime.build_parser().parse_args(["install", "--manifest", os.path.join(self.out, f"manifest-{SOURCE}.json"), "--target", "darwin-arm64", "--root", root]))
        target = os.path.join(root, "darwin-arm64")
        self.assertEqual(printed.getvalue().strip(), target)
        self.assertTrue(os.path.isfile(os.path.join(target, f"WasdEngine-{SOURCE}", "WasdEngine.uplugin")))
        self.assertTrue(os.access(os.path.join(target, "Engine", "Binaries", "Mac", "UnrealGame"), os.X_OK))

    def test_lists_the_archives_of_an_earlier_manifest_for_a_new_plugin(self) -> None:
        first = package(self.stage, self.plugin, self.out)
        before = archives(self.out)
        make_plugin(self.plugin, b'{"changed": true}')
        second = package(self.stage, self.plugin, self.out, OTHER_SOURCE, os.path.join(self.out, f"manifest-{SOURCE}.json"))
        self.assertEqual(second["artifacts"]["darwin-arm64"]["parts"], first["artifacts"]["darwin-arm64"]["parts"])
        self.assertEqual(sorted(set(archives(self.out)) - set(before)), [f"unreal-{VERSION}-darwin-arm64-plugin-{OTHER_SOURCE}.tar.xz"])
        with contextlib.redirect_stderr(io.StringIO()):
            for source in (SOURCE, OTHER_SOURCE):
                runtime.command_verify(runtime.build_parser().parse_args(["verify", "--manifest", os.path.join(self.out, f"manifest-{source}.json")]))

    def test_refuses_an_earlier_manifest_of_another_build(self) -> None:
        package(self.stage, self.plugin, self.out)
        write(os.path.join(self.stage, "runtime.json"), json.dumps({**RUNTIME, "build": "61469032"}).encode())
        with self.assertRaisesRegex(runtime.RuntimeToolError, "lists no archives of runtime"):
            package(self.stage, self.plugin, self.out, OTHER_SOURCE, os.path.join(self.out, f"manifest-{SOURCE}.json"))

    def test_verify_finds_a_damaged_archive(self) -> None:
        manifest = package(self.stage, self.plugin, self.out)
        first = os.path.join(self.out, manifest["artifacts"]["darwin-arm64"]["parts"][0]["url"].rsplit("/", 1)[1])
        with open(first, "ab") as stream:
            stream.write(b"!")
        with self.assertRaisesRegex(runtime.RuntimeToolError, "does not match"):
            runtime.command_verify(runtime.build_parser().parse_args(["verify", "--manifest", os.path.join(self.out, f"manifest-{SOURCE}.json")]))

    def test_refuses_a_stage_with_a_link(self) -> None:
        os.symlink("UnrealGame", os.path.join(self.stage, "Engine", "Binaries", "Mac", "Link"))
        with self.assertRaisesRegex(runtime.RuntimeToolError, "holds no links"):
            runtime.stage_entries(self.stage)


class PartsTest(unittest.TestCase):
    def test_gives_a_file_larger_than_a_part_an_archive_of_its_own(self) -> None:
        entries = [("a", 0o644, 30), ("b", 0o644, 100), ("c", 0o644, 5), ("d", 0o644, 5)]
        self.assertEqual([[name for name, _, _ in part] for part in runtime.split_parts(entries, 40)], [["a"], ["b"], ["c", "d"]])


if __name__ == "__main__":
    unittest.main()
