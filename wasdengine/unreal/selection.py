"""Which files of an installed Unreal Engine go into WASD Engine's Unreal runtime.

The runtime makes, edits, plays, and packages Blueprint games for this computer without a window, so it leaves out what
only a person in front of the editor, a C++ compiler, or another platform needs. What Epic's build needs at run time
comes from Epic's own lists, the receipts (``<target>.target``) that Unreal's build tool writes beside each program; the
plugins come from ``game/WasdGame.uproject``; the rest is the folders below. Standard library only, Python 3.8 or newer.
"""

from __future__ import annotations

import fnmatch
import functools
import json
import os
import re
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Pattern, Set, Tuple

from runtime_archive import RuntimeToolError

ENGINE = "Engine"
BINARIES = "Engine/Binaries/Mac"
# The programs of the runtime whose receipts name their files: the editor, which also runs the game and cooks, its
# helpers, and the tool that packs a game's files.
PROGRAMS = ("UnrealEditor", "ShaderCompileWorker", "InterchangeWorker", "UnrealPak")
# Receipt entries that only a debugger reads.
DEBUG_TYPES = ("SymbolFile", "DebugNonUFS", "DebugUFS")
# What a receipt names and no windowless editor needs: the editor's window application, which the program beside it
# does without, the reporters that send crashes to Epic Games, and the tools behind plugins that the runtime leaves out.
UNUSED_PRODUCTS = (
    "Engine/Binaries/Mac/UnrealEditor", "Engine/Binaries/Mac/UnrealEditor.app/*", "Engine/Binaries/Mac/EpicWebHelper",
    "Engine/Binaries/Mac/crashpad_handler", "Engine/Binaries/Mac/CrashReportClient*", "Engine/Binaries/DotNET/OidcToken/*",
    "Engine/Binaries/ThirdParty/svn/*", "Engine/Binaries/ThirdParty/EOSSDK/*", "Engine/Binaries/ThirdParty/Steamworks/*",
    "Engine/Binaries/ThirdParty/USD/*",
)
# Folders and files taken whole, each with the patterns that it leaves out.
FOLDERS: Tuple[Tuple[str, Tuple[str, ...]], ...] = (
    ("Engine/Build", ("Engine/Build/BatchFiles/Linux/*",)),
    ("Engine/Config", ()),
    ("Engine/Shaders", ()),
    # The editor's translations, which a windowless editor shows nobody, and its translators' files; games keep the
    # engine's own texts in every language. Unreal 5.9 reads version 78 of ICU's language data on the Mac.
    ("Engine/Content", (
        "Engine/Content/Localization/Editor/*", "Engine/Content/Localization/EditorTutorials/*",
        "Engine/Content/Localization/ToolTips/*", "Engine/Content/Localization/PropertyNames/*",
        "Engine/Content/Localization/Category/*", "Engine/Content/Localization/Keywords/*",
        "*.po", "*.archive", "*.manifest", "*/icudt53l/*", "*/icudt64l/*",
        "Engine/Content/Tutorial/*", "Engine/Content/FbxEditorAutomation/*",
    )),
    ("Engine/Binaries/DotNET/UnrealBuildTool", ("*.xml",)),
    ("Engine/Binaries/DotNET/AutomationTool", ("*.xml", "*/runtimes/[!o]*", "*/runtimes/osx-x64/*", "Engine/Binaries/DotNET/AutomationTool/AutomationScripts/*")),
    ("Engine/Binaries/DotNET/AutomationTool/AutomationScripts/Scripts", ("*.xml", "*/runtimes/[!o]*", "*/runtimes/osx-x64/*")),
    ("Engine/Binaries/DotNET/AutomationTool/AutomationScripts/Platforms/Mac", ("*.xml", "*/runtimes/[!o]*", "*/runtimes/osx-x64/*")),
    ("Engine/Binaries/DotNET/AutomationTool/AutomationScripts/Platforms/Apple", ("*.xml", "*/runtimes/[!o]*", "*/runtimes/osx-x64/*")),
    ("Engine/Binaries/DotNET/AutomationTool/AutomationScripts/Turnkey", ("*.xml", "*/runtimes/[!o]*", "*/runtimes/osx-x64/*")),
    ("Engine/Intermediate/Build/BuildRules", ()),
    ("Engine/Intermediate/TargetInfo.json", ()),
    ("Engine/Source/ThirdParty/Licenses", ()),
)
# Files that no folder brings in: caches that Python writes again, libraries for compilers, and Windows programs.
UNUSED_FILES = ("*/__pycache__/*", "*.pyc", "*.a", "*.exe", "*.dSYM/*", "*/.DS_Store")
# The parts of .NET that run Unreal's build tools, without the SDK that compiles them.
DOTNET = "Engine/Binaries/ThirdParty/DotNet"
DOTNET_PARTS = ("dotnet", "LICENSE.txt", "ThirdPartyNotices.txt", "host", "shared")
# The scripts of Unreal's build tool whose records the runtime keeps; the tool loads every script that has a record.
SCRIPT_RECORDS = "Engine/Intermediate/ScriptModules"
SCRIPTS = ("AutomationScripts", "AutomationUtils", "Apple", "Mac", "Turnkey")
# The build rules of every module, which packaging reads.
RULES = ("*.Build.cs", "*.Target.cs")
# The folders of a plugin that only compilers read, and the one whose files come from the receipts.
PLUGIN_UNUSED = ("Source", "Intermediate", "Binaries")
# The templates that the plugin's new projects start from, as packages/gamedev/unreal/src/templates.ts names them.
TEMPLATES = ("TP_BlankBP", "TP_FirstPersonBP", "TP_ThirdPersonBP", "TP_TopDownBP", "TP_VehicleAdvBP")
TEMPLATE_RESOURCES = "Templates/TemplateResources"


@dataclass(frozen=True)
class Plugin:
    """One plugin of the installed engine.

    @param name: its name.
    @param folder: its folder relative to the engine's root, with '/' separators.
    @param descriptor: its .uplugin file's contents.
    """

    name: str
    folder: str
    descriptor: Dict[str, Any]


def read_unreal_json(path: str) -> Any:
    """Read a JSON file of Unreal Engine, whose plugins also use comments, trailing commas, and a byte order mark.

    @param path: file path.
    @returns: the parsed value.
    @raises RuntimeToolError: when the file is not JSON even so.
    """
    with open(path, encoding="utf-8-sig") as stream:
        text = stream.read()
    try:
        return json.loads(text, strict=False)
    except ValueError:
        relaxed = re.sub(r",(\s*[}\]])", r"\1", re.sub(r"^\s*//.*$", "", text, flags=re.M))
    try:
        return json.loads(relaxed, strict=False)
    except ValueError as error:
        raise RuntimeToolError(f"{path} is not JSON: {error}") from error


def find_plugins(root: str) -> Dict[str, Plugin]:
    """Find the plugins of an installed engine.

    @param root: the folder that holds Engine.
    @returns: the plugins by name.
    """
    plugins: Dict[str, Plugin] = {}
    for directory, folders, names in os.walk(os.path.join(root, ENGINE, "Plugins")):
        descriptors = [name for name in names if name.endswith(".uplugin")]
        if not descriptors:
            continue
        # No plugin lies inside another one's folder.
        folders[:] = []
        name = descriptors[0][: -len(".uplugin")]
        folder = os.path.relpath(directory, root).replace(os.sep, "/")
        plugins[name] = Plugin(name, folder, read_unreal_json(os.path.join(directory, descriptors[0])))
    return plugins


def runs_on_mac(descriptor: Dict[str, Any]) -> bool:
    """Tell whether a plugin concerns the Mac at all.

    @param descriptor: the parsed .uplugin file.
    @returns: whether its list of platforms leaves the Mac in.
    """
    platforms = descriptor.get("SupportedTargetPlatforms")
    return not platforms or "Mac" in platforms


def editor_looks_for(entry: Dict[str, Any]) -> bool:
    """Tell whether the editor on a Mac looks for a plugin that a project or another plugin names.

    The editor ends at one that is missing, also at one that only games for other platforms load.

    @param entry: an entry of the file's plugin list.
    @returns: whether its lists of computers and of kinds of programs leave the editor on a Mac in.
    """
    platforms, programs = entry.get("PlatformAllowList", []), entry.get("TargetAllowList", [])
    if (platforms or entry.get("HasExplicitPlatforms")) and "Mac" not in platforms:
        return False
    return "Mac" not in entry.get("PlatformDenyList", []) and (not programs or "Editor" in programs) and "Editor" not in entry.get("TargetDenyList", [])


def references(descriptor: Dict[str, Any]) -> List[Tuple[str, bool, bool]]:
    """List the plugins that a project or plugin file names for the editor on a Mac.

    @param descriptor: the parsed .uproject or .uplugin file.
    @returns: each one's name, whether the file turns it on, and whether it may be missing.
    """
    entries = [entry for entry in descriptor.get("Plugins", []) if editor_looks_for(entry)]
    return [(entry["Name"], bool(entry.get("Enabled", True)), bool(entry.get("Optional", False))) for entry in entries]


def template_projects(root: str) -> List[Dict[str, Any]]:
    """Read the projects of the templates, whose plugins new projects need.

    @param root: the folder that holds Engine and Templates.
    @returns: the parsed .uproject files.
    """
    return [read_unreal_json(os.path.join(root, "Templates", name, f"{name}.uproject")) for name in TEMPLATES]


def choose_plugins(plugins: Dict[str, Plugin], game: Dict[str, Any], needed: Iterable[str]) -> List[Plugin]:
    """Choose the runtime's plugins: those that every project gets and the game program's, without the ones that its
    project turns off, and everything that they need.

    @param plugins: the engine's plugins by name.
    @param game: the parsed project file of the game program.
    @param needed: names that WASD Engine's own plugin and the templates need, also when the game program does without.
    @returns: the chosen plugins, sorted by folder.
    @raises RuntimeToolError: when another chosen plugin needs one that the project turns off.
    """
    named = references(game)
    off = {name for name, on, _ in named if not on}
    start = {name for name, plugin in plugins.items() if plugin.descriptor.get("EnabledByDefault") is True and runs_on_mac(plugin.descriptor)}
    chosen: Set[str] = set()

    def add(names: Iterable[str], unwanted: Set[str]) -> None:
        wanted = [(name, "the runtime") for name in names]
        while wanted:
            name, user = wanted.pop()
            if name in chosen or name not in plugins:
                # Epic's plugins also name plugins of platforms and products that an installed engine does not have.
                continue
            if name in unwanted:
                raise RuntimeToolError(f"{user} needs the plugin {name}, which the game program's project turns off")
            chosen.add(name)
            wanted.extend((other, name) for other, on, optional in references(plugins[name].descriptor) if on and not optional)

    add(sorted(needed), set())
    add(sorted((start - off) | {name for name, on, _ in named if on}), off)
    return sorted((plugins[name] for name in chosen), key=lambda plugin: plugin.folder)


def receipt_path(value: str) -> Optional[str]:
    """Turn a receipt's path into one relative to the engine's root.

    @param value: the path, such as $(EngineDir)/Binaries/Mac/UnrealPak.
    @returns: the relative path, or None for a path outside the engine.
    """
    prefix = "$(EngineDir)/"
    return ENGINE + "/" + value[len(prefix):] if value.startswith(prefix) else None


def receipt_files(receipt: Dict[str, Any]) -> Set[str]:
    """List the files that a program needs at run time, as its receipt names them.

    @param receipt: the parsed .target file.
    @returns: their paths relative to the engine's root, without the files for debuggers.
    """
    entries = receipt["BuildProducts"] + receipt["RuntimeDependencies"]
    paths = (receipt_path(entry["Path"]) for entry in entries if entry["Type"] not in DEBUG_TYPES)
    return {path for path in paths if path is not None}


@functools.lru_cache(maxsize=None)
def pattern_union(patterns: Tuple[str, ...]) -> Pattern[str]:
    """Join patterns into one expression, because fnmatch compiles each pattern again once it has seen 256 others.

    @param patterns: fnmatch patterns.
    @returns: the expression that matches what one of them matches.
    """
    return re.compile("|".join(fnmatch.translate(pattern) for pattern in patterns) or r"(?!)")


def matches(path: str, patterns: Tuple[str, ...]) -> bool:
    """Tell whether a path matches one of several patterns, in which * also matches '/'.

    @param path: a relative path.
    @param patterns: fnmatch patterns.
    @returns: whether one matches.
    """
    return pattern_union(patterns).match(path) is not None


def files_below(root: str, folder: str) -> List[str]:
    """List the files of a folder, or the one file itself.

    @param root: the engine's root.
    @param folder: '/'-separated path relative to it.
    @returns: relative paths.
    @raises RuntimeToolError: when nothing is there.
    """
    start = os.path.join(root, *folder.split("/"))
    if os.path.isfile(start):
        return [folder]
    if not os.path.isdir(start):
        raise RuntimeToolError(f"{start} is missing; the runtime is made from an installed Unreal Engine 5.9 for the Mac")
    found = []
    for directory, _, names in os.walk(start):
        found.extend(os.path.relpath(os.path.join(directory, name), root).replace(os.sep, "/") for name in names)
    return found


def template_packs(root: str) -> Set[str]:
    """Find the content that the templates share, with that of their variants.

    @param root: the engine's root.
    @returns: the folders below Templates/TemplateResources/High or /Standard that the projects copy.
    """
    folders = set()
    for template in TEMPLATES:
        path = os.path.join(root, "Templates", template, "Config", "TemplateDefs.ini")
        with open(path, encoding="utf-8-sig") as stream:
            lines = [line for line in stream if line.startswith(("SharedContentPacks=", "Variants="))]
        for name in re.findall(r'MountName="([^"]+)"', "".join(lines)):
            high = f"{TEMPLATE_RESOURCES}/High/{name}"
            folders.add(high if os.path.isdir(os.path.join(root, high)) else f"{TEMPLATE_RESOURCES}/Standard/{name}")
    return folders


def dotnet_folder(root: str) -> str:
    """Find the .NET that runs Unreal's build tools on Apple silicon.

    @param root: the engine's root.
    @returns: its folder, relative to the root.
    @raises RuntimeToolError: when the engine holds none or several.
    """
    base = os.path.join(root, *DOTNET.split("/"))
    versions = sorted(name for name in os.listdir(base) if os.path.isfile(os.path.join(base, name, "mac-arm64", "dotnet")))
    if len(versions) != 1:
        raise RuntimeToolError(f"{base} must hold one .NET for Apple silicon, found {versions}")
    return f"{DOTNET}/{versions[0]}/mac-arm64"


def select_files(root: str, plugins: Dict[str, Plugin], chosen: List[Plugin]) -> List[str]:
    """Choose the runtime's files, other than the game program's.

    @param root: the engine's root.
    @param plugins: every plugin of the engine, by name.
    @param chosen: the runtime's plugins.
    @returns: the files' paths relative to the root, sorted.
    """
    files: Set[str] = set()
    for folder, unused in FOLDERS:
        files.update(path for path in files_below(root, folder) if not matches(path, unused))
    dotnet = dotnet_folder(root)
    for part in DOTNET_PARTS:
        files.update(files_below(root, f"{dotnet}/{part}"))
    records = files_below(root, SCRIPT_RECORDS)
    files.update(path for path in records if not path.endswith(".Automation.json") or os.path.basename(path).split(".")[0] in SCRIPTS)
    for top in ("Engine/Source", *(plugin.folder for plugin in chosen)):
        files.update(path for path in files_below(root, top) if matches(path, RULES))
    for plugin in chosen:
        unused = tuple(f"{plugin.folder}/{name}/*" for name in PLUGIN_UNUSED)
        files.update(path for path in files_below(root, plugin.folder) if not matches(path, unused))
    for template in TEMPLATES:
        files.update(files_below(root, f"Templates/{template}"))
    for pack in template_packs(root):
        files.update(files_below(root, pack))

    left_out = tuple(f"{plugin.folder}/*" for name, plugin in plugins.items() if plugin not in chosen)
    for program in PROGRAMS:
        receipt = f"{BINARIES}/{program}.target"
        named = receipt_files(read_unreal_json(os.path.join(root, receipt)))
        files.add(receipt)
        for path in named:
            if os.path.isfile(os.path.join(root, path)) and not matches(path, left_out) and not matches(path, UNUSED_PRODUCTS):
                files.add(path)
    return sorted(path for path in files if not matches(path, UNUSED_FILES))
