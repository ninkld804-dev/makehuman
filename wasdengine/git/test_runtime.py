"""Tests for runtime.py: preparing the macOS build and MinGit, and packaging, installing, merging, and verifying Git
runtime archives.

Run with: python3 -B -m unittest discover --start-directory wasdengine/git --pattern 'test_*.py'
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import shutil
import stat
import tarfile
import tempfile
import unittest
import warnings
import zipfile
from typing import Dict, List, Tuple
from unittest import mock

SPEC = importlib.util.spec_from_file_location("git_runtime", os.path.join(os.path.dirname(os.path.abspath(__file__)), "runtime.py"))
assert SPEC is not None and SPEC.loader is not None
runtime = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runtime)

VERSION = "2.56.1-wasd.1"
GIT = "2.56.1"
EPOCH = 1_700_000_000
BASE_URL = f"https://github.com/WASDEngine/WASD-Engine/releases/download/git-{VERSION}/"
EXECUTABLE = "bin/git"
# A runtime tree in miniature: Git, a transport program, the HTTPS transport, a template, and the license.
FILES: Dict[str, Tuple[bytes, int]] = {
    "bin/git": (b"git bytes", 0o755),
    "bin/git-upload-pack": (b"git bytes", 0o755),
    "libexec/git-core/git-remote-https": (b"remote bytes", 0o755),
    "share/git-core/templates/description": (b"Unnamed repository", 0o644),
    "COPYING": (b"GPL-2.0", 0o644),
}


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write(root: str, relative: str, data: bytes = b"x", mode: int = 0o644) -> str:
    path = os.path.join(root, *relative.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as stream:
        stream.write(data)
    os.chmod(path, mode)
    return path


def run_tool(*args: str) -> Tuple[int, str, str]:
    stdout, stderr = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        status = runtime.main(list(args))
    return status, stdout.getvalue().strip(), stderr.getvalue()


class TemporaryFolderTest(unittest.TestCase):
    def setUp(self) -> None:
        self.root = tempfile.mkdtemp(prefix="git-runtime-test-")
        self.addCleanup(shutil.rmtree, self.root)

    def directory(self, *parts: str) -> str:
        path = os.path.join(self.root, *parts)
        os.makedirs(path)
        return path


@unittest.skipIf(os.name == "nt", "make install links exist only on macOS builds")
class PrepareTest(TemporaryFolderTest):
    def install_tree(self) -> str:
        """Write what make install leaves with SKIP_DASHED_BUILT_INS and NO_INSTALL_HARDLINKS, in miniature."""
        stage = self.directory("stage")
        write(stage, "bin/git", b"git", 0o755)
        for name in ("git-receive-pack", "git-upload-archive", "git-upload-pack"):
            os.symlink("git", os.path.join(stage, "bin", name))
        write(stage, "libexec/git-core/git", b"git", 0o755)
        write(stage, "libexec/git-core/git-remote-http", b"remote", 0o755)
        for name in ("git-remote-https", "git-remote-ftp", "git-remote-ftps"):
            os.symlink("git-remote-http", os.path.join(stage, "libexec", "git-core", name))
        write(stage, "libexec/git-core/git-sh-setup", b"#!/bin/sh", 0o644)
        for relative in runtime.LEFT_OUT:
            if not os.path.lexists(os.path.join(stage, *relative.split("/"))):
                write(stage, relative, b"left out", 0o755)
        write(stage, "share/git-core/templates/description", b"Unnamed repository")
        write(stage, "share/git-core/templates/hooks/pre-commit.sample", b"#!/bin/sh", 0o755)
        os.makedirs(os.path.join(stage, "share", "git-core", "templates", "branches"))
        return stage

    def test_prepare_copies_links_and_leaves_out_what_mingit_leaves_out(self) -> None:
        stage = self.install_tree()
        copied = runtime.prepare(stage)
        self.assertEqual(copied, ["bin/git-receive-pack", "bin/git-upload-archive", "bin/git-upload-pack", "libexec/git-core/git-remote-https"])
        for relative in copied:
            path = os.path.join(stage, *relative.split("/"))
            self.assertFalse(os.path.islink(path))
            self.assertTrue(stat.S_IMODE(os.stat(path).st_mode) & 0o111)
        with open(os.path.join(stage, "bin", "git-upload-pack"), "rb") as stream:
            self.assertEqual(stream.read(), b"git")
        for relative in runtime.LEFT_OUT:
            self.assertFalse(os.path.lexists(os.path.join(stage, *relative.split("/"))), relative)
        self.assertFalse(os.path.exists(os.path.join(stage, "share", "git-core", "templates", "branches")))
        self.assertEqual(runtime.stage_files(stage)["bin/git-receive-pack"], 0o755)

    def test_prepare_refuses_a_link_that_leaves_the_tree_or_names_a_folder(self) -> None:
        stage = self.install_tree()
        os.symlink(os.path.join(self.root, "outside"), os.path.join(stage, "bin", "git-elsewhere"))
        write(self.root, "outside")
        with self.assertRaisesRegex(runtime.RuntimeToolError, "bin/git-elsewhere links to .*, which is not a file inside"):
            runtime.prepare(stage)
        os.unlink(os.path.join(stage, "bin", "git-elsewhere"))
        os.symlink("../share", os.path.join(stage, "bin", "share"))
        with self.assertRaisesRegex(runtime.RuntimeToolError, "bin/share links to ../share"):
            runtime.prepare(stage)

    def test_prepare_requires_the_https_transport(self) -> None:
        stage = self.install_tree()
        os.unlink(os.path.join(stage, "libexec", "git-core", "git-remote-https"))
        with self.assertRaisesRegex(runtime.RuntimeToolError, "lacks libexec/git-core/git-remote-https; build Git with curl"):
            runtime.prepare(stage)


class MacOSLibraryTest(TemporaryFolderTest):
    def test_foreign_libraries_names_what_lies_outside_macos(self) -> None:
        listing = {
            ("-D", "git"): [],
            ("-L", "git"): [
                "\t/usr/lib/libz.1.dylib (compatibility version 1.0.0, current version 1.2.12)",
                "\t/System/Library/Frameworks/CoreServices.framework/Versions/A/CoreServices (compatibility version 1.0.0)",
                "\t/opt/homebrew/opt/pcre2/lib/libpcre2-8.0.dylib (compatibility version 14.0.0, current version 14.0.0)",
            ],
        }
        with mock.patch.object(runtime, "otool", side_effect=lambda arguments: listing[tuple(arguments)]):
            self.assertEqual(runtime.foreign_libraries("git"), ["/opt/homebrew/opt/pcre2/lib/libpcre2-8.0.dylib"])

    def test_check_links_refuses_a_runtime_without_mach_o_files_or_with_foreign_libraries(self) -> None:
        stage = self.directory("stage")
        with mock.patch.object(runtime, "macho_files", return_value=[]):
            status, _, error = run_tool("check-links", "--stage", stage)
        self.assertEqual(status, 1)
        self.assertIn("holds no Mach-O file", error)
        binary = os.path.join(stage, "bin", "git")
        with mock.patch.object(runtime, "macho_files", return_value=[binary]), \
                mock.patch.object(runtime, "foreign_libraries", return_value=["/usr/local/lib/libintl.8.dylib"]):
            status, _, error = run_tool("check-links", "--stage", stage)
        self.assertEqual(status, 1)
        self.assertIn(f"{os.path.join('bin', 'git')} loads /usr/local/lib/libintl.8.dylib", error)
        with mock.patch.object(runtime, "macho_files", return_value=[binary]), mock.patch.object(runtime, "foreign_libraries", return_value=[]):
            self.assertEqual(run_tool("check-links", "--stage", stage)[0], 0)


class SourceTest(TemporaryFolderTest):
    def test_git_version_reads_the_version_file_of_a_release_tarball(self) -> None:
        source = self.directory("git-2.56.1")
        write(source, "version", b"2.56.1\n")
        self.assertEqual(run_tool("git-version", "--source", source), (0, "2.56.1", ""))
        write(source, "version", b"2.56.1-dirty\n")
        status, _, error = run_tool("git-version", "--source", source)
        self.assertEqual(status, 1)
        self.assertIn("names '2.56.1-dirty', not a Git release", error)
        status, _, error = run_tool("git-version", "--source", self.directory("checkout"))
        self.assertEqual(status, 1)
        self.assertIn("has no readable version file; use a release tarball of Git", error)


class MinGitTest(TemporaryFolderTest):
    def zip(self, entries: List[Tuple[str, bytes]], links: Tuple[str, ...] = ()) -> str:
        path = os.path.join(self.root, f"mingit-{len(os.listdir(self.root))}.zip")
        # A test writes a repeated name on purpose, which zipfile warns about.
        with warnings.catch_warnings(), zipfile.ZipFile(path, "w") as bundle:
            warnings.simplefilter("ignore", UserWarning)
            for name, data in entries:
                info = zipfile.ZipInfo(name)
                if name in links:
                    info.external_attr = (stat.S_IFLNK | 0o777) << 16
                bundle.writestr(info, data)
        return path

    def mingit(self) -> List[Tuple[str, bytes]]:
        return [
            ("cmd/", b""),
            ("cmd/git.exe", b"MZ wrapper"),
            ("mingw64/bin/git.exe", b"MZ git"),
            ("mingw64/bin/libcurl-4.dll", b"MZ curl"),
            ("mingw64/share/git-core/templates/hooks/pre-commit.sample", b"#!/bin/sh"),
            ("usr/bin/dash.exe", b"MZ dash"),
            ("LICENSE.txt", b"GPL-2.0\r\n"),
        ]

    def test_unpack_mingit_writes_every_file_and_check_windows_accepts_it(self) -> None:
        stage = os.path.join(self.root, "stage")
        status, _, error = run_tool("unpack-mingit", "--zip", self.zip(self.mingit()), "--stage", stage)
        self.assertEqual(status, 0, error)
        self.assertIn("unpacked 6 files", error)
        with open(os.path.join(stage, "mingw64", "bin", "git.exe"), "rb") as stream:
            self.assertEqual(stream.read(), b"MZ git")
        status, _, error = run_tool("check-windows", "--stage", stage)
        self.assertEqual(status, 0, error)
        self.assertIn(f"its longest path takes {len('mingw64/share/git-core/templates/hooks/pre-commit.sample')} characters", error)

    def test_unpack_mingit_refuses_unsafe_linked_and_repeated_entries_and_an_existing_stage(self) -> None:
        cases = [
            (self.mingit() + [("../outside.txt", b"x")], (), "'../outside.txt' is not a uniquely named path inside the runtime"),
            (self.mingit() + [("/etc/passwd", b"x")], (), "'/etc/passwd' is not a uniquely named path inside the runtime"),
            (self.mingit() + [("C:/Windows/evil.dll", b"x")], (), "'C:/Windows/evil.dll' is not a uniquely named path"),
            (self.mingit() + [("mingw64/bin/.hidden", b"x")], (), "'mingw64/bin/.hidden' is not a uniquely named path"),
            (self.mingit() + [("cmd/git.exe", b"again")], (), "'cmd/git.exe' is not a uniquely named path"),
            (self.mingit() + [("usr/bin/sh.exe", b"dash.exe")], ("usr/bin/sh.exe",), "'usr/bin/sh.exe' is a link; a runtime holds no links"),
        ]
        for entries, links, message in cases:
            stage = os.path.join(self.root, f"stage-{len(os.listdir(self.root))}")
            status, _, error = run_tool("unpack-mingit", "--zip", self.zip(entries, links), "--stage", stage)
            self.assertEqual(status, 1, message)
            self.assertIn(message, error)
        self.assertFalse(os.path.exists(os.path.join(self.root, "outside.txt")))
        status, _, error = run_tool("unpack-mingit", "--zip", self.zip(self.mingit()), "--stage", self.directory("existing"))
        self.assertEqual(status, 1)
        self.assertIn("exists; unpack into a new folder", error)

    def test_check_windows_requires_git_and_its_license_and_refuses_overlong_paths(self) -> None:
        stage = os.path.join(self.root, "stage")
        self.assertEqual(run_tool("unpack-mingit", "--zip", self.zip(self.mingit()), "--stage", stage)[0], 0)
        os.unlink(os.path.join(stage, "LICENSE.txt"))
        status, _, error = run_tool("check-windows", "--stage", stage)
        self.assertEqual(status, 1)
        self.assertIn("lacks LICENSE.txt; it does not hold MinGit", error)
        write(stage, "LICENSE.txt")
        deep = "mingw64/share/" + "d" * (runtime.WINDOWS_PATH_MAX - len("mingw64/share/") + 1)
        write(stage, deep)
        status, _, error = run_tool("check-windows", "--stage", stage)
        self.assertEqual(status, 1)
        self.assertIn(f"{deep} takes {runtime.WINDOWS_PATH_MAX + 1} characters, more than {runtime.WINDOWS_PATH_MAX}", error)


class RuntimeToolTest(TemporaryFolderTest):
    def setUp(self) -> None:
        super().setUp()
        environment = mock.patch.dict(os.environ, {"SOURCE_DATE_EPOCH": str(EPOCH)})
        environment.start()
        self.addCleanup(environment.stop)
        self.out = self.directory("out")
        self.stages = 0

    def stage(self, files: Dict[str, Tuple[bytes, int]] = FILES) -> str:
        self.stages += 1
        stage = self.directory(f"stage-{self.stages}")
        for name, (data, mode) in files.items():
            write(stage, name, data, mode)
        return stage

    def package_arguments(self, stage: str, arch: str = "arm64", out: str = "", git: str = GIT, executable: str = EXECUTABLE) -> List[str]:
        return [
            "package", "--stage", stage, "--out", out or self.out, "--version", VERSION, "--git", git,
            "--platform", "darwin", "--arch", arch, "--executable", executable, "--repository", "WASDEngine/WASD-Engine",
        ]

    def package(self, arch: str = "arm64", files: Dict[str, Tuple[bytes, int]] = FILES, **options: str) -> Tuple[int, str, str]:
        return run_tool(*self.package_arguments(self.stage(files), arch, **options))

    def manifest(self, path: str = "") -> Dict[str, object]:
        with open(path or os.path.join(self.out, "manifest.json"), encoding="utf-8") as stream:
            return json.load(stream)

    def record(self, **change: object) -> Dict[str, object]:
        record: Dict[str, object] = {
            "format": 1, "version": VERSION, "git": GIT, "platform": "darwin", "arch": "arm64", "executable": EXECUTABLE,
            "sha256": {name: sha256(data) for name, (data, _) in FILES.items()},
        }
        record.update(change)
        return record

    def handmade_archive(self, record: Dict[str, object], extra: List[Tuple[tarfile.TarInfo, bytes]] = ()) -> str:
        self.stages += 1
        path = os.path.join(self.root, f"handmade-{self.stages}.tar.gz")
        entries = [(tarfile.TarInfo(name), data) for name, (data, _) in FILES.items()]
        entries += [(tarfile.TarInfo("runtime.json"), json.dumps(record).encode())] + list(extra)
        with tarfile.open(path, "w:gz") as archive:
            for entry, data in entries:
                entry.size = len(data)
                archive.addfile(entry, io.BytesIO(data))
        return path

    @unittest.skipIf(os.name == "nt", "Windows marks files executable by their extension")
    def test_package_writes_runtime_json_archive_and_manifest(self) -> None:
        status, archive, _ = self.package()
        self.assertEqual(status, 0)
        self.assertEqual(archive, os.path.join(self.out, f"git-{VERSION}-darwin-arm64.tar.gz"))
        with tarfile.open(archive) as tar:
            entries = [(entry.name, entry.mode, entry.uid, entry.gid, entry.uname, entry.mtime) for entry in tar]
            member = tar.extractfile("runtime.json")
            assert member is not None
            record = json.loads(member.read())
        self.assertEqual(entries, [(name, FILES[name][1], 0, 0, "", EPOCH) for name in sorted(FILES)] + [("runtime.json", 0o644, 0, 0, "", EPOCH)])
        self.assertEqual(record, self.record())
        with open(archive, "rb") as stream:
            data = stream.read()
        self.assertEqual(self.manifest(), {"format": 1, "version": VERSION, "git": GIT, "artifacts": {
            "darwin-arm64": {"url": BASE_URL + os.path.basename(archive), "bytes": len(data), "sha256": sha256(data)},
        }})

    def test_package_output_is_reproducible_with_source_date_epoch(self) -> None:
        archives = []
        for out in (self.directory("first"), self.directory("second")):
            status, archive, _ = self.package(out=out)
            self.assertEqual(status, 0)
            with open(archive, "rb") as stream:
                archives.append(stream.read())
        self.assertEqual(archives[0], archives[1])

    @unittest.skipIf(os.name == "nt", "Windows marks files executable by their extension and makes links only for administrators")
    def test_package_refuses_links_a_git_without_execute_permission_and_dot_files(self) -> None:
        stage = self.stage()
        os.symlink("git", os.path.join(stage, "bin", "git-receive-pack"))
        status, _, error = run_tool(*self.package_arguments(stage))
        self.assertEqual(status, 1)
        self.assertIn("is not a plain file or folder; a runtime holds no links", error)
        status, _, error = self.package(files={**FILES, EXECUTABLE: (b"git bytes", 0o644)})
        self.assertEqual(status, 1)
        self.assertIn("is not an executable file in the stage", error)
        status, _, error = self.package(files={**FILES, "share/git-core/templates/.DS_Store": (b"", 0o644)})
        self.assertEqual(status, 1)
        self.assertIn("cannot name a file inside a runtime", error)
        status, _, error = self.package(executable="../git")
        self.assertEqual(status, 1)
        self.assertFalse(os.path.exists(os.path.join(self.out, "manifest.json")))

    def test_package_keeps_the_artifacts_of_other_architectures_and_refuses_another_git_release(self) -> None:
        self.assertEqual(self.package()[0], 0)
        self.assertEqual(self.package(arch="x64")[0], 0)
        self.assertEqual(sorted(self.manifest()["artifacts"]), ["darwin-arm64", "darwin-x64"])  # type: ignore[arg-type]
        status, _, error = self.package(arch="x64", git="2.56.0")
        self.assertEqual(status, 1)
        self.assertIn("has git '2.56.1', not '2.56.0'", error)
        status, _, error = self.package(git="2.56.1.windows.1")
        self.assertEqual(status, 1)
        self.assertIn("git", error)

    def test_install_unpacks_into_the_platform_folder_and_replaces_an_earlier_install(self) -> None:
        _, archive, _ = self.package()
        root = os.path.join(self.root, "git-runtime", "runtime")
        for _ in range(2):
            status, installed, _ = run_tool("install", "--archive", archive, "--root", root, "--version", VERSION)
            self.assertEqual(status, 0)
            self.assertEqual(installed, os.path.join(root, "darwin-arm64"))
        self.assertEqual(os.listdir(root), ["darwin-arm64"])
        for name, (data, mode) in FILES.items():
            path = os.path.join(installed, *name.split("/"))
            with open(path, "rb") as stream:
                self.assertEqual(stream.read(), data)
            if os.name != "nt":
                self.assertEqual(os.stat(path).st_mode & 0o777, mode)
        status, _, error = run_tool("install", "--archive", archive, "--root", root, "--version", "2.56.1-wasd.2")
        self.assertEqual(status, 1)
        self.assertIn("holds runtime '2.56.1-wasd.1', not '2.56.1-wasd.2'", error)

    def test_install_refuses_unsafe_unlisted_and_mismatched_entries(self) -> None:
        root = self.directory("runtime-root")
        link = tarfile.TarInfo("bin/git-upload-pack-link")
        link.type = tarfile.SYMTYPE
        link.linkname = "../../outside"
        cases = [
            (self.handmade_archive(self.record(), [(tarfile.TarInfo("../outside"), b"x")]), "is not a uniquely named plain file inside the runtime"),
            (self.handmade_archive(self.record(), [(link, b"")]), "is not a uniquely named plain file inside the runtime"),
            (self.handmade_archive(self.record(), [(tarfile.TarInfo("bin/git-extra"), b"x")]), "does not hold exactly the files runtime.json lists (unlisted bin/git-extra)"),
            (self.handmade_archive(self.record(sha256={**self.record()["sha256"], EXECUTABLE: "0" * 64})), f"the SHA-256 of {EXECUTABLE} does not match runtime.json"),  # type: ignore[dict-item]
            (self.handmade_archive(self.record(executable="../git")), "is not a relative path inside the runtime"),
            (self.handmade_archive(self.record(git="2.56.1.windows.1")), "git"),
        ]
        for archive, message in cases:
            status, _, error = run_tool("install", "--archive", archive, "--root", root, "--version", VERSION)
            self.assertEqual(status, 1, message)
            self.assertIn(message, error)
            self.assertEqual(os.listdir(root), [])
        self.assertFalse(os.path.exists(os.path.join(self.root, "outside")))

    def test_merge_and_verify_check_every_archive_against_the_merged_manifest(self) -> None:
        arm64, x64 = self.directory("arm64"), self.directory("x64")
        self.assertEqual(self.package(out=arm64)[0], 0)
        self.assertEqual(self.package(arch="x64", out=x64)[0], 0)
        release = self.directory("release")
        for folder in (arm64, x64):
            for name in os.listdir(folder):
                if name.endswith(".tar.gz"):
                    shutil.copy(os.path.join(folder, name), release)
        merged = os.path.join(release, "manifest.json")
        self.assertEqual(run_tool("merge", "--output", merged, os.path.join(arm64, "manifest.json"), os.path.join(x64, "manifest.json"))[0], 0)
        self.assertEqual(sorted(self.manifest(merged)["artifacts"]), ["darwin-arm64", "darwin-x64"])  # type: ignore[arg-type]
        verify = ["verify", "--manifest", merged, "--dir", release, "--version", VERSION, "--base-url", BASE_URL]
        self.assertEqual(run_tool(*verify)[0], 0)
        with open(os.path.join(release, f"git-{VERSION}-linux-x64.tar.gz"), "wb") as stream:
            stream.write(b"stray")
        status, _, error = run_tool(*verify)
        self.assertEqual(status, 1)
        self.assertIn("holds archives that", error)

    def test_parse_runtime_requires_the_executable_among_the_listed_files(self) -> None:
        record = self.record(sha256={name: sha256(data) for name, (data, _) in FILES.items() if name != EXECUTABLE})
        with self.assertRaisesRegex(runtime.RuntimeToolError, "sha256 does not list the executable bin/git"):
            runtime.parse_runtime(record, "runtime.json")
        self.assertIsInstance(runtime.build_parser().parse_args(["git-version", "--source", "."]), argparse.Namespace)


if __name__ == "__main__":
    unittest.main()
