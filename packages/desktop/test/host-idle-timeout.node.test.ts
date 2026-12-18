import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  startHostIdleTimeout,
  type HostIdleTimeoutTimer,
  type HostIdleTimeoutTimerHandle,
} from "../src/host/hostIdleTimeout.js";

function createFakeClock() {
  let current = 0;
  let callback: (() => void) | null = null;
  let intervalMs = 0;
  let cleared = 0;

  const timer: HostIdleTimeoutTimer = {
    setInterval(next, ms): HostIdleTimeoutTimerHandle {
      callback = next;
      intervalMs = ms;
      return { unref() {} };
    },
    clearInterval(): void {
      cleared += 1;
      callback = null;
    },
  };

  return {
    timer,
    get intervalMs(): number {
      return intervalMs;
    },
    get cleared(): number {
      return cleared;
    },
    now: () => current,
    advance(ms: number): void {
      current += ms;
    },
    tick(): void {
      callback?.();
    },
    hasCallback: () => callback !== null,
  };
}

describe("startHostIdleTimeout", () => {
  it("does nothing when the timeout is disabled", () => {
    const clock = createFakeClock();
    let fired = 0;
    const handle = startHostIdleTimeout({
      timeoutMs: 0,
      hasRunningTasks: () => false,
      onIdle: () => {
        fired += 1;
      },
      now: clock.now,
      timer: clock.timer,
    });

    clock.advance(10 * 60_000);
    clock.tick();

    assert.equal(fired, 0);
    assert.equal(clock.hasCallback(), false);
    handle.stop();
  });

  it("treats a negative or non-finite timeout as disabled", () => {
    const clock = createFakeClock();
    let fired = 0;
    for (const timeoutMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      startHostIdleTimeout({
        timeoutMs,
        hasRunningTasks: () => false,
        onIdle: () => {
          fired += 1;
        },
        now: clock.now,
        timer: clock.timer,
      });
    }
    clock.advance(10 * 60_000);
    clock.tick();
    assert.equal(fired, 0);
  });

  it("fires once after the timeout elapses", () => {
    const clock = createFakeClock();
    let fired = 0;
    startHostIdleTimeout({
      timeoutMs: 60_000,
      hasRunningTasks: () => false,
      onIdle: () => {
        fired += 1;
      },
      now: clock.now,
      timer: clock.timer,
    });

    clock.advance(59_999);
    clock.tick();
    assert.equal(fired, 0);

    clock.advance(1);
    clock.tick();
    assert.equal(fired, 1);

    clock.advance(60_000);
    clock.tick();
    assert.equal(fired, 1);
    assert.equal(clock.cleared, 1);
  });

  it("resets the idle clock on touch", () => {
    const clock = createFakeClock();
    let fired = 0;
    const handle = startHostIdleTimeout({
      timeoutMs: 60_000,
      hasRunningTasks: () => false,
      onIdle: () => {
        fired += 1;
      },
      now: clock.now,
      timer: clock.timer,
    });

    clock.advance(50_000);
    handle.touch();
    clock.advance(50_000);
    clock.tick();
    assert.equal(fired, 0);

    clock.advance(10_000);
    clock.tick();
    assert.equal(fired, 1);
  });

  it("does not fire while tasks are running", () => {
    const clock = createFakeClock();
    let running = true;
    let fired = 0;
    startHostIdleTimeout({
      timeoutMs: 60_000,
      hasRunningTasks: () => running,
      onIdle: () => {
        fired += 1;
      },
      now: clock.now,
      timer: clock.timer,
    });

    clock.advance(5 * 60_000);
    clock.tick();
    assert.equal(fired, 0);

    running = false;
    clock.advance(60_000);
    clock.tick();
    assert.equal(fired, 1);
  });

  it("stops without firing when stopped", () => {
    const clock = createFakeClock();
    let fired = 0;
    const handle = startHostIdleTimeout({
      timeoutMs: 60_000,
      hasRunningTasks: () => false,
      onIdle: () => {
        fired += 1;
      },
      now: clock.now,
      timer: clock.timer,
    });

    handle.stop();
    clock.advance(5 * 60_000);
    clock.tick();
    assert.equal(fired, 0);
    assert.equal(clock.cleared, 1);
  });

  it("checks at most once per minute", () => {
    const clock = createFakeClock();
    startHostIdleTimeout({
      timeoutMs: 5 * 60_000,
      hasRunningTasks: () => false,
      onIdle: () => {},
      now: clock.now,
      timer: clock.timer,
    });
    assert.equal(clock.intervalMs, 60_000);

    const shortClock = createFakeClock();
    startHostIdleTimeout({
      timeoutMs: 10_000,
      hasRunningTasks: () => false,
      onIdle: () => {},
      now: shortClock.now,
      timer: shortClock.timer,
    });
    assert.equal(shortClock.intervalMs, 10_000);
  });
});
