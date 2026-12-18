from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from pwdlib import PasswordHash

from app.core.config import get_settings

password_hash = PasswordHash.recommended()


def validate_password(password: str) -> None:
    if len(password) < 12:
        raise ValueError("Password must contain at least 12 characters.")


def hash_password(password: str) -> str:
    validate_password(password)
    return password_hash.hash(password)


def verify_password(password: str, password_hash_value: str) -> bool:
    return password_hash.verify(password, password_hash_value)


def create_access_token(subject: str, extra_claims: dict[str, Any] | None = None) -> str:
    settings = get_settings()
    expires_at = datetime.now(UTC) + timedelta(minutes=settings.jwt_access_token_expire_minutes)
    payload: dict[str, Any] = {"sub": subject, "exp": expires_at, "type": "access"}
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(payload, settings.jwt_secret_key.get_secret_value(), settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    return jwt.decode(token, settings.jwt_secret_key.get_secret_value(), [settings.jwt_algorithm])


def check_new_password(password: str, current_hash: str | None = None) -> None:
    """Rejects passwords that are blank, trivially patterned, or unchanged from the current one."""
    from app.core.errors import AppError

    if not password.strip():
        raise AppError(422, "weak_password", "The password cannot be blank.")
    if password.isdigit() or len(set(password)) < 4:
        raise AppError(
            422,
            "weak_password",
            "Choose a stronger password: not only digits and not a repeated character.",
        )
    if current_hash and verify_password(password, current_hash):
        raise AppError(
            422, "password_unchanged", "The new password must be different from the current one."
        )
