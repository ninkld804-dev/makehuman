"""Tests of package.py: run with python3 -B -m unittest discover --start-directory wasdengine/voice-extensions."""

from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import package  # noqa: E402


def fake_build(root: Path, platform: str, commit: str = "c0ffee", skip_license: str = "") -> None:
    """A build.sh output folder for one platform, with stand-in libraries and license files."""
    for component in package.COMPONENTS:
        folder = root / platform / component.folder
        lib = folder / "lib"
        lib.mkdir(parents=True)
        for target in ("debug", "release"):
            if platform == "macos":
                framework = lib / f"{component.prefix}.macos.template_{target}.universal.framework"
                (framework / "Resources").mkdir(parents=True)
                (framework / f"{component.prefix}.macos.template_{target}.universal.dylib").write_bytes(b"mach-o " + target.encode())
                (framework / "Resources" / "Info.plist").write_text("<plist/>")
            else:
                (lib / f"{component.prefix}.windows.template_{target}.x86_64.dll").write_bytes(b"pe " + target.encode())
                # Import libraries and symbols that Visual Studio writes beside a DLL stay out.
                (lib / f"{component.prefix}.windows.template_{target}.x86_64.lib").write_bytes(b"import")
        (folder / "licenses").mkdir()
        for project in component.projects:
            if project.license_file != skip_license:
                (folder / "licenses" / f"{project.license_file}.txt").write_text(f"{project.name} license text\n")
        (folder / "commit.txt").write_text(commit + "\n")


class FeatureKeyTest(unittest.TestCase):
    def test_reads_platform_target_and_arch(self) -> None:
        self.assertEqual(package.feature_key("libtwovoip.macos.template_release.universal.framework"), "macos.release")
        self.assertEqual(package.feature_key("libtwovoip.macos.template_debug.universal.framework"), "macos.debug")
        self.assertEqual(package.feature_key("libwebrtc_native.windows.template_debug.x86_64.dll"), "windows.debug.x86_64")
        self.assertIsNone(package.feature_key("libtwovoip.windows.template_release.x86_64.lib"))
        self.assertIsNone(package.feature_key("libtwovoip.web.template_release.wasm32.wasm"))


class PackageTest(unittest.TestCase):
    def setUp(self) -> None:
        self.scratch = tempfile.TemporaryDirectory()
        self.root = Path(self.scratch.name)

    def tearDown(self) -> None:
        self.scratch.cleanup()

    def test_merges_the_platforms_into_one_folder_and_a_reproducible_archive(self) -> None:
        mac, windows = self.root / "mac", self.root / "windows"
        fake_build(mac, "macos")
        fake_build(windows, "windows")
        out = self.root / "out"
        manifest = package.package([mac, windows], out, "1.0.0", "https://example.test/releases/wasd-native-1.0.0", ("macos", "windows"))
        addon = out / package.ADDON
        twovoip = (addon / "twovoip.gdextension").read_text()
        self.assertIn('entry_symbol = "two_voip_library_init"', twovoip)
        self.assertIn('macos.release = "twovoip/lib/libtwovoip.macos.template_release.universal.framework"', twovoip)
        self.assertIn('windows.debug.x86_64 = "twovoip/lib/libtwovoip.windows.template_debug.x86_64.dll"', twovoip)
        self.assertNotIn(".lib\"", twovoip)
        self.assertFalse((addon / "twovoip" / "lib" / "libtwovoip.windows.template_debug.x86_64.lib").exists())
        self.assertIn('entry_symbol = "webrtc_extension_init"', (addon / "webrtc.gdextension").read_text())
        licenses = (addon / "LICENSE.md").read_text()
        # godot-cpp is in both components and its license once.
        self.assertEqual(licenses.count("## godot-cpp (MIT)"), 1)
        self.assertIn("## libdatachannel (MPL-2.0)", licenses)
        self.assertIn("https://github.com/paullouisageneau/libdatachannel", (addon / "README.md").read_text())
        archive = out / "wasd-native-1.0.0.zip"
        self.assertEqual(manifest["archive"]["sha256"], hashlib.sha256(archive.read_bytes()).hexdigest())
        self.assertEqual(manifest["archive"]["url"], "https://example.test/releases/wasd-native-1.0.0/wasd-native-1.0.0.zip")
        self.assertEqual(json.loads((out / "manifest.json").read_text()), manifest)
        with zipfile.ZipFile(archive) as zipped:
            names = zipped.namelist()
            self.assertEqual(names, sorted(names))
            self.assertTrue(all(name.startswith("addons/wasd_native/") for name in names))
            dylib = "addons/wasd_native/twovoip/lib/libtwovoip.macos.template_release.universal.framework/libtwovoip.macos.template_release.universal.dylib"
            self.assertEqual(zipped.getinfo(dylib).external_attr >> 16, 0o100755)
            self.assertEqual(zipped.getinfo("addons/wasd_native/LICENSE.md").external_attr >> 16, 0o100644)
        again = package.package([mac, windows], self.root / "again", "1.0.0", "https://example.test/releases/wasd-native-1.0.0")
        self.assertEqual(again["archive"]["sha256"], manifest["archive"]["sha256"])

    def test_a_single_platform_packages_unless_both_are_required(self) -> None:
        mac = self.root / "mac"
        fake_build(mac, "macos")
        manifest = package.package([mac], self.root / "out", "1.0.0")
        self.assertEqual(manifest["components"]["twovoip"]["libraries"], ["macos.debug", "macos.release"])
        self.assertNotIn("url", manifest["archive"])
        with self.assertRaisesRegex(package.PackageError, "no build for windows"):
            package.package([mac], self.root / "out2", "1.0.0", require=("macos", "windows"))

    def test_refuses_builds_of_different_commits_a_missing_license_and_a_bad_version(self) -> None:
        mac, windows = self.root / "mac", self.root / "windows"
        fake_build(mac, "macos", commit="aaa")
        fake_build(windows, "windows", commit="bbb")
        with self.assertRaisesRegex(package.PackageError, "different commits"):
            package.package([mac, windows], self.root / "out", "1.0.0")
        lacking = self.root / "lacking"
        fake_build(lacking, "macos", skip_license="opus")
        with self.assertRaisesRegex(package.PackageError, "license of Opus"):
            package.package([lacking], self.root / "out2", "1.0.0")
        with self.assertRaisesRegex(package.PackageError, "version"):
            package.package([mac], self.root / "out3", "v1")


if __name__ == "__main__":
    unittest.main()
