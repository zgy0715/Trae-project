import importlib.util
from pathlib import Path
import zipfile

import pytest


def package_module():
    path = Path(__file__).resolve().parents[1] / "scripts/package_delivery.py"
    spec = importlib.util.spec_from_file_location("delivery_package", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_build_zip_preserves_installable_root(tmp_path):
    module = package_module()
    directory = tmp_path/"extension"
    directory.mkdir()
    (directory/"manifest.json").write_text('{"manifest_version":3}', encoding="utf-8")
    (directory/"background.js").write_text("export {};", encoding="utf-8")
    module.zip_build(directory, tmp_path/"build.zip")
    with zipfile.ZipFile(tmp_path/"build.zip") as archive:
        assert sorted(archive.namelist()) == ["background.js", "manifest.json"]
    with pytest.raises(FileExistsError):
        module.zip_build(directory, tmp_path/"build.zip")


@pytest.mark.parametrize("name", [".env", ".env.local", "knowflow.db", "secret.key", "node_modules/token.txt"])
def test_package_rejects_private_or_generated_content(name, tmp_path):
    module = package_module()
    directory = tmp_path/"build"
    path = directory/name
    path.parent.mkdir(parents=True)
    path.write_text("private fixture", encoding="utf-8")
    with pytest.raises(ValueError):
        module.zip_build(directory, tmp_path/"build.zip")
