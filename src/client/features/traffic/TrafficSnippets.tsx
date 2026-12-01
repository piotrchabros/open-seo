import { useState } from "react";
import { CopyButton } from "@/client/components/CopyButton";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/client/components/ui/tabs";
import type { TrafficMethod } from "@/shared/traffic";
import type { TrafficSetup } from "./queries";

type Snippets = TrafficSetup["snippets"];

const SNIPPET_TABS = [
  { value: "cloudflareWorker", label: "Cloudflare Worker" },
  { value: "node", label: "Node / Express" },
  { value: "php", label: "PHP" },
  { value: "nginx", label: "nginx" },
] as const;

/** Copyable code blocks for the chosen connection method. */
export function TrafficSnippets({
  method,
  snippets,
}: {
  method: TrafficMethod;
  snippets: Snippets;
}) {
  const [tab, setTab] = useState<string>(SNIPPET_TABS[0].value);
  if (method === "cloudflare_logpush") {
    return <CodeBlock label="Logpush job" code={snippets.cloudflareLogpush} />;
  }
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList variant="line">
        {SNIPPET_TABS.map((item) => (
          <TabsTrigger key={item.value} value={item.value}>
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {SNIPPET_TABS.map((item) => (
        <TabsContent key={item.value} value={item.value}>
          <CodeBlock label={item.label} code={snippets[item.value]} />
        </TabsContent>
      ))}
    </Tabs>
  );
}

function CodeBlock({ label, code }: { label: string; code: string }) {
  return (
    <div className="relative">
      <pre
        aria-label={label}
        className="max-h-80 overflow-auto rounded-md border border-border bg-muted p-3 pr-20 text-xs"
      >
        <code>{code}</code>
      </pre>
      <div className="absolute top-2 right-2">
        <CopyButton value={code} successMessage={`${label} copied`} />
      </div>
    </div>
  );
}
