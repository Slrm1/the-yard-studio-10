import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertCircle,
  Bluetooth,
  BluetoothOff,
  CheckCircle2,
  Info,
  Loader2,
  MapPin,
  MonitorPlay,
  OctagonX,
  RotateCcw,
  Terminal,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { MapPanel } from "@/components/campus-ui";
import { RobotVisual } from "@/components/robot-visual";
import { useRobot } from "@/hooks/use-robot";
import { LANDMARKS, pinned } from "@/lib/campus";
import {
  ROBOT_API_URL,
  describeLed,
  rgbCss,
  type RobotLogEntry,
  type RobotStatus,
} from "@/lib/robot-api";
import { ROBOT_SCENARIOS, scenarioById, type RobotScenario } from "@/lib/robot-scenarios";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/robots")({
  head: () => ({
    meta: [
      { title: "Bison Guide — Campus Safety Robot (demo) — The Yard Studio" },
      {
        name: "description",
        content:
          "Control center for the Bison Guide Sphero SPRK+ campus safety robot prototype. All emergency scenarios are demonstrations.",
      },
      { property: "og:title", content: "Bison Guide — Campus Safety Robot (demo)" },
      {
        property: "og:description",
        content: "HCI class prototype: a Sphero robot plus companion app. Demonstration only.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Robots,
});

type Robot = ReturnType<typeof useRobot>;

function Robots() {
  const robot = useRobot();
  const s = robot.status;
  const ready = s?.connection === "connected";
  return (
    <div className="mx-auto max-w-7xl">
      <ControlStrip robot={robot} />
      <header className="mb-4 flex flex-wrap items-end justify-between gap-2 border-b-2 border-ink pb-3">
        <div className="min-w-0">
          <p className="eyebrow text-cardinal">Campus safety robot · HCI prototype</p>
          <h1 className="font-display mt-1 text-3xl text-navy sm:text-4xl">
            Bison Guide — Campus Safety Robot
          </h1>
        </div>
        <p className="max-w-md text-sm text-muted-foreground">
          The robot signals with light, sound and movement. This page shows the detailed, actionable
          information.
        </p>
      </header>

      {robot.reachable === false && <BackendOffline />}

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <RobotPanel robot={robot} />
        <ScenarioPicker robot={robot} ready={ready} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <ScenarioInfo robot={robot} />
        <ActivityLog logs={robot.logs} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ strip */

function ControlStrip({ robot }: { robot: Robot }) {
  const offline = robot.reachable === false;
  return (
    <div
      role="region"
      aria-label="Demo notice and robot stop controls"
      className="sticky top-14 z-30 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border-2 border-alert-ink bg-alert px-3 py-2 text-alert-ink lg:top-0"
    >
      <p className="min-w-0 flex-1 text-sm font-semibold">
        <span className="font-display mr-2 text-lg">Demonstration only</span>
        Every scenario is simulated. No real alert is sent. Real emergency: call{" "}
        <a className="underline" href="tel:911">
          911
        </a>{" "}
        or Howard Public Safety{" "}
        <a className="underline" href="tel:+12028067777">
          202-806-7777
        </a>
        .
      </p>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="border-alert-ink"
          onClick={robot.reset}
          disabled={offline}
        >
          <RotateCcw aria-hidden /> Reset to standby
        </Button>
        <Button
          type="button"
          onClick={robot.stop}
          disabled={offline}
          className="bg-cardinal px-5 text-base font-bold uppercase tracking-wide text-paper hover:bg-cardinal/90"
        >
          <OctagonX aria-hidden /> Stop robot
        </Button>
      </div>
    </div>
  );
}

function BackendOffline() {
  const https =
    typeof window !== "undefined" &&
    window.location.protocol === "https:" &&
    ROBOT_API_URL.startsWith("http:");
  return (
    <section role="alert" className="mb-4 rounded-md border-2 border-cardinal bg-card p-4">
      <h2 className="flex items-center gap-2 font-semibold">
        <AlertCircle className="h-5 w-5 text-cardinal" aria-hidden /> Robot backend not running
      </h2>
      <p className="mt-1 text-sm">
        This page could not reach <code className="font-mono">{ROBOT_API_URL}</code>. Start the
        backend on this laptop, then this message clears by itself:
      </p>
      <pre className="mt-2 overflow-x-auto rounded-md bg-ink p-2 text-xs text-paper">
        <Terminal className="mr-1 inline h-3.5 w-3.5" aria-hidden />
        cd robot-backend{"\n"}python -m uvicorn app:app --host 127.0.0.1 --port 8000
      </pre>
      {https && (
        <p className="mt-2 text-sm font-semibold">
          This page is served over HTTPS, so the browser may block the local robot backend. For the
          demo, open the local version instead:{" "}
          <a className="text-cardinal underline" href="http://localhost:8080/robots">
            http://localhost:8080/robots
          </a>
        </p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------ robot panel */

const CONNECTION: Record<
  RobotStatus["connection"],
  { label: string; icon: typeof Bluetooth; tone: string }
> = {
  connected: { label: "Connected", icon: CheckCircle2, tone: "border-success text-success" },
  connecting: { label: "Connecting…", icon: Loader2, tone: "border-navy text-navy" },
  disconnected: {
    label: "Disconnected",
    icon: BluetoothOff,
    tone: "border-muted-foreground text-muted-foreground",
  },
  error: { label: "Error", icon: AlertCircle, tone: "border-cardinal text-cardinal" },
};

const EXECUTION: Record<RobotStatus["execution"], string> = {
  idle: "Standby",
  running: "Running",
  completed: "Completed",
  stopped: "Stopped",
  error: "Error",
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border py-1.5 last:border-0">
      <dt className="eyebrow shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-sm font-semibold break-words">{children}</dd>
    </div>
  );
}

function RobotPanel({ robot }: { robot: Robot }) {
  const s = robot.status;
  const conn = CONNECTION[s?.connection ?? "disconnected"];
  const ConnIcon = conn.icon;
  const sim = s?.mode === "simulation";
  const busy =
    robot.pending === "connect-physical" ||
    robot.pending === "connect-simulation" ||
    s?.connection === "connecting";
  const canConnect =
    robot.reachable !== false && (s?.connection === "disconnected" || s?.connection === "error");

  return (
    <section
      aria-labelledby="robot-status-h"
      className="rounded-md border-2 border-ink bg-card p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="robot-status-h" className="eyebrow">
          Robot status
        </h2>
        <span
          aria-live="polite"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border-2 px-2.5 py-0.5 text-sm font-semibold",
            conn.tone,
          )}
        >
          <ConnIcon
            className={cn("h-4 w-4", s?.connection === "connecting" && "motion-safe:animate-spin")}
            aria-hidden
          />
          {conn.label}
          {s?.connection === "connected" && sim ? " · Simulation" : ""}
        </span>
      </div>

      {sim && (
        <p className="mt-2 flex items-start gap-1.5 rounded-md border-2 border-dashed border-navy bg-accent p-2 text-xs font-semibold text-navy">
          <MonitorPlay className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Simulation mode — no physical robot is connected. The picture shows what the robot would
          do.
        </p>
      )}

      <RobotVisual status={s} className="mx-auto my-3 h-40 w-40" />

      <dl>
        <Row label="Mode">
          {s?.mode === "physical" ? "Physical robot (Bluetooth)" : sim ? "Simulation" : "—"}
        </Row>
        <Row label="Light">
          <span className="inline-flex items-center gap-1.5">
            {s?.connection === "connected" && (
              <span
                className="h-3 w-3 rounded-full border border-ink"
                style={{ background: rgbCss(s.led.color) }}
                aria-hidden
              />
            )}
            {s?.connection === "connected" ? describeLed(s.led) : "—"}
          </span>
        </Row>
        <Row label="Status">
          {s ? EXECUTION[s.execution] : "—"}
          {s?.scenario_title ? ` · ${s.scenario_title}` : ""}
        </Row>
        <Row label="Movement">
          {s?.motion.moving
            ? `Rolling · heading ${s.motion.heading}° · speed ${s.motion.speed}`
            : "Still"}
        </Row>
      </dl>

      <div className="mt-3 rounded-md bg-muted p-2.5" aria-live="polite">
        <p className="eyebrow text-muted-foreground">Current activity</p>
        <p className="mt-0.5 text-sm font-semibold break-words">
          {s?.activity ?? "Waiting for the robot backend…"}
        </p>
        {s && s.progress.total > 0 && (
          <div className="mt-2">
            <Progress
              value={s.progress.percent}
              aria-label={`Scenario progress: step ${s.progress.step} of ${s.progress.total}`}
              className="h-2"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Step {s.progress.step} of {s.progress.total}
            </p>
          </div>
        )}
        {s?.error && (
          <p className="mt-2 text-sm font-semibold text-cardinal break-words" role="alert">
            {s.error}
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {s?.connection === "connected" ? (
          <Button
            type="button"
            variant="outline"
            onClick={robot.disconnect}
            disabled={robot.pending === "disconnect"}
          >
            <BluetoothOff aria-hidden /> Disconnect
          </Button>
        ) : (
          <>
            <Button
              type="button"
              onClick={() => robot.connect("physical")}
              disabled={!canConnect || busy}
            >
              {busy && s?.mode === "physical" ? (
                <Loader2 className="motion-safe:animate-spin" aria-hidden />
              ) : (
                <Bluetooth aria-hidden />
              )}
              {busy && s?.mode === "physical" ? "Connecting…" : "Connect robot"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => robot.connect("simulation")}
              disabled={!canConnect || busy}
            >
              <MonitorPlay aria-hidden /> Use simulation
            </Button>
          </>
        )}
      </div>
      {s?.connection === "connecting" && s.mode === "physical" && (
        <p className="mt-2 text-xs text-muted-foreground">
          Bluetooth can take 10–40 seconds. Keep the robot awake and close to the laptop.
        </p>
      )}
      {s?.last_command && (
        <p className="mt-2 text-xs text-muted-foreground">
          Last command:{" "}
          <span className="font-semibold text-foreground">{s.last_command.message}</span> ·{" "}
          {s.last_command.result === "ok" ? "done" : s.last_command.result} ·{" "}
          {time(s.last_command.at)}
        </p>
      )}
    </section>
  );
}

/* --------------------------------------------------------- scenario picker */

function ScenarioPicker({ robot, ready }: { robot: Robot; ready: boolean }) {
  const routine = ROBOT_SCENARIOS.filter((x) => x.kind === "routine");
  const primary = ROBOT_SCENARIOS.filter((x) => x.kind === "emergency" && x.priority === "primary");
  const secondary = ROBOT_SCENARIOS.filter(
    (x) => x.kind === "emergency" && x.priority === "secondary",
  );
  return (
    <div className="min-w-0 space-y-4">
      {!ready && robot.reachable !== false && (
        <p className="flex items-center gap-2 rounded-md border bg-cream p-2.5 text-sm">
          <Info className="h-4 w-4 shrink-0" aria-hidden /> Connect the robot, or choose “Use
          simulation”, to turn on the scenarios.
        </p>
      )}
      <section aria-labelledby="routine-h">
        <h2 id="routine-h" className="eyebrow mb-2 text-navy">
          Non-emergency
        </h2>
        {routine.map((x) => (
          <ScenarioButton key={x.id} sc={x} robot={robot} ready={ready} large />
        ))}
      </section>
      <section
        aria-labelledby="emergency-h"
        className="rounded-md border-2 border-cardinal/60 bg-cardinal/5 p-3"
      >
        <h2 id="emergency-h" className="eyebrow mb-2 flex items-center gap-1.5 text-cardinal">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden /> Emergency scenarios · simulated ·
          interrupt anything running
        </h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {primary.map((x) => (
            <ScenarioButton key={x.id} sc={x} robot={robot} ready={ready} large />
          ))}
        </div>
        <h3 className="eyebrow mb-2 mt-3 text-muted-foreground">More scenarios</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {secondary.map((x) => (
            <ScenarioButton key={x.id} sc={x} robot={robot} ready={ready} />
          ))}
        </div>
      </section>
    </div>
  );
}

function ScenarioButton({
  sc,
  robot,
  ready,
  large,
}: {
  sc: RobotScenario;
  robot: Robot;
  ready: boolean;
  large?: boolean;
}) {
  const s = robot.status;
  const active = s?.scenario === sc.id;
  const running = active && s?.execution === "running";
  const sending = robot.pending === `scenario:${sc.id}`;
  const Icon = sc.icon;
  const emergency = sc.kind === "emergency";
  return (
    <button
      type="button"
      onClick={() => robot.runScenario(sc.id)}
      disabled={!ready || sending}
      aria-pressed={active}
      aria-describedby={`${sc.id}-signal`}
      className={cn(
        "flex w-full min-w-0 items-start gap-3 rounded-md border-2 bg-card text-left transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50",
        large ? "p-3" : "p-2.5",
        emergency ? "border-cardinal" : "border-navy",
        active &&
          (emergency
            ? "bg-cardinal/10 ring-2 ring-cardinal ring-offset-2 hover:bg-cardinal/15"
            : "bg-accent ring-2 ring-navy ring-offset-2"),
      )}
    >
      <span
        className={cn(
          "grid shrink-0 place-items-center rounded-md text-paper",
          large ? "h-11 w-11" : "h-9 w-9",
          emergency ? "bg-cardinal" : "bg-navy",
        )}
      >
        <Icon className={large ? "h-6 w-6" : "h-5 w-5"} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2">
          <span className={cn("font-semibold", large ? "text-lg" : "text-base")}>{sc.title}</span>
          {sending && <span className="text-xs font-semibold text-muted-foreground">Sending…</span>}
          {active && (
            <span
              className={cn(
                "eyebrow rounded-sm px-1.5 py-0.5 text-paper",
                emergency ? "bg-cardinal" : "bg-navy",
              )}
            >
              {running ? "Running" : "Active"}
            </span>
          )}
        </span>
        <span
          id={`${sc.id}-signal`}
          className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground"
        >
          <span className="mt-0.5 flex shrink-0" aria-hidden>
            {sc.swatch.map((c, i) => (
              <span
                key={i}
                className="-ml-0.5 h-3 w-3 rounded-full border border-ink first:ml-0"
                style={{ background: rgbCss(c) }}
              />
            ))}
          </span>
          {sc.robotSignal}
        </span>
      </span>
    </button>
  );
}

/* ----------------------------------------------------------- scenario info */

function ScenarioInfo({ robot }: { robot: Robot }) {
  const s = robot.status;
  const sc = scenarioById(s?.scenario);
  if (!s || !sc) return <StandbyGuide status={s} />;
  const emergency = sc.kind === "emergency";
  const Icon = sc.icon;
  const place = LANDMARKS.find((l) => l.id === sc.landmarkId);
  return (
    <section
      aria-labelledby="info-h"
      aria-live="polite"
      className={cn(
        "min-w-0 rounded-md border-2 bg-card",
        emergency ? "border-cardinal" : "border-navy",
      )}
    >
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-paper",
          emergency ? "bg-cardinal" : "bg-navy",
        )}
      >
        <p className="eyebrow">
          {emergency ? "Simulated campus alert · demo" : "Safe Walk · demo"}
        </p>
        <p className="eyebrow">
          {s.execution === "stopped" ? "Robot stopped" : EXECUTION[s.execution]}
        </p>
      </div>
      <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_260px]">
        <div className="min-w-0">
          <h2 id="info-h" className="flex items-start gap-2 text-xl font-bold text-navy">
            <Icon
              className={cn("mt-0.5 h-6 w-6 shrink-0", emergency ? "text-cardinal" : "text-navy")}
              aria-hidden
            />
            <span className="break-words">{sc.headline}</span>
          </h2>
          <p className="mt-1 flex items-center gap-1 text-sm font-semibold">
            <MapPin className="h-4 w-4 shrink-0" aria-hidden /> {sc.location}
          </p>
          <p className="mt-2 text-sm leading-relaxed">{sc.message}</p>
          <h3 className="eyebrow mt-3 text-muted-foreground">What to do</h3>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm">
            {sc.steps.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
          {sc.note && <p className="mt-3 rounded-md border bg-cream p-2 text-xs">{sc.note}</p>}

          {sc.id === "safe_walk" && <ArrivalControl robot={robot} />}

          <p className="mt-3 text-xs text-muted-foreground">
            In a real situation, follow official Howard University alerts and campus safety staff.
            {emergency && (
              <>
                {" "}
                Practice preparedness steps in{" "}
                <Link to="/emergency" className="text-cardinal underline">
                  Emergency Mode
                </Link>
                .
              </>
            )}
          </p>
        </div>
        {place && pinned(place) && (
          <div className="min-w-0">
            <p className="eyebrow mb-1 text-muted-foreground">Location (demo)</p>
            <MapPanel
              selectedId={place.id}
              onSelect={() => {}}
              highlightIds={[place.id]}
              className="h-56 min-h-0"
            />
          </div>
        )}
      </div>
    </section>
  );
}

function ArrivalControl({ robot }: { robot: Robot }) {
  const s = robot.status!;
  if (s.arrival_confirmed) {
    return (
      <p className="mt-3 flex items-center gap-2 rounded-md border-2 border-success p-2 text-sm font-semibold text-success">
        <CheckCircle2 className="h-5 w-5" aria-hidden /> Maya confirmed she arrived safely.
      </p>
    );
  }
  if (s.awaiting_arrival_confirmation) {
    return (
      <div className="mt-3 rounded-md border-2 border-success p-3">
        <p className="text-sm font-semibold">Escort route finished. Is Maya inside?</p>
        <Button
          type="button"
          className="mt-2 bg-success text-paper hover:bg-success/90"
          onClick={robot.confirmArrival}
          disabled={robot.pending === "confirm-arrival"}
        >
          <CheckCircle2 aria-hidden /> I’ve arrived safely
        </Button>
      </div>
    );
  }
  if (s.execution === "running")
    return (
      <p className="mt-3 text-sm text-muted-foreground">
        Arrival confirmation appears when the escort route finishes.
      </p>
    );
  return null;
}

function StandbyGuide({ status }: { status: RobotStatus | null }) {
  return (
    <section
      aria-labelledby="guide-h"
      className="min-w-0 rounded-md border-2 border-dashed border-border bg-card p-4"
    >
      <h2 id="guide-h" className="font-semibold text-navy">
        No scenario running
        {status?.connection === "connected" ? " — robot in standby (steady blue)" : ""}
      </h2>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
        <li>
          <strong>Connect robot</strong> (or <strong>Use simulation</strong> if the robot is
          unavailable).
        </li>
        <li>
          Pick a scenario. The robot lights up, plays a sound and moves; this panel shows what the
          companion app tells students.
        </li>
        <li>
          <strong>Stop robot</strong> (top bar) halts everything at once.{" "}
          <strong>Reset to standby</strong> returns to steady blue.
        </li>
      </ol>
    </section>
  );
}

/* ------------------------------------------------------------ activity log */

const time = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
};

const LEVEL = {
  info: { icon: Info, cls: "text-muted-foreground", label: "Info" },
  success: { icon: CheckCircle2, cls: "text-success", label: "Done" },
  warning: { icon: AlertCircle, cls: "text-alert-ink", label: "Warning" },
  error: { icon: AlertCircle, cls: "text-cardinal", label: "Error" },
} as const;

function ActivityLog({ logs }: { logs: RobotLogEntry[] }) {
  return (
    <section aria-labelledby="log-h" className="min-w-0 rounded-md border bg-card p-3">
      <h2 id="log-h" className="eyebrow mb-2">
        Activity log
      </h2>
      {logs.length ? (
        <ol
          className="max-h-72 space-y-1 overflow-y-auto pr-1 text-xs"
          tabIndex={0}
          aria-label="Robot commands and results, newest first"
        >
          {logs.map((l) => {
            const lv = LEVEL[l.level] ?? LEVEL.info;
            const Icon = lv.icon;
            return (
              <li key={l.id} className="flex gap-2 border-b border-border py-1 last:border-0">
                <time dateTime={l.at} className="shrink-0 font-mono text-muted-foreground">
                  {time(l.at)}
                </time>
                <Icon className={cn("mt-px h-3.5 w-3.5 shrink-0", lv.cls)} aria-label={lv.label} />
                <span className="min-w-0 break-words">{l.message}</span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">No commands yet.</p>
      )}
    </section>
  );
}
