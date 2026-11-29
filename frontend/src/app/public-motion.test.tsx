import { act,cleanup,render } from "@testing-library/react";
import { afterEach,describe,expect,it,vi } from "vitest";
import { TypingText } from "./public-motion";

function motionMedia(matches: boolean) {
  return {
    matches,
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };
}

function visualLines(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-typing-visual]"))
    .map((line) => line.textContent ?? "");
}

describe("Public text motion", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("Viewport Observer 초기화 실패 시 Typing 콘텐츠를 노출", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", vi.fn(() => motionMedia(false)));
    class FailingIntersectionObserver {
      constructor() {
        throw new Error("observer unavailable");
      }
    }

    vi.stubGlobal("IntersectionObserver", FailingIntersectionObserver);
    const { container } = render(
      <TypingText lines={[{ text: "ABOUT" }]} start="viewport" />,
    );

    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      vi.runAllTimers();
    });
    expect(visualLines(container)).toEqual(["ABOUT"]);
  });
});
