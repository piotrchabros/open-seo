# Fan-out comparability test (FR-405)

**Status: the run is not planned.** The user dropped it on 2026-12-03, before any call. Fan-out queries are stored under the current request settings, and the setting stays off. The method below is kept in case the question is revisited after real answers show how many queries are returned. Any run needs a new approval.

This is the method for one test. It asks whether adding `force_web_search` to the ChatGPT scraper request changes the mention rate or the citation rate of tracked prompts.

## Status

- The method is fixed before any call. The pass rule cannot change after the first answer is seen.
- No run has happened. There are no results.
- The test covers ChatGPT only. Settings of other engines stay as they are.
- A pass does not turn the setting on. Turning it on is a separate change, with a marked date in the trend.
- If the test does not pass, the setting stays off.

## Design

- 30 distinct tracked prompts, one brand, one market (location and language). No prompt names the brand or its domain.
- Arm A is the current request: the output of `aiTrackingTaskBody`, unchanged. Arm B is the same request plus `force_web_search: true`.
- 5 repeats per prompt and arm. That is 300 calls.
- The A and B call of a pair run back to back. The arm that goes first alternates: A goes first when repeat plus prompt number is even.
- Calls run one at a time, and the whole main run fits in 24 hours.
- A probe runs first: one A call and one B call with the same prompt. Probe answers are never analysed.
- The script reads the raw provider answers. It does not go through the app, so nothing enters the tracked data. It writes a local file and nothing to the database.
- Choose the prompts before seeing any comparison answer.

## Scoring

- Each answer is read with `parseDataforseoAnswer` and matched with `matchAiBrand` against the project's own brand.
- Mentioned is 0 or 1. Cited is 0 or 1. Each is a separate rate.
- Per-prompt rates use the answers that are available. Competitors are not scored.

## Missing answers

- A missing answer is a failed call, an unreadable or empty answer, or a call that was started and has no result.
- A missing answer is never repeated, because a lost reply may have been charged.
- Every comparison is done twice. The lowest case fills a missing A answer with 1 and a missing B answer with 0. The highest case does the opposite.
- Both cases must pass.

## Statistics

Everything below is done separately for the mention rate and the citation rate, and separately for the lowest and the highest case.

- `x[p][r]` is the score of prompt p, repeat r, for one arm.
- The observed difference is `D = (sum of B - sum of A) / 150`. It equals the mean over prompts of the per-prompt rate difference B minus A.
- Make 10,000 resamples. The random generator is mulberry32 with seed 405, restarted for each comparison. In each resample, draw 30 prompts with replacement.
- B-A resample: the mean of the B minus A differences of the drawn prompts.
- A-vs-A resample: for each drawn prompt, draw two pseudo-arms of 5 answers each, with replacement, from that prompt's 5 A answers. Take the mean difference over the drawn prompts and multiply it by the square root of 5/4.
- Why the correction: both pseudo-arms have 5 answers, like the real arms. Drawing from 5 observed answers understates their variance by 4/5, and the factor of the square root of 5/4 puts it back. Without it the range would be about 11% too narrow.
- Each 95% range is the sorted resamples at 0-based positions 250 and 9749. There is no interpolation.

## Pass rule

For both rates and both fillings, all of these must hold:

- D is inside the A-vs-A range, ends included.
- The 95% interval of the B-A resamples lies within -0.05 and +0.05, ends included.
- Arm A's pooled rate is strictly between 0 and 1. Otherwise there is no signal, and the result is "not proven".

The run itself must also be sound:

- Both probe calls have a readable answer and a known cost of at most $0.004.
- All 300 main calls were started.
- At most 6 main answers are missing.
- No call cost more than $0.004.
- The first and the last main call are less than 24 hours apart.

Anything else is "not proven", and the setting stays off. If a limit stops the run early, the result is also "not proven".

## What the test can show

R18 sets the rule: the mean B-A difference must lie inside the A-vs-A range, and the B-A interval must lie within 5 points. Four parts refine R18 and are not in it:

- the handling of missing answers (two fillings, both must pass),
- the stop after more than 6 missing answers,
- "no signal means not proven",
- the correction of the A-vs-A range by the square root of 5/4.

The first three can only turn a pass into "not proven". The fourth widens the A-vs-A range by about 12%, so it is slightly more lenient than a range without it. It does not affect the 5 point rule.

With 30 prompts and 5 repeats the approved 5 point rule will usually say "not proven". That does not mean "different". It means the data are too noisy to show that the arms are the same.

This is a simulation with no real difference between the arms. It used 30 prompts and 5 repeats, 1000 trials with 600 resamples each, and one rate. The script uses 10,000 resamples.

| Prompts with signal | Mean half-width of the B-A interval | Full rule passes |
| ------------------- | ----------------------------------- | ---------------- |
| 30 at 50%           | 10.9 points                         | 0%               |
| 30 at 20%           | 8.8 points                          | 0%               |
| 10 at 50%, rest 0%  | 6.3 points                          | 3%               |
| 6 at 50%, rest 0%   | 4.9 points                          | 19%              |
| 30 at 5%            | 4.7 points                          | 15%              |
| 3 at 50%, rest 0%   | 3.1 points                          | 53%              |

- Both rates must pass, so the real chance of a pass can be lower still.
- Prompts where the brand is sometimes mentioned carry signal, but then a pass is nearly impossible. Prompts where it is almost always or almost never mentioned pass more easily, but then the test says little.
- The rule is not changed here. Changing the margin or the volume (more answers) needs a user decision before the first call.

## Spending and commands

- 302 calls (2 probe, 300 main) at $0.004 are $1.208 raw. The hard limit is $1.25.
- The price and the limit are fixed in the script. They are not read from the app's price constants.
- The script needs the direct provider key and refuses Every App mode. Hosted billing would cost more.
- The default command is a dry run. It prints the plan and makes no call.
- A live run needs `--phase=probe` or `--phase=main` and `--confirmLive=true`. It refuses to run in CI.
- `--phase=analyze` is free and reads only the file.
- The file is `.logs/fan-out-comparability.jsonl`. Its first line holds the full input, and a different input is refused. Keep it local and never commit it.
- Each call is recorded as started before it is sent. A started call is never sent again.
- A call with no known cost counts at the larger of $0.004 and the highest price seen.
- Before each call the script stops if:
  - a price above $0.004 is in the file,
  - the spent amount plus the highest price would pass $1.25,
  - more than 6 main answers are missing, or
  - more than 24 hours have passed since the first main call.
- The script also stops after two failures in a row. A later run continues with the next call and leaves the failed ones missing.
- The main phase refuses to start unless the probe is good. A bad probe cannot be repeated in the same file.
- Moving or deleting the file, or using another checkout, does not restart the approval. Earlier spend still counts. A second probe, a second run or a higher price needs a new approval.

## Results

None. The run was dropped before any call.
