"""Robot drivers: the physical Sphero SPRK+ (spherov2 + Bleak) and an explicit simulator.

Only the controller's worker thread calls these methods, so Bluetooth commands
are never sent from two places at once.
"""

from __future__ import annotations

import asyncio
import threading
from types import SimpleNamespace
from typing import Callable

from config import Color, RobotConfig


class RobotDriver:
    physical = False
    label = "none"

    def connect(self, cfg: RobotConfig, on_lost: Callable[[str], None], log: Callable[[str], None]) -> None: ...
    def disconnect(self) -> None: ...
    def set_led(self, color: Color) -> None: ...
    def drive(self, heading: int, speed: int) -> None: ...
    def halt(self) -> None: ...


class SimulatedDriver(RobotDriver):
    """Records commands only. Never claims a Bluetooth connection."""

    label = "simulation"

    def __init__(self) -> None:
        self.commands: list[tuple] = []

    def connect(self, cfg, on_lost, log) -> None:
        log("Simulation mode: no physical robot or Bluetooth connection is used.")

    def set_led(self, color: Color) -> None:
        self.commands.append(("led", color))

    def drive(self, heading: int, speed: int) -> None:
        self.commands.append(("drive", heading, speed))

    def halt(self) -> None:
        self.commands.append(("halt",))


def _make_adapter(timeout: float, on_lost: Callable[[str], None], intentional: threading.Event):
    """A copy of spherov2's BleakAdapter with a configurable connect timeout and
    a disconnect callback (the stock adapter hard-codes a 60 s timeout)."""
    import bleak

    class TimedBleakAdapter:
        def __init__(self, address):
            self._loop = asyncio.new_event_loop()
            self._lock = threading.Lock()
            self._client = bleak.BleakClient(
                address,
                disconnected_callback=lambda _c: None if intentional.is_set() else on_lost("Bluetooth connection to the robot was lost."),
                timeout=timeout,
            )
            self._thread = threading.Thread(target=self._loop.run_forever, daemon=True, name="bleak-loop")
            self._thread.start()
            try:
                # Cap the wait as well, in case the backend ignores its own timeout.
                self._run(self._client.connect(), timeout + 5)
            except BaseException:
                self.close(False)
                raise

        def _run(self, coro, timeout: float | None = 15):
            with self._lock:
                return asyncio.run_coroutine_threadsafe(coro, self._loop).result(timeout)

        def close(self, disconnect: bool = True):
            if disconnect:
                try:
                    self._run(self._client.disconnect(), 10)
                except Exception:
                    pass
            self._loop.call_soon_threadsafe(self._loop.stop)
            self._thread.join(5)
            if not self._thread.is_alive():
                self._loop.close()

        def set_callback(self, uuid, cb):
            self._run(self._client.start_notify(uuid, cb))

        def write(self, uuid, data):
            self._run(self._client.write_gatt_char(uuid, data, True))

    return TimedBleakAdapter


class SpheroDriver(RobotDriver):
    physical = True
    label = "physical"

    def __init__(self) -> None:
        self.api = None
        self._intentional = threading.Event()

    def connect(self, cfg, on_lost, log) -> None:
        from spherov2.sphero_edu import SpheroEduAPI
        from spherov2.toy.sprk2 import Sprk2

        self._intentional.clear()
        adapter = _make_adapter(cfg.connect_timeout, on_lost, self._intentional)
        last_error: Exception | None = None
        for attempt in range(1, cfg.connect_attempts + 1):
            address = cfg.address
            if attempt > 1:
                # Retry: look the robot up by name in case the address changed.
                log(f"Scanning for {cfg.device_name} (up to {cfg.scan_timeout:.0f} s)…")
                found = self._scan(cfg)
                if found:
                    address = found
            log(f"Connecting to {cfg.device_name} at {address} (attempt {attempt} of {cfg.connect_attempts}, timeout {cfg.connect_timeout:.0f} s)…")
            try:
                toy = Sprk2(SimpleNamespace(address=address, name=cfg.device_name), adapter)
                api = SpheroEduAPI(toy)
                api.__enter__()
                self.api = api
                return
            except Exception as e:  # bleak/spherov2 raise many types
                last_error = e
                log(f"Attempt {attempt} failed: {type(e).__name__}: {e}".rstrip(": "))
        raise ConnectionError(
            f"Could not connect to {cfg.device_name}. Make sure it is charged, awake (tap or shake it), "
            f"close the Sphero Edu app, and try again. Last error: {type(last_error).__name__}: {last_error}"
        )

    @staticmethod
    def _scan(cfg) -> str | None:
        import bleak

        try:
            dev = asyncio.run(bleak.BleakScanner.find_device_by_name(cfg.device_name, timeout=cfg.scan_timeout))
            return dev.address if dev else None
        except Exception:
            return None

    def disconnect(self) -> None:
        self._intentional.set()
        api, self.api = self.api, None
        if api is not None:
            try:
                api.stop_roll()
            except Exception:
                pass
            api.__exit__(None, None, None)

    def _require(self):
        if self.api is None:
            raise ConnectionError("Robot is not connected.")
        return self.api

    def set_led(self, color: Color) -> None:
        from spherov2.types import Color as SColor

        self._require().set_main_led(SColor(*color))

    def drive(self, heading: int, speed: int) -> None:
        api = self._require()
        api.set_heading(heading % 360)
        api.set_speed(speed)  # persists (spherov2 re-sends it) until halt()

    def halt(self) -> None:
        self._require().stop_roll()
