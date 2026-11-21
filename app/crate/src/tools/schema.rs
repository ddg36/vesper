// The subset of JSON Schema the built-in tools use, checked before a tool
// runs: arguments come from a model (or a web page through a relay), so they
// are validated at the trust boundary, never trusted. Port of Aurora's
// tools/contract.py `validate_arguments`.

use serde_json::Value;

pub fn validate(rule: &Value, value: &Value, path: &str) -> Result<(), String> {
    match rule["type"].as_str() {
        Some("object") => {
            let Some(object) = value.as_object() else {
                return Err(format!("{path} must be an object"));
            };
            let properties = rule["properties"].as_object();
            for name in rule["required"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                if !object.contains_key(name) {
                    return Err(format!("{path}.{name} is required"));
                }
            }
            for (name, item) in object {
                match properties.and_then(|p| p.get(name)) {
                    Some(child) => validate(child, item, &format!("{path}.{name}"))?,
                    None if rule["additionalProperties"] == false => {
                        return Err(format!("{path}.{name} is not allowed"))
                    }
                    None => {}
                }
            }
        }
        Some("array") => {
            let Some(items) = value.as_array() else {
                return Err(format!("{path} must be an array"));
            };
            for (i, item) in items.iter().enumerate() {
                validate(&rule["items"], item, &format!("{path}[{i}]"))?;
            }
        }
        Some("string") if !value.is_string() => return Err(format!("{path} must be a string")),
        Some("integer") if !(value.is_i64() || value.is_u64()) => {
            return Err(format!("{path} must be an integer"))
        }
        Some("number") if !value.is_number() => return Err(format!("{path} must be a number")),
        Some("boolean") if !value.is_boolean() => return Err(format!("{path} must be a boolean")),
        _ => {}
    }
    if let Some(options) = rule["enum"].as_array() {
        if !options.contains(value) {
            return Err(format!(
                "{path} must be one of {}",
                Value::Array(options.clone())
            ));
        }
    }
    if let Some(text) = value.as_str() {
        let chars = text.chars().count() as u64;
        if rule["minLength"].as_u64().is_some_and(|min| chars < min) {
            return Err(format!("{path} is shorter than {}", rule["minLength"]));
        }
        if rule["maxLength"].as_u64().is_some_and(|max| chars > max) {
            return Err(format!("{path} is longer than {}", rule["maxLength"]));
        }
    }
    if let Some(n) = value.as_f64() {
        if rule["minimum"].as_f64().is_some_and(|min| n < min) {
            return Err(format!("{path} is below {}", rule["minimum"]));
        }
        if rule["maximum"].as_f64().is_some_and(|max| n > max) {
            return Err(format!("{path} is above {}", rule["maximum"]));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn arguments_are_checked_against_the_schema() {
        let rule = json!({"type": "object", "additionalProperties": false, "required": ["q"], "properties": {
            "q": {"type": "string", "minLength": 1, "maxLength": 5},
            "n": {"type": "integer", "minimum": 1, "maximum": 10},
            "mode": {"type": "string", "enum": ["a", "b"]},
            "tags": {"type": "array", "items": {"type": "string"}}
        }});
        assert!(validate(
            &rule,
            &json!({"q": "hi", "n": 3, "mode": "a", "tags": ["x"]}),
            "args"
        )
        .is_ok());
        let err = |v: Value| validate(&rule, &v, "args").unwrap_err();
        assert_eq!(err(json!({})), "args.q is required");
        assert_eq!(
            err(json!({"q": "hi", "rm": true})),
            "args.rm is not allowed"
        );
        assert!(err(json!({"q": ""})).contains("shorter"));
        assert!(err(json!({"q": "toolong"})).contains("longer"));
        assert!(err(json!({"q": "hi", "n": 11})).contains("above"));
        assert!(err(json!({"q": "hi", "n": 1.5})).contains("integer"));
        assert!(err(json!({"q": "hi", "mode": "c"})).contains("one of"));
        assert_eq!(
            err(json!({"q": "hi", "tags": [1]})),
            "args.tags[0] must be a string"
        );
        assert_eq!(err(json!([1])), "args must be an object");
    }
}
