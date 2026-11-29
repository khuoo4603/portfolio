import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotificationProvider, useNotification } from "./notification-provider";

function NotificationTrigger({ type = "success", title = "저장 완료", message = "변경사항을 저장했습니다.", critical = false }: { type?: "success" | "info" | "warning" | "error"; title?: string; message?: string; critical?: boolean }) {
  const { notify } = useNotification();

  return <button type="button" onClick={() => notify({ type, title, message, critical })}>알림 추가</button>;
}

describe("NotificationProvider", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("다섯 번째 알림은 가장 오래된 Active 알림을 closing으로 전환", () => {
    function StackTrigger() {
      const { notify } = useNotification();
      const index = useRef(0);
      return <button type="button" onClick={() => { index.current += 1; notify({ type: "info", title: `알림 ${index.current}`, message: "확인" }); }}>추가</button>;
    }

    vi.useFakeTimers();
    render(<NotificationProvider><StackTrigger /></NotificationProvider>);
    const trigger = screen.getByRole("button", { name: "추가" });
    for (let index = 1; index <= 5; index += 1) {
      fireEvent.click(trigger);
    }

    const notifications = screen.getAllByRole("status");
    expect(notifications.filter((item) => item.getAttribute("data-closing") !== "true")).toHaveLength(4);
    expect(screen.getByText("알림 1").closest("section")).toHaveAttribute("data-closing", "true");
    act(() => vi.advanceTimersByTime(180));
    expect(screen.queryByText("알림 1")).toBeNull();
  });

  it("Provider unmount 시 예약된 알림 타이머를 정리", () => {
    vi.useFakeTimers();
    const clearTimer = vi.spyOn(window, "clearTimeout");
    const { unmount } = render(<NotificationProvider><NotificationTrigger /></NotificationProvider>);

    fireEvent.click(screen.getByRole("button", { name: "알림 추가" }));
    unmount();

    expect(clearTimer).toHaveBeenCalled();
  });

  it("Quiz 중요 오류는 자동 종료되지 않고 직접 닫기만 허용", () => {
    vi.useFakeTimers();
    render(<NotificationProvider variant="quiz"><NotificationTrigger type="error" critical title="저장 여부 확인 필요" /></NotificationProvider>);
    fireEvent.click(screen.getByRole("button", { name: "알림 추가" }));

    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByRole("alert")).toHaveTextContent("저장 여부 확인 필요");
    fireEvent.click(screen.getByRole("button", { name: "저장 여부 확인 필요 알림 닫기" }));
    act(() => vi.advanceTimersByTime(180));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
