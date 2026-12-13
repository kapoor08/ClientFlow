import { describe, it, expect } from "vitest";
import { moveTaskWithinOrder, permuteTaskSlots } from "@/lib/tasks/reorder";
import { taskReorderSchema } from "@/schemas/task-reorder";
describe("filtered task card ordering", () => {
  it("retains hidden slots and task metadata without mutating the source", () => {
    const tasks = ["a", "hidden", "c", "other"].map((id) => ({
      id,
      title: id,
      columnId: "column",
    }));
    const next = permuteTaskSlots(tasks, ["c", "a"]);
    expect(next.map((t) => t.id)).toEqual(["c", "hidden", "a", "other"]);
    expect(next[0]).toBe(tasks[2]);
    expect(next[1]).toBe(tasks[1]);
    expect(tasks.map((t) => t.id)).toEqual(["a", "hidden", "c", "other"]);
  });
  it.each([true, false])("moves in either direction: %s", (forward) => {
    const ids = ["a", "b", "c"];
    expect(moveTaskWithinOrder(ids, forward ? "a" : "c", forward ? "c" : "a")).toEqual(
      forward ? ["b", "c", "a"] : ["c", "a", "b"],
    );
    expect(ids).toEqual(["a", "b", "c"]);
  });
  it("rejects stale or duplicated local IDs", () => {
    expect(() => permuteTaskSlots([{ id: "a" }], ["missing"])).toThrow("Task order changed");
    expect(() => permuteTaskSlots([{ id: "a" }], ["a", "a"])).toThrow("Task order changed");
    expect(() => moveTaskWithinOrder(["a"], "a", "missing")).toThrow("Task order changed");
  });
  it("bounds and validates the complete request instead of filtering IDs", () => {
    const ids = Array.from({ length: 1001 }, (_, i) => String(i));
    expect(
      taskReorderSchema.safeParse({ columnId: "column", orderedIds: ids, expectedIds: ids })
        .success,
    ).toBe(false);
    expect(
      taskReorderSchema.safeParse({
        columnId: "column",
        orderedIds: ["a"],
        expectedIds: ["a", "a"],
      }).success,
    ).toBe(false);
  });
});
