// Step configs shared by workflow and growth-job steps.

// A paid or metered step (a model call, a render, an allowance claim, a post)
// runs once: a retry could bill or post twice.
export const SINGLE_ATTEMPT = {
  retries: { limit: 0, delay: "1 second" as const },
  timeout: "2 minutes" as const,
};

// Steps that only read and write our own rows are free and safe to repeat, so
// an engine failure on one attempt does not fail the run.
export const FREE_STEP = {
  retries: { limit: 2, delay: "10 seconds" as const },
  timeout: "2 minutes" as const,
};
