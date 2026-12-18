from datetime import UTC, datetime
from uuid import UUID

from app.core import rate_limit
from app.core.errors import AppError
from app.core.security import create_access_token, hash_password, verify_password
from app.models.auth import User
from app.repositories.user_repository import UserRepository

# Checked when the e-mail is unknown, so the response time does not reveal which accounts exist.
_DUMMY_HASH = hash_password("not-a-real-password")


class AuthenticationService:
    def __init__(self, repository: UserRepository) -> None:
        self.repository = repository

    async def authenticate(self, email: str, password: str) -> tuple[User, str]:
        wait = rate_limit.seconds_until_allowed(email)
        if wait:
            raise AppError(
                429,
                "too_many_attempts",
                f"Too many failed sign-in attempts. Try again in {wait // 60 + 1} minute(s).",
            )
        user = await self.repository.get_by_email(email)
        valid = verify_password(password, user.password_hash if user else _DUMMY_HASH)
        if user is None or not user.is_active or not valid:
            rate_limit.record_failure(email)
            await self.repository.add_audit_log(
                actor_user_id=user.id if user else None,
                action="login_failed",
                entity_id=user.id if user else UUID(int=0),
                new_value={"email": email.lower()},
            )
            # Keep the failure record even though the request ends in an error.
            await self.repository.session.commit()
            raise AppError(401, "invalid_credentials", "Invalid email or password.")
        rate_limit.clear(email)
        user.last_login_at = datetime.now(UTC)
        await self.repository.add_audit_log(
            actor_user_id=user.id, action="login", entity_id=user.id
        )
        token = create_access_token(str(user.id), {"tv": user.token_version})
        return user, token
