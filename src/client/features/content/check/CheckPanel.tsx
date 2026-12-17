import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import type { ReactNode } from "react";
import { Button } from "@/client/components/ui/button";
import { useDebouncedValue } from "@/client/hooks/useDebouncedValue";
import { checkArticle } from "@/shared/article-check";
import type {
  ArticleCheck,
  ArticleCheckInput,
  RuleId,
  RuleResult,
} from "@/shared/article-check";
import { normalizeKeyphrase } from "@/types/schemas/content";
import type { ContentItemView, ContentScore } from "@/types/schemas/content";
import { SCORE_DOT_CLASSES, SCORE_LABELS } from "../libraryLabels";

const RULE_LABELS: Record<RuleId, string> = {
  keyphrase_title: "Keyphrase in title",
  keyphrase_introduction: "Keyphrase in introduction",
  keyphrase_subheadings: "Keyphrase in subheadings",
  keyphrase_density: "Keyphrase density",
  keyphrase_density_paragraph: "Keyphrase density per paragraph",
  keyphrase_slug: "Keyphrase in slug",
  keyphrase_meta_description: "Keyphrase in meta description",
  meta_description_length: "Meta description length",
  seo_title_length: "SEO title length",
  text_length: "Text length",
  image_alt: "Image alt text",
  image_alt_keyphrase: "Keyphrase in image alt text",
  internal_links: "Internal links",
  outbound_links: "Outbound links",
  links_per_paragraph: "Links per paragraph",
  previously_used_keyphrase: "Previously used keyphrase",
  sentence_length: "Sentence length",
  paragraph_length: "Paragraph length",
  subheading_distribution: "Subheading distribution",
  passive_voice: "Passive voice",
  transition_words: "Transition words",
};

const RULE_DOT_CLASSES: Record<RuleResult["color"], string> = {
  ...SCORE_DOT_CLASSES,
  na: "bg-muted-foreground/30",
};

function RuleRow({
  rule,
  onLocate,
  usedKeyphraseLinks,
}: {
  rule: RuleResult;
  onLocate: (paragraph: number) => void;
  usedKeyphraseLinks: ReactNode;
}) {
  return (
    <li className="flex gap-2">
      <span
        className={`mt-1.5 size-2 shrink-0 rounded-full ${RULE_DOT_CLASSES[rule.color]}`}
      />
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium">{RULE_LABELS[rule.id]}</p>
        <p className="text-muted-foreground">{rule.hint}</p>
        {rule.id === "previously_used_keyphrase" &&
          rule.color === "orange" &&
          usedKeyphraseLinks}
        {(rule.value !== null || rule.target !== null) && (
          <p className="text-xs text-muted-foreground">
            {[
              rule.value !== null && `Value: ${rule.value}`,
              rule.target !== null && `Target: ${rule.target}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {rule.locations.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-1">
            {rule.locations.map((location, i) =>
              location.paragraph !== undefined ? (
                <Button
                  key={i}
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto px-1"
                  onClick={() => onLocate(location.paragraph ?? 1)}
                >
                  Paragraph {location.paragraph}
                </Button>
              ) : (
                <span key={i} className="px-1 text-xs text-muted-foreground">
                  {location.heading !== undefined
                    ? `Subheading ${location.heading}`
                    : `Image ${location.image}`}
                </span>
              ),
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function RuleList({
  rules,
  onLocate,
  usedKeyphraseLinks,
}: {
  rules: RuleResult[];
  onLocate: (paragraph: number) => void;
  usedKeyphraseLinks: ReactNode;
}) {
  return (
    <ul className="space-y-2">
      {rules.map((rule) => (
        <RuleRow
          key={rule.id}
          rule={rule}
          onLocate={onLocate}
          usedKeyphraseLinks={usedKeyphraseLinks}
        />
      ))}
    </ul>
  );
}

function RuleGroupSection({
  title,
  rules,
  onLocate,
  usedKeyphraseLinks,
}: {
  title: string;
  rules: RuleResult[];
  onLocate: (paragraph: number) => void;
  usedKeyphraseLinks: ReactNode;
}) {
  const of = (...colors: RuleResult["color"][]) =>
    rules.filter((rule) => colors.includes(rule.color));
  const problems = of("red");
  const improvements = of("orange");
  const good = of("green");
  const unavailable = of("na");

  return (
    <section className="space-y-3">
      <h3 className="font-semibold">{title}</h3>
      {problems.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-medium uppercase text-muted-foreground">
            Problems
          </h4>
          <RuleList
            rules={problems}
            onLocate={onLocate}
            usedKeyphraseLinks={usedKeyphraseLinks}
          />
        </div>
      )}
      {improvements.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-medium uppercase text-muted-foreground">
            Improvements
          </h4>
          <RuleList
            rules={improvements}
            onLocate={onLocate}
            usedKeyphraseLinks={usedKeyphraseLinks}
          />
        </div>
      )}
      {good.length > 0 && (
        <details className="space-y-2">
          <summary className="cursor-pointer text-xs font-medium uppercase text-muted-foreground">
            Good ({good.length})
          </summary>
          <div className="pt-2">
            <RuleList
              rules={good}
              onLocate={onLocate}
              usedKeyphraseLinks={usedKeyphraseLinks}
            />
          </div>
        </details>
      )}
      {unavailable.length > 0 && (
        <details className="space-y-2">
          <summary className="cursor-pointer text-xs font-medium uppercase text-muted-foreground">
            Not available ({unavailable.length})
          </summary>
          <div className="pt-2">
            <RuleList
              rules={unavailable}
              onLocate={onLocate}
              usedKeyphraseLinks={usedKeyphraseLinks}
            />
          </div>
        </details>
      )}
    </section>
  );
}

// An average adult reads about 200 words a minute.
const WORDS_PER_MINUTE = 200;

function Insights({
  stats,
  hasKeyphrase,
}: {
  stats: ArticleCheck["stats"];
  hasKeyphrase: boolean;
}) {
  const minutes = Math.max(1, Math.round(stats.words / WORDS_PER_MINUTE));
  const items: [string, string | number][] = [
    ["Words", stats.words],
    ["Reading time", `${minutes} min`],
    ["Paragraphs", stats.paragraphs],
    ["Images", stats.images],
    ["Internal links", stats.internalLinks],
    ["Outbound links", stats.outboundLinks],
    ...(hasKeyphrase
      ? [
          ["Keyphrase uses", stats.keyphraseCount] as [string, number],
          ["Keyphrase density", `${stats.density}%`] as [string, string],
        ]
      : []),
  ];
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">Insights</h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        {items.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ScoreRow({ name, score }: { name: string; score: ContentScore }) {
  return (
    <div className="flex items-center gap-2">
      <span
        className={`inline-block size-2.5 rounded-full ${SCORE_DOT_CLASSES[score]}`}
      />
      <span className="font-medium">
        {name}: {SCORE_LABELS[score]}
      </span>
    </div>
  );
}

export function CheckPanel({
  projectId,
  item,
  seo,
  markdown,
  onLocate,
}: {
  projectId: string;
  item: ContentItemView;
  seo: Pick<
    ArticleCheckInput,
    | "title"
    | "metaDescription"
    | "slug"
    | "keyphrase"
    | "synonyms"
    | "cornerstone"
  >;
  markdown: string;
  onLocate: (paragraph: number) => void;
}) {
  const debounced = useDebouncedValue(markdown, 400);
  const check = useMemo(
    () =>
      checkArticle({
        markdown: debounced,
        ...seo,
        language: item.language,
        projectDomain: item.projectDomain,
        // The server only knows which articles share the saved keyphrase.
        usedKeyphrases:
          normalizeKeyphrase(seo.keyphrase ?? "") ===
          (item.seo.focusKeyphrase ?? "")
            ? item.usedKeyphrases
            : null,
      }),
    [debounced, seo, item],
  );

  const usedLinks = item.usedKeyphrases.length > 0 && (
    <div className="flex flex-wrap gap-x-2 text-xs">
      {item.usedKeyphrases.map((u) => (
        <Link
          key={u.itemId}
          to="/p/$projectId/content/new"
          params={{ projectId }}
          search={{ itemId: u.itemId }}
          className="underline underline-offset-2 hover:text-foreground"
        >
          {u.title}
        </Link>
      ))}
    </div>
  );

  return (
    <div className="space-y-4 rounded-lg border p-4 text-sm">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">Article check</h2>
        <p className="text-muted-foreground">
          Updates as you type. Free, nothing is saved.
        </p>
      </div>
      <div className="space-y-1">
        <ScoreRow name="SEO" score={check.seo.score} />
        <ScoreRow name="Readability" score={check.readability.score} />
      </div>
      <Insights stats={check.stats} hasKeyphrase={!!seo.keyphrase} />
      <RuleGroupSection
        title="SEO"
        rules={check.seo.rules}
        onLocate={onLocate}
        usedKeyphraseLinks={usedLinks}
      />
      <RuleGroupSection
        title="Readability"
        rules={check.readability.rules}
        onLocate={onLocate}
        usedKeyphraseLinks={usedLinks}
      />
    </div>
  );
}
