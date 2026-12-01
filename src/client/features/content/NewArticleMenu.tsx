import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, FileUp, Lightbulb, PenLine } from "lucide-react";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { useSamAccess } from "@/client/features/sam/useSamAccess";
import {
  OptimizeDialog,
  PromptPickerDialog,
  TitleDialog,
} from "./NewArticleDialogs";

type Dialog = "prompt" | "title" | "optimize";

/** Starts a new article: from a monitored prompt, a title or an existing page. */
export function NewArticleMenu({ projectId }: { projectId: string }) {
  const access = useSamAccess(projectId);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const disabled = access.status !== "ready";
  const close = () => setDialog(null);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button className="gap-2" />}>
          New article
          <ChevronDown className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuItem
            disabled={disabled}
            onClick={() => setDialog("prompt")}
          >
            <Lightbulb />
            Write for a monitored prompt
            <Badge variant="soft" className="ml-auto">
              Recommended
            </Badge>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled}
            onClick={() => setDialog("title")}
          >
            <PenLine />
            Write from your own title
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled}
            onClick={() => setDialog("optimize")}
          >
            <FileUp />
            Optimize existing
          </DropdownMenuItem>
          {access.status === "setup" && (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              Needs an OpenRouter API key.{" "}
              <Link
                to="/help/openrouter-api-key"
                className="underline underline-offset-2 hover:text-foreground"
              >
                Set it up
              </Link>
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "prompt" && (
        <PromptPickerDialog projectId={projectId} onClose={close} />
      )}
      {dialog === "title" && (
        <TitleDialog projectId={projectId} onClose={close} />
      )}
      {dialog === "optimize" && (
        <OptimizeDialog projectId={projectId} onClose={close} />
      )}
    </>
  );
}
