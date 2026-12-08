from collections import defaultdict, deque
from time import monotonic

from fastapi import HTTPException, status


class SlidingWindowRateLimiter:
    """In-memory sliding-window rate limiter for authentication endpoints."""

    def __init__(self, max_attempts: int = 10, window_seconds: int = 60) -> None:
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._attempts: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str) -> None:
        """Record an attempt for key or raise 429 Too Many Requests if limit is exceeded."""
        now = monotonic()
        cutoff = now - self.window_seconds
        bucket = self._attempts[key]

        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= self.max_attempts:
            retry_after = max(1, int(self.window_seconds - (now - bucket[0])))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many login attempts. Please wait a moment and try again.",
                headers={"Retry-After": str(retry_after)},
            )

        bucket.append(now)

    def reset(self) -> None:
        """Clear tracked buckets (used in test isolation)."""
        self._attempts.clear()


login_rate_limiter = SlidingWindowRateLimiter(max_attempts=10, window_seconds=60)
