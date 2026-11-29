import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminActionDialog from "./admin-action-dialog";

const future = () => new Date(Date.now() + 5 * 60_000).toISOString();

function props(overrides: Partial<React.ComponentProps<typeof AdminActionDialog>> = {}) {
  return {
    open: true,
    actionLabel: "KYVC 프로젝트 비공개 전환",
    phase: "READY" as const,
    challengeId: "challenge-a",
    expiresAt: future(),
    issuing: false,
    resending: false,
    submitting: false,
    error: "",
    onCancel: vi.fn(),
    onConfirm: vi.fn(),
    onResend: vi.fn(),
    ...overrides,
  };
}

describe("관리자 ADMIN_ACTION 재인증 Dialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("임의의 6자리 인증번호를 정답 판정 없이 제출", () => {
    const onConfirm = vi.fn();
    render(<AdminActionDialog {...props({ onConfirm })} />);

    fireEvent.paste(screen.getByLabelText("인증번호 1번째 숫자"), {
      clipboardData: { getData: () => "654321" },
    });
    fireEvent.click(screen.getByRole("button", { name: "변경 실행" }));

    expect(onConfirm).toHaveBeenCalledWith("654321");
    expect(screen.getByText("KYVC 프로젝트 비공개 전환")).toBeInTheDocument();
  });

  it("6자리 숫자가 아니면 제출 버튼을 비활성화", () => {
    const onConfirm = vi.fn();
    render(<AdminActionDialog {...props({ onConfirm })} />);

    fireEvent.paste(screen.getByLabelText("인증번호 1번째 숫자"), {
      clipboardData: { getData: () => "12345" },
    });

    expect(screen.getByRole("button", { name: "변경 실행" })).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("VERIFYING에는 입력 변경과 중복 제출을 차단하고 Mutation Loading을 표시", () => {
    render(<AdminActionDialog {...props({ phase: "VERIFYING", submitting: true })} />);

    expect(screen.getByLabelText("인증번호 1번째 숫자")).toBeDisabled();
    expect(screen.getByRole("button", { name: "변경 실행" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("인증번호 확인 중...");
  });

  it("재발급으로 challengeId가 바뀌면 기존 입력을 제거", () => {
    const { rerender } = render(<AdminActionDialog {...props()} />);
    fireEvent.paste(screen.getByLabelText("인증번호 1번째 숫자"), {
      clipboardData: { getData: () => "654321" },
    });

    rerender(<AdminActionDialog {...props({ challengeId: "challenge-b" })} />);

    expect(screen.getByLabelText("인증번호 1번째 숫자")).toHaveValue("");
  });
});
