"""Run the desktop wallpaper and portrait renderer contracts with Node."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.parametrize("suite", ["wallpaper_cover.test.cjs", "portrait_motion.test.cjs"])
def test_wallpaper_cover_contracts(suite):
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is required for wallpaper scene contracts")
    root = Path(__file__).resolve().parents[1]
    subprocess.run([node, "--test", str(root / "tests" / suite)], cwd=root, check=True)
