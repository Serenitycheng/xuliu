import test from "node:test";
import assert from "node:assert/strict";
import { parsePoolImport } from "../lib/pool-import-script.ts";
import { exportPoolImportPlan, preparePoolImport } from "../lib/pool-import.ts";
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

test("full learning sync preserves records, removes pristine omissions and follows the complete plan", () => {
  const course = "线性代数";
  const target = { kind: "learning", course };
  const stage = (id, chapter, extra = {}) => ({ id, course, chapter, note: "", done: false, progress: 0, sources: [], ...extra });
  const doneStep = { id: "finished", title: "看视频", done: true, completedDate: "2026-12-14" };
  const scheduled = { id: "scheduled", title: "例题", done: false, selectedDate: "2026-12-20" };
  const archivedStep = { id: "archived", title: "旧小任务", done: false, archived: true };
  const current = stage("a", "第1章｜矩阵", {
    progress: 40, note: "个人备注", steps: [
      doneStep, scheduled, { id: "unused", title: "已取消的练习", done: false }, archivedStep,
    ],
  });
  const second = stage("b", "第2章｜向量");
  const recorded = stage("c", "第3章｜旧阶段", { progress: 20 });
  const completed = stage("d", "已完成的旧阶段", { done: true, progress: 100, completedDate: "2026-12-14" });
  const unused = stage("e", "未开始的旧阶段", { steps: [{ id: "blank", title: "读", done: false }] });
  const priorArchive = stage("f", "历史归档", { archived: true });
  const other = stage("g", "Other", { course: "经济学基础" });
  const state = { ...createEmptyWorkspaceState(), reviewPool: { version: 1, items: [current, second, recorded, completed, unused, priorArchive, other] } };
  const plan = parsePoolImport(JSON.stringify({ course, stages: [
    { id: "b", title: "第2章｜向量" },
    { id: "a", title: "矩阵与线性变换", steps: [{ id: doneStep.id, title: "复习 3B1B 视频" }, { id: "new-step", title: "读新笔记" }] },
    { id: "new-stage", title: "特征分析", steps: ["练习"] },
  ] }));
  const result = preparePoolImport(state, plan, target, makeId(), "sync");
  assert.equal(result.hasChanges, true);
  assert.deepEqual([result.stages, result.steps, result.archivedStages, result.deletedStages, result.archivedSteps, result.deletedSteps, result.reordered], [1, 2, 2, 1, 1, 2, true]);
  const saved = workspaceStateSchema.parse({ ...state, ...result.patch });
  assert.deepEqual(saved.reviewPool.items.map((item) => item.id), ["b", "a", "new-stage", "c", "d", "f", "g"]);
  const updated = saved.reviewPool.items[1];
  assert.equal(updated.chapter, "矩阵与线性变换");
  assert.equal(updated.progress, 40);
  assert.equal(updated.note, current.note);
  assert.deepEqual(updated.steps, [
    { ...doneStep, title: "复习 3B1B 视频" }, { id: "new-step", title: "读新笔记", done: false },
    { ...scheduled, archived: true }, archivedStep,
  ]);
  assert.deepEqual(saved.reviewPool.items[3], { ...recorded, archived: true });
  assert.deepEqual(saved.reviewPool.items[4], { ...completed, archived: true });
  assert.deepEqual(saved.reviewPool.items[5], priorArchive);
  assert.deepEqual(saved.reviewPool.items[6], other);
  assert.equal(preparePoolImport(saved, plan, target, makeId(), "sync").hasChanges, false);
  assert.equal(state.reviewPool.items.length, 7);
  assert.deepEqual(current.steps[0], doneStep);
});

test("full sync updates completed stages, restores explicit archives and handles empty or omitted steps", () => {
  const course = "Linear Algebra";
  const target = { kind: "learning", course };
  const step = { id: "done-step", title: "Done", done: true, completedDate: "2026-12-14" };
  const completed = { id: "complete", course, chapter: "Complete", note: "", done: true, progress: 100, completedDate: "2026-12-14", sources: [], steps: [step] };
  const restored = { id: "archived", course, chapter: "Archived", note: "", done: false, progress: 10, archived: true, sources: [] };
  const empty = { ...restored, id: "empty", chapter: "Empty", archived: undefined, steps: [{ id: "unfinished", title: "Old", done: false }] };
  const state = { ...createEmptyWorkspaceState(), reviewPool: { version: 1, items: [completed, restored, empty] } };
  const plan = parsePoolImport(JSON.stringify({ course, stages: [
    { id: completed.id, title: completed.chapter, steps: [{ id: step.id, title: step.title }, "New"] },
    { id: restored.id, title: "Restored" },
    { id: empty.id, title: empty.chapter, steps: [] },
  ] }));
  const result = preparePoolImport(state, plan, target, makeId(), "sync");
  const saved = workspaceStateSchema.parse({ ...state, ...result.patch });
  assert.equal(saved.reviewPool.items[0].done, true);
  assert.equal(saved.reviewPool.items[0].completedDate, completed.completedDate);
  assert.deepEqual(saved.reviewPool.items[0].steps[0], step);
  assert.equal(saved.reviewPool.items[0].steps[1].done, false);
  assert.equal(saved.reviewPool.items[1].archived, undefined);
  assert.equal(saved.reviewPool.items[1].progress, 10);
  assert.equal(saved.reviewPool.items[2].steps, undefined);
  assert.equal(result.deletedSteps, 1);
  assert.equal(preparePoolImport(saved, plan, target, makeId(), "sync").hasChanges, false);
});

test("full exam sync deletes only pristine stages and keeps other exams and linked records", () => {
  const exam = { id: "exam", title: "Final", assessmentType: "exam", date: "", time: "", location: "", requirements: "", area: "课内", done: false };
  const otherExam = { ...exam, id: "other-exam", title: "Other" };
  const stage = (id, title, extra = {}) => ({
    id, title, area: exam.area, source: exam.title, mode: "single", done: false, today: false, elapsed: 0,
    examEventId: exam.id, showOnCalendar: false, ...extra,
  });
  const keep = stage("keep", "Keep", { elapsed: 5, examSteps: [{ id: "step", title: "Mock", done: true }] });
  const unused = stage("unused", "Unused", { progress: 0, status: "未开始", parentCandidate: false, progressLogs: [], requirements: "" });
  const notes = stage("notes", "Notes", { requirements: "个人备注" });
  const timed = stage("timed", "Timed");
  const parent = stage("parent", "Parent");
  const child = { ...stage("child", "Child", { parentId: parent.id }), examEventId: otherExam.id };
  const other = stage("other", "Other", { examEventId: otherExam.id });
  const state = {
    ...createEmptyWorkspaceState(), tasks: [keep, unused, notes, timed, parent, child, other], milestones: [exam, otherExam],
    timeEntries: [{ id: "time", taskId: timed.id, minutes: 3, mode: "manual", date: "2026-12-14" }],
  };
  const target = { kind: "exam", eventId: exam.id };
  const plan = parsePoolImport(JSON.stringify({ exam: exam.title, stages: [{ id: keep.id, title: "Renamed", steps: [{ id: "step", title: "Mock revised" }] }] }));
  const result = preparePoolImport(state, plan, target, makeId(), "sync");
  const saved = workspaceStateSchema.parse({ ...state, ...result.patch });
  assert.deepEqual([result.archivedStages, result.deletedStages], [3, 1]);
  assert.deepEqual(saved.tasks.map((task) => task.id), ["keep", "notes", "timed", "parent", "child", "other"]);
  assert.deepEqual(saved.tasks[0].examSteps, [{ id: "step", title: "Mock revised", done: true }]);
  assert.equal(saved.tasks[0].elapsed, 5);
  assert.ok(saved.tasks.slice(1, 4).every((task) => task.examArchived));
  assert.deepEqual(saved.tasks[4], child);
  assert.deepEqual(saved.tasks[5], other);
  assert.deepEqual(saved.timeEntries, state.timeEntries);
  assert.deepEqual(saved.milestones, state.milestones);
});

test("exported plan with stable IDs is idempotent and a stage order-only sync is actionable", () => {
  const course = "线性代数";
  const target = { kind: "learning", course };
  const item = (id, chapter) => ({ id, chapter, course, note: "", progress: 0, done: false, sources: [] });
  const state = { ...createEmptyWorkspaceState(), reviewPool: { version: 1, items: [
    item("a", "01｜对象"), item("b", "02｜空间"),
  ] } };
  const plan = parsePoolImport(JSON.stringify(exportPoolImportPlan(state, target)));
  assert.equal(preparePoolImport(state, plan, target, makeId(), "sync").hasChanges, false);
  plan.stages.reverse();
  const result = preparePoolImport(state, plan, target, makeId(), "sync");
  assert.equal(result.hasChanges, true);
  assert.equal(result.reordered, true);
  assert.deepEqual(result.patch.reviewPool.items.map((entry) => entry.id), ["b", "a"]);
  assert.throws(() => preparePoolImport(state, { ...plan, course: "经济学基础" }, target, makeId(), "sync"));
  assert.throws(() => preparePoolImport(state, { stages: [{ id: "a", title: "02｜空间" }] }, target, makeId(), "sync"));
  assert.throws(() => preparePoolImport(state, { stages: [{ id: "a", title: "X" }, { id: "a", title: "Y" }] }, target, makeId(), "sync"));
});

test("full sync can replace 50 pristine steps without an intermediate capacity failure", () => {
  const course = "Linear Algebra";
  const state = { ...createEmptyWorkspaceState(), reviewPool: { version: 1, items: [{
    id: "a", course, chapter: "Matrix", note: "", done: false, progress: 0, sources: [],
    steps: Array.from({ length: 50 }, (_, index) => ({ id: `old-${index}`, title: `Old ${index}`, done: false })),
  }] } };
  const result = preparePoolImport(state, { stages: [{ title: "Matrix", steps: Array.from({ length: 50 }, (_, index) => `New ${index}`) }] }, { kind: "learning", course }, makeId(), "sync");
  assert.equal(result.deletedSteps, 50);
  assert.equal(result.steps, 50);
  assert.equal(workspaceStateSchema.parse({ ...state, ...result.patch }).reviewPool.items[0].steps.length, 50);
});

test("a visible exam stage with the same name as retained history imports by its current title or exported ID", () => {
  const exam = { id: "exam", title: "Final", assessmentType: "exam", date: "", time: "", location: "", requirements: "", area: "课内", done: false };
  const base = { title: "Practice", source: exam.title, area: exam.area, done: false, today: false, elapsed: 0, examEventId: exam.id };
  const old = { ...base, id: "history", done: true, examArchived: true };
  const current = { ...base, id: "current" };
  const state = { ...createEmptyWorkspaceState(), milestones: [exam], tasks: [old, current] };
  const target = { kind: "exam", eventId: exam.id };
  for (const id of [undefined, current.id]) {
    const result = preparePoolImport(state, { stages: [{ id, title: current.title, steps: ["Practice questions"] }] }, target, makeId(), "sync");
    assert.equal(result.stages, 0);
    const saved = workspaceStateSchema.parse({ ...state, ...result.patch });
    assert.equal(saved.tasks[0].id, current.id);
    assert.equal(saved.tasks[0].examSteps[0].title, "Practice questions");
    assert.deepEqual(saved.tasks[1], old);
  }
});

const finalExam = { id: "exam", title: "期末", assessmentType: "exam", date: "", time: "", location: "", requirements: "", area: "课内", done: false };
const learningTarget = { kind: "learning", course: "线代" };
const examTarget = { kind: "exam", eventId: finalExam.id };
const grouped = { groups: [
  { title: "基础", stages: [{ title: "第一章", steps: ["练习"] }] },
  { title: "冲刺", stages: [{ title: "第一章", steps: ["计时"] }] },
  { title: "备用", stages: [] },
], stages: [{ title: "机动" }] };
const savePatch = (state, result) => workspaceStateSchema.parse({ ...state, ...result.patch });
for (const target of [learningTarget, examTarget]) {
  test(target.kind + " three-level import scopes duplicate names, preserves empty groups and round-trips", () => {
    const state = { ...createEmptyWorkspaceState(), milestones: [finalExam] };
    const uid = makeId();
    const plan = parsePoolImport("export default " + JSON.stringify(grouped));
    const added = preparePoolImport(state, plan, target, uid);
    assert.equal(added.groupChanges.length, 3);
    assert.equal(added.stages, 3);
    const saved = savePatch(state, added);
    assert.equal(preparePoolImport(saved, plan, target, uid).hasChanges, false);
    const exported = parsePoolImport(JSON.stringify(exportPoolImportPlan(saved, target)));
    assert.deepEqual(exported.groups.map((g) => g.stages.length), [1, 1, 0]);
    assert.equal(exported.stages.length, 1);
    assert.equal(preparePoolImport(saved, exported, target, uid, "sync").hasChanges, false);
    exported.groups.reverse();
    exported.groups[0].title = "加练";
    const reordered = preparePoolImport(saved, exported, target, uid, "sync");
    assert.ok(reordered.groupChanges.includes("调整大阶段顺序"));
    const next = savePatch(saved, reordered);
    assert.deepEqual(next.reviewPool.groups.map((g) => g.title), ["加练", "冲刺", "基础"]);
    assert.equal(preparePoolImport(next, exported, target, uid, "sync").hasChanges, false);
  });

  test(target.kind + " classifies an existing flat stage, then moves by ID without losing dates, IDs or notes", () => {
    const state = { ...createEmptyWorkspaceState(), milestones: [finalExam] };
    const uid = makeId();
    const initial = { stages: [{ title: "矩阵", note: "私人记录", steps: ["例题"] }] };
    const saved = savePatch(state, preparePoolImport(state, initial, target, uid));
    const read = (data) => target.kind === "learning" ? data.reviewPool.items[0] : data.tasks[0];
    const original = read(saved);
    const step = (original.steps ?? original.examSteps)[0];
    Object.assign(step, { selectedDate: "2026-12-18", completedDate: "2026-12-18", done: true });
    const update = parsePoolImport('{"groups":[{"title":"基础","stages":[{"title":"矩阵"}]},{"title":"冲刺","stages":[]}]}');
    const classified = savePatch(saved, preparePoolImport(saved, update, target, uid, "update"));
    assert.deepEqual(read(classified), { ...original, poolGroupId: classified.reviewPool.groups[0].id });
    const flat = preparePoolImport(classified, initial, target, uid, "sync");
    assert.equal(flat.hasChanges, false);
    const exported = exportPoolImportPlan(classified, target);
    exported.groups[1].stages.push(exported.groups.shift().stages[0]);
    const moved = savePatch(classified, preparePoolImport(classified, exported, target, uid, "sync"));
    assert.deepEqual(read(moved), { ...original, poolGroupId: classified.reviewPool.groups[1].id });
    assert.equal(moved.reviewPool.groups.length, 1);
    const replaced = preparePoolImport(moved, { groups: [], stages: [{ title: "其他" }] }, target, uid, "sync");
    assert.equal(replaced.archivedStages, 1);
    const after = savePatch(moved, replaced);
    const history = (target.kind === "learning" ? after.reviewPool.items : after.tasks).find((item) => item.id === original.id);
    assert.equal(history.poolGroupId, undefined);
    assert.deepEqual((history.steps ?? history.examSteps)[0], step);
  });
}

test("group IDs cannot be reused across scopes, and invalid references fail strict saving", () => {
  const uid = makeId();
  const state = { ...createEmptyWorkspaceState(), milestones: [finalExam] };
  const a = savePatch(state, preparePoolImport(state, grouped, learningTarget, uid));
  const b = savePatch(a, preparePoolImport(a, grouped, examTarget, uid));
  assert.deepEqual(b.reviewPool.items, a.reviewPool.items);
  const exported = exportPoolImportPlan(b, learningTarget);
  assert.throws(() => preparePoolImport(b, exported, examTarget, uid, "update"), /编号/);
  assert.throws(() => preparePoolImport(b, { groups: [{ title: "空", stages: [] }], stages: [] }, examTarget, uid, "sync"), /清空/);
  b.tasks[0].poolGroupId = a.reviewPool.groups[0].id;
  assert.equal(workspaceStateSchema.safeParse(b).success, false);
  assert.throws(() => parsePoolImport(JSON.stringify({ groups: [{ title: "缺少列表" }] })));
  assert.throws(() => parsePoolImport(JSON.stringify({ groups: [{ title: "过多", stages: Array(501).fill({ title: "A" }) }] })));
});

test("interleaved siblings export without a false reorder; full sync moves a unique title but refuses ambiguous moves", () => {
  const uid = makeId();
  const input = { groups: [
    { title: "甲", stages: [{ title: "章节一" }, { title: "章节二" }] },
    { title: "乙", stages: [{ title: "章节三" }] },
  ], stages: [] };
  const state = createEmptyWorkspaceState();
  const saved = savePatch(state, preparePoolImport(state, input, learningTarget, uid));
  const [one, two, three] = saved.reviewPool.items;
  saved.reviewPool.items = [one, three, two];
  const exported = exportPoolImportPlan(saved, learningTarget);
  assert.equal(preparePoolImport(saved, exported, learningTarget, uid, "sync").hasChanges, false);
  input.groups[1].stages.push(input.groups[0].stages.shift());
  const moved = savePatch(saved, preparePoolImport(saved, input, learningTarget, uid, "sync"));
  assert.equal(moved.reviewPool.items.find((item) => item.id === one.id).poolGroupId, three.poolGroupId);
  assert.equal(input.groups[1].stages[1].id, undefined);
  input.groups.push({ title: "丙", stages: [{ title: "章节一" }] });
  assert.throws(() => preparePoolImport(saved, input, learningTarget, uid, "sync"), /归属不明确/);
  assert.throws(() => parsePoolImport('{"stages":[{"title":"错误嵌套","stages":[]}]}'));
});
