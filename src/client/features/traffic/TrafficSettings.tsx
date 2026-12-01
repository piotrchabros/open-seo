import { useState } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent } from "@/client/components/ui/card";
import { Input } from "@/client/components/ui/input";
import { CardShell } from "@/client/components/CardShell";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { CopyButton } from "@/client/components/CopyButton";
import { PermissionHint } from "@/client/components/PermissionHint";
import { QueryState } from "@/client/components/QueryState";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { organizationContextQueryOptions } from "@/client/features/team/organizationQueries";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { getClientAuthMode } from "@/lib/auth-mode";
import { hasOrgPermission } from "@/lib/org-permissions";
import {
  connectTrafficSite,
  disconnectTrafficSite,
  rotateTrafficToken,
} from "@/serverFunctions/traffic";
import {
  AI_TRAFFIC_SETUP_DOCS_URL,
  BOT_HITS_PATH,
  type TrafficMethod,
} from "@/shared/traffic";
import {
  formatDay,
  isLive,
  trafficKey,
  trafficSetupQueryOptions,
} from "./queries";
import { TrafficSnippets } from "./TrafficSnippets";

const METHODS: { value: TrafficMethod; label: string; hint: string }[] = [
  {
    value: "cloudflare_logpush",
    label: "Cloudflare Logpush",
    hint: "Cloudflare sends your site's request logs. Nothing to install.",
  },
  {
    value: "snippet",
    label: "Server snippet",
    hint: "A few lines in your Worker, Node, PHP or nginx setup.",
  },
];

// Mutation results carry the one-time token. A zero gcTime drops them from the
// mutation cache as soon as this component stops observing them.
const NO_CACHE = { gcTime: 0 };

type Issued = {
  token: string;
  ingestUrl: string;
  method: TrafficMethod;
  snippets: Parameters<typeof TrafficSnippets>[0]["snippets"];
};

/**
 * Connect a site, show its ingest token once, and rotate or disconnect it.
 * The token only ever lives in this component's state: never in the query
 * cache, storage or logs.
 */
export function TrafficSettings({ projectId }: { projectId: string }) {
  const setup = useQuery(trafficSetupQueryOptions(projectId));
  const org = useQuery(organizationContextQueryOptions());
  // The server re-checks; until the role is known, don't hide the controls.
  // Modes without accounts (Access, no-auth) always act as owner.
  const canManage =
    !org.data || hasOrgPermission(org.data.role, { integration: ["manage"] });
  const queryClient = useQueryClient();
  const [issued, setIssued] = useState<Issued | null>(null);
  const [method, setMethod] = useState<TrafficMethod>("cloudflare_logpush");
  const [dialog, setDialog] = useState<"rotate" | "disconnect" | null>(null);

  const afterChange = (client: QueryClient) =>
    client.invalidateQueries({ queryKey: trafficKey(projectId) });
  const connect = useMutation({
    ...NO_CACHE,
    mutationFn: () => connectTrafficSite({ data: { projectId, method } }),
    onSuccess: (result) => {
      setIssued(result);
      void afterChange(queryClient);
    },
  });
  const rotate = useMutation({
    ...NO_CACHE,
    mutationFn: () => rotateTrafficToken({ data: { projectId } }),
    onSuccess: (result) => {
      setIssued(result);
      setDialog(null);
      void afterChange(queryClient);
    },
  });
  const disconnect = useMutation({
    ...NO_CACHE,
    mutationFn: () => disconnectTrafficSite({ data: { projectId } }),
    onSuccess: () => {
      setIssued(null);
      setDialog(null);
      void afterChange(queryClient);
    },
  });
  const error = connect.error ?? rotate.error ?? disconnect.error;

  return (
    <div className="space-y-4">
      {getClientAuthMode() === "cloudflare_access" ? (
        <Alert variant="warning">
          <AlertDescription>
            Cloudflare Access would block bots from reaching{" "}
            <code>{BOT_HITS_PATH}</code>. Add an Access application for that
            path with a Bypass policy.
          </AlertDescription>
        </Alert>
      ) : null}
      <QueryState query={setup} errorFallback="Couldn't load traffic setup.">
        {(data) => (
          <CardShell title="Connection">
            <div className="space-y-4 text-sm">
              {data.connected ? (
                <div className="space-y-1">
                  <p className="flex items-center gap-2">
                    <span className="font-medium">
                      {METHODS.find((m) => m.value === data.method)?.label}
                    </span>
                    {isLive(data.lastHitAt) ? (
                      <Badge variant="success">Live</Badge>
                    ) : null}
                  </p>
                  <p className="text-muted-foreground">
                    Token ending …{data.hint} · Connected{" "}
                    {formatDay(data.createdAt.slice(0, 10))} ·{" "}
                    {data.lastHitAt
                      ? `Last hit ${new Date(data.lastHitAt).toLocaleString()}`
                      : "No hits yet"}
                  </p>
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {METHODS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={method === item.value}
                      disabled={!canManage}
                      onClick={() => setMethod(item.value)}
                      className="rounded-lg border border-border p-3 text-left aria-pressed:border-primary aria-pressed:bg-primary/5"
                    >
                      <span className="block font-medium">{item.label}</span>
                      <span className="text-muted-foreground">{item.hint}</span>
                    </button>
                  ))}
                </div>
              )}
              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  {data.connected ? (
                    <>
                      <Button
                        variant="outline"
                        onClick={() => setDialog("rotate")}
                      >
                        Rotate token
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => setDialog("disconnect")}
                      >
                        Disconnect
                      </Button>
                    </>
                  ) : (
                    <Button
                      pending={connect.isPending}
                      onClick={() => connect.mutate()}
                    >
                      Connect site
                    </Button>
                  )}
                </div>
              ) : (
                <PermissionHint action="connect or change this site's traffic connection" />
              )}
              {error ? (
                <p role="alert" className="text-destructive">
                  {getStandardErrorMessage(error)}
                </p>
              ) : null}
              {issued ? <IssuedToken issued={issued} /> : null}
              {data.connected || issued ? (
                <TrafficSnippets
                  method={
                    issued?.method ?? (data.connected ? data.method : method)
                  }
                  snippets={issued?.snippets ?? data.snippets}
                />
              ) : null}
              <p className="text-xs text-muted-foreground">
                Visitor IP addresses are used only to verify a bot and are never
                stored.{" "}
                <SafeExternalLink
                  url={AI_TRAFFIC_SETUP_DOCS_URL}
                  label="Setup guide"
                  className="inline-flex items-center gap-1 underline"
                />
              </p>
            </div>
          </CardShell>
        )}
      </QueryState>
      {dialog === "rotate" ? (
        <ConfirmDialog
          title="Rotate the token?"
          confirmLabel="Rotate token"
          pending={rotate.isPending}
          onConfirm={() => rotate.mutate()}
          onClose={() => setDialog(null)}
        >
          The old token stops working right away. Update your Logpush job or
          server snippet with the new one.
        </ConfirmDialog>
      ) : null}
      {dialog === "disconnect" ? (
        <ConfirmDialog
          destructive
          title="Disconnect this site?"
          confirmLabel="Disconnect"
          pending={disconnect.isPending}
          onConfirm={() => disconnect.mutate()}
          onClose={() => setDialog(null)}
        >
          The token stops working and new hits are no longer recorded. The hits
          already recorded for this site are deleted, so reconnecting starts
          from zero.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function IssuedToken({ issued }: { issued: Issued }) {
  return (
    <Card size="sm">
      <CardContent className="space-y-3">
        <Alert variant="warning">
          <AlertDescription>
            Copy this token now. You won't see it again.
          </AlertDescription>
        </Alert>
        <div className="flex items-center gap-2">
          <Input
            readOnly
            value={issued.token}
            aria-label="Ingest token"
            className="min-w-0 flex-1 font-mono text-xs"
            onFocus={(event) => event.currentTarget.select()}
          />
          <CopyButton value={issued.token} successMessage="Token copied" />
        </div>
        <div className="flex items-center gap-2">
          <Input
            readOnly
            value={issued.ingestUrl}
            aria-label="Ingest URL"
            className="min-w-0 flex-1 font-mono text-xs"
          />
          <CopyButton value={issued.ingestUrl} successMessage="URL copied" />
        </div>
      </CardContent>
    </Card>
  );
}
