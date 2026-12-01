import { sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { projects } from "./app.schema";

// The business facts Organization / LocalBusiness markup is generated from.
// One row per project; every field is optional.
export const projectProfiles = sqliteTable("project_profiles", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  legalName: text("legal_name"),
  logoUrl: text("logo_url"),
  street: text("street"),
  locality: text("locality"),
  region: text("region"),
  postalCode: text("postal_code"),
  countryCode: text("country_code"),
  phone: text("phone"),
  email: text("email"),
  foundingDate: text("founding_date"),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by", { enum: ["user", "sam", "mcp"] }).notNull(),
});

// The profile's sameAs links (social and directory profiles), one row each.
export const projectProfileLinks = sqliteTable(
  "project_profile_links",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
  },
  (table) => [
    uniqueIndex("project_profile_links_project_url_idx").on(
      table.projectId,
      table.url,
    ),
  ],
);
