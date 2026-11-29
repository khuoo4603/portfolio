import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { NotificationProvider } from "@/components/ui/notification/notification-provider";
import type { AdminMonitoringData } from "./admin-types";
import { createMonitoringTarget, getAdminMonitoring, updateMonitoringSettings, updateMonitoringTarget } from "./admin-read-api";
import MonitoringScreen from "./monitoring-screen";

vi.mock("./admin-read-api", () => ({
  getAdminMonitoring: vi.fn(),
  updateMonitoringSettings: vi.fn(),
  createMonitoringTarget: vi.fn(),
  updateMonitoringTarget: vi.fn(),
}));

function monitoringData(): AdminMonitoringData {
  return {
    settings: {
      enabled: true,
      checkIntervalSeconds: 60,
      connectTimeoutMs: 2_000,
      requestTimeoutMs: 3_000,
      retryDelayMs: 0,
      maxRetries: 1,
      updatedAt: "2026-09-19T10:00:00+09:00",
    },
    targets: [
      {
        id: 7,
        serviceKey: "PORTFOLIO_BACKEND",
        displayName: "Portfolio API",
        healthUrl: "http://portfolio-backend:8080/actuator/health/readiness/very-long-path",
        enabled: true,
        displayOrder: 0,
        createdAt: "2026-09-19T10:00:00+09:00",
        updatedAt: "2026-09-19T10:00:00+09:00",
      },
      {
        id: 8,
        serviceKey: "LEGACY_SERVICE",
        displayName: "Legacy Service",
        healthUrl: null,
        enabled: false,
        displayOrder: 1,
        createdAt: "2026-09-19T10:00:00+09:00",
        updatedAt: "2026-09-19T10:00:00+09:00",
      },
    ],
  };
}

describe("Monitoring 독립 관리 화면", () => {
  beforeEach(() => {
    vi.mocked(getAdminMonitoring).mockReset();
    vi.mocked(updateMonitoringSettings).mockReset();
    vi.mocked(createMonitoringTarget).mockReset();
    vi.mocked(updateMonitoringTarget).mockReset();
    vi.mocked(getAdminMonitoring).mockImplementation(async () => monitoringData());
  });

  afterEach(() => cleanup());

  it("Target 표를 서버 표시 순서로 정렬하고 초기화는 재조회 없이 Draft 복원", async () => {
    vi.mocked(getAdminMonitoring).mockResolvedValueOnce({ ...monitoringData(), targets: [...monitoringData().targets].reverse() });
    render(<MonitoringScreen />);

    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Portfolio API");
    fireEvent.click(screen.getByRole("button", { name: "순서 관리" }));
    const dialog = screen.getByRole("dialog", { name: "표시 순서 관리" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Portfolio API 아래로" }));
    expect(within(dialog).getAllByRole("listitem")[0]).toHaveTextContent("Legacy Service");
    fireEvent.click(within(dialog).getByRole("button", { name: "초기화" }));
    expect(within(dialog).getAllByRole("listitem")[0]).toHaveTextContent("Portfolio API");
    expect(getAdminMonitoring).toHaveBeenCalledOnce();
  });

  it("설정 저장은 enabled true를 포함한 5개 숫자 payload를 Header 버튼으로 전송", async () => {
    vi.mocked(updateMonitoringSettings).mockResolvedValue(monitoringData().settings);
    render(<MonitoringScreen />);

    const interval = await screen.findByLabelText("검사 주기");
    fireEvent.change(interval, { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: "설정 저장" }));
    await waitFor(() => expect(updateMonitoringSettings).toHaveBeenCalledWith({
      enabled: true,
      checkIntervalSeconds: 120,
      connectTimeoutMs: 2_000,
      requestTimeoutMs: 3_000,
      retryDelayMs: 0,
      maxRetries: 1,
    }));
    expect(screen.getAllByRole("button", { name: "설정 저장" })).toHaveLength(1);
  });

  it("Settings 숫자 입력은 빈 값과 0을 구분해 검증", async () => {
    render(<MonitoringScreen />);

    const interval = await screen.findByLabelText("검사 주기");
    fireEvent.change(interval, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "설정 저장" }));
    expect(interval).toHaveAttribute("aria-invalid", "true");
    expect(updateMonitoringSettings).not.toHaveBeenCalled();
  });

  it("URL이 있는 Target은 목록 Switch에서 serviceKey 없이 PATCH", async () => {
    vi.mocked(updateMonitoringTarget).mockResolvedValue(monitoringData().targets[0]);
    render(<MonitoringScreen />);

    const toggle = await screen.findByRole("switch", { name: "Portfolio API 비활성화" });
    fireEvent.click(toggle);
    await waitFor(() => expect(updateMonitoringTarget).toHaveBeenCalledWith(7, {
      displayName: "Portfolio API",
      healthUrl: "http://portfolio-backend:8080/actuator/health/readiness/very-long-path",
      enabled: false,
    }));
  });

  it("Target 추가 Dialog는 빈 URL을 null로 POST", async () => {
    vi.mocked(createMonitoringTarget).mockResolvedValue(monitoringData().targets[1]);
    render(<MonitoringScreen />);

    await screen.findAllByText("Portfolio API");
    fireEvent.click(screen.getByRole("button", { name: "Target 추가" }));
    fireEvent.change(screen.getByLabelText("Service Key"), { target: { value: "NEW_SERVICE" } });
    fireEvent.change(screen.getByLabelText("표시명"), { target: { value: "New Service" } });
    fireEvent.click(screen.getByRole("button", { name: "Target 등록" }));
    await waitFor(() => expect(createMonitoringTarget).toHaveBeenCalledWith({
      serviceKey: "NEW_SERVICE",
      displayName: "New Service",
      healthUrl: null,
      enabled: false,
    }));
  });

  it("Target 수정 Dialog는 Service Key를 읽기 전용으로 두고 PATCH에서 제외", async () => {
    vi.mocked(updateMonitoringTarget).mockResolvedValue(monitoringData().targets[0]);
    render(<MonitoringScreen />);

    await screen.findAllByText("Portfolio API");
    fireEvent.click(screen.getByRole("button", { name: "Portfolio API Target 수정" }));
    expect(screen.queryByRole("textbox", { name: "Service Key" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("표시명"), { target: { value: "Portfolio Runtime API" } });
    fireEvent.click(screen.getByRole("button", { name: "Target 저장" }));
    await waitFor(() => expect(updateMonitoringTarget).toHaveBeenCalledWith(7, {
      displayName: "Portfolio Runtime API",
      healthUrl: "http://portfolio-backend:8080/actuator/health/readiness/very-long-path",
      enabled: true,
    }));
  });

  it("Target 일반 요청 오류는 Dialog를 유지하고 Notification으로 표시", async () => {
    vi.mocked(createMonitoringTarget).mockRejectedValue(new ApiError(500, {
      code: "COMMON_INTERNAL_ERROR",
      message: "Target을 등록하지 못했습니다.",
      traceId: "trace-target-general",
      fieldErrors: [],
    }));
    render(<NotificationProvider><MonitoringScreen /></NotificationProvider>);

    await screen.findAllByText("Portfolio API");
    fireEvent.click(screen.getByRole("button", { name: "Target 추가" }));
    fireEvent.change(screen.getByLabelText("Service Key"), { target: { value: "NEW_SERVICE" } });
    fireEvent.change(screen.getByLabelText("표시명"), { target: { value: "New Service" } });
    fireEvent.click(screen.getByRole("button", { name: "Target 등록" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Target을 등록하지 못했습니다.");
    expect(screen.getByRole("dialog", { name: "Target 추가" })).toBeInTheDocument();
  });
});
