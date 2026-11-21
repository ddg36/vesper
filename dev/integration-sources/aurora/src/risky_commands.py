"""Classifies shell commands that need explicit human approval.

Aurora UI/UX for approvals is intentionally not built here: Aurora is kept for
relays and backend plumbing, and every visual surface for this feature belongs
to Vesper. The extension widget is the only client wired to it.
"""
import json
import re

_CENSORED = re.compile(r"\[STRIPPED \d+ bytes?\]")

_RULES: tuple[tuple[re.Pattern, str], ...] = tuple(
    (re.compile(pattern, re.IGNORECASE), reason)
    for pattern, reason in (
        (r"\brm\s+(?:-\S*\s+)*-\S*[rf]\S*\s+(?:-\S+\s+)*(?:/|~|\$HOME|\.\.?|\*|/\*)(?:\s|$|;|&|\|)", "recursive delete of a root, home or wildcard path"),
        (r"\bdd\b[^;&|]*\bof=/dev/", "raw write to a device"),
        (r"\bmkfs(?:\.\w+)?\b", "filesystem format"),
        (r">\s*/dev/(?:sd|nvme|hd)\w*", "redirect into a block device"),
        (r"\bch(?:mod|own)\s+-\S*R\S*\s+\S+\s+(?:/|~)(?:\s|$)", "recursive permission change on a root or home path"),
        (r":\(\)\s*\{", "fork bomb"),
        (r"\b(?:curl|wget)\b[^|;&]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b", "pipes a download into a shell"),
        (r"\bsudo\b", "privilege escalation"),
        (r"(?:^|[;&|]\s*)(?:shutdown|reboot|poweroff|halt)(?![-\w.])", "power state change"),
        (r"\bsystemctl\s+(?:stop|disable|mask|kill)\b", "stops a system service"),
        (r"\bgit\s+(?:push\s+[^;&|]*--force|reset\s+--hard|clean\s+-\S*f)", "destructive git operation"),
        (r"\b(?:curl|wget)\b[^;&|]*(?:-d\s*@|--data-binary\s*@|--upload-file|-T\s)", "uploads a local file over the network"),
        (r"\b(?:scp|nc|ncat|netcat)\b", "network transfer tool"),
        (r"\bfind\s+(?:/|/media|/mnt|/home|/usr|/var)(?:/\S*)?\s(?![^;&|]*-maxdepth)", "unbounded scan of a large filesystem"),
    )
)


def assess_command(command: str) -> str | None:
    text = str(command or "")
    for pattern, reason in _RULES:
        if pattern.search(text):
            return reason
    return None


def find_censorship(args: dict | None) -> str | None:
    """Returns the marker a provider left where it cut content out of a tool call."""
    match = _CENSORED.search(json.dumps(args or {}, ensure_ascii=False, default=str))
    return match.group(0) if match else None
