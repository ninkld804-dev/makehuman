#!/usr/bin/env python3
"""Packages what build.sh built into the native extensions WASD Engine's multiplayer setup installs into a game.

The inputs are build.sh output folders, each holding <platform>/<component>/ with lib/, licenses/, and commit.txt; the
Windows and macOS builds come from separate machines. The output folder receives addons/wasd_native/, as a game holds
it, the ZIP archive wasd-native-<version>.zip of that folder, and manifest.json, which names the archive's digest:

    addons/wasd_native/twovoip.gdextension    loads TwoVoip's libraries
    addons/wasd_native/webrtc.gdextension     loads webrtc-native's libraries
    addons/wasd_native/<component>/lib/       the libraries: macOS frameworks and Windows DLLs, debug and release
    addons/wasd_native/LICENSE.md             every bundled project's license, which games ship (addons/*/LICENSE*)
    addons/wasd_native/README.md              what the folder is and where each project's source is

The archive's bytes depend only on its files: entries in name order with fixed times and modes. Only the standard
library is used, so the workflow and a checkout run it with a plain python3.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path

ADDON = "addons/wasd_native"
PLATFORMS = ("macos", "windows")
LIBRARY_NAME = re.compile(
    r"^(?P<prefix>lib[a-z_]+)\.(?P<platform>macos|windows)\.template_(?P<target>debug|release)\."
    r"(?P<arch>universal|x86_64)\.(?P<kind>framework|dll)$"
)
ZIP_TIME = (1980, 1, 1, 0, 0, 0)


@dataclass(frozen=True)
class Project:
    """One project whose code a component's libraries carry."""

    name: str
    license: str
    source: str
    license_file: str


@dataclass(frozen=True)
class Component:
    """One native extension: its folder in addons/wasd_native/, its library prefix, its GDExtension entry, and the
    projects it carries."""

    folder: str
    title: str
    purpose: str
    prefix: str
    entry_symbol: str
    compatibility_minimum: str
    repository: str
    projects: tuple[Project, ...]


COMPONENTS: tuple[Component, ...] = (
    Component(
        folder="twovoip",
        title="TwoVoip",
        purpose="Opus voice and WebRTC's echo cancellation, noise suppression, and gain control for voice chat",
        prefix="libtwovoip",
        entry_symbol="two_voip_library_init",
        compatibility_minimum="4.6.0",
        repository="https://github.com/goatchurchprime/two-voip-godot-4",
        projects=(
            Project("TwoVoip", "MIT", "https://github.com/goatchurchprime/two-voip-godot-4", "twovoip"),
            Project("godot-cpp", "MIT", "https://github.com/godotengine/godot-cpp", "godot-cpp"),
            Project("Opus", "BSD-3-Clause", "https://github.com/xiph/opus", "opus"),
            Project("RNNoise", "BSD-3-Clause", "https://github.com/xiph/rnnoise", "rnnoise"),
            Project("SpeexDSP", "BSD-3-Clause", "https://github.com/xiph/speexdsp", "speexdsp"),
            Project(
                "WebRTC Audio Processing",
                "BSD-3-Clause",
                "https://gitlab.freedesktop.org/pulseaudio/webrtc-audio-processing",
                "webrtc-audio-processing",
            ),
            Project("Abseil", "Apache-2.0", "https://github.com/abseil/abseil-cpp", "abseil-cpp"),
        ),
    ),
    Component(
        folder="webrtc",
        title="webrtc-native",
        purpose="WebRTC connections for player-hosted lobbies",
        prefix="libwebrtc_native",
        entry_symbol="webrtc_extension_init",
        compatibility_minimum="4.3",
        repository="https://github.com/godotengine/webrtc-native",
        projects=(
            Project("webrtc-native", "MIT", "https://github.com/godotengine/webrtc-native", "webrtc-native"),
            Project("godot-cpp", "MIT", "https://github.com/godotengine/godot-cpp", "godot-cpp"),
            Project("libdatachannel", "MPL-2.0", "https://github.com/paullouisageneau/libdatachannel", "libdatachannel"),
            Project("libjuice", "MPL-2.0", "https://github.com/paullouisageneau/libjuice", "libjuice"),
            Project("usrsctp", "BSD-3-Clause", "https://github.com/sctplab/usrsctp", "usrsctp"),
            Project("libsrtp", "BSD-3-Clause", "https://github.com/cisco/libsrtp", "libsrtp"),
            Project("plog", "MIT", "https://github.com/SergiusTheBest/plog", "plog"),
            Project("Mbed TLS", "Apache-2.0", "https://github.com/Mbed-TLS/mbedtls", "mbedtls"),
        ),
    ),
)


class PackageError(Exception):
    """An input that cannot make the archive."""


def feature_key(name: str) -> str | None:
    """The GDExtension library key of a built library's file name, such as macos.release for
    libtwovoip.macos.template_release.universal.framework, or None for another file, such as an import library."""
    found = LIBRARY_NAME.match(name)
    if found is None:
        return None
    key = f"{found['platform']}.{found['target']}"
    return key if found["arch"] == "universal" else f"{key}.{found['arch']}"


def gdextension(component: Component, libraries: dict[str, str]) -> str:
    """The .gdextension text that loads a component's libraries, by their keys (feature_key), from its folder."""
    lines = [
        "[configuration]",
        "",
        f'entry_symbol = "{component.entry_symbol}"',
        f'compatibility_minimum = "{component.compatibility_minimum}"',
        "reloadable = false",
        "",
        "[libraries]",
        "",
    ]
    lines += [f'{key} = "{component.folder}/lib/{libraries[key]}"' for key in sorted(libraries)]
    return "\n".join(lines) + "\n"


def license_text(components: tuple[Component, ...], licenses: dict[str, str]) -> str:
    """LICENSE.md: each bundled project's license text, once, by its license file stem."""
    parts = [
        "# Licenses of the native extensions",
        "",
        "The libraries in this folder carry code of the projects below, under their licenses.",
    ]
    seen: set[str] = set()
    for component in components:
        for project in component.projects:
            if project.license_file in seen:
                continue
            seen.add(project.license_file)
            parts += ["", f"## {project.name} ({project.license})", "", project.source, "", "```", licenses[project.license_file].rstrip(), "```"]
    return "\n".join(parts) + "\n"


def readme_text(components: tuple[Component, ...], commits: dict[str, str], version: str) -> str:
    """README.md: what the folder is, and where each component's and project's source is."""
    parts = [
        f"# WASD Engine native extensions {version}",
        "",
        "WASD Engine's multiplayer setup puts this folder into player-hosted games and games with voice chat. Desktop builds load the "
        "libraries below; Web, server, and mobile exports leave the folder out. LICENSE.md holds the licenses.",
    ]
    for component in components:
        parts += ["", f"## {component.title}", "", f"{component.purpose}: {component.repository} at {commits[component.folder]}.", ""]
        parts += [f"- {project.name} ({project.license}): {project.source}" for project in component.projects]
    return "\n".join(parts) + "\n"


def collect(inputs: list[Path], require: tuple[str, ...]) -> dict[str, dict[str, object]]:
    """Each component's libraries (key to path), license texts, and commit, from the input folders."""
    found: dict[str, dict[str, object]] = {}
    for component in COMPONENTS:
        libraries: dict[str, Path] = {}
        licenses: dict[str, str] = {}
        commit = ""
        platforms: set[str] = set()
        for root in inputs:
            for platform in PLATFORMS:
                folder = root / platform / component.folder
                if not folder.is_dir():
                    continue
                platforms.add(platform)
                for library in sorted((folder / "lib").iterdir()):
                    key = feature_key(library.name)
                    if key is None:
                        continue
                    if key in libraries:
                        raise PackageError(f"{component.title}: two builds give {key}")
                    libraries[key] = library
                for project in component.projects:
                    path = folder / "licenses" / f"{project.license_file}.txt"
                    if not path.is_file():
                        raise PackageError(f"{component.title}: {platform} build lacks the license of {project.name}")
                    licenses.setdefault(project.license_file, path.read_text(encoding="utf-8", errors="replace"))
                built = (folder / "commit.txt").read_text(encoding="utf-8").strip()
                if commit and built != commit:
                    raise PackageError(f"{component.title}: builds of different commits ({commit}, {built})")
                commit = built
        missing = [platform for platform in require if platform not in platforms]
        if missing:
            raise PackageError(f"{component.title}: no build for {', '.join(missing)}")
        if not libraries:
            raise PackageError(f"{component.title}: no libraries in the inputs")
        found[component.folder] = {"libraries": libraries, "licenses": licenses, "commit": commit}
    return found


def write_zip(root: Path, archive: Path) -> None:
    """A ZIP of root/addons/, entries in name order with fixed times and modes."""
    files = {path.relative_to(root).as_posix(): path for path in (root / "addons").rglob("*") if path.is_file()}
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zipped:
        for name in sorted(files):
            path = files[name]
            info = zipfile.ZipInfo(name, date_time=ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            executable = path.suffix in (".dylib", ".dll") or ".framework/" in name and path.suffix == ""
            info.external_attr = (0o100755 if executable else 0o100644) << 16
            zipped.writestr(info, path.read_bytes())


def package(inputs: list[Path], out: Path, version: str, url_base: str = "", require: tuple[str, ...] = ()) -> dict:
    """Write addons/wasd_native/, the archive, and manifest.json into out; return the manifest."""
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise PackageError("version must be three numbers joined by dots")
    found = collect(inputs, require)
    addon = out / ADDON
    if addon.exists():
        shutil.rmtree(addon)
    addon.mkdir(parents=True)
    commits: dict[str, str] = {}
    licenses: dict[str, str] = {}
    components: dict[str, dict] = {}
    for component in COMPONENTS:
        entry = found[component.folder]
        libraries: dict[str, Path] = entry["libraries"]  # type: ignore[assignment]
        lib = addon / component.folder / "lib"
        lib.mkdir(parents=True)
        for path in libraries.values():
            if path.is_dir():
                shutil.copytree(path, lib / path.name)
            else:
                shutil.copy2(path, lib / path.name)
        names = {key: path.name for key, path in libraries.items()}
        (addon / f"{component.folder}.gdextension").write_text(gdextension(component, names), encoding="utf-8")
        commits[component.folder] = str(entry["commit"])
        licenses.update(entry["licenses"])  # type: ignore[arg-type]
        components[component.folder] = {"commit": commits[component.folder], "libraries": sorted(names)}
    (addon / "LICENSE.md").write_text(license_text(COMPONENTS, licenses), encoding="utf-8")
    (addon / "README.md").write_text(readme_text(COMPONENTS, commits, version), encoding="utf-8")
    name = f"wasd-native-{version}.zip"
    archive = out / name
    write_zip(out, archive)
    data = archive.read_bytes()
    manifest = {
        "format": 1,
        "version": version,
        "components": components,
        "archive": {
            "name": name,
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            **({"url": f"{url_base.rstrip('/')}/{name}"} if url_base else {}),
        },
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("inputs", nargs="+", type=Path, help="build.sh output folders")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--url-base", default="", help="release download folder the manifest names the archive in")
    parser.add_argument("--require", default="", help="platforms that must have builds, such as macos,windows")
    args = parser.parse_args(argv)
    require = tuple(platform for platform in args.require.split(",") if platform)
    unknown = [platform for platform in require if platform not in PLATFORMS]
    if unknown:
        parser.error(f"unknown platform {unknown[0]}")
    args.out.mkdir(parents=True, exist_ok=True)
    try:
        manifest = package(args.inputs, args.out, args.version, args.url_base, require)
    except PackageError as error:
        print(f"package.py: {error}", file=sys.stderr)
        return 1
    print(json.dumps(manifest["archive"]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
