import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";
import { describe, expect, it, vi } from "vitest";
import { WriteButton } from "./WriteButton";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children?: ReactNode; to?: string }) =>
    createElement("a", { href: to ?? "#" }, children),
  useNavigate: () => vi.fn(),
}));

vi.mock("@/client/features/sam/useSamAccess", () => ({
  useSamAccess: () => ({ status: "setup" }),
}));

vi.mock("@/client/features/growth-actions/actionStepMutations", () => ({
  useStartActionContent: () => ({ isPending: false, mutate: vi.fn() }),
}));

function render(contentItemId: string | null) {
  return load(
    renderToStaticMarkup(
      createElement(WriteButton, {
        projectId: "project-a",
        actionId: "action-a",
        contentItemId,
        status: "planned",
      }),
    ),
  );
}

describe("WriteButton without an OpenRouter key", () => {
  it("still opens an existing article", () => {
    const $ = render("item-a");
    expect($("button").attr("disabled")).toBeUndefined();
    expect($.text()).not.toContain("OpenRouter");
  });

  it("disables writing and links to the key setup", () => {
    const $ = render(null);
    expect($("button").attr("disabled")).toBeDefined();
    expect($.text()).toContain("Needs an OpenRouter API key");
    expect($("a").attr("href")).toBe("/help/openrouter-api-key");
  });
});
