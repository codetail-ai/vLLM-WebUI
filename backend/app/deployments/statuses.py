from enum import StrEnum


class DeploymentStatus(StrEnum):
    PENDING = "pending"
    PULLING_IMAGE = "pulling_image"
    STARTING_CONTAINER = "starting_container"
    CHECKING_HEALTH = "checking_health"
    RUNNING = "running"
    STOPPING = "stopping"
    STOPPED = "stopped"
    FAILED = "failed"
    DELETED = "deleted"


PERSISTED_DEPLOYMENT_STATUSES = tuple(
    status for status in DeploymentStatus if status is not DeploymentStatus.DELETED
)
