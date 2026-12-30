import threading
import time

MAX_FAILURES = 10
WINDOW_SECONDS = 300


class TooManyAttemptsError(Exception):
    def __init__(self, retry_after: int) -> None:
        super().__init__(f"retry after {retry_after}s")
        self.retry_after = retry_after


class LoginThrottle:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._attempts: dict[str, list[float]] = {}

    def attempt(self, address: str) -> None:
        now = time.monotonic()
        with self._lock:
            self._attempts = {
                key: recent
                for key, times in self._attempts.items()
                if (recent := [t for t in times if now - t < WINDOW_SECONDS])
            }
            times = self._attempts.setdefault(address, [])
            if len(times) >= MAX_FAILURES:
                raise TooManyAttemptsError(max(1, round(times[0] + WINDOW_SECONDS - now)))
            times.append(now)

    def succeed(self, address: str) -> None:
        with self._lock:
            self._attempts.pop(address, None)
