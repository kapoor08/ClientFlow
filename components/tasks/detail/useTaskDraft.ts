import { useState, type SetStateAction } from "react";
import type { TaskDetail } from "@/core/task-detail/entity";

function fromTask(task: TaskDetail | undefined) {
  const assignees = task?.assignees?.length
    ? task.assignees.map((person) => ({ userId: person.userId, name: person.name ?? "" }))
    : task?.assigneeUserId
      ? [{ userId: task.assigneeUserId, name: task.assigneeName ?? "" }]
      : [];
  return {
    taskId: task?.id,
    localStatus: task?.status ?? "todo",
    localPriority: task?.priority ?? null,
    localAssignees: assignees,
    assigneeBaseline: assignees.map((person) => person.userId),
    localDueDate: task?.dueDate ?? null,
    localEstimate: task?.estimateMinutes ?? null,
    localReporterId: task?.reporterUserId ?? null,
    localReporterName: task?.reporterName ?? null,
    localTags: task?.tags ?? [],
    localDescription: task?.description ?? "",
  };
}
type Draft = ReturnType<typeof fromTask>;

/** One edit buffer shared by properties, tags and description. A task identity
 * change resets it before descendants render; background refreshes retain edits.
 */
export function useTaskDraft(task: TaskDetail | undefined) {
  const [draft, setDraft] = useState(() => fromTask(task));
  if (draft.taskId !== task?.id) setDraft(fromTask(task));

  function setter<K extends keyof Draft>(field: K) {
    return (value: SetStateAction<Draft[K]>) =>
      setDraft((current) => ({
        ...current,
        [field]:
          typeof value === "function"
            ? (value as (old: Draft[K]) => Draft[K])(current[field])
            : value,
      }));
  }
  const taskAssigneeIds = [...draft.assigneeBaseline].sort();
  const localAssigneeIds = draft.localAssignees.map((person) => person.userId).sort();
  const isDirty =
    !!task &&
    (draft.localStatus !== task.status ||
      draft.localPriority !== (task.priority ?? null) ||
      JSON.stringify(localAssigneeIds) !== JSON.stringify(taskAssigneeIds) ||
      draft.localDueDate !== (task.dueDate ?? null) ||
      draft.localEstimate !== (task.estimateMinutes ?? null) ||
      JSON.stringify([...draft.localTags].sort()) !==
        JSON.stringify([...(task.tags ?? [])].sort()) ||
      draft.localDescription !== (task.description ?? ""));
  return {
    ...draft,
    taskAssigneeIds,
    localAssigneeIds,
    isDirty,
    setLocalStatus: setter("localStatus"),
    setLocalPriority: setter("localPriority"),
    setLocalAssignees: setter("localAssignees"),
    setAssigneeBaseline: setter("assigneeBaseline"),
    setLocalDueDate: setter("localDueDate"),
    setLocalEstimate: setter("localEstimate"),
    setLocalTags: setter("localTags"),
    setLocalDescription: setter("localDescription"),
    handleDiscard: () => {
      if (task) setDraft(fromTask(task));
    },
  };
}
