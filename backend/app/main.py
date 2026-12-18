import logging

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError, IntegrityError

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.db_errors import database_error_handler
from app.core.errors import AppError, app_error_handler


def create_application() -> FastAPI:
    settings = get_settings()
    application = FastAPI(title=settings.app_name, version="0.1.0")
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_allow_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
        expose_headers=["Content-Disposition"],  # lets the browser read the download name
    )
    application.add_exception_handler(AppError, app_error_handler)
    application.add_exception_handler(IntegrityError, database_error_handler)
    application.add_exception_handler(DataError, database_error_handler)

    @application.exception_handler(RequestValidationError)
    async def validation_error_handler(_, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "validation_error",
                    "message": "Request validation failed.",
                    "details": jsonable_encoder(exc.errors()),
                }
            },
        )

    @application.exception_handler(Exception)
    async def unexpected_error_handler(request: Request, exc: Exception) -> JSONResponse:
        # Last resort: a readable JSON reply (the browser would otherwise report only
        # "Failed to fetch" because error pages from this layer carry no CORS headers).
        logging.getLogger("wcdms").exception(
            "Unhandled error on %s %s", request.method, request.url.path
        )
        headers = {}
        origin = request.headers.get("origin")
        if origin and origin in settings.cors_allow_origins:
            headers["Access-Control-Allow-Origin"] = origin
            headers["Vary"] = "Origin"
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": "internal_error",
                    "message": "Something went wrong on the server. Nothing was saved; please try "
                    "again, and tell the administrator if it keeps happening.",
                    "details": None,
                }
            },
            headers=headers,
        )

    application.include_router(api_router, prefix=settings.api_v1_prefix)
    return application


app = create_application()
