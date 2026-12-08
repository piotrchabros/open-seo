import {
  Activity,
  BellRing,
  BookOpen,
  Bookmark,
  Braces,
  Bot,
  Brain,
  ChartLine,
  ClipboardCheck,
  FileText,
  Globe,
  LayoutDashboard,
  Link2,
  ListChecks,
  ListTodo,
  MapPin,
  Megaphone,
  Radar,
  MessageSquare,
  PenLine,
  ScanSearch,
  Search,
  Sparkles,
  Split,
  TrendingUp,
} from "lucide-react";
import { linkOptions } from "@tanstack/react-router";
import { GoogleGlyphMuted } from "@/client/features/gsc/GoogleGlyph";

const projectNavItems = [
  {
    to: "/p/$projectId" as const,
    label: "Dashboard",
    icon: LayoutDashboard,
    // Without exact matching, the index path is a prefix of every project
    // route and the Dashboard item would render active everywhere.
    activeOptions: { exact: true, includeSearch: false },
  },
  {
    to: "/p/$projectId/actions" as const,
    label: "Actions",
    icon: ListTodo,
  },
  {
    to: "/p/$projectId/monitoring" as const,
    label: "Monitoring",
    icon: BellRing,
  },
  {
    to: "/p/$projectId/keywords" as const,
    label: "Keyword Research",
    icon: Search,
  },
  {
    to: "/p/$projectId/saved" as const,
    label: "Saved Keywords",
    icon: Bookmark,
  },
  {
    to: "/p/$projectId/rank-tracking" as const,
    label: "Rank Tracking",
    icon: TrendingUp,
  },
  {
    to: "/p/$projectId/local-seo" as const,
    label: "Local SEO",
    icon: MapPin,
  },
  {
    to: "/p/$projectId/search-performance" as const,
    label: "GSC Insights",
    icon: GoogleGlyphMuted,
  },
  {
    to: "/p/$projectId/domain" as const,
    label: "Domain Overview",
    icon: Globe,
  },
  {
    to: "/p/$projectId/backlinks" as const,
    label: "Backlinks",
    icon: Link2,
  },
  {
    to: "/p/$projectId/audit" as const,
    label: "Site Audit",
    icon: ClipboardCheck,
  },
  {
    to: "/p/$projectId/ai-visibility" as const,
    label: "Prompt Tracking",
    icon: ChartLine,
    activeOptions: { exact: true, includeSearch: false },
  },
  {
    to: "/p/$projectId/ai-visibility/research" as const,
    label: "Prompt Research",
    icon: Search,
  },
  {
    to: "/p/$projectId/ai-visibility/fan-out" as const,
    label: "Fan-out Queries",
    icon: Split,
  },
  {
    to: "/p/$projectId/prompt-explorer" as const,
    label: "Prompt Explorer",
    icon: MessageSquare,
  },
  {
    to: "/p/$projectId/readiness" as const,
    label: "AI Readiness",
    icon: ScanSearch,
  },
  {
    to: "/p/$projectId/schema" as const,
    label: "Schema",
    icon: Braces,
  },
  {
    to: "/p/$projectId/traffic" as const,
    label: "AI Traffic",
    icon: Activity,
  },
  {
    to: "/p/$projectId/prompt-intelligence" as const,
    label: "Prompt Intelligence",
    icon: ListChecks,
  },
  {
    to: "/p/$projectId/reports" as const,
    label: "Reports",
    icon: FileText,
  },
  {
    to: "/p/$projectId/context" as const,
    label: "Context",
    icon: Brain,
  },
  {
    to: "/p/$projectId/ai-ads" as const,
    label: "AI Ads",
    icon: Megaphone,
  },
  {
    to: "/p/$projectId/brand-analysis" as const,
    label: "Brand Analysis",
    icon: Radar,
  },
  {
    to: "/p/$projectId/knowledge" as const,
    label: "Knowledge",
    icon: BookOpen,
  },
  {
    to: "/p/$projectId/content" as const,
    label: "Content",
    icon: PenLine,
  },
  {
    to: "/p/$projectId/sam" as const,
    label: "AI Agent",
    icon: Sparkles,
  },
] as const;

// Project-independent. Rendered inside the project "AI Tools" group when a project
// is selected, and on its own (connectNavGroup) when none is.
const aiNavItem = linkOptions({
  to: "/ai" as const,
  label: "Agent setup",
  icon: Bot,
});

// Shown only when no project is selected; with a project, Agent setup lives in
// the "AI Tools" group below.
export const connectNavGroup = {
  label: "AI Tools",
  items: [aiNavItem],
};

function getProjectNavItems(projectId: string) {
  return linkOptions(
    projectNavItems.map((item) => ({
      ...item,
      params: { projectId },
      search: {},
    })),
  );
}

// Grouped by scope: "My Site" is the project's own domain (tracked data),
// "Research" is point-at-anything lookup tools, "Build visibility" creates
// content for AI answers. Groups without items are hidden.
export function getProjectNavGroups(projectId: string) {
  const all = getProjectNavItems(projectId);
  const byPath = (path: (typeof projectNavItems)[number]["to"]) =>
    all.find((i) => i.to === path)!;

  return [
    {
      label: "Overview",
      items: [
        byPath("/p/$projectId"),
        byPath("/p/$projectId/actions"),
        byPath("/p/$projectId/monitoring"),
        byPath("/p/$projectId/sam"),
      ],
    },
    {
      label: "Research",
      items: [
        byPath("/p/$projectId/keywords"),
        byPath("/p/$projectId/domain"),
        byPath("/p/$projectId/backlinks"),
      ],
    },
    {
      label: "AI Visibility",
      // Brand analysis and Ads are added here as their routes land.
      items: [
        byPath("/p/$projectId/ai-visibility/research"),
        byPath("/p/$projectId/prompt-explorer"),
        byPath("/p/$projectId/ai-visibility"),
        byPath("/p/$projectId/ai-visibility/fan-out"),
        byPath("/p/$projectId/prompt-intelligence"),
        byPath("/p/$projectId/ai-ads"),
        byPath("/p/$projectId/brand-analysis"),
      ],
    },
    {
      label: "My Site",
      // Readiness, Schema and Traffic are added here as their routes land.
      items: [
        byPath("/p/$projectId/search-performance"),
        byPath("/p/$projectId/rank-tracking"),
        byPath("/p/$projectId/local-seo"),
        byPath("/p/$projectId/saved"),
        byPath("/p/$projectId/audit"),
        byPath("/p/$projectId/readiness"),
        byPath("/p/$projectId/schema"),
        byPath("/p/$projectId/traffic"),
      ],
    },
    {
      label: "Build visibility",
      // Content and Knowledge are added here as their routes land.
      items: [
        byPath("/p/$projectId/content"),
        byPath("/p/$projectId/knowledge"),
      ],
    },
    {
      label: "AI Tools",
      items: [
        byPath("/p/$projectId/reports"),
        byPath("/p/$projectId/context"),
        aiNavItem,
      ],
    },
  ].filter((group) => group.items.length > 0);
}

export const dataforseoHelpLinkOptions = linkOptions({
  to: "/help/dataforseo-api-key",
});
