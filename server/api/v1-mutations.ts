import "server-only";
import { commandDate } from "@/schemas/creation-commands";
import { issueCommandActor } from "@/server/commands/actor";
import {
  createClientCommand,
  createProjectCommand,
  createTaskCommand,
  type CommandCommit,
} from "@/server/commands/create";
import { ApiError } from "@/server/api/helpers";
import { DomainError } from "@/server/domain-errors";
import { TaskReferenceError } from "@/server/tasks/errors";
import type { IdempotencyExecution } from "@/server/api/v1-with-idempotency";

export type CreateClientV1Input = {
  name: string;
  company?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  status?: "active" | "inactive" | "archived";
  notes?: string | null;
};

export type CreateProjectV1Input = {
  name: string;
  clientId: string;
  description?: string | null;
  status?: string;
  priority?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  budgetType?: string | null;
  budgetCents?: number | null;
};

export type CreateTaskV1Input = {
  title: string;
  projectId: string;
  description?: string | null;
  status?: string;
  priority?: string | null;
  assigneeUserId?: string | null;
  dueDate?: string | null;
  estimateMinutes?: number | null;
  tags?: string[];
};

function writer(execution?: IdempotencyExecution): CommandCommit | undefined {
  if (!execution) return undefined;
  return async (queries, result) => {
    // Current v1 creation supports one mutation; never split an atomic command batch.
    if (queries.length !== 1)
      throw new Error("This API adapter requires a single-statement command.");
    await execution.commit(queries[0], { status: 201, body: result });
  };
}
export async function createClientV1(
  organizationId: string,
  input: CreateClientV1Input,
  execution?: IdempotencyExecution,
) {
  const actor = issueCommandActor({ kind: "api-key", organizationId }, ["clients:create"]);
  return createClientCommand(
    actor,
    {
      name: input.name,
      company: input.company,
      contactName: input.contactName,
      contactEmail: input.contactEmail,
      contactPhone: input.contactPhone,
      status: input.status,
      notes: input.notes,
    },
    writer(execution),
  );
}
export async function createProjectV1(
  organizationId: string,
  input: CreateProjectV1Input,
  execution?: IdempotencyExecution,
) {
  const actor = issueCommandActor({ kind: "api-key", organizationId }, ["projects:create"]);
  try {
    return await createProjectCommand(
      actor,
      {
        name: input.name,
        clientId: input.clientId,
        description: input.description,
        status: input.status,
        priority: input.priority,
        startDate: commandDate(input.startDate),
        dueDate: commandDate(input.dueDate),
        budgetType: input.budgetType,
        budgetCents: input.budgetCents,
      },
      writer(execution),
    );
  } catch (error) {
    if (error instanceof DomainError && error.code === "NOT_FOUND")
      throw new ApiError("Client not found.", 404);
    throw error;
  }
}
export async function createTaskV1(
  organizationId: string,
  input: CreateTaskV1Input,
  execution?: IdempotencyExecution,
) {
  const actor = issueCommandActor({ kind: "api-key", organizationId }, ["tasks:create"]);
  try {
    return await createTaskCommand(
      actor,
      {
        title: input.title,
        projectId: input.projectId,
        description: input.description,
        status: input.status,
        priority: input.priority,
        assigneeUserId: input.assigneeUserId,
        dueDate: commandDate(input.dueDate),
        estimateMinutes: input.estimateMinutes,
        tags: input.tags,
      },
      writer(execution),
    );
  } catch (error) {
    if (error instanceof TaskReferenceError && error.field === "projectId")
      throw new ApiError("Project not found.", 404);
    throw error;
  }
}
