import { Link } from "@tanstack/react-router";
import { ExpandableList } from "@/client/components/ExpandableList";
import { Markdown } from "@/client/components/Markdown";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { formatDay } from "./labels";
import type { ActionDetail } from "./queries";

type Details = NonNullable<NonNullable<ActionDetail["nextStep"]>["details"]>;
type TechnicalDetails = Extract<Details, { kind: "technical" }>;
type FactsDetails = Extract<Details, { kind: "facts" }>;

const LINK_CLASS =
  "inline-flex items-center gap-1 underline-offset-4 hover:underline";

function UrlList({ urls }: { urls: readonly string[] }) {
  return (
    <ExpandableList
      className="space-y-1"
      items={urls}
      renderItem={(url) => (
        <li key={url} className="min-w-0 break-all" data-ph-mask>
          <SafeExternalLink url={url} label={url} className={LINK_CLASS} />
        </li>
      )}
    />
  );
}

export function TechnicalFindings({
  projectId,
  details,
  showInstruction,
}: {
  projectId: string;
  details: TechnicalDetails;
  showInstruction: boolean;
}) {
  const { totalUrls, issueType, auditId, canRecheck } = details;
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {totalUrls} affected {totalUrls === 1 ? "page" : "pages"}
      </p>
      <UrlList urls={details.urls} />
      {totalUrls > details.urls.length ? (
        <Link
          to="/p/$projectId/actions"
          params={{ projectId }}
          search={{ tab: "issues", issueType }}
          className="text-sm underline underline-offset-4"
        >
          See all {totalUrls} pages in Issues
        </Link>
      ) : null}
      {showInstruction ? (
        <p className="whitespace-pre-line">{details.howToFix}</p>
      ) : null}
      {canRecheck ? null : (
        <p className="text-muted-foreground">
          A single page check can&apos;t confirm this one. Fix it, then{" "}
          <Link
            to="/p/$projectId/audit"
            params={{ projectId }}
            search={{ auditId }}
            className="underline underline-offset-4"
          >
            run a new site audit
          </Link>
          .
        </p>
      )}
    </div>
  );
}

export function FactsFindings({ details }: { details: FactsDetails }) {
  const { statement, answer, sources, conflictsWith, note } = details;
  return (
    <div className="space-y-3">
      <div data-ph-mask>
        <p className="font-medium">{statement.title}</p>
        {statement.reason ? (
          <p className="whitespace-pre-line text-muted-foreground">
            {statement.reason}
          </p>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{note}</p>
      {answer ? (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground" data-ph-mask>
            {answer.prompt} · {answer.engine}
            {answer.answeredAt ? ` · ${formatDay(answer.answeredAt)}` : ""}
          </p>
          <div
            className="max-h-64 overflow-y-auto rounded-md border p-3"
            data-ph-mask
          >
            <Markdown>{answer.markdown}</Markdown>
          </div>
        </div>
      ) : null}
      {conflictsWith ? (
        <div className="space-y-1" data-ph-mask>
          <p className="text-xs text-muted-foreground">
            Conflicts with: {conflictsWith.label}
          </p>
          {conflictsWith.content ? (
            <div className="max-h-48 overflow-y-auto rounded-md border p-3">
              <Markdown>{conflictsWith.content}</Markdown>
            </div>
          ) : null}
        </div>
      ) : null}
      {sources.length > 0 ? (
        <ExpandableList
          className="space-y-1"
          items={sources}
          renderItem={(source) => (
            <li key={source.url} className="min-w-0 break-all" data-ph-mask>
              <SafeExternalLink
                url={source.url}
                label={source.title || source.domain}
                className={LINK_CLASS}
              />
            </li>
          )}
        />
      ) : null}
    </div>
  );
}
