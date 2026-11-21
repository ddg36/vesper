import re

import pytest

import terminal_mirror as tm


@pytest.fixture(autouse=True)
def log_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(tm, "LOG_DIR", tmp_path)
    return tmp_path


def plain(session=tm.GENERAL):
    return re.sub(r"\x1b\[[0-9;]*m", "", tm.log_path(session).read_text())


def test_bash_mirror_records_command_output_and_exit():
    mirror = tm.BashMirror("echo hola")
    mirror.update({"content": [{"type": "text", "text": "ho"}]})
    mirror.update({"content": [{"type": "text", "text": "hola\n"}]})
    mirror.finish({"output": "hola\n", "details": {"exit_code": 0}})
    text = plain()
    assert text.startswith("deml-sys$ echo hola\nhola\n[exit 0 · ")
    assert text.count("hola\n") == 2


def test_finish_without_streaming_writes_final_output():
    tm.BashMirror("ls").finish({"output": "a\nb", "is_error": True})
    assert "deml-sys$ ls\na\nb\n[error · " in plain()


def test_wrap_forwards_to_inner_callback():
    seen = []
    tm.BashMirror("x").wrap(seen.append)({"output": "y"})
    assert seen == [{"output": "y"}]


def test_exit_code_is_parsed_from_pi_text():
    tm.BashMirror("exit 3").finish({"is_error": True, "output": "boom\n\nCommand exited with code 3"})
    assert "[exit 3 · " in plain()


def test_footer_colors():
    tm.BashMirror("false").finish({"output": "", "exit_code": 1})
    assert "\x1b[1;31m[exit 1" in tm.log_path().read_text()


def test_sessions_do_not_mix():
    meta_a = {"tabId": 11, "frameId": 0, "driver": "meta"}
    meta_b = {"tabId": 22, "frameId": 0, "driver": "meta"}
    pane = {"tabId": 11, "frameId": 5, "driver": "gemini"}
    tm.BashMirror("pwd", meta_a).finish({"output": "/a\n", "exit_code": 0})
    tm.BashMirror("ls", meta_b).finish({"output": "b\n", "exit_code": 0})
    tm.mirror_tool("web.fetch", {"url": "https://a.b"}, pane)(True)
    assert "deml-sys[meta]$ pwd\n/a\n" in plain("11-0") and "ls" not in plain("11-0")
    assert "deml-sys[meta]$ ls\nb\n" in plain("22-0") and "pwd" not in plain("22-0")
    assert 'deml-sys[gemini]$ web.fetch {"url": "https://a.b"}\n[ok · ' in plain("11-5")
    assert not tm.log_path().exists()


def test_session_key_and_path_are_safe():
    assert tm.session_of({"tabId": 7, "frameId": 3}) == "7-3"
    assert tm.session_of({"tabId": 7}) == "7-0"
    assert tm.session_of({}) == tm.GENERAL
    assert tm.log_path("../../etc/passwd").parent == tm.LOG_DIR


def test_cancelled_footer_is_red_and_labelled():
    tm.BashMirror("sleep 60").finish({}, cancelled=True)
    assert "\x1b[1;31m[cancelled · " in tm.log_path().read_text()
