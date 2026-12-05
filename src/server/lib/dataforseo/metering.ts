import type { CreditFeature } from "@/shared/billing-credit-features";
import {
  getOrCreateOrganizationCustomer,
  reserveUsageCredits,
  settleUsageCredits,
} from "@/server/billing/subscription";
import type { BillingCustomerContext } from "@/server/billing/subscription";
import {
  DataforseoChargedTaskError,
  type DataforseoApiCallCost,
  type DataforseoApiResponse,
  invalidFieldName,
} from "@/server/lib/dataforseo/envelope";
import {
  inDataforseoSlot,
  settleAfterCalls,
} from "@/server/lib/dataforseo/request-slots";
import { isHostedServerAuthMode } from "@/server/lib/runtime-env";
import { AppError } from "@/server/lib/errors";

/**
 * The one seam every DataForSEO charge passes through (hosted mode only).
 * Order: reserve the estimate on the org's credits -> provider calls -> settle
 * the hold on their real cost. The hold is atomic in Autumn, so concurrent
 * calls cannot all pass on one stale balance reading. In a request the
 * results return before the settle, which runs after the response
 * (settleAfterCalls): the hold already covers the calls, and the settle never
 * throws, so the customer needn't wait on Autumn.
 *
 * A batch of calls shares one hold and one settle per credit pool it draws
 * on, with each call placed and refused as its own hold would be (see
 * reserveUsageCredits): holding and settling per call sent up to 40 Autumn
 * requests per rank check batch, and enough of them hit the SDK's timeout to
 * drop charges.
 */
export async function meterDataforseoCalls<T>(
  customer: BillingCustomerContext,
  executes: Array<() => Promise<DataforseoApiResponse<T>>>,
  callCredits: number[],
  creditFeature: CreditFeature,
): Promise<PromiseSettledResult<T>[]> {
  if (executes.length === 0) return [];
  const isHostedMode = await isHostedServerAuthMode();

  if (!isHostedMode) {
    return Promise.allSettled(
      executes.map(async (execute) => (await execute()).data),
    );
  }

  const billingCustomer = await getOrCreateOrganizationCustomer(customer);
  const { holds, refusedCalls } = await reserveUsageCredits({
    customer,
    customerId: billingCustomer.id,
    callCredits,
    creditFeature,
  });

  const billed: Array<DataforseoApiCallCost | null> = executes.map(() => null);
  return settleAfterCalls(
    Promise.allSettled(
      executes.map(async (execute, index) => {
        if (refusedCalls.includes(index)) {
          throw new AppError("INSUFFICIENT_CREDITS");
        }
        try {
          const result = await execute();
          billed[index] = result.billing;
          return result.data;
        } catch (error) {
          // Transport / auth / upstream failure: nothing was billed.
          if (!(error instanceof DataforseoChargedTaskError)) throw error;
          // A malformed request (DataForSEO "Invalid Field: ...") that
          // DataForSEO did not bill returns no value to the customer, so don't
          // charge — surface it as a non-reportable VALIDATION_ERROR. If
          // DataForSEO still billed us (costUsd > 0), charge that cost so the
          // spend stays metered and visible instead of silently eaten.
          if (error.isInvalidField && error.billing.costUsd <= 0) {
            // Non-reportable, so this is the only record. The field name, not
            // the message, which quotes the value that was sent.
            console.warn("dataforseo.invalid-field", {
              event: "dataforseo.invalid-field",
              path: `/${error.billing.path.join("/")}`,
              field: invalidFieldName(error.message),
            });
            throw new AppError("VALIDATION_ERROR", error.message);
          }
          billed[index] = error.billing;
          throw error;
        }
      }),
    ),
    // Both holds of a split batch at once, so two finalizes that each retry
    // after a timeout still fit the time a Worker gets after its response.
    async () => {
      await Promise.all(
        holds.map((hold) =>
          settleUsageCredits({
            customer,
            hold,
            creditFeature,
            costs: hold.callIndexes
              .map((index) => billed[index])
              .filter((cost) => cost !== null),
          }),
        ),
      );
    },
  );
}

export async function meterDataforseoCall<T>(
  customer: BillingCustomerContext,
  execute: () => Promise<DataforseoApiResponse<T>>,
  estimatedCredits: number,
  creditFeature: CreditFeature,
): Promise<T> {
  // Cap how many single calls run at once per request (request-slots.ts), so
  // a settle always has a connection. Batches skip the cap: live batches run
  // only in Workflows, and the batch a request makes posts quick tasks.
  // Live answers a request makes (trackingLive) go through here, one at a time.
  const [result] = await meterDataforseoCalls(
    customer,
    [() => inDataforseoSlot(execute)],
    [estimatedCredits],
    creditFeature,
  );
  if (result.status === "rejected") throw result.reason;
  return result.value;
}
