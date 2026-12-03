import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActionNextStep } from "./ActionNextStep";
import type { ActionDetail } from "./queries";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children?: ReactNode; to?: string }) =>
    createElement("a", { href: to ?? "#" }, children),
  useNavigate: () => vi.fn(),
}));

vi.mock("@/client/features/sam/useSamAccess", () => ({
  useSamAccess: () => ({ status: "ready" }),
}));

vi.mock("./OutreachPanel", () => ({ OutreachPanel: () => null }));

vi.mock("./actionStepMutations", () => ({
  useRecheckAction: () => ({ isPending: false, mutate: vi.fn() }),
  useStartActionContent: () => ({ isPending: false, mutate: vi.fn() }),
  useSubmitActionIndexing: () => ({ isPending: false, mutate: vi.fn() }),
}));

describe("ActionNextStep", () => {
  it("shows a failed re-check even when no next step is offered", () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the fields ActionNextStep reads
    const action = {
      id: "a1",
      type: "technical",
      status: "done",
      nextStep: null,
      recheck: {
        status: null,
        outcome: "failed",
        message: "The page could not be read.",
        checkedAt: null,
      },
    } as unknown as ActionDetail;
    const html = renderToStaticMarkup(
      createElement(ActionNextStep, { projectId: "p1", action }),
    );
    expect(html).toContain("The page could not be read.");
  });
});
