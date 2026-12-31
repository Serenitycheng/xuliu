import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as coursePool from "../lib/course-review-pool.ts";
import * as chapter from "../lib/review-chapter.ts";
import * as examPool from "../lib/exam-review-pool.ts";
import * as poolToday from "../lib/pool-today.ts";
import * as taskProgress from "../lib/task-progress.ts";
import * as keyboard from "../app/form-keyboard.ts";

const require = createRequire(import.meta.url);
// Render the actual client component without a browser or a second dependency tree.
function loadComponent(file, dependencies) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  const resolve = (name) => name.endsWith(".css") ? {} : dependencies[name] ?? require(name);
  new Function("require", "exports", "module", outputText)(resolve, module.exports, module);
  return module.exports;
}

const learning = loadComponent("../app/CourseReviewPool.tsx", {
  "../lib/pool-today": poolToday,
  "./PoolStageDeletion": loadComponent("../app/PoolStageDeletion.tsx", { "../lib/review-chapter": chapter }),
  "../lib/course-review-pool": coursePool, "../lib/review-chapter": chapter, "./form-keyboard": keyboard,
});
const exams = loadComponent("../app/ExamReviewPool.tsx", {
  "@/lib/course-review-pool": coursePool, "@/lib/exam-review-pool": examPool, "@/lib/task-progress": taskProgress,
  "./CourseReviewPool": learning,
});
const noop = () => {};
const today = "2026-12-17";
const step = { id: "step", title: "阅读资料", done: false, selectedDate: today };

test("knowledge pool renders active stage and compact actions without a stage archive section", () => {
  const item = { id: "active", course: "线性代数", chapter: "矩阵", done: false, progress: 0, note: "", sources: [], steps: [step] };
  const history = { ...item, id: "old", chapter: "历史阶段独有标题", archived: true };
  const markup = renderToStaticMarkup(createElement(learning.CourseReviewPoolDialog, {
    items: [item, history], courseNames: ["线性代数"], today, readOnly: false, initialItemId: item.id,
    isCourseVisible: () => true, onChange: noop, onCreate: noop, onMove: noop, onDelete: noop, onClose: noop,
  }));
  assert.match(markup, /管理学习阶段：矩阵/);
  assert.match(markup, /批量删除阶段/);
  assert.match(markup, /管理小任务：阅读资料/);
  assert.match(markup, /取消今天整个阶段：线性代数 矩阵/);
  assert.match(markup, /删除阶段/);
  assert.match(markup, /<details class="poolNote"><summary>备注<\/summary>/);
  assert.doesNotMatch(markup, /归档学习阶段|已归档学习阶段|归档阶段|历史阶段独有标题/);
});

test("exam pool displays meaningful stage metadata and omits retained stages and default scheduling labels", () => {
  const event = { id: "exam", title: "期末考试", linkedCourseId: "course", assessmentType: "exam", date: today, time: "", done: false, requirements: "", area: "课内", location: "" };
  const task = { id: "active", title: "模拟卷", examEventId: event.id, done: false, mode: "single", today: false, elapsed: 0, examSteps: [step] };
  const history = { ...task, id: "old", title: "隐藏的旧训练", examArchived: true };
  const markup = renderToStaticMarkup(createElement(exams.ExamReviewPoolDialog, {
    events: [event], tasks: [task, history], courses: [{ id: "course", title: "线性代数" }], today, readOnly: false,
    initialEventId: event.id, initialStageId: task.id, onClose: noop, onChange: noop, onCreateExam: noop,
    onEditExam: noop, onToggleExam: noop, onExcludeExam: noop, onCreateTask: noop, onEditTask: noop,
    onToggleTask: noop, onPlanStages: noop, onDeleteTask: noop, onChangeSteps: noop,
  }));
  assert.match(markup, /管理训练阶段：模拟卷/);
  assert.match(markup, /取消今天整个阶段：期末考试 · 模拟卷/);
  assert.match(markup, /批量删除阶段/);
  assert.match(markup, /管理考试：期末考试/);
  assert.match(markup, /移出考试池/);
  assert.match(markup, /删除阶段/);
  assert.match(markup, /2026-12-17/);
  assert.doesNotMatch(markup, /归档训练阶段|已归档训练|隐藏的旧训练|未设截止|短期任务/);
});

test("today's learning subtasks keep their full accessible label with only the subtask title in the row", () => {
  const item = { id: "active", course: "线性代数", chapter: "矩阵", done: false, progress: 0, note: "", sources: [], steps: [step] };
  const markup = renderToStaticMarkup(createElement(learning.ReviewPoolToday, {
    items: [item], today, readOnly: false, onChange: noop, onOpenItem: noop,
  }));
  assert.match(markup, /aria-label="线性代数 · 矩阵 · 阅读资料">阅读资料<\/button>/);
  assert.doesNotMatch(markup, />线性代数 · 矩阵 · 阅读资料<\/button>/);
});

test("grouped stages retain today's context and read-only controls stay hidden", () => {
  const groups = [{ id: "parent", course: "线代", title: "第一轮" }, { id: "other", eventId: "exam", title: "其他考试" }];
  const item = { id: "one", course: "线代", chapter: "矩阵", done: true, progress: 100, note: "", sources: [], steps: [step], poolGroupId: "parent" };
  const props = { groups, items: [item], courseNames: ["线代"], today, readOnly: true, initialItemId: item.id,
    isCourseVisible: () => true, onChange: noop, onCreate: noop, onMove: noop, onDelete: noop, onClose: noop };
  const markup = renderToStaticMarkup(createElement(learning.CourseReviewPoolDialog, props));
  assert.match(markup, /第一轮.*1\/1 阶段.*矩阵.*阅读资料/);
  assert.match(markup, /大阶段已完成/);
  assert.doesNotMatch(markup, /其他考试|管理大阶段|＋ 大阶段|所属大阶段|批量删除阶段|poolPlanButton/);
  const daily = renderToStaticMarkup(createElement(learning.ReviewPoolToday, { ...props, onOpenItem: noop }));
  assert.match(daily, /线代 · 第一轮 · 矩阵 · 阅读资料/);
});

test("group today actions distinguish partial selections, empty groups and unfinished work", () => {
  const group = { id: "parent", course: "线代", title: "第一轮" };
  const item = { id: "one", course: "线代", chapter: "矩阵", done: false, progress: 0, note: "", sources: [],
    steps: [step, { id: "next", title: "计算", done: false }], poolGroupId: group.id };
  const markup = renderToStaticMarkup(createElement(learning.CourseReviewPoolDialog, {
    groups: [group, { ...group, id: "empty", title: "第二轮" }], items: [item], courseNames: ["线代"], today, readOnly: false,
    isCourseVisible: () => true, onChange: noop, onCreate: noop, onMove: noop, onDelete: noop, onClose: noop,
  }));
  assert.match(markup, /今天学整个大阶段：第一轮/);
  assert.match(markup, /今天学整个阶段：线代 矩阵/);
  assert.equal((markup.match(/补齐今天/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /大阶段已完成|今天学整个大阶段：第二轮/);
});
