#!/usr/bin/env bash
# Build WASD Engine's own build of Unreal Engine for Macs with Apple silicon: compile the game program (game/) and
# WASD Engine's plugin with an Unreal Engine that Epic's launcher installed and Xcode, copy the files that runtime.py
# and selection.py choose out of that engine, and pack them into <out>/release/, which manifest-<source>.json lists.
# The installed engine stays as it was: the compilers work in an APFS clone of it under <out>. --install also unpacks
# the archives into <root>/darwin-arm64/, where a source checkout's Unreal plugin looks for the build before it
# downloads one. BUILD.md describes the build, its manifest, and what Epic's license asks before a release.
#
# Usage: wasdengine/unreal/build.sh --out <dir> [options]
#
#   --out <dir>                 output directory (required); the clone, the compiled programs, the stage, and the
#                               archives go under it
#   --engine <dir>              Unreal Engine 5.9 from Epic's launcher (default /Users/Shared/Epic Games/UE_5.9)
#   --version <version>         the build's version (default 5.9.0-wasd.1)
#   --repository <owner/name>   GitHub repository whose release unreal-<version> hosts the archives
#                               (default WASDEngine/WASD-Engine)
#   --parts-from <manifest>     list the build's archives of an earlier manifest in <out>/release instead of packing
#                               the build again, for a new version of the plugin alone
#   --install <root>            install into <root>/darwin-arm64/, such as packages/gamedev/unreal/runtime
#   --plugin-only               only compile the plugin and put it into the build that --install names
#   -h, --help                  print this help
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=../lib.sh
source "$script_dir/../lib.sh"

out_dir=
engine=/Users/Shared/Epic\ Games/UE_5.9
version=5.9.0-wasd.1
repository=WASDEngine/WASD-Engine
parts_from=
install_root=
plugin_only=false
while [ "$#" -gt 0 ]; do
  case "$1" in
    --out) out_dir=$(option_value "$@") ;;
    --engine) engine=$(option_value "$@") ;;
    --version) version=$(option_value "$@") ;;
    --repository) repository=$(option_value "$@") ;;
    --parts-from) parts_from=$(option_value "$@") ;;
    --install) install_root=$(option_value "$@") ;;
    --plugin-only)
      plugin_only=true
      shift
      continue
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *) die "unknown argument '$1'; run with --help for usage" ;;
  esac
  shift 2
done

[ -n "$out_dir" ] || die "--out <dir> is required; run with --help for usage"
[ "$(uname -s)-$(uname -m)" = Darwin-arm64 ] || die "the build is made on a Mac with Apple silicon"
[ -f "$engine/Engine/Build/InstalledBuild.txt" ] || die "$engine is not an Unreal Engine that Epic's launcher installed"
developer=$(xcode-select --print-path)
[[ $developer == *.app/* ]] || die "Xcode is needed to compile the game program and the plugin; xcode-select names $developer"
if $plugin_only && [ -z "$install_root" ]; then
  die "--plugin-only puts the plugin into an installed build: pass --install <root>"
fi

out=$(absolute_dir "$out_dir")
python=(python3 -I "$script_dir/runtime.py")
clone=$out/engine
if [ ! -d "$clone" ]; then
  log "cloning $engine into $clone"
  cp -cR "$engine" "$clone.partial" || die "cloning the engine failed; <out> must be on the engine's APFS volume"
  mv "$clone.partial" "$clone"
fi

# The plugin, compiled from the files that its package ships.
rm -rf "$out/plugin-source" "$out/plugin"
source_digits=$("${python[@]}" source --plugin "$script_dir/../../packages/gamedev/unreal/plugin" --copy "$out/plugin-source")
log "compiling WASD Engine's plugin $source_digits"
"$clone/Engine/Build/BatchFiles/RunUAT.sh" BuildPlugin "-Plugin=$out/plugin-source/WasdEngine.uplugin" "-Package=$out/plugin" \
  -HostPlatforms=Mac -NoTargetPlatforms -architecture_Mac=arm64 -unattended -utf8output -nop4 -WaitForUATMutex >"$out/plugin.log" 2>&1 ||
  die "compiling the plugin failed; $out/plugin.log holds the log"
rm -rf "$out/plugin/Intermediate"

if $plugin_only; then
  target=$(absolute_dir "$install_root")/darwin-arm64
  [ -f "$target/runtime.json" ] || die "$target holds no build to put the plugin into"
  rm -rf "$target/WasdEngine-$source_digits" "$target"/WasdEngine-*
  cp -R "$out/plugin" "$target/WasdEngine-$source_digits"
  log "installed the plugin into $target/WasdEngine-$source_digits"
  exit 0
fi

# The game program, in both configurations that packaging offers.
rm -rf "$out/game"
cp -R "$script_dir/game" "$out/game"
dotnet=$(find "$clone/Engine/Binaries/ThirdParty/DotNet" -path '*/mac-arm64/dotnet' -type f | head -n 1)
[ -n "$dotnet" ] || die "$engine holds no .NET for Macs with Apple silicon"
for configuration in Development Shipping; do
  log "compiling the game program ($configuration)"
  DOTNET_ROOT=$(dirname "$dotnet") DOTNET_ROLL_FORWARD=Major DOTNET_gcServer=0 "$dotnet" "$clone/Engine/Binaries/DotNET/UnrealBuildTool/UnrealBuildTool.dll" \
    WasdGame Mac "$configuration" "-project=$out/game/WasdGame.uproject" -architecture=arm64 -WaitMutex -NoHotReload -UBADisableRemote \
    >"$out/game-$configuration.log" 2>&1 || die "compiling the game program failed; $out/game-$configuration.log holds the log"
done

rm -rf "$out/stage"
"${python[@]}" stage --engine "$engine" --game "$out/game" --plugin "$out/plugin-source/WasdEngine.uplugin" --stage "$out/stage" --version "$version"
"${python[@]}" package --stage "$out/stage" --plugin "$out/plugin" --source "$source_digits" --out "$out/release" --repository "$repository" \
  ${parts_from:+--parts-from "$parts_from"}
manifest=$out/release/manifest-$source_digits.json
if [ -n "$install_root" ]; then
  "${python[@]}" install --manifest "$manifest" --target darwin-arm64 --root "$(absolute_dir "$install_root")"
fi
log "made $manifest"
