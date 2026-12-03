import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ReviewList } from "./ReviewList";
import { exportActions } from "./exportActions";
import type { ActionList, ActionRow } from "./queries";

let onExport: () => void;

vi.mock("@/client/components/ExportMenu", () => ({
  ExportMenu: (props: { onExport: () => void }) => {
    onExport = props.onExport;
    return null;
  },
}));
vi.mock("./exportActions", () => ({ exportActions: vi.fn() }));
vi.mock("./ActionEvidence", () => ({
  EvidenceList: () => null,
  RankFactors: () => null,
}));
vi.mock("./queries", () => ({
  assignableMembersQueryOptions: () => ({
    queryKey: ["members"],
    queryFn: () => Promise.resolve([]),
  }),
  useChangeActionStatus: () => ({ isPending: false, mutate: vi.fn() }),
}));

function action(id: string, type: ActionRow["type"]) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ReviewList and the export only read the fields set here; the full row is long and the test does not assert on the rest
  return {
    id,
    type,
    theme: "Pricing",
    title: id,
    reason: "",
    opportunity: "high",
    effort: "small",
    score: null,
    labels: [],
    evidence: [],
  } as unknown as ActionRow;
}

describe("ReviewList export", () => {
  it("exports every filtered row in server order, including collapsed ones", () => {
    const ids = Array.from({ length: 21 }, (_, i) => `a${i}`);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ReviewList only reads actions here; the full list shape is long and the test does not assert on the rest
    const list = {
      actions: [
        ...ids.slice(0, 10).map((id) => action(id, "content")),
        action("other", "optimize"),
        ...ids.slice(10).map((id) => action(id, "content")),
      ],
    } as unknown as ActionList;

    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ReviewList, {
          projectId: "p1",
          list,
          search: { tab: "review", type: "content" },
          onSearchChange: vi.fn(),
        }),
      ),
    );
    onExport();

    const exported = vi.mocked(exportActions).mock.calls[0][0];
    expect(exported.map((a) => a.id)).toEqual(ids);
  });
});
