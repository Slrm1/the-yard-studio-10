import { afterEach, describe, expect, it, vi } from "vitest";
import { ROBOT_API_URL, RobotApiError, colorName, describeLed, robotApi } from "@/lib/robot-api";
import { ROBOT_SCENARIOS } from "@/lib/robot-scenarios";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Robot API client", () => {
  it("defaults to the local backend", () => {
    expect(ROBOT_API_URL).toBe("http://127.0.0.1:8000");
  });

  it("sends scenario commands as JSON POSTs to the backend", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, message: "Starting", status: {} }), {
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await robotApi.scenario("active_threat");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8000/api/robot/scenario");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ scenario: "active_threat" });
  });

  it("surfaces the backend's rejection message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, message: "Connect the robot first." }), {
          status: 409,
        }),
      ),
    );
    await expect(robotApi.scenario("safe_walk")).rejects.toMatchObject({
      message: "Connect the robot first.",
      unreachable: false,
    });
  });

  it("reports an unreachable backend instead of faking success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const err = await robotApi.stop().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RobotApiError);
    expect((err as RobotApiError).unreachable).toBe(true);
  });
});

describe("LED descriptions (color is never the only cue)", () => {
  it("names the configured scenario colors", () => {
    expect(colorName([0, 70, 255])).toBe("Blue");
    expect(colorName([255, 0, 0])).toBe("Red");
    expect(colorName([255, 190, 0])).toBe("Yellow");
    expect(colorName([150, 0, 255])).toBe("Purple");
    expect(colorName([255, 100, 0])).toBe("Orange");
    expect(colorName([0, 220, 60])).toBe("Green");
    expect(colorName([0, 0, 0])).toBe("Off");
  });

  it("describes patterns in words", () => {
    expect(
      describeLed({
        pattern: "flash",
        colors: [
          [255, 0, 0],
          [0, 0, 0],
        ],
        period: 0.5,
        color: [255, 0, 0],
      }),
    ).toBe("Flashing red / off");
    expect(
      describeLed({ pattern: "steady", colors: [[0, 70, 255]], period: 0, color: [0, 70, 255] }),
    ).toBe("Steady blue");
  });

  it("covers all five scenarios with three primary ones", () => {
    expect(ROBOT_SCENARIOS.map((s) => s.id).sort()).toEqual([
      "active_threat",
      "hazardous_spill",
      "medical_emergency",
      "safe_walk",
      "severe_weather",
    ]);
    expect(ROBOT_SCENARIOS.filter((s) => s.priority === "primary").map((s) => s.id)).toEqual([
      "safe_walk",
      "active_threat",
      "severe_weather",
    ]);
  });
});
