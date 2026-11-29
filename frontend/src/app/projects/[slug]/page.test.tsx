import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_PORTFOLIO_FIXTURE } from "@/test/public-portfolio-fixture";
import { KYVC_PROJECT_FIXTURE } from "@/test/public-project-fixture";

const routeMocks = vi.hoisted(() => ({
  fetchPortfolio: vi.fn(),
  fetchProject: vi.fn(),
  refresh: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("next/navigation", () => ({
  notFound: routeMocks.notFound,
  useRouter: () => ({ refresh: routeMocks.refresh }),
}));
vi.mock("@/lib/analytics/page-view-action", () => ({ recordPageView: vi.fn() }));
vi.mock("@/lib/api/public-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/public-server")>();
  return {
    ...actual,
    fetchPublicPortfolio: routeMocks.fetchPortfolio,
    fetchPublicProject: routeMocks.fetchProject,
  };
});

import { PublicApiError } from "@/lib/api/public-server";
import ProjectPage, { generateMetadata } from "./page";

const originalPublicSiteUrl = process.env.PUBLIC_SITE_URL;

describe("동적 Project Detail Route", () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    delete process.env.PUBLIC_SITE_URL;
    routeMocks.fetchPortfolio.mockReset().mockResolvedValue(PUBLIC_PORTFOLIO_FIXTURE);
    routeMocks.fetchProject.mockReset().mockResolvedValue(KYVC_PROJECT_FIXTURE);
    routeMocks.notFound.mockClear();
    routeMocks.refresh.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    if (originalPublicSiteUrl === undefined) {
      delete process.env.PUBLIC_SITE_URL;
    } else {
      process.env.PUBLIC_SITE_URL = originalPublicSiteUrl;
    }
  });

  it.each(["unknown-project", "private-project"])(
    "%s Backend 404만 notFound로 변환",
    async (slug) => {
      routeMocks.fetchProject.mockRejectedValue(new PublicApiError(404, {
        code: "PROJECT_NOT_FOUND",
        message: "프로젝트를 찾을 수 없습니다.",
        traceId: `trace-${slug}`,
        fieldErrors: [],
      }));

      await expect(ProjectPage({ params: Promise.resolve({ slug }) })).rejects.toThrow("NEXT_NOT_FOUND");
      expect(routeMocks.notFound).toHaveBeenCalledTimes(1);
    },
  );

  it("Backend 503을 404로 오인하지 않고 traceId가 있는 안전 오류로 분리", async () => {
    routeMocks.fetchProject.mockRejectedValue(new PublicApiError(503, {
      code: "COMMON_INTERNAL_ERROR",
      message: "처리 실패",
      traceId: "trace-project-503",
      fieldErrors: [],
    }));

    const page = await ProjectPage({ params: Promise.resolve({ slug: "backend-error" }) });
    render(page);

    expect(routeMocks.notFound).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "503" })).toBeInTheDocument();
    expect(screen.getByText("Service unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("trace-project-503");
    expect(screen.getByRole("alert")).not.toHaveTextContent("127.0.0.1:8080");
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(routeMocks.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "홈으로 이동" })).toHaveAttribute("href", "/");
  });

  it("Project 조회 실패 시 Origin이나 Backend URL을 Metadata에 노출하지 않음", async () => {
    process.env.PUBLIC_SITE_URL = "https://public.example.test";
    routeMocks.fetchProject.mockRejectedValue(new PublicApiError(503));

    await expect(generateMetadata({ params: Promise.resolve({ slug: "metadata-failure" }) })).resolves.toEqual({});
  });
});
