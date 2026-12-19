#!/usr/bin/env python3
"""Stage, package, install, and verify WASD Engine's Unreal runtime.

build.sh runs these commands; BUILD.md describes the runtime's layout, runtime.json, and its manifests, and
selection.py which files of Unreal Engine the runtime takes. The script needs only the standard library of Python 3.8
or newer; stage also runs install_name_tool, strip, and codesign. Every failure prints one "runtime.py: error:" line on
stderr and exits with status 1. What it shares with the other tools' runtime scripts is in ../runtime_archive.py.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import functools
import hashlib
import json
import os
import plistlib
import re
import shutil
import stat
import struct
import subprocess
import sys
import tarfile
import tempfile
import time
from typing import Any, Dict, List, Optional, Tuple

# The functions every tool's runtime script shares (../runtime_archive.py) and the runtime's contents (selection.py);
# python -I leaves this script's folder off sys.path.
sys.path[:0] = [os.path.dirname(os.path.dirname(os.path.abspath(__file__))), os.path.dirname(os.path.abspath(__file__))]

import selection  # noqa: E402
from runtime_archive import (  # noqa: E402
    ARCHES,
    ARTIFACT_FIELDS,
    ARTIFACT_KEY_PATTERN,
    COPY_CHUNK_BYTES,
    FORMAT,
    PLATFORMS,
    REPOSITORY_PATTERN,
    RUNTIME_FILE,
    SHA256_PATTERN,
    archive_mtime,
    check_format,
    check_version,
    json_text,
    read_json,
    Record,
    require_fields,
    require_string,
    run,
    RuntimeToolError,
    sha256_file,
    write_text_atomic,
)

RUNTIME_FIELDS = ("format", "version", "unreal", "build", "platform", "arch", "plugins", "runtimePlugins", "gamePlugins", "shaderPlugins")
PLUGIN_LISTS = ("plugins", "runtimePlugins", "gamePlugins", "shaderPlugins")
MANIFEST_FIELDS = ("format", "version", "unreal", "artifacts")
KEY_FIELDS = ("build", "files", "bytes", "parts", "plugin")
PLUGIN_FIELDS = ("source", *ARTIFACT_FIELDS)
UNREAL_PATTERN = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+\Z")
BUILD_PATTERN = re.compile(r"^[0-9]+\Z")
# The first 16 hexadecimal digits of the SHA-256 of the plugin's source, as packages/gamedev/unreal computes it.
SOURCE_PATTERN = re.compile(r"^[0-9a-f]{16}\Z")
# The game program's own name, and the name that Unreal's packaging looks for.
GAME = "WasdGame"
EPIC_GAME = "UnrealGame"
SUFFIXES = {"Development": "", "Shipping": "-Mac-Shipping"}
# The files of a packaged game's app beside its program, taken from the app that Xcode makes around the game program.
GAME_APP = "GameApp"
# What WASD Engine writes into Info.plist of each game's app: the game's name and the identifier of its app.
APP_NAMES = {"CFBundleExecutable": "@NAME@", "CFBundleName": "@NAME@", "CFBundleIdentifier": "@IDENTIFIER@"}
# The folder of WASD Engine's compiled plugin inside an installed runtime, followed by the 16 digits of its source.
PLUGIN_FOLDER = "WasdEngine-"
# Epic's agreement, which release notes and download pages link to.
EPIC_LICENSE_URL = "https://www.unrealengine.com/en-US/eula/unreal"
# What answers Unreal's questions about Xcode (xcode-stand-in/), once for each version that it may report: Unreal turns
# shaders into Metal libraries for an Xcode from 16.0 on, and leaves them as Metal source code below 9.4, which is how
# it runs on a Mac with an M1 or with macOS 14.
STAND_IN = "XcodeStandIn"
STAND_INS = {"Libraries": "16.0", "Source": "9.0"}
# Epic's agreement and the notice that the files in source form must come with, by their names in the runtime.
NOTICES = {"LICENSE.md": "LICENSE-UNREAL.md", "NOTICE.txt": "NOTICE.txt"}
# Where the packaged game's program looks for its libraries.
GAME_LIBRARIES = "@executable_path/../UE/Engine/Binaries/Mac"
FAT_MAGIC = 0xCAFEBABE
MACH_O_64 = b"\xcf\xfa\xed\xfe"
CPU_ARM64 = 0x0100000C
# A file that starts like a universal Mach-O file but lists more programs than this is a Java class.
MAX_SLICES = 16
# The macros that register a shader of the engine itself, which every game must bring cooked.
SHADER_MACRO = re.compile(r"\bIMPLEMENT_[A-Z_]*(?:SHADER|VERTEX_FACTORY)[A-Z_]*[0-9]?\s*\(")
# The module types that a game loads.
GAME_MODULES = ("Runtime", "RuntimeAndProgram", "RuntimeNoCommandlet", "CookedOnly", "ClientOnly", "ClientOnlyNoCommandlet", "ServerOnly")
SOURCE_SUFFIXES = (".cpp", ".h", ".inl")


def log(message: str) -> None:
    """Print one line for the person who builds.

    @param message: the line.
    """
    print(f"runtime.py: {message}", file=sys.stderr)


def run_tool(*argv: str) -> None:
    """Run one of Xcode's command line tools.

    @param argv: the program and its arguments.
    @raises RuntimeToolError: when it fails.
    """
    result = subprocess.run(argv, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, check=False)
    if result.returncode != 0:
        raise RuntimeToolError(f"{argv[0]} failed with status {result.returncode}: {result.stdout.strip()[-2000:]}")


def arm64_slice(path: str) -> Optional[Tuple[int, int]]:
    """Find the Apple silicon program inside a universal Mach-O file.

    Each program of a universal file carries its own signature, so the bytes of one are a complete, signed file.

    @param path: file path.
    @returns: where the program starts and its length, or None when the file is not universal.
    @raises RuntimeToolError: when a universal file has no program for Apple silicon.
    """
    with open(path, "rb") as stream:
        header = stream.read(8)
        if len(header) < 8:
            return None
        magic, count = struct.unpack(">II", header)
        if magic != FAT_MAGIC or count > MAX_SLICES:
            return None
        for _ in range(count):
            cpu, _, offset, size, _ = struct.unpack(">IIIII", stream.read(20))
            if cpu == CPU_ARM64:
                return offset, size
    raise RuntimeToolError(f"{path} has no program for Apple silicon")


def is_foreign_program(path: str) -> bool:
    """Tell whether a file is a Mach-O program or library for Intel processors alone.

    @param path: file path.
    @returns: whether it is.
    """
    with open(path, "rb") as stream:
        header = stream.read(8)
    return header[:4] == MACH_O_64 and len(header) == 8 and struct.unpack("<I", header[4:])[0] != CPU_ARM64


def copy_file(source: str, target: str) -> None:
    """Copy one file of the engine, keeping of a universal program or library only the part for Apple silicon.

    @param source: file of the installed engine.
    @param target: path in the stage; its folder is made.
    """
    os.makedirs(os.path.dirname(target), exist_ok=True)
    part = arm64_slice(source)
    if part is None:
        shutil.copyfile(source, target)
    else:
        with open(source, "rb") as read, open(target, "wb") as write:
            read.seek(part[0])
            left = part[1]
            while left > 0:
                chunk = read.read(min(left, COPY_CHUNK_BYTES))
                if not chunk:
                    raise RuntimeToolError(f"{source} ends inside its program for Apple silicon")
                write.write(chunk)
                left -= len(chunk)
    os.chmod(target, 0o755 if os.stat(source).st_mode & stat.S_IXUSR else 0o644)


def trim_receipt(receipt: Dict[str, Any], stage: str) -> Dict[str, Any]:
    """Keep of a receipt the entries whose files the runtime holds; Unreal's packaging stops at a missing file.

    @param receipt: the parsed .target file.
    @param stage: the runtime's folder.
    @returns: the shorter receipt.
    """
    def held(entry: Dict[str, Any]) -> bool:
        path = selection.receipt_path(entry["Path"])
        return path is not None and os.path.isfile(os.path.join(stage, path))

    return {**receipt, **{field: [entry for entry in receipt[field] if held(entry)] for field in ("BuildProducts", "RuntimeDependencies")}}


def write_unreal_json(path: str, value: Any) -> None:
    """Write a JSON file as Unreal's tools do, with tabs.

    @param path: file path.
    @param value: JSON-compatible value.
    """
    write_text_atomic(path, json.dumps(value, indent="\t") + "\n")


def install_game_program(game: str, stage: str, configuration: str) -> None:
    """Install one build of the game program under the name that Unreal's packaging looks for.

    The program looks for its libraries only inside the packaged game's app, and carries no symbols. Its receipt
    becomes the one of Unreal's own game program, which has no project.

    @param game: the folder of the game program's compiled project.
    @param stage: the runtime's folder.
    @param configuration: Development or Shipping.
    """
    suffix = SUFFIXES[configuration]
    binaries = os.path.join(game, "Binaries", "Mac")
    program = os.path.join(stage, selection.BINARIES, EPIC_GAME + suffix)
    copy_file(os.path.join(binaries, GAME + suffix), program)
    listing = subprocess.run(["otool", "-l", program], stdout=subprocess.PIPE, text=True, check=True).stdout
    own = [path for path in re.findall(r"cmd LC_RPATH\n.*\n +path (.+) \(offset", listing) if not path.startswith("@") or GAME in path]
    changes = [argument for path in own for argument in ("-delete_rpath", path)]
    run_tool("install_name_tool", *changes, "-add_rpath", GAME_LIBRARIES, program)
    run_tool("strip", "-S", "-x", program)
    run_tool("codesign", "--force", "--sign", "-", program)

    receipt = selection.read_unreal_json(os.path.join(binaries, f"{GAME}{suffix}.target"))
    del receipt["Project"]
    text = json.dumps(receipt).replace(f"$(ProjectDir)/Binaries/Mac/{GAME}", f"$(EngineDir)/Binaries/Mac/{EPIC_GAME}").replace("$(ProjectDir)/", "$(EngineDir)/")
    receipt = json.loads(text)
    receipt["TargetName"] = EPIC_GAME
    receipt["Launch"] = f"$(EngineDir)/Binaries/Mac/{EPIC_GAME}{suffix}"
    receipt = trim_receipt(receipt, stage)
    for product in receipt["BuildProducts"]:
        if product["Path"] == receipt["Launch"]:
            product["Type"] = "Executable"
    write_unreal_json(program + ".target", receipt)


def install_game_app(game: str, stage: str) -> None:
    """Keep the files that Xcode put around the game program, from which packaging makes a game's app without Xcode.

    Info.plist becomes XML that names the game and its app's identifier by the placeholders of APP_NAMES, which WASD
    Engine fills in as text, with no tool of Xcode's.

    @param game: the folder of the game program's compiled project.
    @param stage: the runtime's folder.
    """
    contents = os.path.join(game, "Binaries", "Mac", f"{GAME}.app", "Contents")
    for path in selection.files_below(contents, "."):
        name = os.path.normpath(path)
        if name.split(os.sep)[0] not in ("MacOS", "_CodeSignature"):
            copy_file(os.path.join(contents, name), os.path.join(stage, GAME_APP, name))
    plist = os.path.join(stage, GAME_APP, "Info.plist")
    with open(plist, "rb") as stream:
        info = plistlib.load(stream)
    write_text_atomic(plist, plistlib.dumps({**info, **APP_NAMES}, fmt=plistlib.FMT_XML).decode("utf-8"))


def install_own_files(stage: str, unreal: str) -> None:
    """Add what this folder holds for the runtime: the answers about Xcode, and the license with its notice.

    @param stage: the runtime's folder.
    @param unreal: the version of Unreal Engine.
    """
    here = os.path.dirname(os.path.abspath(__file__))
    for name, version in STAND_INS.items():
        contents = os.path.join(stage, STAND_IN, f"{name}.app", "Contents")
        for program in ("xcrun", "xcodebuild"):
            copy_file(os.path.join(here, "xcode-stand-in", program), os.path.join(contents, "Developer", "usr", "bin", program))
        with open(os.path.join(here, "xcode-stand-in", "Info.plist"), encoding="utf-8") as stream:
            write_text_atomic(os.path.join(contents, "Info.plist"), stream.read().replace("@VERSION@", version))
    for name, source in NOTICES.items():
        with open(os.path.join(here, source), encoding="utf-8") as stream:
            text = stream.read()
        write_text_atomic(os.path.join(stage, name), text.replace("@UNREAL@", unreal).replace("@YEAR@", str(time.gmtime().tm_year)))


def shader_plugins(root: str, plugins: List[selection.Plugin]) -> List[str]:
    """Find the plugins whose game modules register shaders with the engine.

    A game stops at its start when such a shader is compiled into its program and missing from its files, also when the
    game does not use the plugin, so packaging turns these plugins on while it cooks.

    @param root: the installed engine.
    @param plugins: the plugins compiled into the game program.
    @returns: the names, sorted.
    """
    found = []
    for plugin in plugins:
        source = os.path.join(root, plugin.folder, "Source")
        modules = [module["Name"] for module in plugin.descriptor.get("Modules", []) if module["Type"] in GAME_MODULES]
        paths = (os.path.join(directory, name) for directory, _, names in os.walk(source)
                 if any(f"/{module}/" in directory + "/" for module in modules) for name in names if name.endswith(SOURCE_SUFFIXES))
        if any(SHADER_MACRO.search(open(path, encoding="utf-8", errors="replace").read()) for path in paths):
            found.append(plugin.name)
    return sorted(found)


def engine_version(root: str) -> Tuple[str, str]:
    """Read which Unreal Engine a folder holds.

    @param root: the folder that holds Engine.
    @returns: its version, such as 5.9.0, and its build number.
    @raises RuntimeToolError: when it is not an engine that Epic's launcher installed, whose programs are compiled.
    """
    if not os.path.isfile(os.path.join(root, "Engine", "Build", "InstalledBuild.txt")):
        raise RuntimeToolError(f"{root} is not an Unreal Engine that Epic's launcher installed")
    version = selection.read_unreal_json(os.path.join(root, "Engine", "Build", "Build.version"))
    return f"{version['MajorVersion']}.{version['MinorVersion']}.{version['PatchVersion']}", str(version["Changelist"])


def plugin_files(folder: str) -> List[str]:
    """List the files of WASD Engine's plugin that its package ships: the .uplugin file and Source, as package.json says.

    @param folder: the plugin's source, packages/gamedev/unreal/plugin.
    @returns: their paths relative to the folder, '/'-separated, in the order in which WASD Engine hashes them.
    """
    found: List[str] = []

    def walk(inner: str) -> None:
        for name in sorted(os.listdir(os.path.join(folder, *inner.split("/")))):
            path = f"{inner}/{name}" if inner != "." else name
            if os.path.isdir(os.path.join(folder, *path.split("/"))):
                walk(path)
            else:
                found.append(path)

    walk(".")
    return [path for path in found if path.startswith("Source/") or ("/" not in path and path.endswith(".uplugin"))]


def plugin_source(folder: str) -> str:
    """Compute the 16 digits that name the plugin's source, as WASD Engine does when it copies the plugin out of its app.

    @param folder: the plugin's source.
    @returns: the first 16 hexadecimal digits of the SHA-256 over each file's path, size, and bytes.
    """
    digest = hashlib.sha256()
    for path in plugin_files(folder):
        with open(os.path.join(folder, *path.split("/")), "rb") as stream:
            data = stream.read()
        digest.update(f"{path}\0{len(data)}\0".encode("utf-8"))
        digest.update(data)
    return digest.hexdigest()[:16]


def command_source(args: argparse.Namespace) -> None:
    """Copy the files of WASD Engine's plugin that its package ships, for Unreal's tools to compile, and print the digits
    that name their source on stdout.

    @param args: parsed arguments with plugin and copy.
    """
    if os.path.exists(args.copy):
        raise RuntimeToolError(f"{args.copy} exists; source makes the folder")
    for path in plugin_files(args.plugin):
        target = os.path.join(args.copy, *path.split("/"))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        shutil.copyfile(os.path.join(args.plugin, *path.split("/")), target)
    print(plugin_source(args.plugin))


def command_stage(args: argparse.Namespace) -> None:
    """Copy the runtime's files out of an installed Unreal Engine and add the game program.

    @param args: parsed arguments with engine, game, plugin, stage, and version.
    """
    check_version(args.version)
    root, stage = args.engine, args.stage
    unreal, build = engine_version(root)
    if os.path.exists(stage):
        raise RuntimeToolError(f"{stage} exists; stage makes the folder")
    plugins = selection.find_plugins(root)
    game = selection.read_unreal_json(os.path.join(args.game, f"{GAME}.uproject"))
    users = [selection.read_unreal_json(args.plugin), *selection.template_projects(root)]
    needed = {name for user in users for name, on, optional in selection.references(user) if on and not optional}
    chosen = selection.choose_plugins(plugins, game, needed)
    names = {plugin.name for plugin in chosen}
    missing = sorted(needed - names)
    if missing:
        raise RuntimeToolError(f"the engine has no plugin {', '.join(missing)}, which WASD Engine's plugin or a template needs")
    compiled = selection.read_unreal_json(os.path.join(args.game, "Binaries", "Mac", f"{GAME}.target"))["BuildPlugins"]
    left_out = sorted(set(compiled) - names)
    if left_out:
        raise RuntimeToolError(f"the game program holds {', '.join(left_out)}, which the runtime leaves out; turn them off in {GAME}.uproject")

    files = [path for path in selection.select_files(root, plugins, chosen) if not is_foreign_program(os.path.join(root, path))]
    log(f"copying {len(files)} files with {len(chosen)} plugins of Unreal Engine {unreal}")
    with concurrent.futures.ThreadPoolExecutor() as pool:
        list(pool.map(lambda path: copy_file(os.path.join(root, path), os.path.join(stage, path)), files))
    for program in selection.PROGRAMS:
        receipt = os.path.join(stage, selection.BINARIES, f"{program}.target")
        write_unreal_json(receipt, trim_receipt(selection.read_unreal_json(receipt), stage))
    for configuration in SUFFIXES:
        install_game_program(args.game, stage, configuration)
    install_game_app(args.game, stage)
    install_own_files(stage, unreal)
    runtime_plugins = [plugin.name for plugin in chosen if any(module["Type"] in GAME_MODULES for module in plugin.descriptor.get("Modules", []))]
    write_text_atomic(os.path.join(stage, RUNTIME_FILE), json_text({
        "format": FORMAT, "version": args.version, "unreal": unreal, "build": build, "platform": "darwin", "arch": "arm64",
        "plugins": sorted(names), "runtimePlugins": sorted(runtime_plugins), "gamePlugins": sorted(compiled),
        "shaderPlugins": shader_plugins(root, [plugins[name] for name in compiled]),
    }))


def parse_runtime(value: Any, where: str) -> Record:
    """Validate the contents of runtime.json.

    plugins names the runtime's plugins, runtimePlugins those of them with code that games load, gamePlugins those that
    the game program holds, and shaderPlugins those of gamePlugins that packaging must turn on.

    @param value: parsed runtime.json.
    @param where: file description for error messages.
    @returns: the validated record.
    @raises RuntimeToolError: when a field is missing, unknown, or invalid.
    """
    record = require_fields(value, RUNTIME_FIELDS, where)
    check_format(record, where)
    check_version(require_string(record, "version", where))
    require_string(record, "unreal", where, UNREAL_PATTERN)
    require_string(record, "build", where, BUILD_PATTERN)
    if record["platform"] not in PLATFORMS or record["arch"] not in ARCHES:
        raise RuntimeToolError(f"{where}: platform {record['platform']!r} and arch {record['arch']!r} are not supported")
    for field in PLUGIN_LISTS:
        if not isinstance(record[field], list) or not all(isinstance(name, str) and name for name in record[field]):
            raise RuntimeToolError(f"{where}: {field} must be a list of names")
    outside = sorted(set().union(*(record[field] for field in PLUGIN_LISTS[1:])) - set(record["plugins"]))
    if outside:
        raise RuntimeToolError(f"{where}: {', '.join(outside)} must also be in plugins")
    return record


def parse_file(value: Any, where: str, fields: Tuple[str, ...] = ARTIFACT_FIELDS) -> Record:
    """Validate one downloadable file of a manifest.

    @param value: parsed object.
    @param where: description for error messages.
    @param fields: the object's fields, with url, bytes, and sha256.
    @returns: the object.
    @raises RuntimeToolError: when it is invalid.
    """
    record = require_fields(value, fields, where)
    if not require_string(record, "url", where).startswith("https://"):
        raise RuntimeToolError(f"{where}.url must be an https URL")
    require_count(record, "bytes", where)
    require_string(record, "sha256", where, SHA256_PATTERN)
    return record


def require_count(record: Record, field: str, where: str) -> int:
    """Require a positive integer field.

    @param record: JSON object.
    @param field: field name.
    @param where: description of the object for error messages.
    @returns: the number.
    @raises RuntimeToolError: when it is something else.
    """
    value = record[field]
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise RuntimeToolError(f"{where}.{field} must be a positive integer")
    return value


def parse_manifest(value: Any, where: str) -> Record:
    """Validate the contents of a manifest.

    @param value: parsed manifest.
    @param where: file description for error messages.
    @returns: the validated manifest.
    @raises RuntimeToolError: when a field is missing, unknown, or invalid.
    """
    manifest = require_fields(value, MANIFEST_FIELDS, where)
    check_format(manifest, where)
    check_version(require_string(manifest, "version", where))
    require_string(manifest, "unreal", where, UNREAL_PATTERN)
    if not isinstance(manifest["artifacts"], dict) or not manifest["artifacts"]:
        raise RuntimeToolError(f"{where}: artifacts must list a platform")
    for key, value_of_key in manifest["artifacts"].items():
        place = f"{where}: artifacts.{key}"
        if ARTIFACT_KEY_PATTERN.match(key) is None:
            raise RuntimeToolError(f"{where}: artifact key {key!r} is not <platform>-<arch>")
        artifact = require_fields(value_of_key, KEY_FIELDS, place)
        require_string(artifact, "build", place, BUILD_PATTERN)
        require_count(artifact, "files", place)
        require_count(artifact, "bytes", place)
        if not isinstance(artifact["parts"], list) or not artifact["parts"]:
            raise RuntimeToolError(f"{place}.parts must list an archive")
        for index, part in enumerate(artifact["parts"]):
            parse_file(part, f"{place}.parts[{index}]")
        require_string(parse_file(artifact["plugin"], f"{place}.plugin", PLUGIN_FIELDS), "source", f"{place}.plugin", SOURCE_PATTERN)
    return manifest


def is_runtime_path(path: str) -> bool:
    """Tell whether a path can name a file inside the runtime: relative, '/'-separated, without empty, '.', or '..' parts.

    @param path: candidate path.
    @returns: whether it can.
    """
    return "\\" not in path and "\0" not in path and all(part not in ("", ".", "..") for part in path.split("/"))


def stage_entries(stage: str) -> List[Tuple[str, int, int]]:
    """List the files of a staged runtime.

    @param stage: the runtime's folder.
    @returns: each file's path, mode in archives, and size, sorted by path.
    @raises RuntimeToolError: when the stage holds a link or another entry that is neither a file nor a folder.
    """
    entries = []
    for directory, folders, names in os.walk(stage):
        for name in folders + names:
            full = os.path.join(directory, name)
            info = os.lstat(full)
            if stat.S_ISREG(info.st_mode):
                entries.append((os.path.relpath(full, stage).replace(os.sep, "/"), 0o755 if info.st_mode & 0o111 else 0o644, info.st_size))
            elif not stat.S_ISDIR(info.st_mode):
                raise RuntimeToolError(f"{full} is not a plain file or folder; a runtime holds no links")
    return sorted(entries)


def split_parts(entries: List[Tuple[str, int, int]], part_bytes: int) -> List[List[Tuple[str, int, int]]]:
    """Divide the runtime's files among archives, so that an interrupted download continues at the next one.

    @param entries: the files in the order of the archives.
    @param part_bytes: how many unpacked bytes one archive holds; a larger file gets one of its own.
    @returns: the files of each archive.
    """
    parts: List[List[Tuple[str, int, int]]] = [[]]
    held = 0
    for entry in entries:
        if parts[-1] and held + entry[2] > part_bytes:
            parts.append([])
            held = 0
        parts[-1].append(entry)
        held += entry[2]
    return parts


def write_part(path: str, directory: str, mtime: int, entries: List[Tuple[str, int, int]]) -> Record:
    """Write one xz-compressed archive of files at their relative paths.

    @param path: archive path.
    @param directory: the folder that holds the files.
    @param mtime: modification time of every entry.
    @param entries: the files.
    @returns: the archive's size and SHA-256.
    """
    with tarfile.open(path, mode="w:xz", format=tarfile.GNU_FORMAT, preset=6) as archive:
        for name, mode, size in entries:
            entry = tarfile.TarInfo(name)
            entry.size, entry.mode, entry.mtime = size, mode, mtime
            with open(os.path.join(directory, *name.split("/")), "rb") as stream:
                archive.addfile(entry, stream)
    return {"bytes": os.path.getsize(path), "sha256": sha256_file(path)}


def write_parts(jobs: List[Tuple[str, str, int, List[Tuple[str, int, int]]]]) -> List[Record]:
    """Write several archives at once, each in a process of its own.

    @param jobs: the arguments of write_part for each archive.
    @returns: what write_part returns, in the same order.
    """
    with concurrent.futures.ProcessPoolExecutor() as pool:
        return list(pool.map(write_part, *zip(*jobs)))


def manifest_name(source: str) -> str:
    """Name the manifest of the runtime with the plugin compiled from one source.

    Each version of WASD Engine pins the manifest with the plugin of its own source, so a release of the runtime holds
    one manifest per source, which all list the same archives of the runtime.

    @param source: the 16 digits that name the plugin's source.
    @returns: the file name.
    """
    return f"manifest-{source}.json"


def release_notes(record: Record) -> str:
    """Write the notes of the runtime's release, with the disclosure that Epic's agreement asks of a fork's release notes.

    @param record: validated runtime.json.
    @returns: Markdown text.
    """
    unreal, version = record["unreal"], record["version"]
    return (
        f"# Unreal Engine {unreal} for WASD Engine ({version})\n\n"
        f"WASD Engine's own build of Unreal Engine {unreal} is a fork of Unreal Engine that WASD Engine maintains independently of Epic "
        f"Games. It holds the parts of Epic's Unreal Engine {unreal} (build {record['build']}) that WASD Engine uses to make, run, and "
        "package games made with Blueprints, a game program compiled from Epic's source, and WASD Engine's plugin compiled for it. "
        "WASD Engine downloads these files itself once the user picked Unreal Engine and accepted Epic's license.\n\n"
        f"Unreal Engine is licensed under the Unreal Engine End User License Agreement, {EPIC_LICENSE_URL}, of which LICENSE.md in the "
        "archives is a copy. Downloading or using these files means agreeing to it. Games packaged with this build contain Unreal "
        "Engine, and Epic's agreement, including its royalties, applies to them.\n\n"
        "Unreal® is a trademark or registered trademark of Epic Games, Inc. in the United States of America and elsewhere. "
        f"Unreal® Engine, Copyright 1998 - {time.gmtime().tm_year}, Epic Games, Inc. All rights reserved.\n"
    )


def command_package(args: argparse.Namespace) -> None:
    """Pack a staged runtime and WASD Engine's compiled plugin, and list both in manifest-<source>.json.

    With parts_from, the runtime's archives are those that an earlier manifest of the same runtime lists, in the same
    folder, and only the plugin is packed. The folder also receives RELEASE-NOTES.md for the release's description.

    @param args: parsed arguments with stage, plugin, source, out, repository, part_bytes, and parts_from.
    """
    if REPOSITORY_PATTERN.match(args.repository) is None:
        raise RuntimeToolError(f"invalid --repository {args.repository!r}: use owner/name")
    if SOURCE_PATTERN.match(args.source) is None:
        raise RuntimeToolError(f"invalid --source {args.source!r}: pass the 16 digits that name the plugin's source")
    record = parse_runtime(read_json(os.path.join(args.stage, RUNTIME_FILE)), RUNTIME_FILE)
    key = f"{record['platform']}-{record['arch']}"
    base = f"https://github.com/{args.repository}/releases/download/unreal-{record['version']}/"
    mtime = archive_mtime()
    plugin_name = f"unreal-{record['version']}-{key}-plugin-{args.source}.tar.xz"
    plugin_job = (os.path.join(args.out, plugin_name), args.plugin, mtime, stage_entries(args.plugin))
    os.makedirs(args.out, exist_ok=True)
    if args.parts_from is None:
        entries = stage_entries(args.stage)
        parts = split_parts(entries, args.part_bytes)
        names = [f"unreal-{record['version']}-{key}.{index + 1}.tar.xz" for index in range(len(parts))]
        log(f"packing {len(entries)} files into {len(parts)} archives")
        *written, plugin = write_parts([*((os.path.join(args.out, name), args.stage, mtime, part) for name, part in zip(names, parts)), plugin_job])
        runtime = {
            "build": record["build"], "files": len(entries), "bytes": sum(size for _, _, size in entries),
            "parts": [{"url": base + name, **part} for name, part in zip(names, written)],
        }
    else:
        earlier = parse_manifest(read_json(args.parts_from), args.parts_from)
        artifact = earlier["artifacts"].get(key)
        if (earlier["version"], earlier["unreal"]) != (record["version"], record["unreal"]) or artifact is None or artifact["build"] != record["build"]:
            raise RuntimeToolError(f"{args.parts_from} lists no archives of runtime {record['version']} for {key}")
        check_files(earlier, key, args.out)
        plugin, = write_parts([plugin_job])
        runtime = {field: artifact[field] for field in KEY_FIELDS if field != "plugin"}
    manifest = {
        "format": FORMAT, "version": record["version"], "unreal": record["unreal"],
        "artifacts": {key: {**runtime, "plugin": {"source": args.source, "url": base + plugin_name, **plugin}}},
    }
    path = os.path.join(args.out, manifest_name(args.source))
    if os.path.exists(path):
        other = parse_manifest(read_json(path), path)
        if (other["version"], other["unreal"]) == (manifest["version"], manifest["unreal"]):
            manifest["artifacts"] = {**other["artifacts"], **manifest["artifacts"]}
    write_text_atomic(path, json_text(parse_manifest(manifest, path)))
    write_text_atomic(os.path.join(args.out, "RELEASE-NOTES.md"), release_notes(record))
    total = sum(part["bytes"] for part in runtime["parts"]) + plugin["bytes"]
    log(f"{path}: {total / 1e9:.2f} GB to download, {runtime['bytes'] / 1e9:.2f} GB unpacked; its SHA-256 is {sha256_file(path)}")


def unpack_part(path: str, directory: str) -> int:
    """Unpack one archive, refusing anything but plain files inside the runtime that no other archive brought.

    @param path: archive path.
    @param directory: the folder that receives the files.
    @returns: the number of files.
    @raises RuntimeToolError: on another kind of entry, a path outside the runtime, or a repeated one.
    """
    count = 0
    with tarfile.open(path, mode="r:xz") as archive:
        for entry in archive:
            target = os.path.join(directory, *entry.name.split("/"))
            if not entry.isfile() or not is_runtime_path(entry.name) or os.path.lexists(target):
                raise RuntimeToolError(f"{path}: entry {entry.name!r} is not a uniquely named plain file inside the runtime")
            os.makedirs(os.path.dirname(target), exist_ok=True)
            source = archive.extractfile(entry)
            assert source is not None
            with source, open(target, "xb") as sink:
                shutil.copyfileobj(source, sink, COPY_CHUNK_BYTES)
            os.chmod(target, 0o755 if entry.mode & 0o111 else 0o644)
            count += 1
    return count


def check_files(manifest: Record, key: str, folder: str) -> List[str]:
    """Require a folder to hold the archives that a manifest lists for one platform.

    @param manifest: validated manifest.
    @param key: the platform, such as darwin-arm64.
    @param folder: the folder of the archives.
    @returns: the paths of the runtime's archives, then of the plugin's.
    @raises RuntimeToolError: when one is missing or differs.
    """
    if key not in manifest["artifacts"]:
        raise RuntimeToolError(f"the manifest lists no runtime for {key}")
    artifact = manifest["artifacts"][key]
    paths = []
    for entry in [*artifact["parts"], artifact["plugin"]]:
        path = os.path.join(folder, entry["url"].rsplit("/", 1)[1])
        if not os.path.isfile(path) or os.path.getsize(path) != entry["bytes"] or sha256_file(path) != entry["sha256"]:
            raise RuntimeToolError(f"{path} is missing or does not match the size and SHA-256 that the manifest lists")
        paths.append(path)
    return paths


def command_install(args: argparse.Namespace) -> None:
    """Install the archives that a manifest lists as <root>/<platform>-<arch>/, checked, through one rename.

    The compiled plugin goes to WasdEngine-<source>/ inside it, beside Engine/, where WASD Engine looks for the plugin
    of its own source. Prints the installed folder on stdout.

    @param args: parsed arguments with manifest, target, and root.
    """
    manifest = parse_manifest(read_json(args.manifest), args.manifest)
    *parts, plugin = check_files(manifest, args.target, os.path.dirname(os.path.abspath(args.manifest)))
    os.makedirs(args.root, exist_ok=True)
    staging = tempfile.mkdtemp(prefix=f".{args.target}.install-", dir=args.root)
    try:
        count = sum(unpack_part(path, staging) for path in parts)
        if count != manifest["artifacts"][args.target]["files"]:
            raise RuntimeToolError(f"the archives hold {count} files, not the {manifest['artifacts'][args.target]['files']} that the manifest lists")
        record = parse_runtime(read_json(os.path.join(staging, RUNTIME_FILE)), RUNTIME_FILE)
        if record["version"] != manifest["version"]:
            raise RuntimeToolError(f"the archives hold runtime {record['version']}, not {manifest['version']}")
        unpack_part(plugin, os.path.join(staging, PLUGIN_FOLDER + manifest["artifacts"][args.target]["plugin"]["source"]))
        os.chmod(staging, 0o755)
        target = os.path.join(args.root, args.target)
        if os.path.lexists(target):
            shutil.rmtree(target)
        os.rename(staging, target)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    print(target)


def command_verify(args: argparse.Namespace) -> None:
    """Check that a folder holds exactly the archives that a manifest lists.

    @param args: parsed arguments with manifest.
    """
    manifest = parse_manifest(read_json(args.manifest), args.manifest)
    folder = os.path.dirname(os.path.abspath(args.manifest))
    listed = {os.path.basename(path) for key in manifest["artifacts"] for path in check_files(manifest, key, folder)}
    # The plugins of other sources, which their own manifests list, may lie beside the archives.
    unlisted = sorted(name for name in os.listdir(folder) if name.startswith("unreal-") and name.endswith(".tar.xz") and "-plugin-" not in name and name not in listed)
    if unlisted:
        raise RuntimeToolError(f"{folder} holds archives that the manifest does not list: {', '.join(unlisted)}")
    log(f"{args.manifest}: {len(listed)} archives match")


def build_parser() -> argparse.ArgumentParser:
    """Describe the command line.

    @returns: the parser, whose commands set ``run``.
    """
    parser = argparse.ArgumentParser(prog="runtime.py", description="WASD Engine's Unreal runtime")
    commands = parser.add_subparsers(dest="command", required=True)

    source = commands.add_parser("source", help="copy WASD Engine's plugin as its package ships it and print the digits of its source")
    source.add_argument("--plugin", required=True, help="packages/gamedev/unreal/plugin")
    source.add_argument("--copy", required=True, help="the folder to make")
    source.set_defaults(run=command_source)

    stage = commands.add_parser("stage", help="copy the runtime's files out of an installed Unreal Engine")
    stage.add_argument("--engine", required=True, help="the installed engine, the folder that holds Engine")
    stage.add_argument("--game", required=True, help="the compiled project of the game program")
    stage.add_argument("--plugin", required=True, help="WASD Engine's WasdEngine.uplugin")
    stage.add_argument("--stage", required=True, help="the folder to make")
    stage.add_argument("--version", required=True, help="the runtime's version")
    stage.set_defaults(run=command_stage)

    package = commands.add_parser("package", help="pack a staged runtime and the compiled plugin")
    package.add_argument("--stage", required=True, help="the staged runtime")
    package.add_argument("--plugin", required=True, help="the folder of the compiled plugin")
    package.add_argument("--source", required=True, help="the 16 digits that name the plugin's source")
    package.add_argument("--out", required=True, help="the folder of the archives and the manifest")
    package.add_argument("--repository", required=True, help="the GitHub repository, as owner/name, whose release holds the archives")
    package.add_argument("--part-bytes", type=int, default=1 << 30, help="unpacked bytes per archive")
    package.add_argument("--parts-from", help="an earlier manifest in --out whose archives of the same runtime to list instead of packing the runtime again")
    package.set_defaults(run=command_package)

    install = commands.add_parser("install", help="install packed archives for a source checkout")
    install.add_argument("--manifest", required=True, help="manifest-<source>.json beside the archives")
    install.add_argument("--target", required=True, help="the platform, such as darwin-arm64")
    install.add_argument("--root", required=True, help="the folder that receives <platform>-<arch>/")
    install.set_defaults(run=command_install)

    verify = commands.add_parser("verify", help="check archives against a manifest")
    verify.add_argument("--manifest", required=True, help="manifest-<source>.json beside the archives")
    verify.set_defaults(run=command_verify)
    return parser


main = functools.partial(run, build_parser())

if __name__ == "__main__":
    sys.exit(main())
