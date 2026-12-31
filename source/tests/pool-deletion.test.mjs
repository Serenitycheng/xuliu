import test from "node:test";
import assert from "node:assert/strict";
import { deletePoolStages } from "../lib/pool-deletion.ts";
import { deleteReviewPoolItem } from "../lib/course-review-pool.ts";
import { deleteWorkTarget } from "../lib/task-time.ts";

const learning = { kind: "learning", course: "线代" };
const exam = { kind: "exam", eventId: "math" };
const source = { kind: "task", id: "source" };
const state = {
  courses: [{ title: "线代" }],
  milestones: [{ id: "math", assessmentType: "exam" }, { id: "physics", assessmentType: "quiz" }],
  reviewPool: {
    version: 1,
    removedSources: [{ kind: "milestone", id: "source" }],
    groups: [{ id: "first", title: "第一轮", course: "线代" }, { id: "mock", title: "模拟", eventId: "math" }],
    items: [
      { id: "a", chapter: "矩阵", course: "线代", poolGroupId: "first", sources: [source], steps: [{ id: "step" }] },
      { id: "b", chapter: "矩阵", course: "线代", sources: [source, { kind: "task", id: "second" }] },
      { id: "c", chapter: "向量", course: "线代", sources: [] },
      { id: "other", chapter: "矩阵", course: "高数", sources: [] },
      { id: "history", chapter: "矩阵", course: "线代", sources: [], archived: true },
    ],
  },
  tasks: [
    { id: "source" }, { id: "second" },
    { id: "one", examEventId: "math", examSteps: [{ id: "r1" }], poolGroupId: "mock" },
    { id: "two", examEventId: "math", done: true },
    { id: "child", parentId: "one" }, { id: "other", examEventId: "physics" },
    { id: "history", examEventId: "math", examArchived: true },
  ],
  timeEntries: [
    { id: "a", taskId: "one" }, { id: "b", taskId: "two", targetKind: "task" },
    { id: "c", taskId: "one", targetKind: "milestone" }, { id: "d", taskId: "other" },
  ],
};

test("bulk learning deletion preserves groups, source tasks and the deduplicated source history", () => {
  const result = deletePoolStages(state, learning, ["a", "b", "a"]);
  assert.deepEqual(result, deleteReviewPoolItem(deleteReviewPoolItem(state, "a"), "b"));
  assert.deepEqual(result.reviewPool.items.map(item => item.id), ["c", "other", "history"]);
  assert.deepEqual(result.reviewPool.removedSources, [{ kind: "milestone", id: "source" }, source, { kind: "task", id: "second" }]);
  assert.equal(result.reviewPool.groups, state.reviewPool.groups);
  assert.equal(result.tasks, state.tasks);
  assert.equal(deletePoolStages(result, learning, ["a", "b"]), result);
});

test("bulk exam deletion clears only matching timers and keeps ordinary children as independent tasks", () => {
  const result = deletePoolStages(state, exam, ["two", "one", "one"]);
  const remove = (s, id) => deleteWorkTarget(s, { kind: "task", id });
  assert.deepEqual(result, remove(remove(state, "one"), "two"));
  assert.deepEqual(result.tasks.map(task => task.id), ["source", "second", "child", "other", "history"]);
  assert.equal(result.tasks.find(task => task.id === "child").parentId, undefined);
  assert.deepEqual(result.timeEntries.map(entry => entry.id), ["c", "d"]);
  assert.equal(result.milestones, state.milestones);
  assert.equal(result.reviewPool, state.reviewPool);
  assert.equal(deletePoolStages(result, exam, ["one"]), result);
});

test("mixed, stale, hidden and out-of-scope selections are rejected atomically", () => {
  for (const [target, valid] of [[learning, "a"], [exam, "one"]]) {
    for (const ids of [[], [valid, "other"], [valid, "missing"], [valid, "history"], [valid, "source"]]) {
      assert.equal(deletePoolStages(state, target, ids), state);
    }
  }
  const ended = { ...state, courses: [{ title: "线代", ended: true }] };
  assert.equal(deletePoolStages(ended, learning, ["a"]), ended);
  const excluded = { ...state, milestones: [{ ...state.milestones[0], examReview: { excluded: true } }] };
  assert.equal(deletePoolStages(excluded, exam, ["one"]), excluded);
});
