import json
import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import i18n_keys
from app.config import Settings
from app.db.models import Deployment
from app.db.session import get_db
from app.deployments.statuses import DeploymentStatus
from app.hardware import processes
from app.hardware.service import detect_hardware
from app.metrics import collector, derive
from app.parameters.service import get_effective_settings

router = APIRouter()

RANGE_SECONDS = {"15m": 900, "1h": 3600}
Range = Literal["15m", "1h"]

GPU_FIELDS = ("utilization_pct", "vram_used_mb", "vram_total_mb", "temperature_c", "power_w")


class ServiceMetrics(BaseModel):
    deployment_id: str
    output_tps: float | None
    input_tps: float | None
    rps: float | None
    ttft_p95_ms: float | None
    waiting: float | None
    running: float | None
    kv_cache_pct: float | None
    sampled_at: int | None
    vram_used_gb: float | None = None
    vram_allocated_gb: float | None = None


class ServicesSummary(BaseModel):
    output_tps: float | None
    ttft_avg_ms: float | None


class ServicesMetricsOut(BaseModel):
    services: list[ServiceMetrics]
    summary: ServicesSummary


class SeriesOut(BaseModel):
    timestamps: list[int]
    series: dict[str, list[float | None]]


@router.get("/api/metrics/services")
def services_metrics(
    db: Session = Depends(get_db), settings: Settings = Depends(get_effective_settings)
) -> ServicesMetricsOut:
    rows = db.execute(
        select(Deployment.id, Deployment.container_id, Deployment.gpu_indices).where(
            Deployment.status == DeploymentStatus.RUNNING
        )
    ).all()
    ids = [row.id for row in rows]
    targets = [
        (row.id, row.container_id, json.loads(row.gpu_indices))
        for row in rows if row.container_id
    ]
    vram = processes.measure(settings, detect_hardware(settings), targets) if targets else {}
    services: list[ServiceMetrics] = []
    total_tps: float | None = None
    ttft_sum = ttft_count = 0.0
    for deployment_id in ids:
        samples = collector.service_samples(deployment_id)
        point = dict.fromkeys(derive.SERVICE_FIELDS)
        if samples:
            point = derive.service_point(samples, len(samples) - 1)
            totals = derive.ttft_totals(samples, len(samples) - 1)
            if totals is not None:
                ttft_sum += totals[0]
                ttft_count += totals[1]
        if point["output_tps"] is not None:
            total_tps = (total_tps or 0.0) + point["output_tps"]
        sampled_at = next((int(s.ts) for s in reversed(samples) if s.scrape is not None), None)
        measured = vram.get(deployment_id)
        services.append(ServiceMetrics(
            deployment_id=deployment_id,
            sampled_at=sampled_at,
            vram_used_gb=measured.used_gb if measured else None,
            vram_allocated_gb=measured.allocated_gb if measured else None,
            **{k: point[k] for k in ServiceMetrics.model_fields if k in point},
        ))
    return ServicesMetricsOut(
        services=services,
        summary=ServicesSummary(
            output_tps=total_tps,
            ttft_avg_ms=ttft_sum / ttft_count * 1000 if ttft_count > 0 else None,
        ),
    )


@router.get("/api/deployments/{deployment_id}/metrics")
def deployment_metrics(
    deployment_id: str, range: Range = "15m", db: Session = Depends(get_db)
) -> SeriesOut:
    if db.get(Deployment, deployment_id) is None:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND)
    since = time.time() - RANGE_SECONDS[range]
    return SeriesOut(**derive.service_series(collector.service_samples(deployment_id), since))


@router.get("/api/hardware/gpus/{index}/history")
def gpu_history(index: int, range: Range = "15m") -> SeriesOut:
    since = time.time() - RANGE_SECONDS[range]
    samples = [s for s in collector.gpu_samples(index) if s.ts >= since]
    return SeriesOut(
        timestamps=[int(s.ts) for s in samples],
        series={
            f: [getattr(s.gpu, f) if s.gpu is not None else None for s in samples]
            for f in GPU_FIELDS
        },
    )
