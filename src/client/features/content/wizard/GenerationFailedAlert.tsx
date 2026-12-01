import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { InsufficientCreditsError } from "@/client/features/billing/InsufficientCreditsError";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import type { ErrorCode } from "@/shared/error-codes";

export function GenerationFailedAlert({ code }: { code: ErrorCode | null }) {
  if (code === "INSUFFICIENT_CREDITS") {
    return <InsufficientCreditsError variant="inline" />;
  }
  const reason =
    code && code !== "INTERNAL_ERROR"
      ? ` ${getStandardErrorMessage(new Error(code))}`
      : "";
  return (
    <Alert variant="warning">
      <AlertDescription>
        {`The last attempt didn't finish.${reason} Try again; nothing was kept.`}
      </AlertDescription>
    </Alert>
  );
}
