import type { ActionActor } from "@/server/features/growth-actions/types";
import type { ToolAuthContext } from "@/server/mcp/context";

export function mcpActor(
  auth: Pick<ToolAuthContext, "userId" | "clientLabel" | "actorKind">,
): ActionActor {
  return {
    kind: auth.actorKind ?? "mcp",
    userId: auth.userId,
    label: auth.clientLabel ?? null,
  };
}
