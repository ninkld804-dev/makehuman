#!/usr/bin/env python3
"""Smoke-test a WASD Engine Git runtime: run its Git the way WASD Engine's project history does.

build.sh runs it on the staged runtime before packaging, and the release workflow
(.github/workflows/wasd-git.yml) on the installed archive. Without --executable and --git it reads both from the
runtime's runtime.json. The test reads no Git configuration of the computer, uses no network, runs Git with a PATH
of the system's own folders, as a computer without developer tools has, and checks that Git:

- reports the runtime's Git release and an exec path inside the runtime, which shows that it finds its own programs;
- makes a repository and a commit in a folder whose name, like many user names, has characters outside ASCII, with a
  file and a commit message outside ASCII too;
- clones that repository through its transport programs (git clone --no-local runs git-upload-pack), and checks the
  clone with git fsck;
- has its HTTPS transport, git-remote-https.

Standard library only, Python 3.8 or newer. Every failure prints one "smoke.py: error:" line on stderr and exits with
status 1.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from typing import Dict, List, Optional

# A folder and a file name outside ASCII, which Git must keep byte for byte.
WORK_NAME = "仓库-ü"
FILE_NAME = "场景-ü.txt"
MESSAGE = "第一个版本"
COMMAND_TIMEOUT_SECONDS = 60


class SmokeError(Exception):
    """A failed check, reported as one error line and exit status 1."""


def system_path() -> str:
    """Return a PATH of the operating system's own folders, as on a computer without developer tools, so that Git
    finds its own programs, and on Windows its own shell, only where the runtime puts them.

    @returns: the PATH value.
    """
    if os.name == "nt":
        root = os.environ.get("SystemRoot", "C:\\Windows")
        return f"{root}\\System32;{root}"
    return "/usr/bin:/bin:/usr/sbin:/sbin"


def isolated_environment(home: str) -> Dict[str, str]:
    """Return an environment in which Git reads no configuration of the computer, never prompts, and finds no other
    Git's programs.

    @param home: folder that stands in for the user's home.
    @returns: this process's environment with PATH and Git's configuration, identity, and prompt variables replaced.
    """
    environment = {name: value for name, value in os.environ.items() if not name.startswith("GIT_") and name.upper() != "PATH"}
    environment.update({
        "PATH": system_path(),
        "HOME": home,
        "XDG_CONFIG_HOME": os.path.join(home, ".config"),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_AUTHOR_NAME": "WASD Engine",
        "GIT_AUTHOR_EMAIL": "smoke@wasdengine.invalid",
        "GIT_COMMITTER_NAME": "WASD Engine",
        "GIT_COMMITTER_EMAIL": "smoke@wasdengine.invalid",
    })
    return environment


def run_git(git: str, arguments: List[str], environment: Dict[str, str], expect_failure: bool = False) -> subprocess.CompletedProcess:
    """Run Git and return its result.

    @param git: Git program.
    @param arguments: arguments after the program.
    @param environment: the process environment.
    @param expect_failure: whether a nonzero exit status is the expected result.
    @returns: the completed process, with stdout and stderr as bytes.
    @raises SmokeError: when Git does not finish in time, or exits with a status other than the expected one.
    """
    try:
        result = subprocess.run([git, *arguments], env=environment, capture_output=True, timeout=COMMAND_TIMEOUT_SECONDS, check=False)
    except subprocess.TimeoutExpired as error:
        raise SmokeError(f"git {' '.join(arguments)} ran longer than {COMMAND_TIMEOUT_SECONDS} seconds") from error
    if (result.returncode != 0) != expect_failure:
        raise SmokeError(
            f"git {' '.join(arguments)} exited with status {result.returncode}: {result.stderr.decode('utf-8', 'replace').strip()}"
        )
    return result


def output(result: subprocess.CompletedProcess) -> str:
    """Decode a Git command's stdout as UTF-8 without its trailing line end.

    @param result: completed Git command.
    @returns: the text.
    """
    return result.stdout.decode("utf-8").rstrip("\r\n")


def reports_release(line: str, git: str) -> bool:
    """Tell whether git --version names a Git release: 2.56.1 prints "git version 2.56.1", and Git for Windows'
    build of it "git version 2.56.1.windows.1".

    @param line: the output line.
    @param git: the release.
    @returns: whether the line names the release.
    """
    prefix = f"git version {git}"
    rest = line[len(prefix):] if line.startswith(prefix) else None
    return rest == "" or (rest is not None and rest.startswith(".windows.") and rest[len(".windows."):].isdigit())


def is_inside(path: str, folder: str) -> bool:
    """Tell whether a path lies inside a folder, after resolving links.

    @param path: candidate path.
    @param folder: folder.
    @returns: whether the path is the folder or below it.
    """
    root = os.path.normcase(os.path.realpath(folder))
    try:
        return os.path.commonpath([root, os.path.normcase(os.path.realpath(path))]) == root
    except ValueError:
        # Paths on two Windows drives share no folder.
        return False


def smoke(runtime: str, work: str, executable: str, git: str) -> None:
    """Run the checks of the module docstring.

    @param runtime: runtime folder.
    @param work: folder for the test's files, which the test empties first.
    @param executable: Git program relative to the runtime.
    @param git: the Git release the runtime holds.
    @raises SmokeError: when a check fails.
    """
    program = os.path.join(runtime, *executable.split("/"))
    if not os.path.isfile(program):
        raise SmokeError(f"{program} is not a file")
    shutil.rmtree(work, ignore_errors=True)
    folder = os.path.join(work, WORK_NAME)
    os.makedirs(os.path.join(work, "home"))
    os.makedirs(folder)
    environment = isolated_environment(os.path.join(work, "home"))

    version = output(run_git(program, ["--version"], environment))
    if not reports_release(version, git):
        raise SmokeError(f"git --version printed {version!r}, not Git {git}")
    exec_path = output(run_git(program, ["--exec-path"], environment))
    if not is_inside(exec_path, runtime):
        raise SmokeError(f"git --exec-path printed {exec_path}, which is outside the runtime {runtime}")

    repository = os.path.join(folder, "game")
    run_git(program, ["init", "--quiet", "--initial-branch=main", repository], environment)
    with open(os.path.join(repository, FILE_NAME), "w", encoding="utf-8", newline="\n") as stream:
        stream.write("extends Node\n")
    run_git(program, ["-C", repository, "add", "--all"], environment)
    run_git(program, ["-C", repository, "commit", "--quiet", "--message", MESSAGE], environment)
    names = run_git(program, ["-C", repository, "ls-tree", "-z", "--name-only", "HEAD"], environment).stdout.split(b"\0")
    if FILE_NAME.encode("utf-8") not in names:
        raise SmokeError(f"the commit holds {names!r}, not {FILE_NAME!r}")
    subject = output(run_git(program, ["-C", repository, "log", "-1", "--format=%s"], environment))
    if subject != MESSAGE:
        raise SmokeError(f"the commit message reads {subject!r}, not {MESSAGE!r}")

    clone = os.path.join(folder, "clone.git")
    run_git(program, ["clone", "--quiet", "--bare", "--no-local", repository, clone], environment)
    head = output(run_git(program, ["-C", repository, "rev-parse", "HEAD"], environment))
    cloned = output(run_git(program, ["-C", clone, "rev-parse", "HEAD"], environment))
    if cloned != head:
        raise SmokeError(f"the clone's HEAD is {cloned}, not {head}")
    run_git(program, ["-C", clone, "fsck", "--strict", "--no-progress"], environment)

    # Without arguments the HTTPS transport prints its usage; Git without it says that remote-https is no Git command.
    usage = run_git(program, ["remote-https"], environment, expect_failure=True).stderr.decode("utf-8", "replace")
    if "remote-curl" not in usage:
        raise SmokeError(f"git remote-https did not start the HTTPS transport: {usage.strip()}")
    print(f"smoke.py: {program} passed: {version}", file=sys.stderr)


def read_runtime(runtime: str) -> Dict[str, str]:
    """Read the executable and the Git release from an installed runtime's runtime.json.

    @param runtime: installed runtime folder.
    @returns: the executable and git fields.
    @raises SmokeError: when the file is unreadable or lacks either field.
    """
    path = os.path.join(runtime, "runtime.json")
    try:
        with open(path, encoding="utf-8") as stream:
            record = json.load(stream)
    except (OSError, ValueError) as error:
        raise SmokeError(f"cannot read {path}: {error}") from error
    if not isinstance(record, dict) or not isinstance(record.get("executable"), str) or not isinstance(record.get("git"), str):
        raise SmokeError(f"{path} names no executable and git")
    return {"executable": record["executable"], "git": record["git"]}


def main(argv: Optional[List[str]] = None) -> int:
    """Run the smoke test.

    @param argv: arguments without the program name; None reads sys.argv.
    @returns: process exit status.
    """
    parser = argparse.ArgumentParser(prog="smoke.py", description=__doc__.splitlines()[0])
    parser.add_argument("--runtime", required=True, help="runtime folder")
    parser.add_argument("--work", required=True, help="folder for the test's files; its contents are replaced")
    parser.add_argument("--executable", help="Git program relative to the runtime; default: runtime.json's")
    parser.add_argument("--git", help="Git release the runtime holds; default: runtime.json's")
    args = parser.parse_args(argv)
    try:
        if args.executable is None or args.git is None:
            record = read_runtime(args.runtime)
            args.executable = args.executable or record["executable"]
            args.git = args.git or record["git"]
        smoke(os.path.abspath(args.runtime), os.path.abspath(args.work), args.executable, args.git)
    except (SmokeError, OSError) as error:
        print(f"smoke.py: error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
