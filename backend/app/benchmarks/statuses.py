from enum import StrEnum


class BenchmarkStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELED = "canceled"


ACTIVE_BENCHMARK_STATUSES = frozenset({BenchmarkStatus.QUEUED, BenchmarkStatus.RUNNING})


class AbortReason(StrEnum):
    TARGET_CHANGED = "target_changed"
    LOAD_GENERATOR_FAILED = "load_generator_failed"
    USER_ABORTED = "user_aborted"
    INTERRUPTED = "interrupted"
