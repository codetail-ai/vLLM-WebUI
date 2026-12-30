from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app import i18n_keys
from app.config import Settings, get_settings
from app.db.session import get_db
from app.parameters import service

router = APIRouter(prefix="/api/settings")


@router.get("/parameters")
def list_parameters(
    db: Session = Depends(get_db), settings: Settings = Depends(get_settings)
) -> dict[str, list[dict]]:
    return {"parameters": service.list_parameters(db, settings)}


@router.put("/parameters", response_model=None)
def update_parameters(
    values: dict[str, object] = Body(),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, list[dict]] | JSONResponse:
    try:
        service.update_parameters(db, settings, values)
    except service.ParameterValidationError as exc:
        return JSONResponse(
            status_code=400,
            content={"detail": i18n_keys.SETTINGS_INVALID, "fields": exc.fields},
        )
    return {"parameters": service.list_parameters(db, settings)}
