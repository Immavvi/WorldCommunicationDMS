"""Sign-in attempt limiter: too many failures for one e-mail pause further attempts.

State is kept in this process only, which is enough for the single-server deployment. Failures
for unknown e-mails count too, so the limiter does not reveal which accounts exist.
"""

import time
from collections import defaultdict, deque

MAX_FAILURES = 10
WINDOW_SECONDS = 15 * 60

_failures: dict[str, deque[float]] = defaultdict(deque)


def _recent(key: str, now: float) -> deque[float]:
    attempts = _failures[key]
    while attempts and now - attempts[0] > WINDOW_SECONDS:
        attempts.popleft()
    return attempts


def seconds_until_allowed(key: str) -> int:
    """0 when a sign-in may be tried, else how many seconds the caller must wait."""
    now = time.monotonic()
    attempts = _recent(key.lower(), now)
    if len(attempts) < MAX_FAILURES:
        return 0
    return int(WINDOW_SECONDS - (now - attempts[0])) + 1


def record_failure(key: str) -> None:
    now = time.monotonic()
    _recent(key.lower(), now).append(now)


def clear(key: str) -> None:
    _failures.pop(key.lower(), None)


def reset_all() -> None:
    _failures.clear()
