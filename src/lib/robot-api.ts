/**
 * Client for the local Bison Guide robot backend (robot-backend/app.py).
 * Base URL comes from VITE_ROBOT_API_URL; default http://127.0.0.1:8000.
 */

export const ROBOT_API_URL: string = (
  (import.meta.env["VITE_ROBOT_API_URL"] as string | undefined) || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

export type ScenarioId =
  "safe_walk" | "active_threat" | "severe_weather" | "medical_emergency" | "hazardous_spill";
export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";
export type ExecutionState = "idle" | "running" | "completed" | "stopped" | "error";
export type RobotMode = "physical" | "simulation" | null;
export type Rgb = [number, number, number];

export interface RobotStatus {
  connection: ConnectionState;
  mode: RobotMode;
  physical_connected: boolean;
  execution: ExecutionState;
  scenario: ScenarioId | null;
  scenario_title: string | null;
  is_emergency: boolean;
  activity: string;
  led: { pattern: "off" | "steady" | "flash" | "pulse"; colors: Rgb[]; period: number; color: Rgb };
  motion: { moving: boolean; heading: number; speed: number };
  progress: { step: number; total: number; label: string; percent: number };
  awaiting_arrival_confirmation: boolean;
  arrival_confirmed: boolean;
  error: string | null;
  last_command: {
    name: string;
    at: string;
    result: "pending" | "ok" | "error";
    message: string;
  } | null;
  updated_at: string;
  log_seq: number;
  audio_available: boolean;
  busy: boolean;
}

export interface RobotLogEntry {
  id: number;
  at: string;
  level: "info" | "success" | "warning" | "error";
  message: string;
  command: string | null;
}

export interface CommandResult {
  ok: boolean;
  message: string;
  status: RobotStatus;
}

export class RobotApiError extends Error {
  constructor(
    message: string,
    readonly unreachable = false,
    readonly status?: RobotStatus,
  ) {
    super(message);
    this.name = "RobotApiError";
  }
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = 3000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    const opts: RequestInit = { ...init, signal: ctrl.signal };
    if (init?.body) opts.headers = { "Content-Type": "application/json" };
    res = await fetch(`${ROBOT_API_URL}${path}`, opts);
  } catch {
    throw new RobotApiError(`Robot backend not reachable at ${ROBOT_API_URL}.`, true);
  } finally {
    clearTimeout(timer);
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok) {
    const body = data as (Partial<CommandResult> & { detail?: unknown }) | null;
    const message =
      body?.message ??
      (typeof body?.detail === "string" ? body.detail : `Request failed (HTTP ${res.status}).`);
    throw new RobotApiError(message, false, body?.status);
  }
  return data as T;
}

const post = (path: string, body?: unknown) =>
  request<CommandResult>(
    path,
    body === undefined ? { method: "POST" } : { method: "POST", body: JSON.stringify(body) },
  );

export const robotApi = {
  status: () => request<RobotStatus>("/api/robot/status", undefined, 2000),
  logs: (limit = 40) =>
    request<{ logs: RobotLogEntry[] }>(`/api/robot/logs?limit=${limit}`).then((r) => r.logs),
  health: () => request<{ ok: boolean }>("/health", undefined, 2000),
  connect: (mode: "physical" | "simulation") => post("/api/robot/connect", { mode }),
  disconnect: () => post("/api/robot/disconnect"),
  scenario: (scenario: ScenarioId) => post("/api/robot/scenario", { scenario }),
  stop: () => post("/api/robot/stop"),
  reset: () => post("/api/robot/reset"),
  confirmArrival: () => post("/api/robot/confirm-arrival"),
};

/** Plain-language name for a commanded LED color, so color is never the only cue. */
export function colorName([r, g, b]: Rgb): string {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 25) return "Off";
  if (max - min < 30) return max > 180 ? "White" : "Dim white";
  const d = max - min;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const dim = max < 110 ? "Dim " : "";
  const name =
    h < 15 || h >= 335
      ? "red"
      : h < 40
        ? "orange"
        : h < 70
          ? "yellow"
          : h < 165
            ? "green"
            : h < 200
              ? "cyan"
              : h < 255
                ? "blue"
                : h < 300
                  ? "purple"
                  : "pink";
  return dim ? `${dim}${name}` : name.charAt(0).toUpperCase() + name.slice(1);
}

export const rgbCss = ([r, g, b]: Rgb) => `rgb(${r} ${g} ${b})`;

const PATTERN_TEXT = {
  off: "Off",
  steady: "Steady",
  flash: "Flashing",
  pulse: "Slow pulse",
} as const;

/** Describes the commanded light in words, e.g. "Flashing red / off". */
export function describeLed(led: RobotStatus["led"] | undefined): string {
  if (!led || led.pattern === "off") return "Off";
  if (led.pattern === "steady") {
    const name = colorName(led.color);
    return name === "Off" ? "Off" : `Steady ${name.toLowerCase()}`;
  }
  const names = [...new Set(led.colors.map((c) => colorName(c).toLowerCase()))];
  return `${PATTERN_TEXT[led.pattern]} ${names.join(" / ")}`;
}
