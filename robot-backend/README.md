# Bison Guide — Campus Safety Robot (demo)

A Sphero SPRK+ robot plus the `/robots` page of The Yard Studio. The page sends commands
to a small Python backend on the same laptop. The backend drives the robot over Bluetooth
and plays sounds through the laptop speakers.

> **Prototype for an HCI class.** Every scenario is a demonstration. It is not a verified
> emergency notification or navigation system. When the robot finishes a route, that does not
> mean anyone has reached safety.

```
Browser (localhost:8080/robots) ──HTTP──▶ FastAPI (127.0.0.1:8000) ──▶ robot worker thread ──BLE──▶ SPRK+ "SK-8730"
                                ◀─ polls /api/robot/status every 0.5 s                       └──▶ laptop speakers (winsound)
```

## 1. Install (once)

You need Windows, Python 3.11 or newer (tested with 3.14), Node.js 20 or newer, and Bluetooth turned on.

```powershell
cd path\to\the-yard-studio-10
python -m pip install -r robot-backend\requirements.txt
npm install --no-package-lock
```

## 2. Start

**One click:** double-click `start-demo.bat` in the repository root. It opens a backend window
and a frontend window, then opens <http://localhost:8080/robots>.

**Or use two terminals:**

```powershell
# Terminal 1: robot backend
cd robot-backend
python -m uvicorn app:app --host 127.0.0.1 --port 8000

# Terminal 2: frontend
npm run dev
```

Then open **http://localhost:8080/robots**. Use the local page for the demo, not the hosted
Lovable HTTPS preview. Browsers usually block an HTTPS page from calling a local `http://`
server, and the page tells you when that happens.

The frontend reads the backend URL from `VITE_ROBOT_API_URL` (default `http://127.0.0.1:8000`).
To change it, put `VITE_ROBOT_API_URL=http://127.0.0.1:8001` in a file named `.env.local`.
Files ending in `.local` are git-ignored.

## 3. Connect the robot

1. Charge the SPRK+ and wake it by tapping or shaking it. Close the Sphero Edu app on every
   phone or tablet, because only one device can hold the connection.
2. On the page, press **Connect robot**. The status pill shows *Connecting…*, which takes about
   10–40 s, and then *Connected*. The robot glows **steady blue** (standby).
3. **Aim it.** Heading 0° is the way the robot faces when it connects (the blue tail light points
   at you). Point it along the demo path before you connect, or change `heading_offset`
   (see section 5).

If the connection fails, the page shows **Error** with the reason. Nothing switches to simulation
on its own. Press **Connect robot** again, or choose **Use simulation**.

## 4. Run the scenarios

| Button | Robot | Page |
|---|---|---|
| **Safe Walk Escort** | Steady blue, friendly chime, follows `routes.safe_walk`, flashes green at the end | Maya’s walk, leg-by-leg progress, then an **I’ve arrived safely** button |
| **Active Threat** | Stops at once, flashes red once per second, urgent tone | Simulated alert, location map, calm steps, guidance to follow official alerts |
| **Severe Weather** | Slow yellow pulse, warning tone, follows `routes.shelter` | Shelter steps and route progress |
| **Medical Emergency** | Alternates purple and white, tone, short move (`routes.medical`) | Keep-the-area-clear instructions |
| **Hazardous Material Spill** | Flashes orange, warning tone, backs away (`routes.hazard`) | Avoid-the-area instructions |
| **Stop robot** (top bar, always available) | Halts motors, cuts sound, LED off | Shows *Stopped* |
| **Reset to standby** | Halts, steady blue | Clears the scenario |

An emergency button always interrupts whatever is running. **Stop robot** and **Reset** work at
any time. **Disconnect** puts the robot to sleep.

**Suggested 3-minute run:** Connect → Safe Walk (let one leg run) → Active Threat (interrupts
the walk) → Stop → Reset → Severe Weather → Reset.

## 5. Calibrate movement (just before presenting)

Edit **`robot-backend/robot_config.toml`**. The backend re-reads it **every time a scenario
starts**, so you don't need to restart. Bluetooth settings take effect at the next Connect.

- `[movement] normal_speed / emergency_speed`: 0–255. Start low (40–60) on a desk.
- `[movement] heading_offset`: added to every heading, so you can turn the whole demo by N°.
- `[routes.safe_walk]`, `[routes.shelter]`, `[routes.medical]`, `[routes.hazard]`: lists of
  `{ heading, speed, duration, label }` legs. Speed is `"normal"`, `"emergency"` or a number.
- `[lighting.*]`: pattern (`steady` / `flash` / `pulse`), colors, `period` and `seconds`.
  Periods below 0.35 s are raised automatically, so the light never strobes faster than
  3 flashes per second.
- `[sounds.*]`: `notes = [[hz, ms], ...]`, `repeat`, plus a global `volume` and `enabled`.
- `[bluetooth]`: `device_name`, `address`, `connect_timeout_seconds`, `scan_timeout_seconds`,
  `connect_attempts`.

If you save a typo, the backend keeps the last good settings and writes the error to the page's
activity log.

## 6. Bluetooth troubleshooting

- **Timeout / not found:** wake the robot, keep it within about 1 m of the laptop, and make sure
  no phone has the Sphero app open. Raise `connect_timeout_seconds` to 30–40 and try again.
  The second attempt scans for the robot by name in case its address changed.
- **Connected, then "connection was lost":** the robot fell asleep or its battery is low. Charge it,
  wake it, and press Connect.
- **Windows won't connect at all:** turn Bluetooth off and on in Settings. You don't need to pair the robot in
  Windows Settings (spherov2 connects directly). If it shows as paired and connecting keeps failing, try
  removing it there.
- **Find the robot's name:** `python -c "import asyncio,bleak; print([d.name for d in asyncio.run(bleak.BleakScanner.discover(8))])"`
- **Page says "Robot backend not running":** start Terminal 1, or check that port 8000 is free.
- **Opened the page from another device or IP?** Add its origin:
  `set ROBOT_CORS_ORIGINS=http://192.168.1.20:8080` before starting the backend.

## 7. Simulation mode

If the robot is unavailable, press **Use simulation**. The page labels this clearly
(*Connected · Simulation* and *no physical robot is connected*). It never reports a Bluetooth
connection. All five scenarios run with the same timing, lights, movement states and laptop
sounds, so the demo still flows. You have to choose simulation yourself: a failed physical
connection never falls back to it.

## API

| Method | Path | Body |
|---|---|---|
| GET | `/health` | |
| GET | `/api/robot/status` | |
| GET | `/api/robot/logs?limit=50` | |
| POST | `/api/robot/connect` | `{"mode": "physical" \| "simulation"}` |
| POST | `/api/robot/disconnect` | |
| POST | `/api/robot/scenario` | `{"scenario": "safe_walk" \| "active_threat" \| "severe_weather" \| "medical_emergency" \| "hazardous_spill"}` |
| POST | `/api/robot/stop` | |
| POST | `/api/robot/reset` | |
| POST | `/api/robot/confirm-arrival` | |

Commands return right away with `{ ok, message, status }`. A rejected command, such as a scenario
sent while disconnected, returns HTTP 409 with a message. The status includes connection, mode,
`physical_connected`, execution, scenario, activity, the commanded LED (pattern, colors, current
color), motion, progress, error, last command and timestamps.

**Design:** a single worker thread owns the Bluetooth connection. Request handlers only queue
commands. Stop, Reset, Disconnect and every scenario bump a generation counter. The running
scenario checks that counter between robot commands and every 30 ms while it waits, so it stops
within one Bluetooth round-trip. Queued, superseded scenarios are skipped, which means scenarios
never overlap.

## Tests (no robot needed)

```powershell
cd robot-backend
python -m unittest discover -s tests -v
```

The tests cover all five scenarios in simulation mode, Stop and emergency interruption, reset,
arrival confirmation, a failed connection that does not fall back to simulation, a lost
connection, CORS, and config validation.
