import { billResearchSpend } from "./researchSpend";
import type { BillingCustomerContext } from "./subscription";
import { requireOpenRouterCostUsd } from "@/server/lib/chatAgent";
import type { CreditFeature } from "@/shared/billing-credit-features";

/** onStepFinish for an admitted OpenRouter call: settles each step's actual cost, even if credits ran out since. Uses maxCostUsd when OpenRouter reports no cost. */
export function billOpenRouterStep(
  customer: BillingCustomerContext,
  creditFeature: CreditFeature,
  operation: string,
  maxCostUsd?: number,
) {
  return async (step: { providerMetadata?: unknown }) => {
    const costUsd = await requireOpenRouterCostUsd(
      step.providerMetadata,
      maxCostUsd,
    );
    await billResearchSpend(customer, [
      { provider: "openrouter", creditFeature, operation, costUsd },
    ]);
  };
}
