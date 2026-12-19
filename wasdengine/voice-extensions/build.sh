#!/usr/bin/env bash
# Builds the native extensions that WASD Multiplayer's desktop builds use, at the commits pinned below, for one
# platform: TwoVoip (Opus, and WebRTC's echo cancellation, noise suppression, and gain control) for voice chat, and
# webrtc-native for player-hosted lobbies. Each component's libraries and license files land in
# <out>/<platform>/<component>/, which package.py turns into the archive WASD Engine's multiplayer setup installs.
# See BUILD.md.
set -euo pipefail

TWOVOIP_REPO="https://github.com/goatchurchprime/two-voip-godot-4.git"
TWOVOIP_COMMIT="04ce7767e33890bdf316de70f7a36f4a019ebc15"
WEBRTC_REPO="https://github.com/godotengine/webrtc-native.git"
# webrtc-native 1.2.2-stable.
WEBRTC_COMMIT="62135fc034cbdc5aee177136e526e3ead3cc563a"

usage() {
	cat <<'EOF'
Usage: build.sh --platform macos|windows --out DIR [--work DIR] [--only twovoip|webrtc] [--jobs N] [--mingw]

  --platform  macos builds universal (arm64 and x86_64) libraries, windows builds x86_64 ones.
  --out       Folder that receives <platform>/<component>/ with the libraries and license files.
  --work      Folder for the source checkouts and their builds, kept between runs (default: <out>/work).
  --only      Build one component: twovoip or webrtc (default: both).
  --jobs      Parallel compile jobs (default: the processor count).
  --mingw     Build webrtc-native for Windows with MinGW-w64, as its own releases do, on Linux or macOS.

Needs git, Python 3 with SCons 4.11.1, Meson 1.12.1, and Ninja 1.13.2, CMake, and the platform's C++ compiler:
Xcode on macOS, Visual Studio on Windows, or MinGW-w64 with --mingw.
EOF
}

platform=""
out=""
work=""
only="all"
jobs=""
mingw=0
while [ $# -gt 0 ]; do
	case "$1" in
		--platform) platform="${2:-}"; shift 2 ;;
		--out) out="${2:-}"; shift 2 ;;
		--work) work="${2:-}"; shift 2 ;;
		--only) only="${2:-}"; shift 2 ;;
		--jobs) jobs="${2:-}"; shift 2 ;;
		--mingw) mingw=1; shift ;;
		-h | --help) usage; exit 0 ;;
		*) echo "build.sh: unknown option $1" >&2; usage >&2; exit 2 ;;
	esac
done

case "$platform" in
	macos) arch="universal" ;;
	windows) arch="x86_64" ;;
	*) echo "build.sh: --platform must be macos or windows" >&2; exit 2 ;;
esac
case "$only" in
	all | twovoip | webrtc) ;;
	*) echo "build.sh: --only must be twovoip or webrtc" >&2; exit 2 ;;
esac
if [ -z "$out" ]; then
	echo "build.sh: --out is required" >&2
	exit 2
fi
mkdir -p "$out"
out="$(cd "$out" && pwd)"
work="${work:-$out/work}"
mkdir -p "$work"
work="$(cd "$work" && pwd)"
if [ -z "$jobs" ]; then
	jobs="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)"
fi
for tool in git scons; do
	if ! command -v "$tool" >/dev/null 2>&1; then
		echo "build.sh: $tool is not on PATH" >&2
		exit 1
	fi
done

# Checks a repository out at a commit, with its submodules, discarding earlier changes such as applied patches.
fetch() {
	local repo="$1" commit="$2" dir="$3"
	if [ ! -d "$dir/.git" ]; then
		git clone --quiet "$repo" "$dir"
	fi
	if ! git -C "$dir" cat-file -e "$commit^{commit}" 2>/dev/null; then
		git -C "$dir" fetch --quiet origin
	fi
	git -C "$dir" checkout --quiet --force "$commit"
	git -C "$dir" clean -fdq -e build -e bin -e addons/twovoip/libs
	git -C "$dir" submodule update --init --recursive --quiet --force
	git -C "$dir" submodule foreach --quiet --recursive 'git reset --hard --quiet && git clean -fdq'
}

# Copies a component's license files: "<source path> <name>" pairs, read from the arguments after the folders.
licenses() {
	local source="$1" dest="$2"
	shift 2
	mkdir -p "$dest/licenses"
	while [ $# -gt 0 ]; do
		cp "$source/$1" "$dest/licenses/$2.txt"
		shift 2
	done
}

build_twovoip() {
	local dir="$work/two-voip" dest="$out/$platform/twovoip"
	fetch "$TWOVOIP_REPO" "$TWOVOIP_COMMIT" "$dir"
	local params=(platform="$platform" arch="$arch" webrtc_apm=yes)
	if [ "$platform" = "macos" ]; then
		params+=(macos_deployment_target=10.15)
	fi
	(
		cd "$dir"
		scons apply_patches
		# The dependencies' builds depend on the platform and architecture only, so both targets link the same ones.
		scons build_rnnoise "${params[@]}" target=template_release
		scons build_opus "${params[@]}" target=template_release
		scons build_webrtc_apm "${params[@]}" target=template_release
		scons -j"$jobs" "${params[@]}" target=template_debug
		scons -j"$jobs" "${params[@]}" target=template_release lto=full
	)
	rm -rf "$dest"
	mkdir -p "$dest/lib"
	local found=0
	for library in "$dir"/addons/twovoip/libs/libtwovoip."$platform".*; do
		[ -e "$library" ] || continue
		cp -R "$library" "$dest/lib/"
		found=1
	done
	if [ "$found" = 0 ]; then
		echo "build.sh: TwoVoip built no $platform library" >&2
		exit 1
	fi
	licenses "$dir" "$dest" \
		LICENSE twovoip \
		godot-cpp/LICENSE.md godot-cpp \
		opus/COPYING opus \
		rnnoise/COPYING rnnoise \
		speexdsp/COPYING speexdsp \
		webrtc-audio-processing/COPYING webrtc-audio-processing \
		webrtc-audio-processing/subprojects/abseil-cpp-20240722.0/LICENSE abseil-cpp
	printf '%s\n' "$TWOVOIP_COMMIT" >"$dest/commit.txt"
}

build_webrtc() {
	local dir="$work/webrtc-native" dest="$out/$platform/webrtc"
	fetch "$WEBRTC_REPO" "$WEBRTC_COMMIT" "$dir"
	local params=(platform="$platform" arch="$arch" godot_version=4)
	if [ "$mingw" = 1 ]; then
		params+=(use_mingw=yes)
	fi
	(
		cd "$dir"
		scons -j"$jobs" "${params[@]}" target=template_debug
		scons -j"$jobs" "${params[@]}" target=template_release
	)
	rm -rf "$dest"
	mkdir -p "$dest/lib"
	local found=0
	for library in "$dir"/bin/extension/addons/webrtc_native/lib/libwebrtc_native."$platform".*; do
		[ -e "$library" ] || continue
		cp -R "$library" "$dest/lib/"
		found=1
	done
	if [ "$found" = 0 ]; then
		echo "build.sh: webrtc-native built no $platform library" >&2
		exit 1
	fi
	licenses "$dir" "$dest" \
		LICENSE webrtc-native \
		godot-cpp/LICENSE.md godot-cpp \
		thirdparty/libdatachannel/LICENSE libdatachannel \
		thirdparty/libdatachannel/deps/libjuice/LICENSE libjuice \
		thirdparty/libdatachannel/deps/usrsctp/LICENSE.md usrsctp \
		thirdparty/libdatachannel/deps/libsrtp/LICENSE libsrtp \
		thirdparty/libdatachannel/deps/plog/LICENSE plog \
		thirdparty/mbedtls/LICENSE mbedtls
	printf '%s\n' "$WEBRTC_COMMIT" >"$dest/commit.txt"
}

if [ "$only" = "all" ] || [ "$only" = "twovoip" ]; then
	build_twovoip
fi
if [ "$only" = "all" ] || [ "$only" = "webrtc" ]; then
	build_webrtc
fi
echo "build.sh: built $only for $platform into $out/$platform"
