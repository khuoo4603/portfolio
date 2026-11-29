import { mapProjectDetail } from "@/features/portfolio/project-detail";
import { mapPublicPortfolio } from "@/features/portfolio/public-portfolio";
import { PUBLIC_PORTFOLIO_FIXTURE } from "@/test/public-portfolio-fixture";
import {
KYVC_PROJECT_FIXTURE,
MEDIA_PROJECT_FIXTURE
} from "@/test/public-project-fixture";
import { cleanup,fireEvent,render,screen,within } from "@testing-library/react";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import ProjectDetailView from "./project-detail-view";

const portfolio = mapPublicPortfolio(PUBLIC_PORTFOLIO_FIXTURE);

describe("동적 Project Detail View", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: !query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })));
  });

  it("Media 0건은 기존 Demo 5개와 모든 순환 Interaction을 복원", () => {
    render(<ProjectDetailView project={mapProjectDetail(KYVC_PROJECT_FIXTURE)} portfolio={portfolio} />);

    const carousel = screen.getByRole("region", { name: "KYvC 프로젝트 미디어" });
    const slides = carousel.querySelectorAll("[data-carousel-slide]");
    const previous = within(carousel).getByRole("button", { name: "이전 프로젝트 미디어" });
    const next = within(carousel).getByRole("button", { name: "다음 프로젝트 미디어" });
    expect(slides).toHaveLength(5);
    expect(carousel.querySelectorAll('[data-carousel-demo="true"]')).toHaveLength(5);
    expect(carousel.querySelectorAll('[data-carousel-media="true"]')).toHaveLength(0);
    expect(carousel.querySelector("[data-carousel-placeholder]")).not.toBeInTheDocument();
    expect(slides[0]).toHaveAttribute("data-active", "true");
    expect(within(carousel).getAllByText("KYvC / 이미지 준비 중")).toHaveLength(5);
    expect(within(carousel).getByText("KYvC 화면 01")).toBeInTheDocument();
    expect(within(carousel).getByText("KYvC 화면 05")).toBeInTheDocument();
    expect(within(carousel).getByText("01 / 05")).toBeInTheDocument();
    expect(within(carousel).queryByRole("img")).not.toBeInTheDocument();

    fireEvent.click(next);
    expect(within(carousel).getByText("02 / 05")).toBeInTheDocument();
    fireEvent.click(previous);
    expect(within(carousel).getByText("01 / 05")).toBeInTheDocument();
    fireEvent.keyDown(carousel, { key: "ArrowRight" });
    expect(within(carousel).getByText("02 / 05")).toBeInTheDocument();
    fireEvent.keyDown(carousel, { key: "ArrowLeft" });
    expect(within(carousel).getByText("01 / 05")).toBeInTheDocument();

    const stage = carousel.querySelector("[data-dragging]")!;
    fireEvent.pointerDown(stage, { isPrimary: true, pointerId: 1, pointerType: "touch", clientX: 180 });
    fireEvent.pointerMove(stage, { isPrimary: true, pointerId: 1, pointerType: "touch", clientX: 100 });
    fireEvent.pointerUp(stage, { isPrimary: true, pointerId: 1, pointerType: "touch", clientX: 100 });
    expect(within(carousel).getByText("02 / 05")).toBeInTheDocument();

    fireEvent.keyDown(carousel, { key: "ArrowLeft" });
    fireEvent.click(previous);
    expect(within(carousel).getByText("05 / 05")).toBeInTheDocument();
    fireEvent.click(next);
    expect(within(carousel).getByText("01 / 05")).toBeInTheDocument();
  });

  it("API Media가 있을 때 실제 imageUrl·altText·label 순서로 Carousel을 구성", () => {
    render(<ProjectDetailView project={mapProjectDetail(MEDIA_PROJECT_FIXTURE)} portfolio={portfolio} />);

    const carousel = screen.getByRole("region", { name: "Media Project 프로젝트 미디어" });
    const slides = carousel.querySelectorAll("[data-carousel-slide]");
    expect(slides).toHaveLength(2);
    expect(carousel.querySelectorAll('[data-carousel-demo="true"]')).toHaveLength(0);
    expect(carousel.querySelectorAll('[data-carousel-media="true"]')).toHaveLength(2);
    expect(within(carousel).getByRole("img", { name: "첫 화면" }).getAttribute("src"))
      .toContain("/fixture/one.webp");
    expect(within(carousel).getByText("01 / 02")).toBeInTheDocument();

    fireEvent.click(within(carousel).getByRole("button", { name: "다음 프로젝트 미디어" }));
    expect(within(carousel).getByText("02 / 02")).toBeInTheDocument();
    fireEvent.keyDown(carousel, { key: "ArrowLeft" });
    expect(within(carousel).getByText("01 / 02")).toBeInTheDocument();
    const stage = carousel.querySelector("[data-dragging]")!;
    fireEvent.pointerDown(stage, { isPrimary: true, pointerId: 1, pointerType: "touch", clientX: 180 });
    fireEvent.pointerMove(stage, { isPrimary: true, pointerId: 1, pointerType: "touch", clientX: 100 });
    fireEvent.pointerUp(stage, { isPrimary: true, pointerId: 1, pointerType: "touch", clientX: 100 });
    expect(within(carousel).getByText("02 / 02")).toBeInTheDocument();
    fireEvent.keyDown(carousel, { key: "ArrowLeft" });
    expect(within(carousel).getByText("01 / 02")).toBeInTheDocument();

    fireEvent.error(within(carousel).getByRole("img", { name: "첫 화면" }));
    expect(within(carousel).getByText("화면 1")).toBeInTheDocument();
  });
});
