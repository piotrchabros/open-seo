import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Brain } from "lucide-react";
import { QueryError } from "@/client/components/QueryState";
import { StatusScreen } from "@/client/components/StatusScreen";
import { Button } from "@/client/components/ui/button";
import { formatDay } from "@/client/features/growth-actions/labels";
import { growthAnalysesQueryOptions } from "@/client/features/growth-actions/queries";
import { analysisToOffer } from "./analysisToOffer";
import { DiscussAnalysisButton } from "./DiscussAnalysisButton";
import { useSamAccess } from "./useSamAccess";
import { useSamSessions } from "./useSamSessions";
import { SamSetupGate } from "./SamSetupGate";
import { SamConversation } from "./SamConversation";

/**
 * The SAM route's content: the active conversation, full-width. The chat
 * history list lives in the app sidebar (SamSidebarPanel); this component gates
 * on the OpenRouter key, then offers the newest finished analysis if no chat is
 * newer. Otherwise it lands the user in the most recent session, creating one
 * when the project has none.
 */
export function SamChat({
  projectId,
  activeSessionId,
}: {
  projectId: string;
  activeSessionId: string | undefined;
}) {
  const access = useSamAccess(projectId);

  // The ref (not isPending) guards the auto-create below: React can re-run the
  // effect before the mutation state updates, and it resets on settle so
  // archiving the last chat starts a fresh one.
  const creating = useRef(false);
  // Kept in state: the mutation's own callbacks fire for the create started
  // from the effect below, but the hook's `isError` can miss it and leave the
  // spinner up.
  const [createError, setCreateError] = useState<Error | null>(null);
  const { sessionsQuery, sessions, goToSession, createSession } =
    useSamSessions(projectId, {
      replace: true,
      onCreateError: setCreateError,
      onCreateSettled: () => {
        creating.current = false;
      },
    });
  const { mutate: createSessionMutate } = createSession;
  const startChat = useCallback(() => {
    creating.current = true;
    setCreateError(null);
    createSessionMutate();
  }, [createSessionMutate]);

  const analysesQuery = useQuery({
    ...growthAnalysesQueryOptions(projectId),
    enabled: !activeSessionId && access.status === "ready",
    // A cached list can predate the end of a run, so every landing reads it
    // again. A failed read must not hold up the chat, so it is not retried.
    staleTime: 0,
    retry: false,
  });
  const analysesLoading = analysesQuery.isPending || analysesQuery.isFetching;
  const offer =
    analysesQuery.data && sessionsQuery.data
      ? analysisToOffer(analysesQuery.data, sessionsQuery.data)
      : undefined;
  const hasOffer = offer !== undefined;

  // Landing without a session: wait for the user when there is an analysis to
  // offer. Else open the most recent chat, or start one when there is none.
  const firstSessionId = sessions[0]?.id;
  useEffect(() => {
    if (activeSessionId || access.status !== "ready") return;
    if (hasOffer || analysesLoading) return;
    if (firstSessionId) {
      goToSession(firstSessionId);
      return;
    }
    if (!sessionsQuery.isSuccess || creating.current) return;
    startChat();
  }, [
    activeSessionId,
    access.status,
    hasOffer,
    analysesLoading,
    firstSessionId,
    sessionsQuery.isSuccess,
    goToSession,
    startChat,
  ]);

  // The list holds every chat the user can open, so an id missing from it is
  // archived, deleted, or not theirs. The cached list can predate the link,
  // though (a chat started in another tab), so refetch once before saying so.
  const activeSession = sessions.find(
    (session) => session.id === activeSessionId,
  );
  // Gated on the cached list, not on isSuccess: a failed refetch keeps the
  // old list but leaves the query in error.
  const isMissing =
    activeSessionId !== undefined &&
    !activeSession &&
    sessionsQuery.data !== undefined;
  const [recheckedSessionId, setRecheckedSessionId] = useState<string>();
  const { refetch: refetchSessions } = sessionsQuery;
  useEffect(() => {
    if (!isMissing || recheckedSessionId === activeSessionId) return;
    void refetchSessions().finally(() =>
      setRecheckedSessionId(activeSessionId),
    );
  }, [isMissing, recheckedSessionId, activeSessionId, refetchSessions]);

  if (access.status === "checking") {
    return <StatusScreen pending />;
  }

  if (access.status === "error") {
    return (
      <StatusScreen>
        <QueryError
          error={access.error}
          fallback="Could not load AI Agent setup status."
          onRetry={access.onRetry}
          isRetrying={access.isRetrying}
        />
      </StatusScreen>
    );
  }

  // SAM cannot answer a turn without OPENROUTER_API_KEY, so surface setup
  // instructions instead of letting a chat fail mid-stream (self-hosted only).
  if (access.status === "setup") {
    return (
      <StatusScreen size="lg">
        <SamSetupGate
          errorMessage={access.errorMessage}
          isRefetching={access.isRefetching}
          onRetry={access.onRetry}
        />
      </StatusScreen>
    );
  }

  if (!activeSessionId) {
    const loadFailed = sessionsQuery.isError && !sessionsQuery.data;
    if (offer && !createError && !createSession.isPending) {
      return (
        <StatusScreen
          title={`Your analysis of ${formatDay(offer.createdAt)} is ready to discuss`}
        >
          <div className="flex flex-wrap justify-center gap-2">
            <DiscussAnalysisButton
              projectId={projectId}
              analysisId={offer.id}
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                firstSessionId ? goToSession(firstSessionId) : startChat()
              }
            >
              {firstSessionId ? "Open latest chat" : "New chat"}
            </Button>
          </div>
        </StatusScreen>
      );
    }
    // The lists are loading or a fresh chat is being created; the effect above
    // redirects into it. Either chat request can fail, and neither retries itself.
    return (
      <StatusScreen pending={!loadFailed && !createError}>
        {loadFailed ? (
          <QueryError
            error={sessionsQuery.error}
            fallback="Failed to load your chats."
            onRetry={() => void sessionsQuery.refetch()}
            isRetrying={sessionsQuery.isFetching}
          />
        ) : createError ? (
          <QueryError
            error={createError}
            fallback="Failed to start a new chat."
            onRetry={startChat}
          />
        ) : null}
      </StatusScreen>
    );
  }

  // Never open a chat the list has not confirmed. Wait for the list and the
  // one refetch, show the list error if either fails, else say it is gone.
  if (!activeSession) {
    const confirmed =
      sessionsQuery.data !== undefined &&
      recheckedSessionId === activeSessionId;
    if (sessionsQuery.isFetching || (!confirmed && !sessionsQuery.isError)) {
      return <StatusScreen pending />;
    }
    if (sessionsQuery.isError) {
      return (
        <StatusScreen>
          <QueryError
            error={sessionsQuery.error}
            fallback="Failed to load your chats."
            onRetry={() => void refetchSessions()}
          />
        </StatusScreen>
      );
    }
    return (
      <StatusScreen description="This chat was archived or does not exist.">
        <Button onClick={() => goToSession(firstSessionId)}>
          Go to your latest chat
        </Button>
      </StatusScreen>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Session title + the shortest path to inspect or correct the shared
          memory SAM reads and writes during the conversation. */}
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <span className="truncate text-sm font-medium text-foreground/80">
          {activeSession.title}
        </span>
        <Link
          to="/p/$projectId/context"
          params={{ projectId }}
          className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <Brain className="size-3.5" />
          Project memory
        </Link>
      </div>
      <div className="flex min-h-0 flex-1">
        {/* useAgentChat suspends while it fetches the session's history; this
            boundary keeps that suspension inside the chat panel instead of
            letting it bubble up and swap out the whole shell — which read as
            a full page refresh on every session switch. */}
        <Suspense fallback={<StatusScreen pending />}>
          <SamConversation
            key={activeSessionId}
            projectId={projectId}
            sessionId={activeSessionId}
          />
        </Suspense>
      </div>
    </div>
  );
}
