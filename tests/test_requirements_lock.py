import pathlib

import pytest
from packaging.markers import default_environment
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = pathlib.Path(__file__).resolve().parents[1]
WORKFLOWS = ("deploy", "otodom-bands-probe", "scout", "update")


def _requirements(name):
    lines = (ROOT / "scraper" / name).read_text(encoding="utf-8").splitlines()
    return [Requirement(line) for line in lines if line and not line.startswith("-r")]


def _locked_versions(python):
    environment = {**default_environment(), "python_version": python.rsplit(".", 1)[0],
                   "python_full_version": python}
    active = [r for r in _requirements("requirements-lock.txt")
              if r.marker is None or r.marker.evaluate(environment)]
    versions = {canonicalize_name(r.name): next(iter(r.specifier)) for r in active}
    assert len(versions) == len(active)
    return versions


@pytest.mark.parametrize("python", ["3.11.2", "3.12.16"])
def test_lock_pins_one_version_inside_every_declared_range(python):
    locked = _locked_versions(python)
    assert all(specifier.operator == "==" for specifier in locked.values())
    for requirement in _requirements("requirements.txt") + _requirements("requirements-test.txt"):
        assert requirement.specifier.contains(locked[canonicalize_name(requirement.name)].version)


@pytest.mark.parametrize("workflow", WORKFLOWS)
def test_workflows_install_only_from_the_lock(workflow):
    text = (ROOT / ".github/workflows" / f"{workflow}.yml").read_text(encoding="utf-8")
    installs = [line for line in text.splitlines() if "pip install" in line]
    assert len(installs) == 1 and installs[0].endswith("-r scraper/requirements-lock.txt")
