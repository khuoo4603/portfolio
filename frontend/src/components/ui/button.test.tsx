import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Button from "./button";

describe("Button", () => {
  afterEach(cleanup);

  it("disabled 상태에서 click을 막는다", () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>저장</Button>);

    const button = screen.getByRole("button", { name: "저장" });
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("busy 상태에서 click을 막고 loader와 aria-busy를 표시", () => {
    const onClick = vi.fn();
    render(<Button busy onClick={onClick}>저장</Button>);

    const button = screen.getByRole("button", { name: "저장" });
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.querySelector("svg")).not.toBeNull();
    expect(onClick).not.toHaveBeenCalled();
  });
});
