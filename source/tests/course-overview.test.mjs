import assert from "node:assert/strict";
import test from "node:test";
import { courseOverview, coursePigment } from "../lib/course-overview.ts";

const course = { id: "course-a", title: "经济学" };
const task = { title: "作业", courseId: course.id, done: false, due: "2027-01-02", plannedDate: "2027-01-01" };
const node = { title: "小测", courseId: course.id, done: false, date: task.due, time: "08:00" };

test("课程卡按未完成的课程任务日期和时刻排序，不拿计划推进日代替截止日", () => {
  const data = {
    tasks: [task, { ...task, title: "未定", due: undefined }, { ...task, done: true, due: "2026-12-28" },
      { ...task, courseId: "course-b", due: "2026-12-28" }, { ...task, examArchived: true, due: "2026-12-28" }],
    milestones: [node, { ...node, title: "自动学习", automationKey: "daily", date: "2026-12-29" }],
  };
  assert.deepEqual(courseOverview(course, data).next, { title: "小测", date: node.date, time: "08:00", deadline: false });
  data.milestones[0].done = true;
  const next = courseOverview(course, data).next;
  assert.equal(next.date, task.due);
  assert.equal(next.deadline, true);
  data.tasks[0].done = true;
  assert.equal(courseOverview(course, data).next.date, undefined);
});

test("课程卡仅统计当前课程未归档的学习阶段，名称格式沿用学习池规则", () => {
  const item = { course: " 经济学 ", done: true };
  const data = { tasks: [], milestones: [], reviewPool: { items: [item, { ...item, done: false },
    { ...item, archived: true }, { ...item, course: "会计学" }] } };
  assert.deepEqual(courseOverview(course, data), { completed: 1, stages: 2, next: undefined });
  assert.deepEqual(courseOverview(course, { tasks: [], milestones: [] }), { completed: 0, stages: 0, next: undefined });
  assert.match(coursePigment(course.id), /^#[a-f\d]{6}$/);
});
