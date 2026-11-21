from dataclasses import dataclass, field, fields
import math
from typing import Awaitable, Callable

ToolHandler = Callable[[dict, dict], Awaitable[dict]]


def schema(properties: dict, required: list[str] | None = None) -> dict:
    return {
        "type": "object",
        "properties": properties,
        "required": required or [],
        "additionalProperties": False,
    }


def validate_arguments(rule: dict | None, value, path: str = "args") -> str | None:
    rule = rule or {}
    expected = rule.get("type")
    if expected == "object":
        if not isinstance(value, dict):
            return f"{path} debe ser objeto JSON"
        properties = rule.get("properties") or {}
        for name in rule.get("required") or []:
            if name not in value:
                return f"falta {path}.{name}"
        if rule.get("additionalProperties") is False:
            extra = next((name for name in value if name not in properties), None)
            if extra is not None:
                return f"{path}.{extra} no está permitido"
        for name, item in value.items():
            child = properties.get(name)
            if child:
                error = validate_arguments(child, item, f"{path}.{name}")
                if error:
                    return error
    elif expected == "array":
        if not isinstance(value, list):
            return f"{path} debe ser array"
        for index, item in enumerate(value):
            error = validate_arguments(rule.get("items") or {}, item, f"{path}[{index}]")
            if error:
                return error
    elif expected == "string" and not isinstance(value, str):
        return f"{path} debe ser string"
    elif expected == "integer" and (not isinstance(value, int) or isinstance(value, bool)):
        return f"{path} debe ser integer"
    elif expected == "number" and (
        not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value)
    ):
        return f"{path} debe ser number finito"
    elif expected == "boolean" and not isinstance(value, bool):
        return f"{path} debe ser boolean"

    if "enum" in rule and value not in rule["enum"]:
        return f"{path} debe ser uno de: {', '.join(map(str, rule['enum']))}"
    if isinstance(value, str):
        if "minLength" in rule and len(value) < int(rule["minLength"]):
            return f"{path} debe tener al menos {rule['minLength']} caracteres"
        if "maxLength" in rule and len(value) > int(rule["maxLength"]):
            return f"{path} debe tener como máximo {rule['maxLength']} caracteres"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in rule and value < rule["minimum"]:
            return f"{path} debe ser mayor o igual a {rule['minimum']}"
        if "maximum" in rule and value > rule["maximum"]:
            return f"{path} debe ser menor o igual a {rule['maximum']}"
    return None


@dataclass(frozen=True)
class ToolContract:
    name: str
    description: str
    input_schema: dict
    handler: ToolHandler
    risk: str = "low"
    scopes: list[str] = field(default_factory=list)
    requires_approval: bool = False
    output_schema: dict | None = None
    tags: list[str] = field(default_factory=list)
    timeout: int = 30

    def public(self) -> dict:
        return {f.name: getattr(self, f.name) for f in fields(self) if f.name != "handler"}
