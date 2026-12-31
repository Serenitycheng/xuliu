import test from "node:test";
import assert from "node:assert/strict";
import { exportPoolImportPlan, preparePoolImport } from "../lib/pool-import.ts";
import { parsePoolImport } from "../lib/pool-import-script.ts";
import { reviewPoolTodayCounts, updateReviewPoolItem } from "../lib/course-review-pool.ts";
import { examReviewTodaySteps, examReviewTaskSelectedOnDate, updateExamStageSteps } from "../lib/exam-review-pool.ts";
import { planPoolStages, stageTodayStatus } from "../lib/pool-today.ts";
import { deletePoolStages } from "../lib/pool-deletion.ts";
import { localDateKey } from "../lib/finance.ts";
import { createEmptyWorkspaceState, workspaceStateSchema } from "../lib/workspace-state-schema.ts";

const today = "2026-12-30";
const tomorrow = "2026-12-31";
const event = { id: "exam", title: "期末", assessmentType: "exam", date: "", time: "", location: "", requirements: "", area: "课内", done: false };
const base = {
  groups: [
    { title: "基础", stages: [{ title: "矩阵", note: "私人笔记", steps: ["概念", "练习", "选读"] }, { title: "向量" }] },
    { title: "冲刺", stages: [{ title: "模拟" }] },
  ], stages: [{ title: "课后" }],
};
const save = (data) => workspaceStateSchema.parse(JSON.parse(JSON.stringify(data)));
for (const target of [{ kind: "learning", course: "线代" }, { kind: "exam", eventId: event.id }]) {
  const learning = target.kind === "learning";
  const stages = (data) => learning ? data.reviewPool.items : data.tasks;
  const steps = (stage) => learning ? stage.steps : stage.examSteps;
  const stageOf = (data, id) => stages(data).find((item) => item.id === id);
  const selected = (item) => learning ? item.selectedDate : item.examSelectedDate;
  const plan = (data, ids, include = true) => planPoolStages(data, target, ids, today, include);
  const change = (data, id, list, log = "log") => save(learning
    ? updateReviewPoolItem(data, id, { steps: list }, today)
    : { ...data, tasks: data.tasks.map((task) => task.id === id ? updateExamStageSteps(task, list, today, log) : task) });
  const setup = () => {
    let seq = 0;
    const preview = (data, input, choices = {}, mode = "merge") =>
      preparePoolImport(data, parsePoolImport("const plan = " + JSON.stringify(input)), target, () => "new-" + (++seq), mode, choices);
    const apply = (data, input, choices) => save({ ...data, ...preview(data, input, choices).patch });
    const initial = apply({ ...createEmptyWorkspaceState(), milestones: [event] }, base);
    return { initial, preview, apply };
  };

  test(target.kind + " incremental re-import moves and reorders only referenced stages, keeping personal history", () => {
    const { initial, preview, apply } = setup();
    const [matrix, vector, mock, extra] = stages(initial);
    const [read, practice, reserve] = steps(matrix);
    Object.assign(read, { done: true, completedDate: today });
    practice.selectedDate = today;
    matrix.progress = 47;
    if (!learning) {
      matrix.elapsed = 720;
      matrix.plannedDate = tomorrow;
      initial.timeEntries.push({ id: "time", taskId: matrix.id, minutes: 12, mode: "manual", date: today });
    }
    const input = { groups: [
      { title: "冲刺", stages: [{ title: "模拟" }, { title: "矩阵", note: "改写", steps: ["练习", "概念", "例题"] }] },
      { title: "基础", stages: [{ title: "向量" }] },
    ] };
    const result = preview(initial, input);
    assert.equal(result.stages, 0);
    assert.equal(result.steps, 1);
    assert.equal(result.updated, 1);
    assert.ok(result.reordered && result.groupChanges.includes("调整大阶段顺序"));
    assert.equal(result.archivedSteps + result.deletedSteps + result.deletedStages, 0);
    const saved = apply(initial, input);
    const moved = stageOf(saved, matrix.id);
    assert.equal(moved.poolGroupId, mock.poolGroupId);
    assert.equal(moved.progress, 47);
    assert.equal(learning ? moved.note : moved.requirements, "私人笔记");
    assert.deepEqual(steps(moved).slice(0, 3), [practice, read, reserve]);
    assert.equal(steps(moved)[3].title, "例题");
    assert.deepEqual(stageOf(saved, extra.id), extra);
    assert.deepEqual(stageOf(saved, vector.id), vector);
    assert.deepEqual(saved.timeEntries, initial.timeEntries);
    assert.equal(moved.elapsed, matrix.elapsed);
    assert.equal(moved.plannedDate, matrix.plannedDate);
    assert.equal(preview(saved, input).hasChanges, false);
    assert.equal(preview(saved, exportPoolImportPlan(saved, target)).hasChanges, false);
    assert.deepEqual(apply(saved, input), saved);
    assert.equal(preview(initial, input, {}, "update").stages, 0);
  });

  test(target.kind + " preview maps regenerated titles, honors explicit creation, and never guesses an ambiguous move", () => {
    const { initial, preview, apply } = setup();
    const [matrix] = stages(initial);
    const rename = { groups: [{ title: "第一轮", stages: [{ title: "矩阵及运算", steps: ["应用"] }] }] };
    const choices = { "group-0": matrix.poolGroupId, "group-0-0": matrix.id };
    const paired = preview(initial, rename, choices);
    assert.equal(paired.stages, 0);
    assert.equal(paired.updated, 1);
    const renamed = apply(initial, rename, choices);
    assert.equal(renamed.reviewPool.groups.length, 2);
    assert.equal(steps(stageOf(renamed, matrix.id)).length, 4);
    assert.equal(preview(renamed, rename).hasChanges, false);

    const copy = { groups: [{ title: "冲刺", stages: [{ title: "矩阵" }] }] };
    const two = apply(initial, copy, { "group-0-0": "" });
    assert.equal(stages(two).length, stages(initial).length + 1);
    assert.equal(preview(two, copy).hasChanges, false);
    const move = { groups: [{ title: "强化", stages: [{ title: "矩阵" }] }] };
    assert.throws(() => preview(two, move), /归属不明确/);
    const moved = apply(two, move, { "group-0-0": matrix.id });
    assert.equal(stages(moved).length, stages(two).length);
    assert.deepEqual(steps(stageOf(moved, matrix.id)), steps(matrix));
    assert.equal(preview(moved, move).hasChanges, false);
    assert.throws(() => preview(initial, rename, { "group-0-0": "foreign" }), /已变化/);
  });

  test(target.kind + " a flat import can resolve duplicate names across groups without changing the wrong stage", () => {
    const { initial, preview, apply } = setup();
    const [original] = stages(initial);
    const two = apply(initial, { groups: [{ title: "冲刺", stages: [{ title: "矩阵" }] }] }, { "group-0-0": "" });
    const flat = { stages: [{ title: "矩阵", steps: ["新练习"] }] };
    assert.throws(() => preview(two, flat), /归属不明确/);
    const specified = apply(two, flat, { "stage-0": original.id });
    assert.equal(stageOf(specified, original.id).poolGroupId, original.poolGroupId);
    assert.equal(steps(stageOf(specified, original.id)).length, 4);
    const separate = apply(two, flat, { "stage-0": "" });
    assert.equal(stages(separate).length, stages(two).length + 1);
    const added = stages(separate).find((stage) => !stageOf(two, stage.id));
    assert.equal(added.poolGroupId, undefined);
    assert.deepEqual(steps(added).map((step) => step.title), ["新练习"]);
    for (const old of stages(two)) assert.deepEqual(stageOf(separate, old.id), old);
    assert.throws(() => preview(separate, flat, { "stage-0": "" }), /未分组/);
  });

  test(target.kind + " scheduling a stage or group counts only pending leaves and preserves other dates and history", () => {
    const { initial } = setup();
    const [matrix, vector, mock, extra] = stages(initial);
    const [read, practice, reserve] = steps(matrix);
    Object.assign(read, { done: true, completedDate: "2026-12-25" });
    practice.selectedDate = today;
    reserve.selectedDate = tomorrow;
    const hidden = { id: "hidden", title: "选做", archived: true, done: false };
    steps(matrix).push(hidden);
    if (!learning) Object.assign(matrix, { plannedDate: tomorrow, due: tomorrow });
    matrix[learning ? "selectedDate" : "examSelectedDate"] = today;
    mock.done = true;
    if (learning) mock.progress = 100;
    const ids = [matrix.id, matrix.id, vector.id, mock.id];
    assert.equal(stageTodayStatus(matrix, today).canPlan, true);
    const result = save(plan(initial, ids));
    const parent = stageOf(result, matrix.id);
    assert.equal(stageTodayStatus(parent, today).canPlan, false);
    assert.equal(stageTodayStatus(parent, today).hasToday, true);
    assert.equal(selected(parent), undefined);
    assert.deepEqual(steps(parent), [read, practice, { ...reserve, selectedDate: today }, hidden]);
    assert.equal(selected(stageOf(result, vector.id)), today);
    assert.deepEqual(stageOf(result, mock.id), mock);
    assert.deepEqual(stageOf(result, extra.id), extra);
    assert.deepEqual(plan(result, ids), result);
    if (learning) {
      assert.deepEqual(reviewPoolTodayCounts(stages(result), today), { total: 3, completed: 0 });
    } else {
      assert.equal(parent.plannedDate, tomorrow);
      assert.equal(parent.due, tomorrow);
      assert.equal(examReviewTodaySteps(result.tasks, result.milestones, today).length, 2);
      assert.equal(examReviewTaskSelectedOnDate(parent, today), false);
      assert.equal(examReviewTaskSelectedOnDate(stageOf(result, vector.id), today), true);
    }
    const cancelled = plan(result, ids, false);
    assert.equal(stageTodayStatus(stageOf(cancelled, matrix.id), today).hasToday, false);
    assert.equal(selected(stageOf(cancelled, vector.id)), undefined);
    assert.equal(steps(stageOf(plan(initial, ids, false), matrix.id))[2].selectedDate, tomorrow);
    const closed = { ...initial, courses: [{ title: "线代", ended: true }], milestones: [{ ...event, done: true }] };
    assert.equal(plan(closed, ids), closed);
  });

  test(target.kind + " final active step closes the stage and unchecking restores progress", () => {
    const { initial } = setup();
    const [matrix] = stages(initial);
    matrix.progress = 42;
    if (!learning) matrix.progressLogs = [{ id: "old", date: today, progress: 42, status: "进行中", note: "保留" }];
    const selectedStage = stageOf(plan(initial, [matrix.id]), matrix.id);
    const list = steps(selectedStage).map((step, index) => ({ ...step, done: index < 2 }));
    list.push({ id: "skip", title: "归档", archived: true, done: false });
    const partial = change(initial, matrix.id, list);
    assert.equal(stageOf(partial, matrix.id).done, false);
    const done = change(partial, matrix.id, steps(stageOf(partial, matrix.id)).map((step, i) => i === 2 ? { ...step, done: true } : step));
    const parent = stageOf(done, matrix.id);
    assert.equal(parent.done, true);
    assert.equal(parent.progress, 100);
    assert.equal(steps(parent)[2].completedDate, today);
    assert.equal(done.milestones[0].done, false);
    if (learning) {
      assert.equal(parent.completedDate, today);
      assert.deepEqual(reviewPoolTodayCounts(stages(done), today), { total: 3, completed: 3 });
    } else assert.equal(parent.progressLogs.at(-1).progress, 100);
    const edited = change(done, matrix.id, steps(parent).map((step) => ({ ...step, title: step.title + "!" })), "edit");
    assert.deepEqual(stageOf(edited, matrix.id).progressLogs, parent.progressLogs);
    const reopened = change(done, matrix.id, steps(parent).map((step, i) => i === 1 ? { ...step, done: false, completedDate: undefined } : step), "reopen");
    const active = stageOf(reopened, matrix.id);
    assert.equal(active.done, false);
    assert.equal(active.progress, 42);
    assert.equal(active.completedDate, undefined);
    assert.equal(steps(active)[1].completedDate, undefined);
    assert.equal(steps(active)[1].selectedDate, today);
    assert.equal(stageOf(change(done, matrix.id, [...steps(parent), { id: "more", title: "补充", done: false }]), matrix.id).done, false);
  });

  test(target.kind + " an existing assignment follows the first imported steps and reopens only on new work", () => {
    const { initial, apply, preview } = setup();
    const date = localDateKey();
    const [, vector] = stages(initial);
    const assigned = planPoolStages(initial, target, [vector.id], date, true);
    const input = { stages: [{ title: "向量", steps: ["题一", "题二"] }] };
    const added = apply(assigned, input);
    const withSteps = stageOf(added, vector.id);
    assert.equal(selected(withSteps), undefined);
    assert.deepEqual(steps(withSteps).map((step) => step.selectedDate), [date, date]);
    assert.equal(preview(added, input).hasChanges, false);
    const done = change(added, vector.id, steps(withSteps).map((step) => ({ ...step, done: true })));
    assert.equal(stageOf(done, vector.id).done, true);
    assert.equal(preview(done, input).hasChanges, false);
    const more = { stages: [{ title: "向量", steps: ["题三"] }] };
    const extended = apply(done, more);
    const reopened = stageOf(extended, vector.id);
    assert.equal(reopened.done, false);
    assert.deepEqual(steps(reopened).slice(0, 2), steps(stageOf(done, vector.id)));
    assert.equal(steps(reopened)[2].done, false);
    assert.equal(preview(extended, more).hasChanges, false);
    assert.equal(preview(extended, input).hasChanges, false);
  });

  test(target.kind + " deleting a group requires its complete member list, including archived stages", () => {
    const { initial } = setup();
    const [matrix, vector, mock, extra] = stages(initial);
    vector[learning ? "archived" : "examArchived"] = true;
    if (!learning) initial.timeEntries.push({ id: "time", taskId: matrix.id, minutes: 5, mode: "manual", date: today });
    const group = { id: matrix.poolGroupId, deleteContents: true };
    const ids = [matrix.id, vector.id];
    for (const invalid of [[matrix.id], [mock.id], [...ids, extra.id], [], [...ids, "unknown"]]) {
      assert.equal(deletePoolStages(initial, target, invalid, group), initial);
    }
    const removed = save(deletePoolStages(initial, target, ids, group));
    assert.deepEqual(stages(removed), [mock, extra]);
    assert.deepEqual(removed.reviewPool.groups, initial.reviewPool.groups.slice(1));
    assert.equal(removed.timeEntries.length, 0);
    assert.deepEqual(removed.milestones, initial.milestones);
    const keep = { ...group, deleteContents: false };
    const dissolved = save(deletePoolStages(initial, target, ids, keep));
    assert.deepEqual(dissolved.timeEntries, initial.timeEntries);
    assert.deepEqual(steps(stageOf(dissolved, matrix.id)), steps(matrix));
    assert.equal(stageOf(dissolved, matrix.id).poolGroupId, undefined);
    assert.equal(stageOf(dissolved, vector.id).poolGroupId, undefined);
    extra[learning ? "chapter" : "title"] = "矩阵";
    assert.equal(deletePoolStages(initial, target, ids, keep), initial);
    assert.deepEqual(stages(deletePoolStages(initial, target, ids, group)), [mock, extra]);
  });
}
