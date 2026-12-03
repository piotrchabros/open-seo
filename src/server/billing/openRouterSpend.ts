import { billResearchSpend } from "./researchSpend";
import type { BillingCustomerContext } from "./subscription";
import {
  requireOpenRouterCostUsd,
  type ModelStep,
} from "@/server/lib/chatAgent";
import type { CreditFeature } from "@/shared/billing-credit-features";

/** onStepFinish for an admitted OpenRouter call: settles each step's actual cost, even if credits ran out since. When OpenRouter reports no cost, hosted bills maxCostUsd, or without it a bound from the step. */
export function billOpenRouterStep(
  customer: BillingCustomerContext,
  creditFeature: CreditFeature,
  operation: string,
  maxCostUsd?: number,
) {
  return async (step: ModelStep) => {
    const costUsd = await requireOpenRouterCostUsd(step, maxCostUsd);
    await billResearchSpend(customer, [
      { provider: "openrouter", creditFeature, operation, costUsd },
    ]);
  };
}
