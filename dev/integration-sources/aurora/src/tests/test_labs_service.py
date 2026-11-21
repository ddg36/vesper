import json
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from labs.service import LabError, LabService  # noqa: E402


def test_create_reuse_and_rename_are_relative(tmp_path):
    root = tmp_path / "aurora"
    config = root / ".aurora-state" / "config"
    root.mkdir()
    (root / "ui" / "lab-components").mkdir(parents=True)

    # Simula un Lab antiguo real: conectar debe reutilizarlo, no borrarlo.
    deml = root / "deml"
    deml.mkdir()
    sentinel = deml / "music" / "song.txt"
    sentinel.parent.mkdir()
    sentinel.write_text("keep-me", encoding="utf-8")

    service = LabService(root=root, config_dir=config)
    result = service.create_or_reuse("deml")
    assert result["reused"] is True
    assert result["created"] is False
    assert sentinel.read_text(encoding="utf-8") == "keep-me"
    assert (deml / "AGENTS.md").is_file()
    assert (root / "ui" / "lab-components" / "deml").is_dir()

    manifest = json.loads((deml / "aurora-lab.json").read_text(encoding="utf-8"))
    assert manifest["type"] == "aurora.lab"
    assert manifest["runtime"] == "aurora-labs"
    assert manifest["paths"] == {
        "aurora": "..",
        "lab": ".",
        "components": "../ui/lab-components/deml",
    }
    assert not pathlib.Path(manifest["paths"]["aurora"]).is_absolute()
    assert not pathlib.Path(manifest["paths"]["components"]).is_absolute()

    registry = json.loads((config / "labs.json").read_text(encoding="utf-8"))
    assert registry == {"schemaVersion": 1, "active": "deml", "labs": ["deml"]}
    assert str(root) not in (config / "labs.json").read_text(encoding="utf-8")

    renamed = service.rename("deml", "creative-lab")
    assert renamed["renamed"] is True
    assert not deml.exists()
    assert (root / "creative-lab" / "music" / "song.txt").read_text(encoding="utf-8") == "keep-me"
    assert not (root / "ui" / "lab-components" / "deml").exists()
    assert (root / "ui" / "lab-components" / "creative-lab").is_dir()

    manifest2 = json.loads((root / "creative-lab" / "aurora-lab.json").read_text(encoding="utf-8"))
    assert manifest2["name"] == "creative-lab"
    assert manifest2["paths"]["components"] == "../ui/lab-components/creative-lab"


def test_new_lab_and_collision_protection(tmp_path):
    root = tmp_path / "aurora"
    root.mkdir()
    (root / "ui" / "lab-components").mkdir(parents=True)
    service = LabService(root=root, config_dir=root / ".state")

    made = service.create_or_reuse("pizarron")
    assert made["created"] is True
    assert service.list()["active"] == "pizarron"

    (root / "taken").mkdir()
    try:
        service.rename("pizarron", "taken")
    except LabError:
        pass
    else:
        raise AssertionError("rename debía rechazar una ruta existente")
    assert (root / "pizarron").is_dir()

    for invalid in ("../escape", "ui", "", "/tmp/lab"):
        try:
            service.create_or_reuse(invalid)
        except LabError:
            pass
        else:
            raise AssertionError(f"nombre inválido aceptado: {invalid!r}")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
        test_create_reuse_and_rename_are_relative(pathlib.Path(first))
        test_new_lab_and_collision_protection(pathlib.Path(second))
    print("LABS_SERVICE_OK")
