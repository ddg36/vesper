import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from vigilia.router import _feedback, _sugerencia_bash  # noqa: E402


MICROSOFT_STORE_ERROR = (
    "Python was not found; run without arguments to install from the Microsoft Store, "
    "or disable this shortcut from Settings > Apps > Advanced app settings > App execution aliases."
)


def test_python3_microsoft_store_alias_returns_native_interpreter_recovery_hint():
    hint = _sugerencia_bash(MICROSOFT_STORE_ERROR)
    assert "reintenta UNA sola vez" in hint
    assert "`python`" in hint and "`py -3`" in hint
    assert "No instales otro Python" in hint


def test_bash_feedback_includes_python_alias_recovery_hint():
    feedback = _feedback(
        "bash",
        {"is_error": True, "output": MICROSOFT_STORE_ERROR, "exit_code": 49},
        155.0,
    )
    assert feedback.startswith("[tool:bash ERROR")
    assert "Microsoft Store" in feedback
    assert "reintenta UNA sola vez" in feedback


def test_unrelated_python_errors_do_not_trigger_microsoft_store_hint():
    assert _sugerencia_bash("python: cannot open file script.py: No such file") == ""
    assert _sugerencia_bash("ModuleNotFoundError: No module named sample") == ""
    assert _sugerencia_bash("Could not find Python executable") == ""
