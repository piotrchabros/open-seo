import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { MARKDOWN_COMPONENTS } from "@/client/components/Markdown";
import { rehypeUnverifiedMarks } from "./unverifiedMarks";

const PREVIEW_COMPONENTS = {
  ...MARKDOWN_COMPONENTS,
  mark: ({ children }: { children?: ReactNode }) => (
    <mark
      title="Not backed by a selected source"
      className="rounded bg-amber-200/70 px-0.5 text-foreground dark:bg-amber-400/30"
    >
      {children}
    </mark>
  ),
};

export function ArticlePreview({ body }: { body: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeUnverifiedMarks]}
      components={PREVIEW_COMPONENTS}
    >
      {body}
    </ReactMarkdown>
  );
}
