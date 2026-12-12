"""Parser for the versioned uptend.yaml application descriptor.

See app/schemas/uptend_yaml.py for the schema and docs/uptend-yaml.md for
the format itself.
"""

import yaml
from pydantic import ValidationError

from app.schemas.uptend_yaml import UPTEND_YAML_VERSION, UptendYamlV1


class UptendYamlParseError(Exception):
    """Raised for any parse/validation failure. `errors` is a list of
    {"field": "dotted.path", "message": "..."} — never a raw traceback,
    since this is meant to be shown directly to an administrator.
    """

    def __init__(self, errors: list[dict[str, str]]):
        self.errors = errors
        super().__init__("failed to parse uptend.yaml: " + "; ".join(e["message"] for e in errors))


def parse_uptend_yaml(raw_text: str) -> UptendYamlV1:
    try:
        data = yaml.safe_load(raw_text)
    except yaml.YAMLError as exc:
        raise UptendYamlParseError(
            [{"field": "<yaml>", "message": f"invalid YAML: {exc}"}]
        ) from exc

    if not isinstance(data, dict):
        raise UptendYamlParseError(
            [
                {
                    "field": "<root>",
                    "message": "uptend.yaml must be a mapping (YAML object) at the top level",
                }
            ]
        )

    version = data.get("version")
    if version != UPTEND_YAML_VERSION:
        raise UptendYamlParseError(
            [
                {
                    "field": "version",
                    "message": (
                        f"unsupported uptend.yaml version {version!r} — "
                        f"only {UPTEND_YAML_VERSION} is supported"
                    ),
                }
            ]
        )

    try:
        return UptendYamlV1.model_validate(data)
    except ValidationError as exc:
        errors = [
            {
                "field": ".".join(str(part) for part in error["loc"]) or "<root>",
                "message": error["msg"],
            }
            for error in exc.errors()
        ]
        raise UptendYamlParseError(errors) from exc
