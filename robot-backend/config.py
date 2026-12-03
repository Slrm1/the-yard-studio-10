"""Loads and validates robot_config.toml.

The file is re-read at the start of every scenario so calibration edits take
effect without restarting. A broken file never crashes the backend: the last
good configuration is kept and the error is reported to the caller.
"""

from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

CONFIG_PATH = Path(os.environ.get("ROBOT_CONFIG", Path(__file__).with_name("robot_config.toml")))

MIN_FLASH_PERIOD = 0.35  # seconds per color step: keeps flashing under 3 per second

Color = tuple[int, int, int]


@dataclass(frozen=True)
class Leg:
    heading: int
    speed: int
    duration: float
    label: str


@dataclass(frozen=True)
class Lighting:
    pattern: str  # steady | flash | pulse
    colors: tuple[Color, ...]
    period: float = 0.5
    seconds: float = 0.0  # 0 = keep running until the scenario ends


@dataclass(frozen=True)
class Sound:
    notes: tuple[tuple[int, int], ...]
    repeat: int = 1


@dataclass(frozen=True)
class RobotConfig:
    device_name: str = "SK-8730"
    address: str = "E0:16:5D:AC:87:30"
    connect_timeout: float = 20.0
    scan_timeout: float = 8.0
    connect_attempts: int = 2
    normal_speed: int = 60
    emergency_speed: int = 90
    heading_offset: int = 0
    leg_pause: float = 0.4
    routes: dict[str, tuple[Leg, ...]] = field(default_factory=dict)
    lighting: dict[str, Lighting] = field(default_factory=dict)
    sounds_enabled: bool = True
    volume: float = 0.5
    sounds: dict[str, Sound] = field(default_factory=dict)

    def light(self, name: str) -> Lighting:
        return self.lighting.get(name) or DEFAULT_LIGHTS.get(name) or DEFAULT_LIGHTS["standby"]

    def route(self, name: str) -> tuple[Leg, ...]:
        return self.routes.get(name, ())


DEFAULT_LIGHTS = {
    "standby": Lighting("steady", ((0, 70, 255),)),
    "stopped": Lighting("steady", ((0, 0, 0),)),
}


class ConfigError(ValueError):
    pass


def _num(value, name: str, lo: float, hi: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ConfigError(f"{name} must be a number")
    if not lo <= value <= hi:
        raise ConfigError(f"{name} must be between {lo} and {hi} (got {value})")
    return value


def _color(value, name: str) -> Color:
    if not isinstance(value, list) or len(value) != 3:
        raise ConfigError(f"{name} must be [red, green, blue]")
    r, g, b = (int(_num(v, name, 0, 255)) for v in value)
    return (r, g, b)


def parse(data: dict) -> RobotConfig:
    bt = data.get("bluetooth", {})
    mv = data.get("movement", {})
    normal = int(_num(mv.get("normal_speed", 60), "movement.normal_speed", 0, 255))
    emergency = int(_num(mv.get("emergency_speed", 90), "movement.emergency_speed", 0, 255))

    def speed(value, name: str) -> int:
        if value == "normal":
            return normal
        if value == "emergency":
            return emergency
        return int(_num(value, name, 0, 255))

    routes: dict[str, tuple[Leg, ...]] = {}
    for rname, route in data.get("routes", {}).items():
        legs = []
        for i, leg in enumerate(route.get("legs", [])):
            where = f"routes.{rname}.legs[{i}]"
            legs.append(Leg(
                heading=int(_num(leg.get("heading", 0), f"{where}.heading", -360, 360)),
                speed=speed(leg.get("speed", "normal"), f"{where}.speed"),
                duration=float(_num(leg.get("duration", 1), f"{where}.duration", 0, 15)),
                label=str(leg.get("label", f"Leg {i + 1}")),
            ))
        routes[rname] = tuple(legs)

    lighting: dict[str, Lighting] = {}
    for lname, spec in data.get("lighting", {}).items():
        pattern = spec.get("pattern", "steady")
        if pattern not in ("steady", "flash", "pulse"):
            raise ConfigError(f"lighting.{lname}.pattern must be steady, flash or pulse")
        colors = tuple(_color(c, f"lighting.{lname}.colors") for c in spec.get("colors", []))
        if not colors:
            raise ConfigError(f"lighting.{lname}.colors needs at least one color")
        period = max(MIN_FLASH_PERIOD, float(_num(spec.get("period", 0.5), f"lighting.{lname}.period", 0, 10)))
        seconds = float(_num(spec.get("seconds", 0), f"lighting.{lname}.seconds", 0, 600))
        lighting[lname] = Lighting(pattern, colors, period, seconds)

    snd = data.get("sounds", {})
    sounds: dict[str, Sound] = {}
    for sname, spec in snd.items():
        if not isinstance(spec, dict):
            continue  # "enabled" / "volume"
        notes = tuple(
            (int(_num(n[0], f"sounds.{sname}", 0, 8000)), int(_num(n[1], f"sounds.{sname}", 0, 5000)))
            for n in spec.get("notes", [])
        )
        sounds[sname] = Sound(notes, int(_num(spec.get("repeat", 1), f"sounds.{sname}.repeat", 1, 10)))

    return RobotConfig(
        device_name=str(bt.get("device_name", "SK-8730")),
        address=str(bt.get("address", "E0:16:5D:AC:87:30")),
        connect_timeout=float(_num(bt.get("connect_timeout_seconds", 20), "bluetooth.connect_timeout_seconds", 1, 120)),
        scan_timeout=float(_num(bt.get("scan_timeout_seconds", 8), "bluetooth.scan_timeout_seconds", 1, 60)),
        connect_attempts=int(_num(bt.get("connect_attempts", 2), "bluetooth.connect_attempts", 1, 5)),
        normal_speed=normal,
        emergency_speed=emergency,
        heading_offset=int(_num(mv.get("heading_offset", 0), "movement.heading_offset", -360, 360)),
        leg_pause=float(_num(mv.get("pause_between_legs_seconds", 0.4), "movement.pause_between_legs_seconds", 0, 5)),
        routes=routes,
        lighting=lighting,
        sounds_enabled=bool(snd.get("enabled", True)),
        volume=float(_num(snd.get("volume", 0.5), "sounds.volume", 0, 1)),
        sounds=sounds,
    )


class ConfigStore:
    """Keeps the last good configuration; reload() returns an error message or None."""

    def __init__(self, path: Path = CONFIG_PATH):
        self.path = Path(path)
        self.current = RobotConfig()
        self._mtime: float | None = None
        err = self.reload(force=True)
        if err:
            raise ConfigError(err)

    def reload(self, force: bool = False) -> str | None:
        try:
            mtime = self.path.stat().st_mtime
            if not force and mtime == self._mtime:
                return None
            with self.path.open("rb") as f:
                self.current = parse(tomllib.load(f))
            self._mtime = mtime
            return None
        except (OSError, tomllib.TOMLDecodeError, ConfigError, TypeError, AttributeError) as e:
            return f"{self.path.name}: {e}"
