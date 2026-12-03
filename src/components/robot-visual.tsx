import type { CSSProperties } from "react";
import { ArrowUp } from "lucide-react";
import { describeLed, rgbCss, type Rgb, type RobotStatus } from "@/lib/robot-api";
import { cn } from "@/lib/utils";

/**
 * Picture of the SPRK+ that mirrors the backend's commanded LED pattern.
 * Flash/pulse timing comes from the backend period; animation is disabled
 * under reduced motion (the text label still states the pattern).
 */
export function RobotVisual({
  status,
  className,
}: {
  status: RobotStatus | null;
  className?: string;
}) {
  const led = status?.led;
  const connected = status?.connection === "connected";
  const first = led?.colors[0];
  const second = led?.colors[1];
  const animated = Boolean(
    connected && led && first && second && (led.pattern === "flash" || led.pattern === "pulse"),
  );
  const base: Rgb = connected && led ? (animated && first ? first : led.color) : [70, 74, 82];
  const lit = connected && led?.pattern !== "off" && Math.max(...base) > 25;
  const style = {
    "--led-a": rgbCss(base),
    "--led-b": rgbCss(animated && second ? second : base),
    "--led-cycle": animated && led ? `${led.period * led.colors.length}s` : undefined,
    "--led-period": animated && led ? `${led.period}s` : undefined,
  } as CSSProperties;
  const moving = connected && status?.motion.moving;

  return (
    <div className={cn("relative grid place-items-center", className)} style={style}>
      <svg
        viewBox="0 0 200 200"
        className={cn("h-full w-full", moving && "robot-rolling")}
        role="img"
        aria-label={
          connected
            ? `Robot light: ${describeLed(led)}${moving ? ", rolling" : ""}`
            : "Robot not connected"
        }
      >
        <defs>
          <radialGradient id="robot-shine" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="white" stopOpacity="0.55" />
            <stop offset="45%" stopColor="white" stopOpacity="0.08" />
            <stop offset="100%" stopColor="black" stopOpacity="0.25" />
          </radialGradient>
        </defs>
        <ellipse cx="100" cy="182" rx="56" ry="8" className="fill-ink/15" />
        {lit && (
          <circle
            cx="100"
            cy="98"
            r="86"
            className={cn("robot-led robot-led-glow", animated && `robot-led-${led?.pattern}`)}
          />
        )}
        <circle
          cx="100"
          cy="98"
          r="72"
          className={cn("robot-led", animated && `robot-led-${led?.pattern}`)}
          stroke="var(--ink)"
          strokeWidth="3"
        />
        <circle cx="100" cy="98" r="72" fill="url(#robot-shine)" />
        {/* Internal drive unit seen through the clear shell */}
        <rect x="74" y="112" width="52" height="22" rx="6" className="fill-ink/25" />
        <circle cx="100" cy="98" r="6" className="fill-ink/30" />
      </svg>
      {moving && (
        <span className="absolute right-0 top-0 flex items-center gap-1 rounded-sm border-2 border-ink bg-card px-1.5 py-0.5 text-xs font-semibold">
          <ArrowUp
            className="h-3.5 w-3.5"
            style={{ transform: `rotate(${status!.motion.heading}deg)` }}
            aria-hidden
          />
          Rolling
        </span>
      )}
    </div>
  );
}
