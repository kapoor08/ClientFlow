/** A filtered board permutes only its selected slots, preserving hidden tasks. */
export function permuteTaskSlots<T extends { id: string }>(tasks: T[], orderedIds: string[]): T[] {
  const selected = new Map(tasks.filter((t) => orderedIds.includes(t.id)).map((t) => [t.id, t]));
  if (selected.size !== orderedIds.length || new Set(orderedIds).size !== orderedIds.length)
    throw new Error("Task order changed. Refresh and try again.");
  let index = 0;
  return tasks.map((task) => (selected.has(task.id) ? selected.get(orderedIds[index++])! : task));
}

export function moveTaskWithinOrder(ids: string[], activeId: string, overId: string): string[] {
  const from = ids.indexOf(activeId),
    to = ids.indexOf(overId);
  if (from < 0 || to < 0) throw new Error("Task order changed. Refresh and try again.");
  const next = [...ids];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}
