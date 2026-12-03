import { sortBy } from "remeda";
import { ContentTopicRepository } from "@/server/features/content-plan/repositories/ContentTopicRepository";
import { AppError } from "@/server/lib/errors";
import {
  AI_FAN_OUT_ENGINES,
  type AiAnswerDetail,
} from "@/shared/ai-visibility";
import { aiDayWindow } from "@/shared/ai-visibility-metrics";
import { aiEngineSchema } from "@/types/schemas/ai-visibility";
import type { FanOutInput, FanOutList } from "@/types/schemas/fanOut";
import {
  getFanOutStart,
  listAnswerFanOutQueries,
  listFanOutCoverage,
  listFanOutRows,
} from "../repositories/aiFanOutRepository";
import { loadAiAnswer } from "./aiVisibilityResults";

/** One answer with the searches its engine listed. */
export async function getAnswerWithFanOut(input: {
  projectId: string;
  observationId: string;
}): Promise<AiAnswerDetail> {
  // Rejects an answer from another project before its queries are read.
  const answer = await loadAiAnswer(input);
  if (!AI_FAN_OUT_ENGINES.some((e) => e === answer.observation.engine))
    return { ...answer, fanOut: { status: "not_supported", queries: [] } };
  const queries = await listAnswerFanOutQueries(
    input.projectId,
    input.observationId,
  );
  return {
    ...answer,
    fanOut: {
      status: queries.length > 0 ? "collected" : "not_collected",
      queries,
    },
  };
}

export async function getFanOutQueries(
  input: FanOutInput,
): Promise<FanOutList> {
  if (input.from && input.to && input.from > input.to)
    throw new AppError("VALIDATION_ERROR", "from must not be after to.");
  const window = {
    projectId: input.projectId,
    engine: input.engine,
    promptId: input.promptId,
    start: input.from && aiDayWindow(input.from, input.from).start,
    end: input.to && aiDayWindow(input.to, input.to).end,
  };

  const [collectionStartedAt, coverage, rows, topics] = await Promise.all([
    getFanOutStart(input.projectId),
    listFanOutCoverage(window),
    listFanOutRows(window),
    ContentTopicRepository.listFanOutTopics(input.projectId),
  ]);

  const answered = new Map(coverage.map((row) => [row.engine, row]));
  const engines = input.engine ? [input.engine] : aiEngineSchema.options;
  const topicByKey = new Map(
    topics.map(({ keyword, ...topic }) => [keyword, topic]),
  );
  const needle = input.q?.toLowerCase();
  const matching = rows
    .filter(
      (row) =>
        !needle ||
        row.query.toLowerCase().includes(needle) ||
        row.prompt.toLowerCase().includes(needle),
    )
    .map((row) => ({ ...row, topic: topicByKey.get(row.queryKey) ?? null }));

  const order = {
    answers: [(r: (typeof matching)[number]) => r.answers, "desc"],
    lastSeen: [(r: (typeof matching)[number]) => r.lastSeenAt, "desc"],
    query: [(r: (typeof matching)[number]) => r.query, "asc"],
  } as const;
  return {
    collectionStartedAt,
    coverage: engines.map((engine) => {
      const supported = AI_FAN_OUT_ENGINES.some((e) => e === engine);
      const count = answered.get(engine)?.answered ?? 0;
      return {
        engine,
        supported,
        answered: count,
        collected:
          supported && count > 0
            ? (answered.get(engine)?.collected ?? 0)
            : null,
      };
    }),
    rows: sortBy(
      matching,
      order[input.sort ?? "answers"],
      [(r) => r.query, "asc"],
      [(r) => r.promptId, "asc"],
      [(r) => r.engine, "asc"],
    ),
  };
}
