import { cleanup,fireEvent,render,screen } from "@testing-library/react";
import { afterEach,describe,expect,it,vi } from "vitest";
import SortableList,{ moveItem } from "./sortable-list";

describe("관리자 정렬 목록", () => {
  afterEach(() => cleanup());

  it("moveItem은 원본을 바꾸지 않고 경계 밖 이동을 무시", () => {
    const source = ["a", "b", "c"];
    expect(moveItem(source, 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(source, -1, 1)).toBe(source);
    expect(source).toEqual(["a", "b", "c"]);
  });

  it("다른 SortableList의 Touch Row를 Drop 대상으로 사용하지 않음", () => {
    const referenceChange = vi.fn();
    const servicesChange = vi.fn();
    const originalElementFromPoint = document.elementFromPoint;
    const setPointerCapture = HTMLElement.prototype.setPointerCapture;
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: vi.fn() });
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
    render(
      <>
        <SortableList
          items={[{ id: 1, title: "Reference One" }, { id: 2, title: "Reference Two" }]}
          getKey={(item) => item.id}
          getTitle={(item) => item.title}
          onChange={referenceChange}
        />
        <SortableList
          items={[{ id: 3, title: "Service One" }, { id: 4, title: "Service Two" }]}
          getKey={(item) => item.id}
          getTitle={(item) => item.title}
          onChange={servicesChange}
        />
      </>,
    );

    const referenceRow = screen.getByRole("listitem", { name: "Reference One" });
    const serviceRow = screen.getByRole("listitem", { name: "Service Two" });
    vi.mocked(document.elementFromPoint).mockReturnValue(serviceRow);
    fireEvent.pointerDown(referenceRow, { pointerType: "touch", pointerId: 1 });
    fireEvent.pointerMove(referenceRow, { pointerType: "touch", pointerId: 1, clientX: 10, clientY: 10 });
    expect(referenceChange).not.toHaveBeenCalled();
    expect(servicesChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(referenceRow, { pointerType: "touch", pointerId: 1 });

    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: originalElementFromPoint });
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: setPointerCapture });
  });
});
