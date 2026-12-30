import re
from dataclasses import dataclass
from typing import Literal

from cryptography.fernet import InvalidToken
from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import i18n_keys
from app.config import Settings, get_settings
from app.db.models import Setting
from app.db.session import get_db
from app.deployments.service import _db_used_ports
from app.models import crypto


@dataclass(frozen=True)
class ParameterDefinition:
    key: str
    type: Literal["int", "string", "secret"]
    minimum: int | None = None
    maximum: int | None = None
    pattern: re.Pattern[str] | None = None
    max_length: int | None = None
    read_only: bool = False


_VERSION_PATTERN = re.compile(r"\d+(\.\d+){1,3}")
_TOKEN_PATTERN = re.compile(r"[^\s\x00-\x1f\x7f*]*")
_SECRET_MASK = "***"
_SECRET_MASK_VISIBLE = 3
_SECRET_MASK_MIN_LENGTH = 12

DEFINITIONS: tuple[ParameterDefinition, ...] = (
    ParameterDefinition("vllm_default_version", "string", pattern=_VERSION_PATTERN),
    ParameterDefinition("deploy_port_min", "int", minimum=1024, maximum=65535),
    ParameterDefinition("deploy_port_max", "int", minimum=1024, maximum=65535),
    ParameterDefinition("deploy_health_timeout_seconds", "int", minimum=60, maximum=86400),
    ParameterDefinition("session_ttl_hours", "int", minimum=1, maximum=8760),
    ParameterDefinition("hf_token", "secret", pattern=_TOKEN_PATTERN, max_length=512),
    ParameterDefinition("modelscope_token", "secret", pattern=_TOKEN_PATTERN, max_length=512),
    ParameterDefinition("models_volume", "string", read_only=True),
    ParameterDefinition("docker_network", "string", read_only=True),
)
_BY_KEY = {d.key: d for d in DEFINITIONS}


class ParameterValidationError(Exception):
    def __init__(self, fields: dict[str, dict]) -> None:
        super().__init__("invalid parameters")
        self.fields = fields


def _field_error(key: str, params: dict | None = None) -> dict:
    return {"key": key, "params": params or {}}


def _check(definition: ParameterDefinition, value: object) -> dict | None:
    if definition.type == "int":
        if not isinstance(value, int) or isinstance(value, bool):
            return _field_error(i18n_keys.SETTINGS_NOT_INTEGER)
        if not definition.minimum <= value <= definition.maximum:
            return _field_error(
                i18n_keys.SETTINGS_OUT_OF_RANGE,
                {"min": definition.minimum, "max": definition.maximum},
            )
        return None
    if not isinstance(value, str) or (
        definition.pattern is not None and definition.pattern.fullmatch(value) is None
    ) or (definition.max_length is not None and len(value) > definition.max_length):
        return _field_error(i18n_keys.SETTINGS_INVALID_FORMAT)
    return None


def mask_secret(value: str) -> str:
    if not value:
        return ""
    if len(value) < _SECRET_MASK_MIN_LENGTH:
        return _SECRET_MASK
    return value[:_SECRET_MASK_VISIBLE] + _SECRET_MASK + value[-_SECRET_MASK_VISIBLE:]


def _parse(db: Session, definition: ParameterDefinition, raw: str) -> int | str | None:
    value: int | str = raw
    if definition.type == "int":
        try:
            value = int(raw)
        except ValueError:
            return None
    elif definition.type == "secret":
        try:
            value = crypto.decrypt_token(db, raw)
        except InvalidToken:
            return None
    return None if _check(definition, value) else value


def _db_values(db: Session) -> dict[str, int | str]:
    tunable = [d.key for d in DEFINITIONS if not d.read_only]
    rows = db.scalars(select(Setting).where(Setting.key.in_(tunable))).all()
    values = {}
    for row in rows:
        parsed = _parse(db, _BY_KEY[row.key], row.value)
        if parsed is not None:
            values[row.key] = parsed
    return values


def effective_settings(db: Session, settings: Settings) -> Settings:
    return settings.model_copy(update=_db_values(db))


def get_effective_settings(
    db: Session = Depends(get_db), settings: Settings = Depends(get_settings)
) -> Settings:
    return effective_settings(db, settings)


def session_ttl_seconds(db: Session, settings: Settings) -> int:
    return effective_settings(db, settings).session_ttl_hours * 3600


def list_parameters(db: Session, settings: Settings) -> list[dict]:
    db_values = _db_values(db)
    effective = settings.model_copy(update=db_values)
    result = []
    for d in DEFINITIONS:
        if d.key in db_values:
            source = "db"
        elif d.key in settings.model_fields_set:
            source = "env"
        else:
            source = "default"
        value = getattr(effective, d.key)
        result.append({
            "key": d.key,
            "type": d.type,
            "value": mask_secret(value) if d.type == "secret" else value,
            "default": Settings.model_fields[d.key].default,
            "source": source,
            "read_only": d.read_only,
            "min": d.minimum,
            "max": d.maximum,
        })
    return result


def update_parameters(db: Session, settings: Settings, values: dict[str, object]) -> None:
    fields: dict[str, dict] = {}
    for key, value in values.items():
        definition = _BY_KEY.get(key)
        if definition is None:
            fields[key] = _field_error(i18n_keys.SETTINGS_UNKNOWN_KEY)
        elif definition.read_only:
            fields[key] = _field_error(i18n_keys.SETTINGS_READ_ONLY)
        elif error := _check(definition, value):
            fields[key] = error

    port_keys = ("deploy_port_min", "deploy_port_max")
    if not fields and any(k in values for k in port_keys):
        current = effective_settings(db, settings)
        port_min = values.get("deploy_port_min", current.deploy_port_min)
        port_max = values.get("deploy_port_max", current.deploy_port_max)
        target = "deploy_port_min" if "deploy_port_min" in values else "deploy_port_max"
        if port_min >= port_max:
            fields[target] = _field_error(i18n_keys.SETTINGS_PORT_RANGE_INVERTED)
        else:
            in_use = sorted(
                p for p in _db_used_ports(db)
                if current.deploy_port_min <= p <= current.deploy_port_max
                and not port_min <= p <= port_max
            )
            if in_use:
                fields[target] = _field_error(
                    i18n_keys.SETTINGS_PORT_RANGE_EXCLUDES_DEPLOYMENTS,
                    {"ports": ", ".join(str(p) for p in in_use)},
                )

    if fields:
        raise ParameterValidationError(fields)
    for key, value in values.items():
        row = db.get(Setting, key)
        if _BY_KEY[key].type == "secret":
            if value == "":
                if row is not None:
                    db.delete(row)
                continue
            value = crypto.encrypt_token(db, value)
        if row is None:
            db.add(Setting(key=key, value=str(value)))
        else:
            row.value = str(value)
    db.commit()
