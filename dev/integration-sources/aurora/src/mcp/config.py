from user_paths import load_toml


def load_config() -> dict:
    return load_toml("mcp.toml") or {"mcp": {"server": {"enabled": True}, "external": {}}}


def external_servers() -> list[dict]:
    data = load_config().get("mcp", {}).get("external", {})
    return [
        {"id": key, **value}
        for key, value in sorted(data.items())
        if isinstance(value, dict)
    ]
