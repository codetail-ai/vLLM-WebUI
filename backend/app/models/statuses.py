from enum import StrEnum


class DownloadStatus(StrEnum):
    PENDING = "pending"
    DOWNLOADING = "downloading"
    AWAITING_TOKEN = "awaiting_token"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELED = "canceled"
