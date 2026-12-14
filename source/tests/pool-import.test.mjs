import test from "node:test";
import assert from "node:assert/strict";
import { parsePoolImport } from "../lib/pool-import-script.ts";
import { preparePoolImport } from "../lib/pool-import.ts";
import { createEmptyWorkspaceState, workspaceStateSchema } from "../lib/workspace-state-schema.ts";

const makeId = () => {
  let count = 0;
  return () => `import-${++count}`;
};

test("pool import reads JSON and static JavaScript without invoking script code", () => {
  const expected = { course: "Linear Algebra", exam: undefined, stages: [{ title: "Chapter 1", note: "", steps: ["Read"] }] };
  const object = '{ "course": "Linear Algebra", "stages": [{"title":"Chapter 1","subtasks":[{"title":"Read"}]}] }';
  assert.deepEqual(parsePoolImport(object), expected);
  assert.deepEqual(parsePoolImport(`export default ${object}`), expected);
  assert.deepEqual(parsePoolImport(`(() => { const plan = ${object}; throw Error("Must not execute"); })();`), expected);
  assert.throws(() => parsePoolImport("const plan = { stages: [{title: fetch('/api/state')}] }"));
  assert.throws(() => parsePoolImport("const plan = { stages: [{title: 'x', steps: ['x'].map(a => a)}] }"));
});

test("legacy chapter and lecture arrays preview as stages with subtasks", () => {
  const linear = parsePoolImport(`
    (async () => {
      const chapters = [["Matrices", "Notes"]];
      const steps = ["Read", "Practice"];
      fetch("/api/state", { body: "linear-algebra-finals-2026-12-ch" });
    })().catch(console.error);
  `);
  assert.equal(linear.stages[0].legacyNumber, 1);
  assert.deepEqual(linear.stages[0].steps, ["Read", "Practice"]);
  const accounting = parsePoolImport(`
    (async () => {
      const lectures = [["Banking", "Notes"]];
      const course = courses[0] ?? "Accounting";
      for (let i = 0; i < lectures.length; i++) {
        const n = i + 1, [name, topics] = lectures[i];
        const steps = [["notes", "Read"], ["logic", "Practice L" + n]];
        if (create) items.push({ note: topics + (n === 1 ? " early" : "") });
      }
    })();
  `);
  assert.equal(accounting.stages[0].title, "L1｜Banking");
  assert.equal(accounting.stages[0].note, "Notes early");
  assert.deepEqual(accounting.stages[0].steps, ["Read", "Practice L1"]);
  assert.equal(accounting.course, "Accounting");
});

test("numbered legacy stages and their shared steps merge by section code", () => {
  const plan = parsePoolImport(`
    (async () => {
      const course = "Economics";
      const stages = [["2.1", "Decisions"], ["2.2", "Markets"]];
      const spec = [[1, "Read"], [4, "Tutorial"]];
      for (const [code, title] of stages) {
        if (create) items.push({ note: "Reading notes" });
      }
    })();
  `);
  assert.equal(plan.stages[0].note, "Reading notes");
  const existing = { id: "section", course: "Economics", chapter: "2.1 Individual decisions", note: "Original", done: false, progress: 0, sources: [] };
  const workspace = { ...createEmptyWorkspaceState(), reviewPool: { version: 1, items: [existing] } };
  const { patch, stages, steps } = preparePoolImport(workspace, plan, { kind: "learning", course: "Economics" }, makeId());
  assert.deepEqual([stages, steps], [1, 4]);
  assert.equal(patch.reviewPool.items[0].id, existing.id);
  assert.equal(patch.reviewPool.items[0].note, "Original");
});

test("learning import preserves progress, archive history and selected dates when merging", () => {
  const uid = makeId();
  const course = "Linear Algebra";
  const state = {
    ...createEmptyWorkspaceState(),
    reviewPool: { version: 1, items: [
      { id: "chapter-1", course, chapter: "第一章", note: "Original", done: false, progress: 40, sources: [],
        steps: [{ id: "read", title: "Read", done: true, completedDate: "2026-12-14" },
          { id: "prior", title: "Old work", done: false, archived: true }] },
      { id: "chapter-2", course, chapter: "第2章", note: "", done: true, archived: true, progress: 100, sources: [] },
    ] },
  };
  const plan = { stages: [
    { title: "第1章｜Matrices", legacyNumber: 1, note: "Imported", steps: ["read", "Old Work", "Practice"] },
    { title: "第2章｜Vectors", legacyNumber: 2, note: "", steps: ["Read"] },
    { title: "第3章｜Systems", legacyNumber: 3, note: "New notes", steps: ["Read"] },
  ] };
  const target = { kind: "learning", course };
  const { patch, stages, steps } = preparePoolImport(state, plan, target, uid);
  assert.deepEqual([stages, steps], [1, 2]);
  const saved = workspaceStateSchema.parse({ ...state, ...patch });
  assert.deepEqual(saved.reviewPool.items[0].steps.slice(0, 2), state.reviewPool.items[0].steps);
  assert.equal(saved.reviewPool.items[0].note, "Original");
  assert.equal(saved.reviewPool.items[0].progress, 40);
  assert.equal(saved.reviewPool.items[0].steps[2].selectedDate, undefined);
  assert.deepEqual(saved.reviewPool.items[1], state.reviewPool.items[1]);
  assert.equal(state.reviewPool.items[0].steps.length, 2);
  const repeated = preparePoolImport(saved, plan, target, uid);
  assert.deepEqual([repeated.stages, repeated.steps], [0, 0]);
});

test("exam import attaches stages to the selected exam without changing other records", () => {
  const uid = makeId();
  const title = "Final";
  const exam = { id: "exam", title, assessmentType: "exam", date: "2026-12-20", time: "", location: "", requirements: "", area: "课内", done: false };
  const task = { id: "old-stage", title: "Practice", area: exam.area, source: title, done: false, today: false, elapsed: 34, examEventId: exam.id,
    examSteps: [{ id: "mock", title: "Mock", done: true, completedDate: "2026-12-14", selectedDate: "2026-12-14" }] };
  const state = { ...createEmptyWorkspaceState(), tasks: [task], milestones: [exam] };
  const plan = { stages: [{ title: "Practice", note: "", steps: ["Mock", "Problems"] }, { title: "Review", note: "Notes", steps: ["Correct errors"] }] };
  const target = { kind: "exam", eventId: exam.id };
  const { patch, stages, steps } = preparePoolImport(state, plan, target, uid);
  assert.deepEqual([stages, steps], [1, 2]);
  const saved = workspaceStateSchema.parse({ ...state, ...patch });
  assert.deepEqual(saved.milestones, state.milestones);
  assert.deepEqual(saved.tasks[0].examSteps[0], task.examSteps[0]);
  assert.equal(saved.tasks[0].elapsed, task.elapsed);
  assert.equal(saved.tasks[1].examEventId, exam.id);
  assert.equal(saved.tasks[1].examSelectedDate, undefined);
  assert.equal(saved.tasks[1].today, false);
  assert.equal(saved.tasks[1].requirements, "Notes");
  const repeated = preparePoolImport(saved, plan, target, uid);
  assert.deepEqual([repeated.stages, repeated.steps], [0, 0]);
  assert.throws(() => preparePoolImport({ ...state, milestones: [{ ...exam, done: true }] }, plan, target, uid));
});
