import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { announce } from "@/lib/announce";
import {
  robotApi,
  RobotApiError,
  type CommandResult,
  type RobotLogEntry,
  type RobotStatus,
} from "@/lib/robot-api";

const POLL_MS = 500;
const OFFLINE_POLL_MS = 2000;

export type RobotCommand =
  | "connect-physical"
  | "connect-simulation"
  | "disconnect"
  | "stop"
  | "reset"
  | "confirm-arrival"
  | `scenario:${string}`;

/**
 * Polls the local robot backend and sends commands. The UI only ever shows what
 * the backend reports; buttons never fake a state change locally.
 */
export function useRobot() {
  const [status, setStatus] = useState<RobotStatus | null>(null);
  const [logs, setLogs] = useState<RobotLogEntry[]>([]);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [pending, setPending] = useState<RobotCommand | null>(null);
  const logSeq = useRef(-1);
  const prev = useRef<RobotStatus | null>(null);

  const apply = useCallback((s: RobotStatus) => {
    const p = prev.current;
    prev.current = s;
    setStatus(s);
    if (!p) return;
    // Announce meaningful transitions for screen-reader and speech users.
    if (p.connection !== s.connection) {
      if (s.connection === "connected")
        announce(
          s.mode === "simulation"
            ? "Simulation mode started. No physical robot."
            : "Robot connected.",
        );
      else if (s.connection === "error")
        announce(`Robot connection problem. ${s.error ?? ""}`, { politeness: "assertive" });
      else if (s.connection === "disconnected") announce("Robot disconnected.");
    }
    if (p.execution !== s.execution || p.scenario !== s.scenario) {
      if (s.execution === "completed" && s.scenario_title)
        announce(`${s.scenario_title} finished. ${s.activity}`);
      if (s.execution === "stopped") announce("Robot stopped.", { politeness: "assertive" });
      if (s.execution === "error")
        announce(`Robot command failed. ${s.error ?? ""}`, { politeness: "assertive" });
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let online = false;
    const tick = async () => {
      try {
        const s = await robotApi.status();
        if (!alive) return;
        online = true;
        setReachable(true);
        apply(s);
        if (s.log_seq !== logSeq.current) {
          logSeq.current = s.log_seq;
          const l = await robotApi.logs();
          if (alive) setLogs(l);
        }
      } catch {
        if (!alive) return;
        online = false;
        setReachable(false);
      } finally {
        if (alive) timer = setTimeout(tick, online ? POLL_MS : OFFLINE_POLL_MS);
      }
    };
    void tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [apply]);

  const send = useCallback(
    async (cmd: RobotCommand, call: () => Promise<CommandResult>) => {
      setPending(cmd);
      try {
        const res = await call();
        setReachable(true);
        apply(res.status);
        announce(res.message, { politeness: cmd === "stop" ? "assertive" : "polite" });
        return true;
      } catch (e) {
        const err = e instanceof RobotApiError ? e : new RobotApiError(String(e));
        if (err.unreachable) setReachable(false);
        if (err.status) apply(err.status);
        toast.error(err.message);
        announce(err.message, { politeness: "assertive" });
        return false;
      } finally {
        setPending(null);
      }
    },
    [apply],
  );

  return {
    status,
    logs,
    reachable,
    pending,
    connect: (mode: "physical" | "simulation") =>
      send(mode === "physical" ? "connect-physical" : "connect-simulation", () =>
        robotApi.connect(mode),
      ),
    disconnect: () => send("disconnect", robotApi.disconnect),
    runScenario: (id: Parameters<typeof robotApi.scenario>[0]) =>
      send(`scenario:${id}`, () => robotApi.scenario(id)),
    stop: () => send("stop", robotApi.stop),
    reset: () => send("reset", robotApi.reset),
    confirmArrival: () => send("confirm-arrival", robotApi.confirmArrival),
  };
}
