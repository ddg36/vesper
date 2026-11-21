"""Transport-neutral MCP content formatting; operational metadata stays in _meta."""

_LEGACY_NOTES = (
    "[Aurora | hora de respuesta]",
    "[Aurora | TAREA INICIADA AUTOMÁTICAMENTE]",
    "[Aurora | tarea activa] ID=",
)


def compact_tool_content(content):
    """Keep actual output first, merge text, and preserve all non-text blocks.

    Older transports injected separate task/clock blocks. Drop only those
    wrapper blocks so a stdio hop cannot bury the tool output again.
    """
    texts, other = [], []
    for block in content or []:
        if isinstance(block, dict) and block.get("type") == "text":
            original = str(block.get("text", ""))
            # Old servers may have placed task banners before real output in
            # the SAME block. Remove only the banner lines, never the output.
            lines = original.splitlines(keepends=True)
            filtered = [line for line in lines if not line.startswith(_LEGACY_NOTES)]
            text = "".join(filtered)
            if len(filtered) != len(lines):
                text = text.strip("\r\n")
            if text:
                texts.append(text)
        else:
            other.append(block)
    return ([{"type": "text", "text": "\n".join(texts)}] if texts else []) + other
