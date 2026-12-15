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
  const expected = { course: "Linear Algebra", exam: undefined, stages: [{ title: "Chapter 1", steps: ["Read"] }] };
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

test("updating a learning stage renames in place, archives omitted steps, and keeps history", () => {
  const course = "Linear Algebra";
  const step = { id: "read", title: "Read", done: true, completedDate: "2026-12-14", selectedDate: "2026-12-14" };
  const planned = { id: "plan", title: "Practice", done: false, selectedDate: "2026-12-20" };
  const omitted = { id: "omit", title: "Old exercises", done: true, completedDate: "2026-12-12" };
  const archived = { id: "older", title: "Optional reading", archived: true, done: false };
  const existing = { id: "chapter-a", course, chapter: "Matrix", note: "My own note", done: false, progress: 40, sources: [],
    steps: [step, omitted, planned, archived] };
  const untouched = { ...existing, id: "chapter-b", chapter: "Vectors" };
  const state = { ...createEmptyWorkspaceState(), reviewPool: { version: 1, items: [existing, untouched] } };
  const plan = parsePoolImport(JSON.stringify({ stages: [{
    title: "Matrix and linear maps", previousTitle: "Matrix",
    steps: ["Practice", { title: "Read the index", previousTitle: "Read" }, "Optional reading", "New exercise"],
  }] }));
  const target = { kind: "learning", course };
  const uid = makeId();
  assert.throws(() => preparePoolImport(state, plan, target, uid));
  const imported = preparePoolImport(state, plan, target, uid, "update");
  assert.deepEqual([imported.stages, imported.steps, imported.updated], [0, 1, 1]);
  assert.ok(imported.rows[0].changes.some((description) => description.includes("Old exercises")));
  const saved = workspaceStateSchema.parse({ ...state, ...imported.patch });
  const updated = saved.reviewPool.items[0];
  assert.equal(updated.id, existing.id);
  assert.equal(updated.chapter, "Matrix and linear maps");
  assert.equal(updated.note, existing.note);
  assert.equal(updated.progress, existing.progress);
  assert.deepEqual(updated.steps, [
    planned, { ...step, title: "Read the index" }, { id: archived.id, title: archived.title, done: false },
    { id: "import-1", title: "New exercise", done: false }, { ...omitted, archived: true },
  ]);
  assert.deepEqual(saved.reviewPool.items[1], untouched);
  assert.deepEqual(existing.steps, [step, omitted, planned, archived]);
  const repeated = preparePoolImport(saved, plan, target, uid, "update");
  assert.deepEqual([repeated.stages, repeated.steps, repeated.updated], [0, 0, 0]);
});

test("updating an exam stage distinguishes an omitted list from an explicitly empty list", () => {
  const exam = { id: "exam", title: "Final", assessmentType: "exam", date: "", time: "", location: "", requirements: "", area: "课内", done: false };
  const step = { id: "mock", title: "Mock", done: false, selectedDate: "2026-12-14" };
  const stage = { id: "practice", title: "Practice", area: exam.area, source: exam.title, done: false, today: false, elapsed: 34,
    examEventId: exam.id, requirements: "Original", examSteps: [step] };
  const state = { ...createEmptyWorkspaceState(), milestones: [exam], tasks: [stage] };
  const target = { kind: "exam", eventId: exam.id };
  const noteOnly = preparePoolImport(state, parsePoolImport('{"stages":[{"title":"Practice","note":""}]}'), target, makeId(), "update");
  assert.equal(noteOnly.updated, 1);
  assert.deepEqual(noteOnly.patch.tasks, [{ ...stage, requirements: "" }]);
  const clearList = preparePoolImport(state, parsePoolImport('{"stages":[{"title":"Practice","steps":[]}]}'), target, makeId(), "update");
  const saved = workspaceStateSchema.parse({ ...state, ...clearList.patch });
  assert.deepEqual(saved.tasks, [{ ...stage, examSteps: [{ ...step, archived: true }] }]);
  assert.deepEqual(saved.milestones, state.milestones);
});
