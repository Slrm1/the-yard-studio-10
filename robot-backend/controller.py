"""RobotController: one worker thread owns the robot connection.

* API handlers never touch Bluetooth. They validate, record the request and
  queue a command, then return immediately.
* Interrupting commands (scenario, stop, reset, disconnect) bump a generation
  counter. A running scenario checks the counter between every robot command
  and every 30 ms while waiting, so it stops within one Bluetooth round-trip.
  Queued scenarios from an older generation are skipped, so scenarios never
  overlap and Bluetooth commands never compete.
"""

from __future__ import annotations

import math
import queue
import threading
import time
from collections import deque
from dataclasses import dataclass
from datetime import datetime
from typing import Callable

from audio import Speaker
from config import ConfigStore, Lighting, RobotConfig
from drivers import RobotDriver, SimulatedDriver, SpheroDriver

SCENARIOS = ("safe_walk", "active_threat", "severe_weather", "medical_emergency", "hazardous_spill")
EMERGENCIES = {"active_threat", "severe_weather", "medical_emergency", "hazardous_spill"}

TITLES = {
    "safe_walk": "Safe Walk Escort",
    "active_threat": "Active Threat",
    "severe_weather": "Severe Weather",
    "medical_emergency": "Medical Emergency",
    "hazardous_spill": "Hazardous Material Spill",
}

TURN_SETTLE = 0.3  # seconds to let the robot face a new heading before rolling


@dataclass(frozen=True)
class Plan:
    light: str
    sound: str
    route: str | None
    final: str  # activity text when finished


PLANS = {
    "safe_walk": Plan("safe_walk", "safe_walk", "safe_walk",
                      "Escort route finished. Waiting for the student to confirm arrival in the app."),
    "active_threat": Plan("active_threat", "active_threat", None,
                          "Alert active: check the companion app and follow official campus guidance."),
    "severe_weather": Plan("severe_weather", "severe_weather", "shelter",
                           "Shelter-guidance route demonstration finished. Follow building staff instructions."),
    "medical_emergency": Plan("medical_emergency", "medical_emergency", "medical",
                              "Robot at demonstration point. Keep the area clear for responders."),
    "hazardous_spill": Plan("hazardous_spill", "hazardous_spill", "hazard",
                            "Robot moved away from the simulated hazard. Avoid the affected area."),
}


class Cancelled(Exception):
    pass


class RejectedCommand(Exception):
    """Raised by submit helpers when a command cannot be accepted right now."""


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="milliseconds")


class LightRunner:
    """Turns a Lighting pattern into timed LED commands, driven by the worker's waits."""

    PULSE_STEP = 0.2  # seconds between LED updates while pulsing (~5 commands/s)

    def __init__(self, ctrl: "RobotController", spec: Lighting):
        self.ctrl, self.spec = ctrl, spec
        self.start = time.monotonic()
        self.last_sent = None
        self.last_at = 0.0
        self.done = False
        ctrl._set_led_state(spec)
        self.tick(force=True)

    def finished_pattern(self) -> bool:
        return self.spec.seconds > 0 and time.monotonic() - self.start >= self.spec.seconds

    def tick(self, force: bool = False) -> None:
        spec = self.spec
        if self.done:
            return
        elapsed = time.monotonic() - self.start
        if spec.pattern == "steady" or len(spec.colors) == 1:
            color = spec.colors[0]
        elif self.finished_pattern():
            # Pattern time is over: hold the main color steady.
            color = spec.colors[0]
            self.done = True
            self.ctrl._set_led_state(Lighting("steady", (color,)))
        elif spec.pattern == "flash":
            color = spec.colors[int(elapsed / spec.period) % len(spec.colors)]
        else:  # pulse: smooth cosine between the first two colors
            if not force and time.monotonic() - self.last_at < self.PULSE_STEP:
                return
            a, b = spec.colors[0], spec.colors[1]
            t = (1 - math.cos(math.pi * elapsed / spec.period)) / 2
            color = tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))
        if force or color != self.last_sent:
            self.ctrl._led(color)
            self.last_sent, self.last_at = color, time.monotonic()


class RobotController:
    def __init__(self, config: ConfigStore, speaker: Speaker | None = None,
                 physical_factory: Callable[[], RobotDriver] = SpheroDriver):
        self.config = config
        self.speaker = speaker or Speaker()
        self.physical_factory = physical_factory
        self.driver: RobotDriver | None = None
        self._lock = threading.RLock()
        self._gen = 0
        self._queue: queue.Queue = queue.Queue()
        self._logs: deque = deque(maxlen=200)
        self._log_seq = 0
        self._state = self._blank_state()
        self._worker = threading.Thread(target=self._run, daemon=True, name="robot-worker")
        self._worker.start()

    # ------------------------------------------------------------------ state
    @staticmethod
    def _blank_state() -> dict:
        return {
            "connection": "disconnected",  # disconnected | connecting | connected | error
            "mode": None,                   # physical | simulation | None
            "execution": "idle",            # idle | running | completed | stopped | error
            "scenario": None,
            "scenario_title": None,
            "is_emergency": False,
            "activity": "Robot not connected.",
            "led": {"pattern": "off", "colors": [[0, 0, 0]], "period": 0.0, "color": [0, 0, 0]},
            "motion": {"moving": False, "heading": 0, "speed": 0},
            "progress": {"step": 0, "total": 0, "label": "", "percent": 0},
            "awaiting_arrival_confirmation": False,
            "arrival_confirmed": False,
            "error": None,
            "last_command": None,
            "updated_at": now_iso(),
        }

    def _update(self, **changes) -> None:
        with self._lock:
            self._state.update(changes)
            self._state["updated_at"] = now_iso()

    def status(self) -> dict:
        with self._lock:
            s = dict(self._state)
            s["physical_connected"] = s["connection"] == "connected" and s["mode"] == "physical"
            s["log_seq"] = self._log_seq
            s["audio_available"] = self.speaker.available
            s["busy"] = not self._queue.empty()
            return s

    def logs(self, limit: int = 50) -> list[dict]:
        with self._lock:
            return list(self._logs)[-limit:][::-1]

    def log(self, message: str, level: str = "info", command: str | None = None) -> None:
        with self._lock:
            self._log_seq += 1
            self._logs.append({"id": self._log_seq, "at": now_iso(), "level": level, "message": message, "command": command})

    def _record_command(self, name: str, result: str, message: str) -> None:
        self._update(last_command={"name": name, "at": now_iso(), "result": result, "message": message})

    # ------------------------------------------------------- public commands
    def _submit(self, name: str, interrupt: bool, *args) -> None:
        with self._lock:
            if interrupt:
                self._gen += 1
            gen = self._gen
        self._queue.put((name, args, gen))

    def connect(self, mode: str) -> str:
        with self._lock:
            if self._state["connection"] in ("connected", "connecting"):
                raise RejectedCommand(f"Already {self._state['connection']} ({self._state['mode']} mode). Disconnect first.")
            label = "Starting simulation mode" if mode == "simulation" else "Connecting to the robot over Bluetooth"
            self._update(connection="connecting", mode=mode, error=None, activity=f"{label}…")
            self._record_command("connect", "pending", label)
        self.log(f"{label} requested.", command="connect")
        self._submit("connect", False, mode)
        return label

    def disconnect(self) -> str:
        with self._lock:
            if self._state["connection"] == "disconnected":
                raise RejectedCommand("The robot is already disconnected.")
            self._record_command("disconnect", "pending", "Disconnecting")
        self.speaker.stop()
        self.log("Disconnect requested.", command="disconnect")
        self._submit("disconnect", True)
        return "Disconnecting"

    def run_scenario(self, scenario: str) -> str:
        if scenario not in SCENARIOS:
            raise RejectedCommand(f"Unknown scenario '{scenario}'.")
        with self._lock:
            if self._state["connection"] != "connected":
                raise RejectedCommand("Connect the robot, or start simulation mode, before running a scenario.")
            title = TITLES[scenario]
            self._update(scenario=scenario, scenario_title=title, is_emergency=scenario in EMERGENCIES,
                         execution="running", activity=f"Starting {title}…", error=None,
                         awaiting_arrival_confirmation=False, arrival_confirmed=False,
                         progress={"step": 0, "total": 0, "label": "Starting", "percent": 0})
            self._record_command(scenario, "pending", f"Start {title}")
        if scenario in EMERGENCIES:
            self.speaker.stop()  # emergencies cut off any previous sound at once
        self.log(f"{title} requested.", command=scenario)
        self._submit("scenario", True, scenario)
        return f"Starting {title}"

    def stop(self) -> str:
        """Always accepted, even while connecting or running."""
        self.speaker.stop()  # sound stops immediately, before the worker gets the command
        self._record_command("stop", "pending", "Stop requested")
        self.log("Stop requested.", level="warning", command="stop")
        self._submit("stop", True)
        return "Stopping"

    def reset(self) -> str:
        self.speaker.stop()
        self._record_command("reset", "pending", "Reset to standby requested")
        self.log("Reset to standby requested.", command="reset")
        self._submit("reset", True)
        return "Resetting to standby"

    def confirm_arrival(self) -> str:
        with self._lock:
            if not self._state["awaiting_arrival_confirmation"]:
                raise RejectedCommand("There is no finished Safe Walk waiting for arrival confirmation.")
            self._record_command("confirm_arrival", "pending", "Arrival confirmation")
        self.log("Student confirmed arrival in the app.", level="success", command="confirm_arrival")
        self._submit("confirm_arrival", False)
        return "Arrival confirmed"

    def shutdown(self) -> None:
        self._submit("stop", True)
        self._submit("disconnect", True)
        self._queue.put(None)
        self._worker.join(15)

    # ----------------------------------------------------------- worker side
    def _run(self) -> None:
        while True:
            item = self._queue.get()
            if item is None:
                return
            name, args, gen = item
            try:
                getattr(self, f"_do_{name}")(gen, *args)
            except Cancelled:
                pass  # the interrupting command logs its own result
            except Exception as e:  # never let the worker die
                self._fail(name, e)

    def _fail(self, name: str, e: Exception) -> None:
        msg = f"{type(e).__name__}: {e}" if str(e) else type(e).__name__
        self.log(f"{name} failed: {msg}", level="error", command=name)
        self._record_command(name, "error", msg)
        self._update(execution="error", error=msg, activity="Command failed. Press Stop or Reset, or reconnect.",
                     motion={"moving": False, "heading": 0, "speed": 0})

    def _check(self, gen: int) -> None:
        if gen != self._gen:
            raise Cancelled

    def _hold(self, gen: int, seconds: float, light: LightRunner | None = None) -> None:
        end = time.monotonic() + seconds
        while True:
            self._check(gen)
            if light:
                light.tick()
                self._check(gen)
            remaining = end - time.monotonic()
            if remaining <= 0:
                return
            time.sleep(min(0.03, remaining))

    # robot primitives (worker thread only)
    def _led(self, color) -> None:
        if self.driver:
            self.driver.set_led(tuple(color))
        with self._lock:
            led = dict(self._state["led"])
            led["color"] = list(color)
            self._state["led"] = led

    def _set_led_state(self, spec: Lighting) -> None:
        with self._lock:
            led = dict(self._state["led"])
            led.update(pattern=spec.pattern if len(spec.colors) > 1 else "steady",
                       colors=[list(c) for c in spec.colors], period=spec.period)
            self._state["led"] = led

    def _halt(self) -> None:
        if self.driver:
            self.driver.halt()
        self._update(motion={"moving": False, "heading": self._state["motion"]["heading"], "speed": 0})

    def _steady(self, color) -> None:
        self._set_led_state(Lighting("steady", (tuple(color),)))
        self._led(color)

    # commands
    def _do_connect(self, gen: int, mode: str) -> None:
        err = self.config.reload()
        if err:
            self.log(f"Config not reloaded (using last good settings): {err}", level="warning")
        cfg = self.config.current
        driver = SimulatedDriver() if mode == "simulation" else self.physical_factory()
        try:
            driver.connect(cfg, self._on_lost, lambda m: self.log(m, command="connect"))
        except Exception as e:
            msg = str(e) or type(e).__name__
            self.driver = None
            self.log(msg, level="error", command="connect")
            self._record_command("connect", "error", msg)
            self._update(connection="error", error=msg, execution="idle",
                         activity="Connection failed. Check the robot and press Connect again.")
            return
        self.driver = driver
        what = "Simulation mode started (no physical robot)" if mode == "simulation" else f"Connected to {cfg.device_name}"
        self.log(what + ".", level="success", command="connect")
        self._record_command("connect", "ok", what)
        self._update(connection="connected", mode=mode, error=None, execution="idle",
                     scenario=None, scenario_title=None, is_emergency=False,
                     activity="Standby: steady blue. Choose a scenario.")
        self._steady(cfg.light("standby").colors[0])

    def _on_lost(self, message: str) -> None:
        """Called from the Bluetooth thread when the link drops unexpectedly."""
        with self._lock:
            if self._state["connection"] != "connected" or self._state["mode"] != "physical":
                return  # a failed connect attempt reports its own error
            self._gen += 1
        self.speaker.stop()
        self.log(message + " Press Connect to try again.", level="error", command="connect")
        self._update(connection="error", error=message, execution="error",
                     activity="Connection lost. Press Connect to reconnect.",
                     motion={"moving": False, "heading": 0, "speed": 0})
        self._queue.put(("cleanup_lost", (), self._gen))

    def _do_cleanup_lost(self, gen: int) -> None:
        driver, self.driver = self.driver, None
        if driver:
            try:
                driver.disconnect()
            except Exception:
                pass

    def _do_disconnect(self, gen: int) -> None:
        driver, self.driver = self.driver, None
        if driver:
            try:
                driver.halt()
            except Exception:
                pass
            driver.disconnect()
        self.log("Disconnected.", level="success", command="disconnect")
        self._record_command("disconnect", "ok", "Disconnected")
        state = self._blank_state()
        state["last_command"] = self._state["last_command"]
        with self._lock:
            self._state = state

    def _do_stop(self, gen: int) -> None:
        self.speaker.stop()
        if not self.driver:
            self._record_command("stop", "ok", "Nothing to stop: robot not connected")
            self.log("Stop: no robot connected, nothing was moving.", command="stop")
            return
        self._halt()
        self._steady(self.config.current.light("stopped").colors[0])
        with self._lock:
            was_running = self._state["execution"] == "running"
        self._update(execution="stopped", awaiting_arrival_confirmation=False,
                     activity="Stopped. Movement, lights and sound cancelled. Press Reset to return to standby.")
        self._record_command("stop", "ok", "Robot stopped")
        self.log("Robot stopped" + (" (scenario cancelled)." if was_running else "."), level="success", command="stop")

    def _do_reset(self, gen: int) -> None:
        self.speaker.stop()
        connected = self.driver is not None
        if connected:
            self._halt()
            self._steady(self.config.current.light("standby").colors[0])
        self._update(execution="idle", scenario=None, scenario_title=None, is_emergency=False,
                     awaiting_arrival_confirmation=False, arrival_confirmed=False, error=None,
                     progress={"step": 0, "total": 0, "label": "", "percent": 0},
                     activity="Standby: steady blue. Choose a scenario." if connected else "Robot not connected.")
        self._record_command("reset", "ok", "Standby")
        self.log("Reset to standby (steady blue)." if connected else "Reset: interface cleared (robot not connected).",
                 level="success", command="reset")

    def _do_confirm_arrival(self, gen: int) -> None:
        if self.driver:
            self._steady(self.config.current.light("standby").colors[0])
        self._update(awaiting_arrival_confirmation=False, arrival_confirmed=True,
                     activity="Arrival confirmed by the student. Robot back to standby blue.")
        self._record_command("confirm_arrival", "ok", "Arrival confirmed")

    def _progress(self, step: int, total: int, label: str) -> None:
        self._update(progress={"step": step, "total": total, "label": label,
                               "percent": round(100 * step / total) if total else 0},
                     activity=label)

    def _do_scenario(self, gen: int, sid: str) -> None:
        self._check(gen)  # superseded by a newer command while queued
        if not self.driver:
            raise ConnectionError("Robot is not connected.")
        err = self.config.reload()
        if err:
            self.log(f"Config not reloaded (using last good settings): {err}", level="warning", command=sid)
        cfg: RobotConfig = self.config.current
        plan = PLANS[sid]
        legs = cfg.route(plan.route) if plan.route else ()
        total = 2 + len(legs) + (1 if sid == "safe_walk" else 0)
        step = 0

        # 1. Interrupt anything physical immediately.
        self._halt()
        self._check(gen)
        # 2. Light + sound.
        step += 1
        light = LightRunner(self, cfg.light(plan.light))
        played = self.speaker.play(cfg.sounds.get(plan.sound), cfg.volume, cfg.sounds_enabled)
        self._progress(step, total, f"{TITLES[sid]}: lights on" + (", sound playing" if played else ""))
        self.log(f"{TITLES[sid]} started: {light.spec.pattern} light" + (", sound on laptop" if played else ", no sound"),
                 command=sid)
        # 3. Movement legs, with the light pattern kept running between commands.
        for i, leg in enumerate(legs, 1):
            step += 1
            self._progress(step, total, f"Leg {i} of {len(legs)}: {leg.label}")
            heading = (leg.heading + cfg.heading_offset) % 360
            self.driver.drive(heading, 0)  # face the heading first
            self._update(motion={"moving": False, "heading": heading, "speed": 0})
            self._hold(gen, TURN_SETTLE, light)
            self.driver.drive(heading, leg.speed)
            self._update(motion={"moving": True, "heading": heading, "speed": leg.speed})
            self._hold(gen, leg.duration, light)
            self._halt()
            self._hold(gen, cfg.leg_pause, light)
        # 4. Let a timed flash pattern finish (e.g. active threat flashes for N seconds).
        if light.spec.seconds > 0:
            self._progress(step, total, plan.final)
            self._hold(gen, max(0.0, light.spec.seconds - (time.monotonic() - light.start)), light)
            light.tick()
        # 5. Safe walk: completion signal.
        if sid == "safe_walk":
            step += 1
            self._progress(step, total, "Route complete: flashing green")
            done = LightRunner(self, cfg.light("safe_walk_complete"))
            self.speaker.play(cfg.sounds.get("safe_walk_complete"), cfg.volume, cfg.sounds_enabled)
            self._hold(gen, done.spec.seconds or 3, done)
            self._steady(done.spec.colors[0])
        else:
            self._steady(light.spec.colors[0])
        step = total
        self._progress(step, total, plan.final)
        self._update(execution="completed", awaiting_arrival_confirmation=sid == "safe_walk")
        self._record_command(sid, "ok", f"{TITLES[sid]} completed")
        self.log(f"{TITLES[sid]} finished.", level="success", command=sid)
