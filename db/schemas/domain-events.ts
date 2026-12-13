import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  jsonb,
  integer,
  timestamp,
  uniqueIndex,
  index,
  check,
  foreignKey,
  primaryKey,
} from "drizzle-orm/pg-core";
import { organizations } from "./access";
import { user } from "../auth-schema";
export const domainEventHeads = pgTable(
  "domain_event_heads",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    version: integer("version").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.entityType, t.entityId] }),
    check("domain_event_heads_version_positive", sql`${t.version}>0`),
  ],
);

export const domainEvents = pgTable(
  "domain_events",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    version: integer("version").notNull(),
    eventType: text("event_type").notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    uniqueIndex("domain_events_aggregate_version_unique").on(
      t.organizationId,
      t.entityType,
      t.entityId,
      t.version,
    ),
    uniqueIndex("domain_events_id_org_unique").on(t.id, t.organizationId),
    index("domain_events_retention_idx").on(t.createdAt),
    check("domain_events_version_positive", sql`${t.version}>0`),
  ],
);

export const domainDeliveries = pgTable(
  "domain_deliveries",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    eventId: text("event_id").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    destinationId: text("destination_id").notNull(),
    state: text("state").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: timestamp("available_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    claimToken: text("claim_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    lastError: text("last_error"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    uniqueIndex("domain_deliveries_destination_unique").on(t.eventId, t.kind, t.destinationId),
    foreignKey({
      name: "domain_deliveries_event_org_fk",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [domainEvents.id, domainEvents.organizationId],
    }).onDelete("cascade"),
    index("domain_deliveries_due_idx").on(t.state, t.availableAt),
    check(
      "domain_deliveries_state_valid",
      sql`${t.state} in ('pending','processing','delivered','skipped','dead')`,
    ),
    check(
      "domain_deliveries_kind_valid",
      sql`${t.kind} in ('webhook','notification','email','slack','push','analytics')`,
    ),
    check("domain_deliveries_attempts_valid", sql`${t.attempts} between 0 and 12`),
    check(
      "domain_deliveries_claim_valid",
      sql`(${t.state}='processing') = (${t.claimToken} is not null and ${t.leaseExpiresAt} is not null)`,
    ),
  ],
);
