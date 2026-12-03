import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSamAccess } from "@/client/features/sam/useSamAccess";
import { OutreachPanel } from "./OutreachPanel";
import type { ActionDetail } from "./queries";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children?: ReactNode; to?: string }) =>
    createElement("a", { href: to ?? "#" }, children),
}));

vi.mock("@/client/features/sam/useSamAccess", () => ({
  useSamAccess: vi.fn(),
}));

vi.mock("@/client/features/ai-visibility/shared", () => ({
  aiMoney: String,
}));

vi.mock("./queries", () => ({
  useUpdateAction: () => ({ isPending: false, mutate: vi.fn() }),
}));

vi.mock("./actionStepMutations", () => ({
  useGenerateOutreachDraft: () => ({ isPending: false, mutate: vi.fn() }),
}));

function render() {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the fields OutreachPanel reads
  const action = {
    id: "a1",
    status: "open",
    draftMarkdown: null,
    outreachDraftEstimate: null,
  } as unknown as ActionDetail;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the fields OutreachPanel reads
  const details = {
    kind: "outreach",
    page: null,
    competitors: [],
    citingAnswers: [],
    template: "Hello",
  } as never;
  return renderToStaticMarkup(
    createElement(OutreachPanel, { projectId: "p1", action, details }),
  );
}

describe("OutreachPanel without a draft estimate", () => {
  beforeEach(() => {
    vi.mocked(useSamAccess).mockReturnValue({ status: "ready" });
  });

  it("names the custom endpoint when a key is set", () => {
    const html = render();
    expect(html).toContain("OPENROUTER_BASE_URL");
    expect(html).not.toContain("model key is needed");
  });

  it("links to key setup when there is no key", () => {
    vi.mocked(useSamAccess).mockReturnValue({
      status: "setup",
      errorMessage: null,
      isRefetching: false,
      onRetry: vi.fn(),
    });
    const html = render();
    expect(html).toContain("A model key is needed");
    expect(html).toContain("/help/openrouter-api-key");
  });
});
