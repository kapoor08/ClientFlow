import { businessChecks } from "./business-checks";
import { sql } from "drizzle-orm";
import {
  AnyPgColumn,
  foreignKey,
  check,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "../auth-schema";
import { organizations } from "./access";
import { createdAt, updatedAt } from "./helpers";
import { utcTransactionTimestamp } from "../utc-timestamps";

export const clients = pgTable(
  "clients",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    company: text("company"),
    status: text("status").notNull(),
    notes: text("notes"),
    createdByUserId: text("created_by_user_id").references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at"),
  },
  (table) => [
    ...businessChecks("clients"),
    index("cf054_clients_live_updated_idx")
      .on(table.organizationId.asc(), table.updatedAt.desc(), table.name.asc(), table.id.asc())
      .where(sql`${table.deletedAt} IS NULL`),
    index("cf054_clients_live_status_updated_idx")
      .on(
        table.organizationId.asc(),
        table.status.asc(),
        table.updatedAt.desc(),
        table.name.asc(),
        table.id.asc(),
      )
      .where(sql`${table.deletedAt} IS NULL`),
    uniqueIndex("clients_id_org_unique").on(table.id, table.organizationId),
  ],
);

export const clientNotes = pgTable(
  "client_notes",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    type: text("type").notNull().default("general"),
    content: text("content").notNull(),
    createdByUserId: text("created_by_user_id").references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      name: "client_notes_client_org_fk",
      columns: [table.clientId, table.organizationId],
      foreignColumns: [clients.id, clients.organizationId],
    }),
  ],
);

export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    status: text("status").notNull(),
    priority: text("priority"),
    startDate: timestamp("start_date"),
    dueDate: timestamp("due_date"),
    completedAt: timestamp("completed_at"),
    budgetType: text("budget_type"),
    budgetCents: integer("budget_cents"),
    createdByUserId: text("created_by_user_id").references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at"),
  },
  (table) => [
    ...businessChecks("projects"),
    index("cf054_projects_live_updated_idx")
      .on(table.organizationId.asc(), table.updatedAt.desc(), table.name.asc(), table.id.asc())
      .where(sql`${table.deletedAt} IS NULL`),
    index("cf054_projects_live_status_updated_idx")
      .on(
        table.organizationId.asc(),
        table.status.asc(),
        table.updatedAt.desc(),
        table.name.asc(),
        table.id.asc(),
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("cf054_projects_live_client_idx")
      .on(table.organizationId.asc(), table.clientId.asc())
      .where(sql`${table.deletedAt} IS NULL`),
    uniqueIndex("projects_id_org_unique").on(table.id, table.organizationId),
    foreignKey({
      name: "projects_client_org_fk",
      columns: [table.clientId, table.organizationId],
      foreignColumns: [clients.id, clients.organizationId],
    }),
  ],
);

/** Durable upload scope survives parent deletion so abandoned assets can be reclaimed. */
export const fileUploadIntents = pgTable(
  "file_upload_intents",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id").notNull(),
    userId: text("user_id").notNull(),
    storageKey: text("storage_key").notNull(),
    resourceType: text("resource_type").$type<"image" | "video" | "raw">(),
    uploadProtocol: text("upload_protocol").$type<"bounded-v1">(),
    contentVerifiedAt: timestamp("content_verified_at"),
    state: text("state").notNull().default("pending"),
    expiresAt: timestamp("expires_at").notNull(),
    cleanupAfter: timestamp("cleanup_after").notNull(),
    cleanupToken: text("cleanup_token"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("file_upload_intents_storage_key_unique").on(table.storageKey),
    check(
      "file_upload_intents_resource_type_valid",
      sql`${table.resourceType} in ('image','video','raw')`,
    ),
    index("file_upload_intents_pending_idx").on(table.organizationId, table.state, table.expiresAt),
    index("file_upload_intents_cleanup_idx").on(table.state, table.cleanupAfter),
  ],
);

export const projectFiles = pgTable(
  "project_files",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    uploadedByUserId: text("uploaded_by_user_id").references(() => user.id),
    storageProvider: text("storage_provider").notNull().default("cloudinary"),
    storageKey: text("storage_key").notNull(), // Cloudinary public_id
    resourceType: text("resource_type").$type<"image" | "video" | "raw">(),
    storageUrl: text("storage_url").notNull(), // Cloudinary secure_url
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type"),
    sizeBytes: integer("size_bytes"),
    createdAt: createdAt(),
    uploadIntentId: text("upload_intent_id").references(() => fileUploadIntents.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    ...businessChecks("project_files"),
    index("cf054_files_org_created_idx").on(
      table.organizationId.asc(),
      table.createdAt.desc(),
      table.id.asc(),
    ),
    index("cf054_files_org_project_created_idx").on(
      table.organizationId.asc(),
      table.projectId.asc(),
      table.createdAt.desc(),
      table.id.asc(),
    ),
    uniqueIndex("project_files_upload_intent_unique").on(table.uploadIntentId),
    foreignKey({
      name: "project_files_project_org_fk",
      columns: [table.projectId, table.organizationId],
      foreignColumns: [projects.id, projects.organizationId],
    }),
    check(
      "project_files_resource_type_valid",
      sql`${table.resourceType} in ('image','video','raw')`,
    ),
  ],
);

export const projectMembers = pgTable(
  "project_members",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectRole: text("project_role"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("project_members_project_user_unique").on(table.projectId, table.userId),
    foreignKey({
      name: "project_members_project_org_fk",
      columns: [table.projectId, table.organizationId],
      foreignColumns: [projects.id, projects.organizationId],
    }),
  ],
);

// taskBoardColumns is defined before tasks so the FK reference from tasks -> taskBoardColumns resolves correctly
export const taskBoardColumns = pgTable(
  "task_board_columns",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull().default("#3b82f6"),
    columnType: text("column_type"), // 'todo' | 'in_progress' | 'testing_qa' | 'completed' | null
    description: text("description"),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    ...businessChecks("task_board_columns"),
    uniqueIndex("task_board_columns_id_org_unique").on(table.id, table.organizationId),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    columnId: text("column_id").references(() => taskBoardColumns.id, {
      onDelete: "set null",
    }),
    parentTaskId: text("parent_task_id").references((): AnyPgColumn => tasks.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull(),
    priority: text("priority"),
    assigneeUserId: text("assignee_user_id").references(() => user.id),
    reporterUserId: text("reporter_user_id").references(() => user.id),
    dueDate: timestamp("due_date"),
    lastOverdueNotifiedAt: timestamp("last_overdue_notified_at"),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    position: integer("position"),
    estimateMinutes: integer("estimate_minutes"),
    estimateSetAt: timestamp("estimate_set_at"),
    actualMinutes: integer("actual_minutes"),
    refNumber: text("ref_number"),
    tags: text("tags").array().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at"),
  },
  (table) => [
    ...businessChecks("tasks"),
    index("cf054_tasks_live_board_idx")
      .on(table.organizationId.asc(), table.position.asc(), table.createdAt.desc(), table.id.asc())
      .where(sql`${table.deletedAt} IS NULL AND ${table.parentTaskId} IS NULL`),
    index("cf054_tasks_live_status_board_idx")
      .on(
        table.organizationId.asc(),
        table.status.asc(),
        table.position.asc(),
        table.createdAt.desc(),
        table.id.asc(),
      )
      .where(sql`${table.deletedAt} IS NULL AND ${table.parentTaskId} IS NULL`),
    index("cf054_tasks_live_project_board_idx")
      .on(
        table.organizationId.asc(),
        table.projectId.asc(),
        table.position.asc(),
        table.createdAt.desc(),
        table.id.asc(),
      )
      .where(sql`${table.deletedAt} IS NULL AND ${table.parentTaskId} IS NULL`),
    uniqueIndex("tasks_id_org_unique").on(table.id, table.organizationId),
    uniqueIndex("tasks_id_org_project_unique").on(table.id, table.organizationId, table.projectId),
    foreignKey({
      name: "tasks_project_org_fk",
      columns: [table.projectId, table.organizationId],
      foreignColumns: [projects.id, projects.organizationId],
    }),
    foreignKey({
      name: "tasks_column_org_fk",
      columns: [table.columnId, table.organizationId],
      foreignColumns: [taskBoardColumns.id, taskBoardColumns.organizationId],
    }),
    foreignKey({
      name: "tasks_parent_project_org_fk",
      columns: [table.parentTaskId, table.organizationId, table.projectId],
      foreignColumns: [table.id, table.organizationId, table.projectId],
    }),
    check(
      "tasks_not_own_parent",
      sql`${table.parentTaskId} is null or ${table.parentTaskId} <> ${table.id}`,
    ),
  ],
);

export const taskComments = pgTable(
  "task_comments",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    isInternal: boolean("is_internal").default(false).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at"),
  },
  (table) => [
    index("task_comments_history_idx")
      .on(table.organizationId.asc(), table.taskId.asc(), table.createdAt.desc(), table.id.desc())
      .where(sql`${table.deletedAt} IS NULL`),
    foreignKey({
      name: "task_comments_task_org_fk",
      columns: [table.taskId, table.organizationId],
      foreignColumns: [tasks.id, tasks.organizationId],
    }),
  ],
);

/** Durable receipt survives task, project, user and organization removal. */
export const taskAttachmentUploadIntents = pgTable(
  "task_attachment_upload_intents",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    taskId: text("task_id").notNull(),
    userId: text("user_id").notNull(),
    storageKey: text("storage_key").notNull(),
    resourceType: text("resource_type").$type<"image" | "video" | "raw">().notNull(),
    state: text("state").notNull().default("pending"),
    contentVerifiedAt: timestamp("content_verified_at"),
    verifiedUrl: text("verified_url"),
    verifiedMime: text("verified_mime"),
    verifiedBytes: integer("verified_bytes"),
    expiresAt: timestamp("expires_at").notNull(),
    cleanupAfter: timestamp("cleanup_after").notNull(),
    cleanupToken: text("cleanup_token"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("task_attachment_intents_key_unique").on(table.storageKey),
    index("task_attachment_intents_cleanup_idx").on(table.state, table.cleanupAfter),
    check(
      "task_attachment_intents_resource_valid",
      sql`${table.resourceType} in ('image','video','raw')`,
    ),
    check(
      "task_attachment_intents_state_valid",
      sql`${table.state} in ('pending','committed','cleanup','deleting','cleaned')`,
    ),
  ],
);

export const taskAttachments = pgTable(
  "task_attachments",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    uploadedByUserId: text("uploaded_by_user_id").references(() => user.id),
    storageProvider: text("storage_provider").notNull(),
    storageKey: text("storage_key").notNull(),
    uploadIntentId: text("upload_intent_id").references(() => taskAttachmentUploadIntents.id),
    resourceType: text("resource_type").$type<"image" | "video" | "raw">(),
    storageUrl: text("storage_url"),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type"),
    sizeBytes: integer("size_bytes"),
    createdAt: createdAt(),
  },
  (table) => [
    ...businessChecks("task_attachments"),
    uniqueIndex("task_attachments_intent_unique").on(table.uploadIntentId),
    check("task_attachments_resource_valid", sql`${table.resourceType} in ('image','video','raw')`),
    index("cf054_task_attachments_org_task_idx").on(table.organizationId.asc(), table.taskId.asc()),
    foreignKey({
      name: "task_attachments_task_org_fk",
      columns: [table.taskId, table.organizationId],
      foreignColumns: [tasks.id, tasks.organizationId],
    }),
  ],
);

export const taskAuditLogs = pgTable(
  "task_audit_logs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").references(() => user.id),
    action: text("action").notNull(),
    oldValues: jsonb("old_values"),
    newValues: jsonb("new_values"),
    createdAt: createdAt(),
  },
  (table) => [
    index("task_audit_history_idx").on(
      table.organizationId.asc(),
      table.taskId.asc(),
      table.createdAt.desc(),
      table.id.desc(),
    ),
    foreignKey({
      name: "task_audit_logs_task_org_fk",
      columns: [table.taskId, table.organizationId],
      foreignColumns: [tasks.id, tasks.organizationId],
    }),
  ],
);

export const taskAssignees = pgTable(
  "task_assignees",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    assignedAt: createdAt(),
  },
  (table) => [uniqueIndex("task_assignees_task_user_unique").on(table.taskId, table.userId)],
);

export const timeEntries = pgTable(
  "time_entries",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    minutes: integer("minutes").notNull(),
    description: text("description"),
    loggedAt: timestamp("logged_at").notNull().default(utcTransactionTimestamp),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("time_entries_project_history_idx").on(
      table.organizationId.asc(),
      table.projectId.asc(),
      table.loggedAt.desc(),
      table.id.desc(),
    ),
    index("time_entries_task_history_idx").on(
      table.organizationId.asc(),
      table.taskId.asc(),
      table.loggedAt.desc(),
      table.id.desc(),
    ),
    index("time_entries_project_idx").on(table.projectId),
    index("time_entries_task_idx").on(table.taskId),
    foreignKey({
      name: "time_entries_project_org_fk",
      columns: [table.projectId, table.organizationId],
      foreignColumns: [projects.id, projects.organizationId],
    }),
    foreignKey({
      name: "time_entries_task_project_org_fk",
      columns: [table.taskId, table.organizationId, table.projectId],
      foreignColumns: [tasks.id, tasks.organizationId, tasks.projectId],
    }),
    check("time_entries_positive_minutes", sql`${table.minutes} > 0`),
  ],
);

export type ProjectTemplateTask = {
  title: string;
  description?: string;
  priority?: string;
  dueDaysFromStart?: number;
};

export const projectTemplates = pgTable("project_templates", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  defaultStatus: text("default_status").default("planning").notNull(),
  defaultPriority: text("default_priority"),
  tasks: jsonb("tasks").$type<ProjectTemplateTask[]>().default([]).notNull(),
  createdByUserId: text("created_by_user_id").references(() => user.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
