import { isOrganizationType } from "@/server/lib/readiness/checks";
import {
  SCHEMA_GENERATABLE_TYPES,
  type SchemaGeneratableType,
  type SchemaHistoryPage,
} from "@/types/schemas/schemaMarkup";

type SchemaRule = { required: string[]; recommended: string[] };

const ARTICLE_RULE: SchemaRule = {
  required: ["headline"],
  recommended: [
    "author",
    "datePublished",
    "dateModified",
    "image",
    "publisher",
  ],
};

const SCHEMA_RULES: Record<string, SchemaRule> = {
  Organization: {
    required: ["name"],
    recommended: ["url", "logo", "sameAs", "contactPoint"],
  },
  LocalBusiness: {
    required: ["name", "address"],
    recommended: [
      "telephone",
      "url",
      "image",
      "openingHoursSpecification",
      "geo",
      "priceRange",
    ],
  },
  WebSite: { required: ["name", "url"], recommended: ["potentialAction"] },
  WebPage: { required: ["name"], recommended: ["url", "description"] },
  BreadcrumbList: { required: ["itemListElement"], recommended: [] },
  FAQPage: { required: ["mainEntity"], recommended: [] },
  HowTo: {
    required: ["name", "step"],
    recommended: ["image", "totalTime", "supply", "tool"],
  },
  Article: ARTICLE_RULE,
  BlogPosting: ARTICLE_RULE,
  Product: {
    required: ["name"],
    recommended: [
      "image",
      "description",
      "offers",
      "aggregateRating",
      "review",
      "brand",
      "sku",
    ],
  },
  Service: {
    required: ["name"],
    recommended: ["provider", "areaServed", "serviceType", "description"],
  },
};

export function ruleFor(type: string): SchemaRule | undefined {
  if (SCHEMA_RULES[type]) return SCHEMA_RULES[type];
  if (isOrganizationType(type)) {
    return type.endsWith("Business")
      ? SCHEMA_RULES.LocalBusiness
      : SCHEMA_RULES.Organization;
  }
  if (type === "NewsArticle") return ARTICLE_RULE;
  return undefined;
}

function matchesType(
  expected: SchemaGeneratableType,
  found: string,
): boolean {
  if (expected === "Organization") return isOrganizationType(found);
  if (expected === "Article") {
    return ["Article", "BlogPosting", "NewsArticle"].includes(found);
  }
  return expected === found;
}

/** The page has a node of this type and none of its required properties are missing. */
export function pagePassesType(
  page: Pick<SchemaHistoryPage, "types" | "issues">,
  type: SchemaGeneratableType,
): boolean {
  return (
    page.types.some((t) => matchesType(type, t)) &&
    !page.issues.some(
      (i) => i.severity === "critical" && matchesType(type, i.type),
    )
  );
}

export function recommendationTypeFor(
  found: string,
): SchemaGeneratableType | null {
  return SCHEMA_GENERATABLE_TYPES.find((t) => matchesType(t, found)) ?? null;
}
