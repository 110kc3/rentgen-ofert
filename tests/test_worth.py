import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_worth_contract():
    result = subprocess.run(["node", "--test", str(ROOT / "tests/worth.cjs")],
                            capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
