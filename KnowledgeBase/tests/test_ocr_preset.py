"""Exercise OCR configuration with synthetic values and no network or SDK."""
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location(
    "ocr_pdfs", Path(__file__).resolve().parents[1] / "scripts" / "ocr_pdfs.py"
)
ocr = importlib.util.module_from_spec(spec)
with patch.dict(sys.modules, {"fitz": Mock(), "openai": Mock()}), patch.object(sys, "path", sys.path[:]), patch.dict(os.environ, {}, clear=True):
    spec.loader.exec_module(ocr)


class OcrPreset(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.kb = ocr.KbPaths(Path(tmp.name))
        self.kb.api_config.parent.mkdir()
        self.old = {"ocr": {"PRESET": "openai", "BASE_URL": "https://old.invalid",
                            "MODEL": "old", "PROMPT": "old", "API_KEY": "old"}}
        self.kb.api_config.write_text(json.dumps(self.old))

    def resolve(self, preset=None, url=None, model=None, key=None):
        return ocr.resolve_ocr_config(preset, url, model, None, key, self.kb)

    @patch.dict(os.environ, {}, clear=True)
    def test_retired_preset_stops_before_client_creation(self):
        self.assertNotIn("openai", ocr.OCR_PRESETS)
        with self.assertRaises(SystemExit), patch("sys.stdout", new_callable=io.StringIO) as output:
            self.resolve()
        self.assertIn("Select another", output.getvalue())
        self.assertEqual(json.loads(self.kb.api_config.read_text()), self.old)
        self.kb.api_config.unlink()
        os.environ["OCR_PRESET"] = " OpenAI "
        with self.assertRaises(SystemExit), patch("sys.stdout", new_callable=io.StringIO):
            self.resolve()
        ocr.OpenAI.assert_not_called()

    @patch.dict(os.environ, {"OPENAI_API_KEY": "old"}, clear=True)
    def test_reselection_does_not_mix_destinations(self):
        for name, preset in ocr.OCR_PRESETS.items():
            with self.subTest(preset=name):
                cfg = self.resolve(name)
                self.assertEqual((cfg.base_url, cfg.model, cfg.prompt),
                                 (preset["base_url"], preset["model"], preset["prompt"]))
                self.assertIn("api_key", cfg.missing())
        cfg = self.resolve("custom", "https://vision.invalid", "vision", "fixture")
        self.assertEqual((cfg.base_url, cfg.model, cfg.api_key),
                         ("https://vision.invalid", "vision", "fixture"))

    @patch.dict(os.environ, {}, clear=True)
    def test_legacy_siliconflow_and_retired_environment(self):
        self.kb.api_config.write_text(json.dumps({"siliconflow": {"API_KEY": "legacy"}}))
        cfg = self.resolve()
        self.assertEqual((cfg.preset, cfg.model, cfg.api_key),
                         ("siliconflow", "deepseek-ai/DeepSeek-OCR", "legacy"))
        os.environ.update(OCR_PRESET="openai", OCR_BASE_URL="https://old.invalid",
                          OCR_API_KEY="old", OCR_MODEL="old", OCR_PROMPT="old")
        cfg = self.resolve("siliconflow")
        self.assertEqual((cfg.base_url, cfg.model, cfg.api_key),
                         ("https://api.siliconflow.cn/v1", "deepseek-ai/DeepSeek-OCR", "legacy"))
