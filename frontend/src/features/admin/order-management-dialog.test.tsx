import { cleanup,fireEvent,render,screen,within } from "@testing-library/react";
import { afterEach,describe,expect,it,vi } from "vitest";
import OrderManagementDialog from "./order-management-dialog";

describe("표시 순서 관리 모달", () => {
  afterEach(() => cleanup());

  it("변경 상태에서 초기화는 저장 없이 호출되고 저장 버튼만 활성화", async () => {
    const onReset = vi.fn();
    const onSave = vi.fn();
    render(
      <OrderManagementDialog open dirty onClose={vi.fn()} onReset={onReset} onSave={onSave}>
        <p>순서 목록</p>
      </OrderManagementDialog>,
    );

    const dialog = await screen.findByRole("dialog", { name: "표시 순서 관리" });
    const reset = within(dialog).getByRole("button", { name: "초기화" });
    const save = within(dialog).getByRole("button", { name: "순서 저장" });
    expect(reset).toBeEnabled();
    expect(save).toBeEnabled();
    fireEvent.click(reset);
    expect(onReset).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("busy 상태에서는 Footer 동작 버튼과 닫기를 비활성화", async () => {
    const onClose = vi.fn();
    render(
      <OrderManagementDialog open dirty busy onClose={onClose} onReset={vi.fn()} onSave={vi.fn()}>
        <p>순서 목록</p>
      </OrderManagementDialog>,
    );

    const dialog = await screen.findByRole("dialog", { name: "표시 순서 관리" });
    expect(within(dialog).getByRole("button", { name: "초기화" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "순서 저장" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });
});
