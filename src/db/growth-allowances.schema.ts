import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { GROWTH_ALLOWANCES } from "@/shared/growth-limits";
import { organization } from "./better-auth-schema";

// Admission for monthly allowances: one row per admitted unit; the unique slot
// key is what stops concurrent claims from overrunning the plan limit.
export const usageAllowanceClaims = sqliteTable(
  "usage_allowance_claims",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    allowance: text("allowance", { enum: GROWTH_ALLOWANCES }).notNull(),
    period: text("period").notNull(), // YYYY-MM, UTC billing month
    slot: integer("slot").notNull(), // 1..limit
    subjectId: text("subject_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("usage_allowance_claims_slot_idx").on(
      t.organizationId,
      t.allowance,
      t.period,
      t.slot,
    ),
  ],
);
