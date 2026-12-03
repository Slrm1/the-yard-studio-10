"""Bison Guide robot backend (FastAPI).

Run:  python -m uvicorn app:app --host 127.0.0.1 --port 8000
Every handler returns immediately; the RobotController's worker thread does the
Bluetooth work. Poll GET /api/robot/status to see the result.
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from config import ConfigStore
from controller import RejectedCommand, RobotController

ScenarioId = Literal["safe_walk", "active_threat", "severe_weather", "medical_emergency", "hazardous_spill"]


class ConnectRequest(BaseModel):
    mode: Literal["physical", "simulation"] = "physical"


class ScenarioRequest(BaseModel):
    scenario: ScenarioId


def create_app(controller: RobotController | None = None) -> FastAPI:
    holder: dict[str, RobotController] = {}

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        holder["c"] = controller or RobotController(ConfigStore())
        yield
        holder["c"].shutdown()

    app = FastAPI(title="Bison Guide robot backend", version="1.0.0", lifespan=lifespan)

    # Local development origins (any port on localhost / 127.0.0.1). Add more with
    # ROBOT_CORS_ORIGINS="http://192.168.1.20:8080,http://other:3000".
    extra = [o.strip() for o in os.environ.get("ROBOT_CORS_ORIGINS", "").split(",") if o.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=r"https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?",
        allow_origins=extra,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type"],
    )

    def ctrl() -> RobotController:
        return holder["c"]

    def respond(fn, *args) -> JSONResponse:
        c = ctrl()
        try:
            message = fn(*args)
            return JSONResponse({"ok": True, "message": message, "status": c.status()})
        except RejectedCommand as e:
            return JSONResponse({"ok": False, "message": str(e), "status": c.status()}, status_code=409)

    @app.get("/health")
    def health():
        return {"ok": True, "service": "bison-guide-robot"}

    @app.get("/api/robot/status")
    def status():
        return ctrl().status()

    @app.get("/api/robot/logs")
    def logs(limit: int = Query(50, ge=1, le=200)):
        return {"logs": ctrl().logs(limit)}

    @app.post("/api/robot/connect")
    def connect(body: ConnectRequest | None = None):
        return respond(ctrl().connect, (body or ConnectRequest()).mode)

    @app.post("/api/robot/disconnect")
    def disconnect():
        return respond(ctrl().disconnect)

    @app.post("/api/robot/scenario")
    def scenario(body: ScenarioRequest):
        return respond(ctrl().run_scenario, body.scenario)

    @app.post("/api/robot/stop")
    def stop():
        return respond(ctrl().stop)

    @app.post("/api/robot/reset")
    def reset():
        return respond(ctrl().reset)

    @app.post("/api/robot/confirm-arrival")
    def confirm_arrival():
        return respond(ctrl().confirm_arrival)

    return app


app = create_app()
