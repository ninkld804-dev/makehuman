#!/usr/bin/env bash
# Build the WASD Engine Git runtime for this computer's platform and
# architecture: on macOS, Git built from its release source with macOS's own
# libraries; on Windows x64, MinGit, the Git that Git for Windows publishes for
# other programs to ship. The runtime and its runtime.json are packed into
# <out>/git-<version>-<platform>-<arch>.tar.gz, which <out>/manifest.json
# lists; --install also unpacks the archive into <root>/<platform>-<arch>/, the
# layout that @deepseek-ai/dsh-git-runtime reads from its package's runtime
# folder. Platform and architecture use Node.js names (darwin, win32; arm64,
# x64). Runs on macOS with the Xcode Command Line Tools, and on Windows in Git
# Bash; BUILD.md describes the layouts.
#
# Usage: wasdengine/git/build.sh --out <dir> [options]
#
#   --out <dir>                 output directory (required); the downloads and the stage go under it
#   --source <file>             on macOS, use this Git source tarball instead of downloading it; it must match the pinned SHA-256
#   --mingit <file>             on Windows, use this MinGit zip instead of downloading it; it must match the pinned SHA-256
#   --version <version>         runtime version (default 2.56.1-wasd.1)
#   --install <root>            install the archive into <root>/<platform>-<arch>/, such as
#                               packages/gamedev/git-runtime/runtime
#   --repository <owner/name>   GitHub repository whose release git-<version> hosts
#                               the archive in manifest.json (default WASDEngine/WASD-Engine)
#   -h, --help                  print this help
set -euo pipefail

# Git's release source and its SHA-256, from https://www.kernel.org/pub/software/scm/git/sha256sums.asc.
git_version=2.56.1
source_url=https://www.kernel.org/pub/software/scm/git/git-$git_version.tar.xz
source_sha256=f0b0bf89264b9bd2e1c640363e7529643989da76281600473c50745cd34a607f
# The Git for Windows release of the same Git, and its x64 MinGit with the SHA-256 that the release notes list.
git_for_windows=v2.56.1.windows.1
mingit_url=https://github.com/git-for-windows/git/releases/download/$git_for_windows/MinGit-$git_version-64-bit.zip
mingit_sha256=4a92850b6e917da4fd010669b614b55dccf5b0ec333a534cc4be4700dfefdafd
# macOS release the programs run on: the first on Apple silicon.
macos_minimum=11.0

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=../lib.sh
source "$script_dir/../lib.sh"

out_dir=
source_archive=
mingit=
version=2.56.1-wasd.1
install_root=
repository=WASDEngine/WASD-Engine
while [ "$#" -gt 0 ]; do
  case "$1" in
    --out) out_dir=$(option_value "$@") ;;
    --source) source_archive=$(option_value "$@") ;;
    --mingit) mingit=$(option_value "$@") ;;
    --version) version=$(option_value "$@") ;;
    --install) install_root=$(option_value "$@") ;;
    --repository) repository=$(option_value "$@") ;;
    -h | --help)
      usage
      exit 0
      ;;
    *) die "unknown argument '$1'; run with --help for usage" ;;
  esac
  shift 2
done

version_pattern='^[0-9A-Za-z][0-9A-Za-z._+-]*$'
repository_pattern='^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'
[ -n "$out_dir" ] || die "--out <dir> is required; run with --help for usage"
if ! [[ $version =~ $version_pattern ]] || [[ $version == *..* ]]; then
  die "invalid --version '$version': use letters, digits, '.', '_', '+', and '-', starting with a letter or digit"
fi
[[ $repository =~ $repository_pattern ]] || die "invalid --repository '$repository': use owner/name"

case "$(uname -s)" in
  Darwin) node_platform=darwin python=python3 ;;
  # Git Bash and MSYS2 on Windows; their Python is python.exe.
  MINGW* | MSYS* | CYGWIN*) node_platform=win32 python=python ;;
  *) die "unsupported operating system $(uname -s); build on macOS or Windows" ;;
esac
case "$node_platform-$(uname -m)" in
  darwin-arm64) node_arch=arm64 ;;
  darwin-x86_64) node_arch=x64 ;;
  win32-x86_64) node_arch=x64 ;;
  *) die "unsupported architecture $(uname -m) on $node_platform; build on arm64 or x86_64 macOS, or on x64 Windows" ;;
esac
key=$node_platform-$node_arch

if [ "$node_platform" = darwin ]; then
  for tool in curl make cc tar codesign otool xargs xcrun; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is required: install the Xcode Command Line Tools"
  done
else
  command -v curl >/dev/null 2>&1 || die "curl is required"
fi
command -v "$python" >/dev/null 2>&1 || die "Python 3.8 or newer is required"
"$python" -c 'import sys; sys.exit(sys.version_info < (3, 8))' || die "Python 3.8 or newer is required"
runtime_py() { "$python" -I "$script_dir/runtime.py" "$@"; }
sha256_of() { "$python" -I -c 'import hashlib, sys; print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest())' "$1"; }

# Downloads URL $1 to file $2 unless the file already has SHA-256 $3, then checks the file against it.
fetch_verified() {
  if [ -f "$2" ] && [ "$(sha256_of "$2")" = "$3" ]; then
    log "reusing $2"
  else
    cleanup_paths+=("$2.partial")
    log "downloading $1"
    curl --fail --location --silent --show-error --output "$2.partial" "$1"
    mv -- "$2.partial" "$2"
  fi
  local actual
  actual=$(sha256_of "$2")
  [ "$actual" = "$3" ] || die "$2 has SHA-256 $actual, not $3"
}

# Checks the file that option $1 names, $2, against SHA-256 $3 of the download named $4.
check_given() {
  [ -f "$2" ] || die "$1 $2 is not a file"
  local actual
  actual=$(sha256_of "$2")
  [ "$actual" = "$3" ] || die "$2 has SHA-256 $actual, not $3 of $4"
}

out=$(absolute_dir "$out_dir")
stage=$out/.stage-$key
rm -rf -- "$stage"
cleanup_paths+=("$stage")

if [ "$node_platform" = win32 ]; then
  [ -z "$source_archive" ] || die "--source applies to macOS builds; on Windows, --mingit names the MinGit zip"
  if [ -z "$mingit" ]; then
    mingit=$out/MinGit-$git_version-64-bit.zip
    fetch_verified "$mingit_url" "$mingit" "$mingit_sha256"
  else
    check_given --mingit "$mingit" "$mingit_sha256" "MinGit-$git_version-64-bit.zip"
  fi
  runtime_py unpack-mingit --zip "$mingit" --stage "$stage"
  runtime_py check-windows --stage "$stage"
  executable=cmd/git.exe
  cat >"$stage/SOURCE.txt" <<EOF
Git $git_version for Windows ($key), repackaged for WASD Engine as runtime $version.

Git is free software under the GNU General Public License, version 2. The programs are MinGit of Git for Windows
$git_for_windows, $mingit_url (SHA-256 $mingit_sha256), unchanged;
wasdengine/git/build.sh of https://github.com/$repository adds this file. LICENSE.txt holds the licenses of Git for
Windows and of the components it ships.

Corresponding source: https://github.com/git-for-windows/git/tree/$git_for_windows for Git for Windows, and the
packages that https://github.com/git-for-windows/build-extra names for MinGit, whose sources and recipes
https://github.com/git-for-windows/MINGW-packages and https://github.com/git-for-windows/MSYS2-packages publish.
EOF
else
  [ -z "$mingit" ] || die "--mingit applies to Windows builds; on macOS, --source names the Git source tarball"
  if [ -z "$source_archive" ]; then
    source_archive=$out/git-$git_version.tar.xz
    fetch_verified "$source_url" "$source_archive" "$source_sha256"
  else
    check_given --source "$source_archive" "$source_sha256" "git-$git_version.tar.xz"
  fi
  src=$out/.source-$key
  rm -rf -- "$src"
  cleanup_paths+=("$src")
  mkdir -p -- "$src"
  tar -xJf "$source_archive" -C "$src" --strip-components 1
  found=$(runtime_py git-version --source "$src")
  [ "$found" = "$git_version" ] || die "$source_archive holds Git $found, not $git_version"

  # Git without gettext, Perl, Python, Tcl/Tk, and expat, which leave out translations, the Perl and Python commands,
  # the graphical tools, and the WebDAV push helper. RUNTIME_PREFIX makes Git find its programs and templates from
  # the folder it runs in, wherever the app installs it. SKIP_DASHED_BUILT_INS keeps only the dashed programs that
  # Git's transports start, which NO_INSTALL_HARDLINKS links instead of hard-linking; runtime.py prepare copies them.
  # curl-config and the libraries are macOS's own: libcurl, zlib, and libiconv.
  make_flags=(
    prefix=/
    RUNTIME_PREFIX=YesPlease
    NO_GETTEXT=YesPlease
    NO_PERL=YesPlease
    NO_PYTHON=YesPlease
    NO_TCLTK=YesPlease
    NO_EXPAT=YesPlease
    NO_DARWIN_PORTS=YesPlease
    NO_FINK=YesPlease
    NO_INSTALL_HARDLINKS=YesPlease
    SKIP_DASHED_BUILT_INS=YesPlease
    INSTALL_STRIP=-s
    CURL_CONFIG=/usr/bin/curl-config
    "CFLAGS=-O2"
  )
  export MACOSX_DEPLOYMENT_TARGET=$macos_minimum
  jobs=$(sysctl -n hw.ncpu)
  log "building Git $git_version for $key"
  make -C "$src" -j "$jobs" "${make_flags[@]}" all >"$out/.make-$key.log" 2>&1 || {
    tail -n 40 "$out/.make-$key.log" >&2
    die "make failed; $out/.make-$key.log holds its output"
  }
  make -C "$src" "${make_flags[@]}" DESTDIR="$stage" install >>"$out/.make-$key.log" 2>&1 || {
    tail -n 40 "$out/.make-$key.log" >&2
    die "make install failed; $out/.make-$key.log holds its output"
  }
  runtime_py prepare --stage "$stage"

  # Stripping removed the linker's signatures; every program is signed again ad hoc, as macOS requires of arm64 code,
  # and Desktop packaging signs it again with the release identity.
  log "signing the Mach-O files ad hoc"
  runtime_py macho-files --stage "$stage" | xargs -0 -n 64 -P 8 codesign --force --sign - 2> >(grep -v ': replacing existing signature$' >&2)
  runtime_py check-links --stage "$stage"
  executable=bin/git

  cp -- "$src/COPYING" "$stage/COPYING"
  cat >"$stage/SOURCE.txt" <<EOF
Git $git_version for macOS ($key), built for WASD Engine as runtime $version.

Git is free software under the GNU General Public License, version 2; COPYING holds the license.

The programs are built from Git's release source, $source_url
(SHA-256 $source_sha256), unchanged, by wasdengine/git/build.sh of https://github.com/$repository,
which links them to the libraries of macOS only and leaves out the programs that MinGit, Git for Windows' Git for
other programs, also leaves out. That source is the corresponding source.
EOF
fi

log "smoke-testing the staged runtime"
cleanup_paths+=("$out/.smoke-$key")
"$python" -I "$script_dir/smoke.py" --runtime "$stage" --work "$out/.smoke-$key" --executable "$executable" --git "$git_version"

archive=$(runtime_py package --stage "$stage" --out "$out" --version "$version" --git "$git_version" \
  --platform "$node_platform" --arch "$node_arch" --executable "$executable" --repository "$repository")

if [ -n "$install_root" ]; then
  installed=$(runtime_py install --archive "$archive" --root "$(absolute_dir "$install_root")" --version "$version")
  log "installed the runtime into $installed"
fi
log "done: $archive"
