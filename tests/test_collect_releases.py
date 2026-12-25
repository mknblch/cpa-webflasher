import hashlib
import importlib.util
import pathlib
import unittest

SCRIPT_PATH = pathlib.Path(__file__).resolve().parent.parent / "scripts" / "collect_releases.py"
SPEC = importlib.util.spec_from_file_location("collect_releases", SCRIPT_PATH)
collect_releases = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(collect_releases)


class CollectReleasesTests(unittest.TestCase):
    def test_safe_asset_name_accepts_valid_filenames(self):
        self.assertEqual(
            collect_releases.safe_asset_name("./cpa-cardputer-adv-v0.1.0-abc1234-app.bin"),
            "cpa-cardputer-adv-v0.1.0-abc1234-app.bin",
        )
        self.assertEqual(
            collect_releases.safe_asset_name("cpa-v0.1.0-merged.bin"),
            "cpa-v0.1.0-merged.bin",
        )

    def test_safe_asset_name_rejects_traversal_and_invalid_paths(self):
        for bad in (
            "../foo.bin",
            "./../foo.bin",
            "/etc/passwd",
            "sub/dir.bin",
            "dir\\file.bin",
            "",
            ".",
            "..",
            "foo..bar.bin",
            "bad name.bin",
        ):
            with self.subTest(path=bad):
                with self.assertRaises(ValueError):
                    collect_releases.safe_asset_name(bad)

    def test_verify_sha256(self):
        data = b"cardputer-adv-firmware"
        digest = hashlib.sha256(data).hexdigest()
        self.assertTrue(collect_releases.verify_sha256(data, digest))
        self.assertTrue(collect_releases.verify_sha256(data, digest.upper()))
        self.assertTrue(collect_releases.verify_sha256(data, None))
        self.assertTrue(collect_releases.verify_sha256(data, ""))
        self.assertFalse(collect_releases.verify_sha256(data, "0" * 64))

    def test_merge_builds_preserves_order_and_deduplicates(self):
        manifests = [
            {"builds": [{"id": "b3", "v": 3}, {"id": "b2", "v": 2}]},
            {"builds": [{"id": "b2", "v": 999}, {"id": "b1", "v": 1}]},
        ]
        merged = collect_releases.merge_builds(manifests)
        self.assertEqual([b["id"] for b in merged], ["b3", "b2", "b1"])
        self.assertEqual(merged[1]["v"], 2)

    def test_select_release_assets_skips_drafts_and_missing_manifest(self):
        releases = [
            {"tag_name": "draft", "draft": True, "assets": [{"name": "manifest.json"}]},
            {"tag_name": "no-manifest", "draft": False, "assets": [{"name": "app.bin"}]},
            {"tag_name": "v2", "draft": False, "assets": [{"name": "manifest.json"}, {"name": "a.bin"}]},
            {"tag_name": "v1", "draft": False, "assets": [{"name": "manifest.json"}]},
        ]
        selected = collect_releases.select_release_assets(releases, max_releases=1)
        self.assertEqual(len(selected), 1)
        self.assertEqual(selected[0][0]["tag_name"], "v2")
        self.assertIn("a.bin", selected[0][2])


if __name__ == "__main__":
    unittest.main()
