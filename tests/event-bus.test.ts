import { describe, expect, it, vi } from "vitest";
import { EventBus } from "../src/core/EventBus";

describe("EventBus", () => {
  it("delivers events to subscribers and stops after unsubscribe", () => {
    const bus = new EventBus();
    const handler = vi.fn();

    const unsubscribe = bus.on("projects:changed", handler);
    bus.emit("projects:changed", { count: 3 });
    expect(handler).toHaveBeenCalledWith({ count: 3 });

    unsubscribe();
    bus.emit("projects:changed", { count: 4 });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("isolates errors thrown by a single listener", () => {
    const bus = new EventBus();
    const consoleSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const healthyHandler = vi.fn();

    bus.on("projects:changed", () => {
      throw new Error("boom");
    });
    bus.on("projects:changed", healthyHandler);

    bus.emit("projects:changed", { count: 1 });
    expect(healthyHandler).toHaveBeenCalledWith({ count: 1 });
    expect(consoleSpy).toHaveBeenCalled();
  });
});
