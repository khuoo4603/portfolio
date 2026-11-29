import {
getPerformanceSnapshot,
resetPerformanceModeForTests,
startPerformanceRuntime,
} from "@/lib/performance/performance-mode";
import { cleanup,fireEvent,render,screen } from "@testing-library/react";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";

import ThemeToggle from "./theme-toggle";

const root = document.documentElement;
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
const originalStartViewTransition = Object.getOwnPropertyDescriptor(document, "startViewTransition");
const originalRootAnimate = Object.getOwnPropertyDescriptor(root, "animate");
type FrameCallback = (timestamp: number) => void;

function createFrameDriver() {
  let nextId = 0;
  const callbacks = new Map<number, FrameCallback>();

  return {
    requestAnimationFrame(callback: FrameCallback) {
      const id = ++nextId;
      callbacks.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id: number) {
      callbacks.delete(id);
    },
    flush(timestamp: number) {
      const callback = callbacks.entries().next().value as [number, FrameCallback] | undefined;
      if (!callback) return;
      callbacks.delete(callback[0]);
      callback[1](timestamp);
    },
  };
}

function flushPerformanceWindow(
  driver: ReturnType<typeof createFrameDriver>,
  start: number,
  interval: number,
) {
  let timestamp = start;
  driver.flush(timestamp);
  for (let index = 0; index < 4; index += 1) {
    timestamp += interval;
    driver.flush(timestamp);
  }
  return timestamp;
}

function startTestPerformanceRuntime(driver: ReturnType<typeof createFrameDriver>) {
  startPerformanceRuntime({
    requestAnimationFrame: driver.requestAnimationFrame,
    cancelAnimationFrame: driver.cancelAnimationFrame,
    getVisibility: () => "visible",
    measurementFrames: 4,
    lowWindowStreak: 2,
    highWindowStreak: 2,
    cooldownMs: 0,
    windowGapMs: 0,
  });
}

function setReducedMotion(reduced: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockReturnValue({ matches: reduced }),
  });
}

function setViewTransition(callback: ReturnType<typeof vi.fn>) {
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: callback,
  });
}

function restoreProperty(target: object, key: string, descriptor?: PropertyDescriptor) {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
    return;
  }

  Reflect.deleteProperty(target, key);
}

beforeEach(() => {
  resetPerformanceModeForTests();
});

afterEach(() => {
  cleanup();
  resetPerformanceModeForTests();
  document.documentElement.removeAttribute("data-theme");
  window.localStorage.removeItem("portfolio-theme");
  restoreProperty(window, "matchMedia", originalMatchMedia);
  restoreProperty(document, "startViewTransition", originalStartViewTransition);
  restoreProperty(root, "animate", originalRootAnimate);
  vi.restoreAllMocks();
});

describe("ThemeToggle", () => {

  it("applies the theme immediately without View Transition support and preserves child controls", () => {
    setReducedMotion(false);
    render(
      <ThemeToggle className="admin-theme-control">
        <span>Theme</span>
      </ThemeToggle>,
    );

    const button = screen.getByRole("button", { name: "색상 테마 전환" });
    expect(button).toHaveClass("theme-toggle", "admin-theme-control");

    fireEvent.click(screen.getByText("Theme"));

    expect(root.dataset.theme).toBe("dark");
  });

  it("applies Lite themes immediately, persists them, and accepts repeated clicks", () => {
    const driver = createFrameDriver();
    startTestPerformanceRuntime(driver);
    const timestamp = flushPerformanceWindow(driver, 0, 40);
    flushPerformanceWindow(driver, timestamp, 40);
    expect(getPerformanceSnapshot()).toEqual({ effectiveMode: "lite" });

    setReducedMotion(false);
    const startViewTransition = vi.fn((update: () => void) => {
      update();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    });
    const animate = vi.fn();
    setViewTransition(startViewTransition);
    Object.defineProperty(root, "animate", { configurable: true, value: animate });
    render(<ThemeToggle />);

    const button = screen.getByRole("button", { name: "색상 테마 전환" });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(root.dataset.theme).toBe("light");
    expect(window.localStorage.getItem("portfolio-theme")).toBe("light");
    expect(startViewTransition).not.toHaveBeenCalled();
    expect(animate).not.toHaveBeenCalled();
  });
});
