import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const articles = sqliteTable("articles", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  source_url: text("source_url").notNull().default(""),
  status: text("status").notNull().default("draft"),
  summary: text("summary").notNull().default(""),
  topics: text("topics").notNull().default("[]"),
  original_summary: text("original_summary").notNull().default(""),
  original_topics: text("original_topics").notNull().default("[]"),
  notes: text("notes").notNull().default(""),
  checks: text("checks").notNull().default("[]"),
  model: text("model").notNull().default(""),
  prompt_version: text("prompt_version").notNull().default(""),
  usage: text("usage").notNull().default("{}"),
  error: text("error").notNull().default(""),
  version: integer("version").notNull().default(1),
  created_at: text("created_at").notNull(),
  updated_at: text("updated_at").notNull(),
});

export const history = sqliteTable("history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  article_id: text("article_id").notNull().references(() => articles.id),
  action: text("action").notNull(),
  details: text("details").notNull(),
  created_at: text("created_at").notNull(),
});
