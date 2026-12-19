#!/usr/bin/env python3
"""Prepare, package, install, merge, and verify WASD Engine Git runtime archives.

build.sh runs the git-version, prepare, macho-files, check-links, unpack-mingit, check-windows, package, and install
commands; the release workflow (.github/workflows/wasd-git.yml) runs merge and verify. BUILD.md describes runtime.json,
manifest.json, and the archive layout. The script needs only the standard library of Python 3.8 or newer; check-links
also runs otool. It writes UTF-8 with LF line ends to stdout and stderr on every platform. Every failure prints one
"runtime.py: error:" line on stderr and exits with status 1.
What it shares with the other tools' runtime scripts is in ../runtime_archive.py, which it imports.
"""

from __future__ import annotations

import argparse
import functools
import io
import os
import re
import shutil
import stat
import subprocess
import sys
import zipfile
from typing import Any, List, Optional

# The functions every tool's runtime script shares (../runtime_archive.py); python -I leaves this script's folder
# off sys.path, so the folder above it goes on.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import runtime_archive as shared  # noqa: E402
from runtime_archive import (  # noqa: E402
    ARCHES,
    FORMAT,
    MANIFEST_FILE,
    NAME_MAX_LENGTH,
    PLATFORMS,
    REPOSITORY_PATTERN,
    RUNTIME_FILE,
    SHA256_PATTERN,
    archive_mtime,
    check_format,
    check_version,
    command_macho_files,
    json_text,
    macho_files,
    Record,
    remove_path,
    require_fields,
    require_string,
    RuntimeToolError,
    sha256_file,
    write_text_atomic,
)

RUNTIME_FIELDS = ("format", "version", "git", "platform", "arch", "executable", "sha256")
# A Git release, such as 2.56.1, or 2.57.0.rc1 for a release candidate; one runtime version holds one Git release on
# every platform, so Git for Windows' .windows.<n> builds count by the Git release they come from.
GIT_PATTERN = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(?:\.rc[0-9]+)?\Z")
# One part of a runtime path: a file or folder name that does not start with a dot.
NAME_PATTERN = re.compile(r"^[A-Za-z0-9_+@=,~-][A-Za-z0-9 _.+@=,~()-]*\Z")
RUNTIME_FILE_MAX_BYTES = 1 << 20

# What Git's make install installs that MinGit, the Git that Git for Windows publishes for applications, also leaves
# out: the server programs, the FTP transports, the IMAP patch sender, and the stand-ins of the CVS server and git-p4,
# which need Perl and Python.
LEFT_OUT = (
    "bin/git-cvsserver",
    "bin/git-shell",
    "libexec/git-core/git-cvsserver",
    "libexec/git-core/git-daemon",
    "libexec/git-core/git-http-backend",
    "libexec/git-core/git-imap-send",
    "libexec/git-core/git-p4",
    "libexec/git-core/git-remote-ftp",
    "libexec/git-core/git-remote-ftps",
    "libexec/git-core/git-shell",
)
# Files the macOS runtime must hold: Git, the programs that Git's transports start, its HTTPS transport, and the
# templates of new repositories.
MACOS_REQUIRED = (
    "bin/git",
    "bin/git-receive-pack",
    "bin/git-upload-archive",
    "bin/git-upload-pack",
    "libexec/git-core/git-remote-https",
    "share/git-core/templates/description",
)
# Library folders of macOS itself; the macOS runtime loads no other library.
SYSTEM_LIBRARY_PREFIXES = ("/usr/lib/", "/System/Library/")

# Files the Windows runtime must hold: the program that Git for Windows makes for other programs to start, which puts
# MinGit's shell, which local transports run, on Git's PATH; Git itself; and the license file of Git for Windows.
WINDOWS_REQUIRED = ("cmd/git.exe", "mingw64/bin/git.exe", "LICENSE.txt")
# Longest path inside the Windows runtime. The Desktop app's runtime folder,
# C:\Users\<name>\AppData\Local\Programs\WASD Engine\resources\app.asar.unpacked\dsh\node_modules\@deepseek-ai\dsh-git-runtime\runtime\win32-x64\,
# takes 137 characters before the user name, so 80 more fit the 259 characters that Windows allows a path for user
# names of up to 42 characters.
WINDOWS_PATH_MAX = 80


def is_runtime_path(path: str) -> bool:
    """Tell whether a path can name a file inside a runtime: relative, '/'-separated, without empty, '.', or '..' parts.

    @param path: candidate path.
    @returns: whether every part matches NAME_PATTERN and the path is not runtime.json itself.
    """
    parts = path.split("/")
    return path != RUNTIME_FILE and all(len(part) <= NAME_MAX_LENGTH and NAME_PATTERN.match(part) is not None for part in parts)


def parse_runtime(value: Any, where: str) -> Record:
    """Validate the contents of runtime.json.

    executable names the Git program that callers start; sha256 maps the path of every file of the runtime except
    runtime.json to its digest.

    @param value: parsed runtime.json.
    @param where: file description for error messages.
    @returns: the validated record.
    @raises RuntimeToolError: when a field is missing, unknown, or invalid.
    """
    record = require_fields(value, RUNTIME_FIELDS, where)
    check_format(record, where)
    check_version(require_string(record, "version", where))
    require_string(record, "git", where, GIT_PATTERN)
    if record["platform"] not in PLATFORMS or record["arch"] not in ARCHES:
        raise RuntimeToolError(f"{where}: platform {record['platform']!r} and arch {record['arch']!r} are not supported")
    executable = require_string(record, "executable", where)
    if not is_runtime_path(executable):
        raise RuntimeToolError(f"{where}: executable {executable!r} is not a relative path inside the runtime")
    digests = record["sha256"]
    if not isinstance(digests, dict):
        raise RuntimeToolError(f"{where}: sha256 must be a JSON object")
    for path, digest in digests.items():
        if not is_runtime_path(path):
            raise RuntimeToolError(f"{where}: sha256 lists {path!r}, which is not a relative path inside the runtime")
        if not isinstance(digest, str) or SHA256_PATTERN.match(digest) is None:
            raise RuntimeToolError(f"{where}: sha256.{path} is not a SHA-256 digest")
    if executable not in digests:
        raise RuntimeToolError(f"{where}: sha256 does not list the executable {executable}")
    return record


def git_version(source: str) -> str:
    """Read the Git release of a source tree from the version file that Git's release tarballs hold.

    @param source: extracted Git release source.
    @returns: the release, such as 2.56.1.
    @raises RuntimeToolError: when the file is missing or names no release.
    """
    path = os.path.join(source, "version")
    try:
        with open(path, encoding="utf-8") as stream:
            version = stream.read().strip()
    except OSError as error:
        raise RuntimeToolError(f"{source} has no readable version file; use a release tarball of Git: {error}") from error
    if GIT_PATTERN.match(version) is None:
        raise RuntimeToolError(f"{path} names {version!r}, not a Git release")
    return version


def remove_empty_folders(stage: str) -> None:
    """Delete the folders below the stage that hold nothing, deepest first.

    @param stage: runtime folder, which stays.
    """
    for directory, _, _ in sorted(os.walk(stage), key=lambda entry: entry[0].count(os.sep), reverse=True):
        if directory != stage and not os.path.islink(directory) and not os.listdir(directory):
            os.rmdir(directory)


def prepare(stage: str) -> List[str]:
    """Turn the tree that Git's make install wrote into the runtime layout.

    LEFT_OUT goes, and then each link becomes a copy of the file it leads to, because a runtime holds no links: with
    NO_INSTALL_HARDLINKS, make install links git-receive-pack, git-upload-archive, and git-upload-pack to git and the
    HTTPS transport to the HTTP one. Folders that end up empty go too.

    @param stage: the DESTDIR of make install with prefix /.
    @returns: the relative paths of the links that became copies, sorted.
    @raises RuntimeToolError: when a link leads outside the tree or to something other than a file, or the tree lacks a
        file of MACOS_REQUIRED.
    """
    for relative in LEFT_OUT:
        remove_path(os.path.join(stage, *relative.split("/")))
    root = os.path.realpath(stage)
    copied = []
    for directory, folders, names in os.walk(stage):
        for name in folders + names:
            path = os.path.join(directory, name)
            if not os.path.islink(path):
                continue
            relative = os.path.relpath(path, stage).replace(os.sep, "/")
            target = os.path.realpath(path)
            if os.path.commonpath([root, target]) != root or not os.path.isfile(target):
                raise RuntimeToolError(f"{relative} links to {os.readlink(path)}, which is not a file inside {stage}")
            os.unlink(path)
            shutil.copy2(target, path)
            copied.append(relative)
    remove_empty_folders(stage)
    missing = [relative for relative in MACOS_REQUIRED if not os.path.isfile(os.path.join(stage, *relative.split("/")))]
    if missing:
        raise RuntimeToolError(f"{stage} lacks {', '.join(missing)}; build Git with curl, without NO_CURL")
    return sorted(copied)


def otool(arguments: List[str]) -> List[str]:
    """Run otool and return its output lines after the first, which names the file.

    @param arguments: otool arguments ending with the file.
    @returns: the remaining output lines.
    @raises RuntimeToolError: when otool fails.
    """
    result = subprocess.run(["otool", *arguments], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise RuntimeToolError(f"otool {' '.join(arguments)} failed: {result.stderr.strip()}")
    return result.stdout.splitlines()[1:]


def foreign_libraries(binary: str) -> List[str]:
    """List the libraries a Mach-O file loads from outside macOS's own library folders.

    @param binary: Mach-O file.
    @returns: the install names, as otool -L prints them, that lie outside SYSTEM_LIBRARY_PREFIXES.
    """
    # A library's own install name, which otool -L lists first, is not a library it loads.
    own = {line.strip() for line in otool(["-D", binary])}
    names = []
    for line in otool(["-L", binary]):
        if not line.startswith("\t"):
            continue
        name = line.strip().split(" (")[0]
        if name not in own and not name.startswith(SYSTEM_LIBRARY_PREFIXES):
            names.append(name)
    return names


def unpack_mingit(archive: str, stage: str) -> int:
    """Unpack a MinGit zip into a new folder.

    @param archive: MinGit zip of a Git for Windows release.
    @param stage: folder to create.
    @returns: the number of files unpacked.
    @raises RuntimeToolError: when the stage exists, or an entry is a link, names a path that a runtime cannot hold, or
        repeats an earlier entry.
    """
    if os.path.lexists(stage):
        raise RuntimeToolError(f"{stage} exists; unpack into a new folder")
    os.makedirs(stage)
    seen = set()
    count = 0
    with zipfile.ZipFile(archive) as bundle:
        for entry in bundle.infolist():
            relative = entry.filename.rstrip("/")
            if relative in seen or not is_runtime_path(relative):
                raise RuntimeToolError(f"{archive}: the entry {entry.filename!r} is not a uniquely named path inside the runtime")
            if stat.S_ISLNK(entry.external_attr >> 16):
                raise RuntimeToolError(f"{archive}: the entry {entry.filename!r} is a link; a runtime holds no links")
            seen.add(relative)
            target = os.path.join(stage, *relative.split("/"))
            if entry.is_dir():
                os.makedirs(target, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with bundle.open(entry) as source, open(target, "xb") as sink:
                shutil.copyfileobj(source, sink)
            count += 1
    return count


def check_windows(stage: str) -> int:
    """Check an unpacked MinGit: it holds WINDOWS_REQUIRED and no path longer than WINDOWS_PATH_MAX.

    @param stage: unpacked MinGit.
    @returns: the length of its longest path.
    @raises RuntimeToolError: when a required file is missing or a path is too long.
    """
    missing = [relative for relative in WINDOWS_REQUIRED if not os.path.isfile(os.path.join(stage, *relative.split("/")))]
    if missing:
        raise RuntimeToolError(f"{stage} lacks {', '.join(missing)}; it does not hold MinGit")
    longest = ""
    for directory, folders, names in os.walk(stage):
        for name in folders + names:
            relative = os.path.relpath(os.path.join(directory, name), stage).replace(os.sep, "/")
            if len(relative) > len(longest):
                longest = relative
    if len(longest) > WINDOWS_PATH_MAX:
        raise RuntimeToolError(
            f"{longest} takes {len(longest)} characters, more than {WINDOWS_PATH_MAX}; below the Desktop app's install "
            "folder it would pass Windows' path length limit"
        )
    return len(longest)


def command_git_version(args: argparse.Namespace) -> None:
    """Print the Git release of a source tree on stdout.

    @param args: parsed arguments with source.
    """
    print(git_version(args.source))


def command_prepare(args: argparse.Namespace) -> None:
    """Turn the make install tree into the runtime layout.

    @param args: parsed arguments with stage.
    """
    copied = prepare(args.stage)
    print(f"runtime.py: left out what MinGit leaves out and copied {len(copied)} links: {', '.join(copied)}", file=sys.stderr)


def command_check_links(args: argparse.Namespace) -> None:
    """Require every Mach-O file of the runtime to load only macOS's own libraries.

    @param args: parsed arguments with stage.
    """
    binaries = macho_files(args.stage)
    if not binaries:
        raise RuntimeToolError(f"{args.stage} holds no Mach-O file")
    problems = [f"{os.path.relpath(binary, args.stage)} loads {name}" for binary in binaries for name in foreign_libraries(binary)]
    if problems:
        raise RuntimeToolError(f"{len(problems)} libraries are not part of macOS: {'; '.join(problems[:5])}")
    print(f"runtime.py: the {len(binaries)} Mach-O files load only macOS's own libraries", file=sys.stderr)


def command_unpack_mingit(args: argparse.Namespace) -> None:
    """Unpack a MinGit zip into a new folder.

    @param args: parsed arguments with zip and stage.
    """
    count = unpack_mingit(args.zip, args.stage)
    print(f"runtime.py: unpacked {count} files of {args.zip} into {args.stage}", file=sys.stderr)


def command_check_windows(args: argparse.Namespace) -> None:
    """Check an unpacked MinGit.

    @param args: parsed arguments with stage.
    """
    longest = check_windows(args.stage)
    print(f"runtime.py: {args.stage} holds MinGit; its longest path takes {longest} characters", file=sys.stderr)


def command_package(args: argparse.Namespace) -> None:
    """Write runtime.json into the stage, archive the stage, and record the archive in manifest.json.

    Prints the archive path on stdout and a summary on stderr. An existing
    manifest.json in the output directory keeps its other artifacts and must
    describe the same runtime and Git versions.

    @param args: parsed arguments with stage, out, version, git, platform, arch, executable, and repository.
    """
    check_version(args.version)
    if REPOSITORY_PATTERN.match(args.repository) is None:
        raise RuntimeToolError(f"invalid repository {args.repository!r}: use owner/name")
    files = stage_files(args.stage)
    if files.get(args.executable) != 0o755:
        raise RuntimeToolError(f"{os.path.join(args.stage, args.executable)} is not an executable file in the stage")
    record = parse_runtime({
        "format": FORMAT,
        "version": args.version,
        "git": args.git,
        "platform": args.platform,
        "arch": args.arch,
        "executable": args.executable,
        "sha256": {name: sha256_file(os.path.join(args.stage, *name.split("/"))) for name in sorted(files)},
    }, RUNTIME_FILE)
    write_text_atomic(os.path.join(args.stage, RUNTIME_FILE), json_text(record))

    key = f"{args.platform}-{args.arch}"
    name = archive_name(args.version, key)
    archive = os.path.join(args.out, name)
    write_archive(archive, args.stage, [(path, files[path]) for path in sorted(files)] + [(RUNTIME_FILE, 0o644)], archive_mtime())
    artifact = {"url": release_url(args.repository, args.version, name), "bytes": os.path.getsize(archive), "sha256": sha256_file(archive)}

    manifest_path = os.path.join(args.out, MANIFEST_FILE)
    manifest: Record = {"format": FORMAT, "version": args.version, "git": args.git, "artifacts": {}}
    if os.path.exists(manifest_path):
        existing = load_manifest(manifest_path)
        check_same_release(manifest, existing, manifest_path)
        manifest["artifacts"].update(existing["artifacts"])
    manifest["artifacts"][key] = artifact
    write_text_atomic(manifest_path, manifest_text(parse_manifest(manifest, manifest_path)))
    print(f"runtime.py: {archive}: {len(files)} files, {artifact['bytes']} bytes, sha256 {artifact['sha256']}", file=sys.stderr)
    print(f"runtime.py: {manifest_path}: {key} -> {artifact['url']}", file=sys.stderr)
    print(archive)


def build_parser() -> argparse.ArgumentParser:
    """Build the command-line parser.

    @returns: a parser whose subcommands store their handler as run.
    """
    parser = argparse.ArgumentParser(prog="runtime.py", description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)

    version_command = commands.add_parser("git-version", help="print the Git release of a source tree")
    version_command.add_argument("--source", required=True, help="extracted Git release source")
    version_command.set_defaults(run=command_git_version)

    prepare_command = commands.add_parser("prepare", help="turn the make install tree into the runtime layout")
    prepare_command.add_argument("--stage", required=True, help="DESTDIR of make install with prefix /")
    prepare_command.set_defaults(run=command_prepare)

    macho = commands.add_parser("macho-files", help="print the Mach-O files of the runtime, NUL-separated")
    macho.add_argument("--stage", required=True, help="runtime folder")
    macho.set_defaults(run=command_macho_files)

    links = commands.add_parser("check-links", help="check that every Mach-O file loads only macOS's own libraries")
    links.add_argument("--stage", required=True, help="runtime folder")
    links.set_defaults(run=command_check_links)

    unpack = commands.add_parser("unpack-mingit", help="unpack a MinGit zip into a new folder")
    unpack.add_argument("--zip", required=True, help="MinGit zip")
    unpack.add_argument("--stage", required=True, help="folder to create")
    unpack.set_defaults(run=command_unpack_mingit)

    windows = commands.add_parser("check-windows", help="check that an unpacked MinGit holds Git and no overlong path")
    windows.add_argument("--stage", required=True, help="unpacked MinGit")
    windows.set_defaults(run=command_check_windows)

    package = commands.add_parser("package", help="write runtime.json, the archive, and manifest.json")
    package.add_argument("--stage", required=True, help="directory holding the runtime tree")
    package.add_argument("--out", required=True, help="directory for the archive and manifest.json")
    package.add_argument("--version", required=True, help="runtime version")
    package.add_argument("--git", required=True, help="Git release of the programs")
    package.add_argument("--platform", required=True, choices=PLATFORMS, help="Node.js platform name")
    package.add_argument("--arch", required=True, choices=ARCHES, help="Node.js architecture name")
    package.add_argument("--executable", required=True, help="Git program relative to the stage, such as bin/git")
    package.add_argument("--repository", required=True, help="GitHub repository owner/name that hosts the release")
    package.set_defaults(run=command_package)

    install = commands.add_parser("install", help="install an archive into <root>/<platform>-<arch>/")
    install.add_argument("--archive", required=True, help="runtime archive")
    install.add_argument("--root", required=True, help="absolute folder of runtimes, such as the git-runtime package's runtime folder")
    install.add_argument("--version", required=True, help="runtime version the archive must hold")
    install.set_defaults(run=command_install)

    merge = commands.add_parser("merge", help="merge manifests of one runtime version")
    merge.add_argument("--output", required=True, help="merged manifest path")
    merge.add_argument("manifests", nargs="+", help="manifest files")
    merge.set_defaults(run=command_merge)

    verify = commands.add_parser("verify", help="check release archives against a manifest")
    verify.add_argument("--manifest", required=True, help="manifest path")
    verify.add_argument("--dir", required=True, help="directory holding the archives")
    verify.add_argument("--version", required=True, help="runtime version the manifest must list")
    verify.add_argument("--base-url", required=True, help="URL prefix of every archive URL")
    verify.set_defaults(run=command_verify)
    return parser


TOOL = shared.Tool(
    name="git",
    upstream="git",
    label="Git",
    upstream_pattern=GIT_PATTERN,
    runtime_file_max_bytes=RUNTIME_FILE_MAX_BYTES,
    parse_runtime=parse_runtime,
    is_runtime_path=is_runtime_path,
    gnu_format=False,
    windows_busy_hint="; stop every program that runs Git from it, such as WASD Engine, then retry",
)
archive_name = functools.partial(shared.archive_name, TOOL)
release_url = functools.partial(shared.release_url, TOOL)
parse_manifest = functools.partial(shared.parse_manifest, TOOL)
load_manifest = functools.partial(shared.load_manifest, TOOL)
manifest_text = functools.partial(shared.manifest_text, TOOL)
check_same_release = functools.partial(shared.check_same_release, TOOL)
stage_files = functools.partial(shared.stage_files, TOOL)
write_archive = functools.partial(shared.write_archive, TOOL)
read_archive = functools.partial(shared.read_archive, TOOL)
check_archive = functools.partial(shared.check_archive, TOOL)
replace_directory = functools.partial(shared.replace_directory, TOOL)
command_install = functools.partial(shared.command_install, TOOL)
command_merge = functools.partial(shared.command_merge, TOOL)
command_verify = functools.partial(shared.command_verify, TOOL)


def main(argv: Optional[List[str]] = None) -> int:
    """Run one command.

    @param argv: arguments without the program name; None reads sys.argv.
    @returns: process exit status.
    """
    return shared.run(build_parser(), argv)


if __name__ == "__main__":
    # build.sh reads printed paths through $(...), which keeps the carriage returns of
    # Windows text mode, and Windows encodes piped output in the ANSI code page.
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    if isinstance(sys.stderr, io.TextIOWrapper):
        sys.stderr.reconfigure(encoding="utf-8", errors="backslashreplace", newline="\n")
    sys.exit(main())
