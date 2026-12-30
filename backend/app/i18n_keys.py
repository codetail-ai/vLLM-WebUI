AUTH_ALREADY_INITIALIZED = "auth.already_initialized"
AUTH_INVALID_CREDENTIALS = "auth.invalid_credentials"
AUTH_INVALID_PASSWORD = "auth.invalid_password"
AUTH_NOT_INITIALIZED = "auth.not_initialized"
AUTH_PASSWORD_TOO_SHORT = "auth.password_too_short"
AUTH_TOO_MANY_ATTEMPTS = "auth.too_many_attempts"
AUTH_USERNAME_INVALID = "auth.username_invalid"

RECIPES_NOT_FOUND = "recipes.not_found"
RECIPES_CUSTOM_IN_USE = "recipes.custom.in_use"

MODELS_GATED = "models.gated"
MODELS_HUB_UNREACHABLE = "models.hub_unreachable"
MODELS_IN_USE = "models.in_use"
MODELS_INVALID_STATE = "models.invalid_state"
MODELS_LOCAL_MISSING_FILES = "models.local.missing_files"
MODELS_NOT_FOUND = "models.not_found"
MODELS_REPO_NOT_FOUND = "models.repo_not_found"
MODELS_SOURCE_UNAVAILABLE = "models.source_unavailable"
MODELS_VARIANT_NOT_FOUND = "models.variant_not_found"

DEPLOYMENTS_DELETE_FAILED = "deployments.delete_failed"
DEPLOYMENTS_INVALID_STATE = "deployments.invalid_state"
DEPLOYMENTS_NOT_FOUND = "deployments.not_found"
DEPLOYMENTS_OVERRIDE_INVALID = "deployments.override_invalid"
DEPLOYMENTS_REGENERATE_FAILED = "deployments.regenerate_failed"
DEPLOYMENTS_START_FAILED = "deployments.start_failed"
DEPLOYMENTS_STOP_FAILED = "deployments.stop_failed"
DEPLOYMENTS_VARIANT_NOT_FOUND = "deployments.variant_not_found"

PLAYGROUND_DEPLOYMENT_NOT_RUNNING = "playground.deployment_not_running"
PLAYGROUND_UPSTREAM_UNREACHABLE = "playground.upstream_unreachable"
PLAYGROUND_UPSTREAM_REJECTED = "playground.upstream_rejected"

BENCHMARKS_BUSY = "benchmarks.busy"
BENCHMARKS_CONTEXT_EXCEEDED = "benchmarks.context_exceeded"
BENCHMARKS_DEPLOYMENT_NOT_RUNNING = "benchmarks.deployment_not_running"
BENCHMARKS_DOCKER_UNAVAILABLE = "benchmarks.docker_unavailable"
BENCHMARKS_INVALID_STATE = "benchmarks.invalid_state"
BENCHMARKS_NOT_FOUND = "benchmarks.not_found"

SETTINGS_INVALID = "settings.invalid"
SETTINGS_INVALID_FORMAT = "settings.invalid_format"
SETTINGS_NOT_INTEGER = "settings.not_integer"
SETTINGS_OUT_OF_RANGE = "settings.out_of_range"
SETTINGS_PORT_RANGE_EXCLUDES_DEPLOYMENTS = "settings.port_range_excludes_deployments"
SETTINGS_PORT_RANGE_INVERTED = "settings.port_range_inverted"
SETTINGS_READ_ONLY = "settings.read_only"
SETTINGS_UNKNOWN_KEY = "settings.unknown_key"

VRAM_INSUFFICIENT = "deployments.error.vram_insufficient"
PORT_CONFLICT = "deployments.error.port_conflict"
CONTAINER_NAME_CONFLICT = "deployments.error.container_name_conflict"
MODEL_FILES_MISSING = "deployments.error.model_files_missing"
IMAGE_PULL_FAILED = "deployments.error.image_pull_failed"
CONTAINER_EXITED = "deployments.error.container_exited"
RUNTIME_OOM = "deployments.error.runtime_oom"
RUNTIME_EXIT = "deployments.error.runtime_exit"
HEALTH_TIMEOUT = "deployments.error.health_timeout"
DOCKER_UNAVAILABLE = "deployments.error.docker_unavailable"
KV_CACHE_INSUFFICIENT = "deployments.error.kv_cache_insufficient"
ARCHITECTURE_UNSUPPORTED = "deployments.error.architecture_unsupported"
UNKNOWN_ARGUMENT = "deployments.error.unknown_argument"
MODEL_ACCESS_DENIED = "deployments.error.model_access_denied"
CUDA_DRIVER_INSUFFICIENT = "deployments.error.cuda_driver_insufficient"
SMOKE_FAILED = "deployments.error.smoke_failed"

DOWNLOAD_ACCESS_DENIED = "access_denied"
DOWNLOAD_DISK_FULL = "disk_full"
DOWNLOAD_DISK_UNWRITABLE = "disk_unwritable"
DOWNLOAD_NETWORK_INTERRUPTED = "network_interrupted"
DOWNLOAD_STALLED = "stalled"

DRIVER_MISSING_KEY = "hardware.no_gpu.driver_missing"
NVML_ERROR_KEY = "hardware.no_gpu.nvml_error"
VRAM_REASON_KEY = "recipes.incompatible.vram"
DEPLOY_WARNING_IMAGE_NOT_LOCAL = "deploy.warnings.image_not_local"
DEPLOY_WARNING_VRAM_OVER_FREE = "deploy.warnings.vram_over_free"


API_ERROR_KEYS = frozenset({
    AUTH_ALREADY_INITIALIZED,
    AUTH_INVALID_CREDENTIALS,
    AUTH_INVALID_PASSWORD,
    AUTH_NOT_INITIALIZED,
    AUTH_PASSWORD_TOO_SHORT,
    AUTH_TOO_MANY_ATTEMPTS,
    AUTH_USERNAME_INVALID,
    RECIPES_NOT_FOUND,
    RECIPES_CUSTOM_IN_USE,
    MODELS_GATED,
    MODELS_HUB_UNREACHABLE,
    MODELS_IN_USE,
    MODELS_INVALID_STATE,
    MODELS_LOCAL_MISSING_FILES,
    MODELS_NOT_FOUND,
    MODELS_REPO_NOT_FOUND,
    MODELS_SOURCE_UNAVAILABLE,
    MODELS_VARIANT_NOT_FOUND,
    DEPLOYMENTS_DELETE_FAILED,
    DEPLOYMENTS_INVALID_STATE,
    DEPLOYMENTS_NOT_FOUND,
    DEPLOYMENTS_OVERRIDE_INVALID,
    DEPLOYMENTS_REGENERATE_FAILED,
    DEPLOYMENTS_START_FAILED,
    DEPLOYMENTS_STOP_FAILED,
    DEPLOYMENTS_VARIANT_NOT_FOUND,
    PLAYGROUND_DEPLOYMENT_NOT_RUNNING,
    PLAYGROUND_UPSTREAM_UNREACHABLE,
    PLAYGROUND_UPSTREAM_REJECTED,
    BENCHMARKS_BUSY,
    BENCHMARKS_CONTEXT_EXCEEDED,
    BENCHMARKS_DEPLOYMENT_NOT_RUNNING,
    BENCHMARKS_DOCKER_UNAVAILABLE,
    BENCHMARKS_INVALID_STATE,
    BENCHMARKS_NOT_FOUND,
    SETTINGS_INVALID,
    SETTINGS_INVALID_FORMAT,
    SETTINGS_NOT_INTEGER,
    SETTINGS_OUT_OF_RANGE,
    SETTINGS_PORT_RANGE_EXCLUDES_DEPLOYMENTS,
    SETTINGS_PORT_RANGE_INVERTED,
    SETTINGS_READ_ONLY,
    SETTINGS_UNKNOWN_KEY,
})

DEPLOYMENT_ERROR_KEYS = frozenset({
    VRAM_INSUFFICIENT,
    PORT_CONFLICT,
    CONTAINER_NAME_CONFLICT,
    MODEL_FILES_MISSING,
    IMAGE_PULL_FAILED,
    CONTAINER_EXITED,
    RUNTIME_OOM,
    RUNTIME_EXIT,
    HEALTH_TIMEOUT,
    DOCKER_UNAVAILABLE,
    KV_CACHE_INSUFFICIENT,
    ARCHITECTURE_UNSUPPORTED,
    UNKNOWN_ARGUMENT,
    MODEL_ACCESS_DENIED,
    CUDA_DRIVER_INSUFFICIENT,
    SMOKE_FAILED,
})

RAW_KEYS = frozenset({
    DRIVER_MISSING_KEY,
    NVML_ERROR_KEY,
    VRAM_REASON_KEY,
    DEPLOY_WARNING_IMAGE_NOT_LOCAL,
    DEPLOY_WARNING_VRAM_OVER_FREE,
})

DOWNLOAD_FAIL_REASON_KEYS = frozenset({
    DOWNLOAD_ACCESS_DENIED,
    DOWNLOAD_DISK_FULL,
    DOWNLOAD_DISK_UNWRITABLE,
    DOWNLOAD_NETWORK_INTERRUPTED,
    DOWNLOAD_STALLED,
})
