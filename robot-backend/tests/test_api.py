"""Backend tests that need no robot: simulation mode plus fake physical drivers.

Run from robot-backend/:  python -m unittest discover -s tests -v
"""

from __future__ import annotations

import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from app import create_app  # noqa: E402
from config import ConfigStore, MIN_FLASH_PERIOD  # noqa: E402
from controller import RobotController  # noqa: E402
from drivers import RobotDriver  # noqa: E402

FAST_CONFIG = """
[bluetooth]
connect_timeout_seconds = 1
connect_attempts = 1
[movement]
normal_speed = 50
emergency_speed = 80
heading_offset = 10
pause_between_legs_seconds = 0.05
[routes.safe_walk]
legs = [{ heading = 0, speed = "normal", duration = 0.1, label = "A" },
        { heading = 90, speed = "normal", duration = 0.1, label = "B" }]
[routes.shelter]
legs = [{ heading = 270, speed = "emergency", duration = 0.1, label = "S" }]
[routes.medical]
legs = [{ heading = 0, speed = 40, duration = 0.1, label = "M" }]
[routes.hazard]
legs = [{ heading = 180, speed = "normal", duration = 0.1, label = "H" }]
[lighting.standby]
colors = [[0, 70, 255]]
[lighting.safe_walk]
colors = [[0, 70, 255]]
[lighting.safe_walk_complete]
pattern = "flash"
colors = [[0, 220, 60], [0, 0, 0]]
period = 0.1
seconds = 0.4
[lighting.active_threat]
pattern = "flash"
colors = [[255, 0, 0], [0, 0, 0]]
period = 0.5
seconds = 0.8
[lighting.severe_weather]
pattern = "pulse"
colors = [[255, 190, 0], [60, 40, 0]]
period = 1.0
[lighting.medical_emergency]
pattern = "flash"
colors = [[150, 0, 255], [255, 255, 255]]
period = 0.6
seconds = 0.4
[lighting.hazardous_spill]
pattern = "flash"
colors = [[255, 100, 0], [0, 0, 0]]
period = 0.6
seconds = 0.4
[lighting.stopped]
colors = [[0, 0, 0]]
[sounds]
enabled = true
[sounds.safe_walk]
notes = [[784, 50]]
"""


class FakeSpeaker:
    available = True

    def __init__(self):
        self.played, self.stops = [], 0

    def play(self, sound, volume, enabled):
        if sound:
            self.played.append(sound)
        return bool(sound)

    def stop(self):
        self.stops += 1


class RecordingPhysical(RobotDriver):
    """Stands in for the SPRK+; records every command it receives."""

    physical = True

    def __init__(self, fail: bool = False):
        self.fail, self.commands = fail, []

    def connect(self, cfg, on_lost, log):
        self.on_lost = on_lost
        if self.fail:
            raise ConnectionError("Simulated Bluetooth timeout")

    def disconnect(self):
        self.commands.append(("disconnect",))

    def set_led(self, color):
        self.commands.append(("led", color))

    def drive(self, heading, speed):
        self.commands.append(("drive", heading, speed))

    def halt(self):
        self.commands.append(("halt",))


def wait_for(client, predicate, timeout=6.0):
    end = time.time() + timeout
    while time.time() < end:
        s = client.get("/api/robot/status").json()
        if predicate(s):
            return s
        time.sleep(0.02)
    raise AssertionError(f"timed out; last status: {s}")


class Base(unittest.TestCase):
    driver_factory = staticmethod(lambda: RecordingPhysical())

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        path = Path(self.tmp.name) / "cfg.toml"
        path.write_text(FAST_CONFIG, encoding="utf-8")
        self.cfg_path = path
        self.speaker = FakeSpeaker()
        self.drivers: list[RecordingPhysical] = []

        def factory():
            d = self.driver_factory()
            self.drivers.append(d)
            return d

        self.ctrl = RobotController(ConfigStore(path), speaker=self.speaker, physical_factory=factory)
        self.client = TestClient(create_app(self.ctrl))
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.tmp.cleanup()

    def connect(self, mode="simulation"):
        r = self.client.post("/api/robot/connect", json={"mode": mode})
        self.assertEqual(r.status_code, 200, r.text)
        return wait_for(self.client, lambda s: s["connection"] in ("connected", "error"))


class SimulationTests(Base):
    def test_health_and_initial_status(self):
        self.assertEqual(self.client.get("/health").json()["ok"], True)
        s = self.client.get("/api/robot/status").json()
        self.assertEqual(s["connection"], "disconnected")
        self.assertFalse(s["physical_connected"])
        for key in ("mode", "scenario", "execution", "led", "activity", "error", "last_command", "updated_at", "progress"):
            self.assertIn(key, s)

    def test_scenario_rejected_when_disconnected(self):
        r = self.client.post("/api/robot/scenario", json={"scenario": "safe_walk"})
        self.assertEqual(r.status_code, 409)
        self.assertFalse(r.json()["ok"])

    def test_unknown_scenario_is_422(self):
        self.connect()
        r = self.client.post("/api/robot/scenario", json={"scenario": "fire_drill"})
        self.assertEqual(r.status_code, 422)

    def test_simulation_never_reports_physical_connection(self):
        s = self.connect("simulation")
        self.assertEqual(s["mode"], "simulation")
        self.assertEqual(s["connection"], "connected")
        self.assertFalse(s["physical_connected"])
        self.assertEqual(s["led"]["color"], [0, 70, 255])

    def test_all_five_scenarios_complete_in_simulation(self):
        self.connect()
        for sid in ("safe_walk", "active_threat", "severe_weather", "medical_emergency", "hazardous_spill"):
            r = self.client.post("/api/robot/scenario", json={"scenario": sid})
            self.assertEqual(r.status_code, 200, r.text)
            s = wait_for(self.client, lambda s, sid=sid: s["scenario"] == sid and s["execution"] == "completed")
            self.assertEqual(s["progress"]["percent"], 100)
            self.assertFalse(s["motion"]["moving"])
        logs = self.client.get("/api/robot/logs").json()["logs"]
        self.assertTrue(any("Hazardous Material Spill finished" in l["message"] for l in logs))

    def test_safe_walk_waits_for_arrival_confirmation(self):
        self.connect()
        self.client.post("/api/robot/scenario", json={"scenario": "safe_walk"})
        s = wait_for(self.client, lambda s: s["execution"] == "completed")
        self.assertTrue(s["awaiting_arrival_confirmation"])
        self.assertEqual(s["led"]["color"], [0, 220, 60])
        self.assertEqual(self.client.post("/api/robot/confirm-arrival").status_code, 200)
        s = wait_for(self.client, lambda s: s["arrival_confirmed"])
        self.assertEqual(s["led"]["color"], [0, 70, 255])
        # A second confirmation is rejected (error prevention)
        self.assertEqual(self.client.post("/api/robot/confirm-arrival").status_code, 409)

    def test_stop_interrupts_running_scenario(self):
        self.connect()
        self.client.post("/api/robot/scenario", json={"scenario": "active_threat"})
        wait_for(self.client, lambda s: s["execution"] == "running" and s["led"]["pattern"] == "flash")
        t0 = time.time()
        self.client.post("/api/robot/stop")
        s = wait_for(self.client, lambda s: s["execution"] == "stopped", timeout=1.0)
        self.assertLess(time.time() - t0, 0.5)
        self.assertEqual(s["led"]["color"], [0, 0, 0])
        self.assertGreaterEqual(self.speaker.stops, 1)
        time.sleep(1.0)  # the cancelled scenario must not come back and "complete"
        self.assertEqual(self.client.get("/api/robot/status").json()["execution"], "stopped")

    def test_emergency_interrupts_safe_walk(self):
        self.connect()
        self.client.post("/api/robot/scenario", json={"scenario": "safe_walk"})
        wait_for(self.client, lambda s: s["motion"]["moving"])
        self.client.post("/api/robot/scenario", json={"scenario": "active_threat"})
        s = wait_for(self.client, lambda s: s["scenario"] == "active_threat" and s["execution"] == "completed")
        self.assertFalse(s["awaiting_arrival_confirmation"])
        self.assertEqual(s["led"]["color"], [255, 0, 0])

    def test_reset_restores_standby_blue(self):
        self.connect()
        self.client.post("/api/robot/scenario", json={"scenario": "hazardous_spill"})
        wait_for(self.client, lambda s: s["execution"] == "running")
        self.client.post("/api/robot/reset")
        s = wait_for(self.client, lambda s: s["execution"] == "idle" and s["scenario"] is None)
        self.assertEqual(s["led"]["color"], [0, 70, 255])
        self.assertEqual(s["led"]["pattern"], "steady")

    def test_stop_accepted_when_disconnected(self):
        r = self.client.post("/api/robot/stop")
        self.assertEqual(r.status_code, 200)

    def test_disconnect(self):
        self.connect()
        self.client.post("/api/robot/disconnect")
        s = wait_for(self.client, lambda s: s["connection"] == "disconnected")
        self.assertIsNone(s["mode"])
        self.assertEqual(self.client.post("/api/robot/disconnect").status_code, 409)

    def test_double_connect_rejected(self):
        self.connect()
        self.assertEqual(self.client.post("/api/robot/connect", json={"mode": "physical"}).status_code, 409)

    def test_cors_allows_local_dev_origin(self):
        r = self.client.options("/api/robot/stop", headers={
            "Origin": "http://localhost:8080", "Access-Control-Request-Method": "POST"})
        self.assertEqual(r.headers.get("access-control-allow-origin"), "http://localhost:8080")
        r = self.client.get("/health", headers={"Origin": "https://evil.example"})
        self.assertIsNone(r.headers.get("access-control-allow-origin"))


class PhysicalDriverTests(Base):
    def test_physical_commands_use_heading_offset_and_speeds(self):
        s = self.connect("physical")
        self.assertTrue(s["physical_connected"])
        self.client.post("/api/robot/scenario", json={"scenario": "severe_weather"})
        wait_for(self.client, lambda s: s["execution"] == "completed")
        drives = [c for c in self.drivers[0].commands if c[0] == "drive"]
        self.assertIn(("drive", 280, 80), drives)  # 270 + offset 10, emergency speed
        self.assertEqual(self.drivers[0].commands[-1][0], "led")

    def test_lost_connection_reported_and_not_simulated(self):
        self.connect("physical")
        self.client.post("/api/robot/scenario", json={"scenario": "safe_walk"})
        wait_for(self.client, lambda s: s["execution"] == "running")
        self.drivers[0].on_lost("Bluetooth connection to the robot was lost.")
        s = wait_for(self.client, lambda s: s["connection"] == "error")
        self.assertEqual(s["mode"], "physical")
        self.assertFalse(s["physical_connected"])


class FailingPhysicalTests(Base):
    driver_factory = staticmethod(lambda: RecordingPhysical(fail=True))

    def test_failed_connection_never_falls_back_to_simulation(self):
        s = self.connect("physical")
        self.assertEqual(s["connection"], "error")
        self.assertEqual(s["mode"], "physical")
        self.assertFalse(s["physical_connected"])
        self.assertIn("timeout", s["error"])
        self.assertEqual(self.client.post("/api/robot/scenario", json={"scenario": "safe_walk"}).status_code, 409)
        # Recovery: explicit simulation still works after a failure.
        s = self.connect("simulation")
        self.assertEqual(s["mode"], "simulation")


class ConfigTests(unittest.TestCase):
    def test_repo_config_is_valid(self):
        cfg = ConfigStore(ROOT / "robot_config.toml").current
        self.assertEqual(cfg.address, "E0:16:5D:AC:87:30")
        self.assertEqual(cfg.device_name, "SK-8730")
        for route in ("safe_walk", "shelter", "medical", "hazard"):
            self.assertTrue(cfg.route(route), route)
        for light in cfg.lighting.values():
            self.assertGreaterEqual(light.period, MIN_FLASH_PERIOD)

    def test_bad_edit_keeps_last_good_config(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "c.toml"
            p.write_text(FAST_CONFIG, encoding="utf-8")
            store = ConfigStore(p)
            p.write_text(FAST_CONFIG.replace("normal_speed = 50", "normal_speed = 999"), encoding="utf-8")
            import os
            os.utime(p, (time.time() + 5, time.time() + 5))
            err = store.reload()
            self.assertIn("normal_speed", err)
            self.assertEqual(store.current.normal_speed, 50)

    def test_fast_flash_is_clamped(self):
        from config import parse
        cfg = parse({"lighting": {"x": {"pattern": "flash", "colors": [[1, 2, 3], [0, 0, 0]], "period": 0.05}}})
        self.assertEqual(cfg.lighting["x"].period, MIN_FLASH_PERIOD)


if __name__ == "__main__":
    unittest.main()
