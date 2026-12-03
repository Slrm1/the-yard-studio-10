import {
  CloudLightning,
  Footprints,
  HeartPulse,
  ShieldAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { Rgb, ScenarioId } from "./robot-api";

/**
 * What the companion app shows for each robot scenario. All of it is
 * demonstration content for an HCI class prototype, not live campus guidance.
 * Robot lighting/sound/movement live in robot-backend/robot_config.toml.
 */
export interface RobotScenario {
  id: ScenarioId;
  title: string;
  kind: "routine" | "emergency";
  priority: "primary" | "secondary";
  icon: LucideIcon;
  /** What the robot does, in words: color is never the only cue. */
  robotSignal: string;
  swatch: Rgb[];
  location: string;
  landmarkId?: string;
  headline: string;
  message: string;
  steps: string[];
  note?: string;
}

export const ROBOT_SCENARIOS: RobotScenario[] = [
  {
    id: "safe_walk",
    title: "Safe Walk Escort",
    kind: "routine",
    priority: "primary",
    icon: Footprints,
    robotSignal:
      "Steady blue light · friendly chime · follows escort route · flashes green when done",
    swatch: [[0, 70, 255]],
    location: "Founders Library → residence halls",
    landmarkId: "founders",
    headline: "Safe Walk started for Maya",
    message:
      "11:45 PM. Maya, a third-year student, is leaving Founders Library and walking home. Bison Guide is keeping her company along the route.",
    steps: [
      "Stay on well-lit, busy paths.",
      "Keep your phone charged and easy to reach.",
      "When you are inside, tap “I’ve arrived safely” to end the walk.",
    ],
    note: "The robot finishing its route does not mean Maya has arrived. Only her own confirmation does.",
  },
  {
    id: "active_threat",
    title: "Active Threat",
    kind: "emergency",
    priority: "primary",
    icon: ShieldAlert,
    robotSignal: "Stops at once · flashes red once per second · urgent tone",
    swatch: [
      [255, 0, 0],
      [0, 0, 0],
    ],
    location: "Near Armour J. Blackburn Center (simulated)",
    landmarkId: "blackburn",
    headline: "Safety alert: avoid the Blackburn Center area",
    message:
      "A safety concern has been reported near the Armour J. Blackburn Center. Stay away from this area. Check this app for updates and follow official campus safety guidance.",
    steps: [
      "Avoid the Blackburn Center area.",
      "If you can leave safely, move away from the area.",
      "If you cannot leave, go to a room that locks, turn off lights and silence your phone.",
      "Call 911 when it is safe to do so.",
      "Wait for an official all-clear before returning.",
    ],
  },
  {
    id: "severe_weather",
    title: "Severe Weather",
    kind: "emergency",
    priority: "primary",
    icon: CloudLightning,
    robotSignal: "Slow yellow pulse · warning tone · follows shelter-guidance route",
    swatch: [
      [255, 190, 0],
      [60, 40, 0],
    ],
    location: "Campus-wide (simulated)",
    headline: "Severe weather warning: move indoors now",
    message:
      "A severe weather warning is in effect for campus. Go inside and take shelter until the warning ends.",
    steps: [
      "Go inside the nearest sturdy building.",
      "Move to an interior room on the lowest floor, away from windows and glass.",
      "Follow building staff instructions.",
      "Check official university alerts and the National Weather Service for updates.",
    ],
    note: "The robot’s shelter route is a short demonstration path. It does not lead to a verified shelter.",
  },
  {
    id: "medical_emergency",
    title: "Medical Emergency",
    kind: "emergency",
    priority: "secondary",
    icon: HeartPulse,
    robotSignal: "Alternates purple and white · notification tone · short move to demo point",
    swatch: [
      [150, 0, 255],
      [255, 255, 255],
    ],
    location: "Outside Burr Gymnasium (simulated)",
    landmarkId: "burr",
    headline: "Medical emergency: keep the area clear",
    message:
      "Responders have been requested outside Burr Gymnasium. Please keep walkways and entrances clear.",
    steps: [
      "Call 911 if no one has yet.",
      "Keep walkways and doors clear for responders.",
      "If you are trained and it is safe, help until responders arrive.",
      "Follow responder and staff instructions.",
    ],
  },
  {
    id: "hazardous_spill",
    title: "Hazardous Material Spill",
    kind: "emergency",
    priority: "secondary",
    icon: TriangleAlert,
    robotSignal: "Flashes orange · warning tone · backs away from simulated hazard",
    swatch: [
      [255, 100, 0],
      [0, 0, 0],
    ],
    location: "Near the Interdisciplinary Research Building (simulated)",
    landmarkId: "irb",
    headline: "Hazardous spill: avoid the area",
    message:
      "A chemical spill has been reported near the Interdisciplinary Research Building. Stay away from the area.",
    steps: [
      "Avoid the affected area. Do not touch or walk through any spilled material.",
      "If you are nearby, move away and upwind.",
      "Follow official safety guidance and staff instructions.",
    ],
  },
];

export const scenarioById = (id: ScenarioId | null | undefined) =>
  ROBOT_SCENARIOS.find((s) => s.id === id);
