import { initializeCourseReviewPool } from "./fixtures/legacy-course-review.ts";
import { addReviewPoolStage, initializeCourseReviewPool as initializeKnowledgePool, groupReviewPoolItems, movePoolEntry, setPoolEntryArchived } from "../lib/course-review-pool.ts";
import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseReviewPoolItem, createReviewPoolItem, createReviewPoolStep, deferStudyToReviewPool, deleteReviewPoolItem, editedStudyToReviewPool, editReviewPoolItem, editReviewPoolStep, restoreReviewPoolItem, reviewPoolItemVisibleOnDate, reviewPoolStepVisibleOnDate, reviewPoolStepTodayCounts, reviewPoolTodayCounts, reviewPoolReadProjection, sameReviewCourse, updateReviewPoolItem, withoutReviewPoolSources } from '../lib/course-review-pool.ts';
import { personalStudyRequirements, studyTaskVisibleOnDate } from '../lib/study-task-automation.ts';
import { aiCourseContextFromWorkspace } from '../lib/ai-course-context.ts';
import { createEmptyWorkspaceState, workspaceStateSchema } from '../lib/workspace-state-schema.ts';
import { withPlannedTaskStages } from '../lib/task-stages.ts';
import { upcomingDeadlines } from '../lib/upcoming-deadlines.ts';

const today = '2026-10-23';
const tomorrow = '2026-10-24';

test('parent summaries count today selections and completions without treating old completions as today', () => {
  const steps = [
    { id: 'planned', title: '今日安排', done: false, selectedDate: today },
    { id: 'done', title: '今日完成', done: true, selectedDate: today, completedDate: today },
    { id: 'unselected', title: '直接完成', done: true, completedDate: today },
    { id: 'old', title: '过去完成', done: true, selectedDate: today, completedDate: '2026-10-22' },
    { id: 'unknown', title: '旧完成无日期', done: true },
    { id: 'later', title: '以后再做', done: false, selectedDate: tomorrow },
  ];
  const before = JSON.stringify(steps);
  assert.deepEqual(reviewPoolStepTodayCounts({ steps }, today), { total: 3, completed: 2 });
  assert.deepEqual(reviewPoolStepTodayCounts({ steps }, tomorrow), { total: 1, completed: 0 });
  assert.deepEqual(reviewPoolStepTodayCounts({}, today), { total: 0, completed: 0 });
  assert.equal(JSON.stringify(steps), before);
});

test('parent summaries reflect subtask reopening, cancellation and completion while leaving the parent independent', () => {
  const item = { done: false, selectedDate: undefined, steps: [{ id: 'one', title: '小任务', done: false, selectedDate: today }] };
  assert.deepEqual(reviewPoolStepTodayCounts(item, today), { total: 1, completed: 0 });
  const done = { ...item, steps: [{ ...item.steps[0], done: true, completedDate: today }] };
  assert.deepEqual(reviewPoolStepTodayCounts(done, today), { total: 1, completed: 1 });
  assert.deepEqual(reviewPoolStepTodayCounts({ ...done, steps: [{ ...done.steps[0], selectedDate: undefined }] }, today), { total: 1, completed: 1 });
  assert.deepEqual(reviewPoolStepTodayCounts({ ...item, steps: [{ ...item.steps[0], selectedDate: undefined }] }, today), { total: 0, completed: 0 });
  assert.equal(done.done, false);
  assert.equal(done.selectedDate, undefined);
});

test('editing course and chapter preserves identity, completion, selected substeps and original source content', () => {
  const initialized = initializeCourseReviewPool(stateFor([task('review-source', '线代第二章rev', { requirements: '保留原任务说明' })]));
  const id = 'review:linear-algebra:2';
  const state = updateReviewPoolItem(initialized, id, { note: '复习到一半', progress: 45, selectedDate: today, steps: [{ id: 'step', title: '例题', done: true, completedDate: today, selectedDate: today }] }, today);
  const completed = updateReviewPoolItem(state, id, { done: true }, today);
  const before = JSON.stringify(completed);
  const edited = updateReviewPoolItem(completed, id, { course: '会计基础', chapter: ' l8（后半） ' }, tomorrow);
  const item = itemById(edited, id);
  assert.deepEqual(item, { ...itemById(completed, id), course: '会计学基础', chapter: 'L8（后半）' });
  assert.equal(edited.tasks, completed.tasks);
  assert.equal(edited.milestones, completed.milestones);
  assert.equal(edited.reviewPool.items.length, completed.reviewPool.items.length);
  assert.deepEqual(reviewPoolTodayCounts(edited.reviewPool.items, today), reviewPoolTodayCounts(completed.reviewPool.items, today));
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(edited))), edited);
  assert.equal(initializeCourseReviewPool(edited), edited);
  assert.equal(JSON.stringify(completed), before);
});

test('project edits recognize chapter and course aliases, block collisions and work when the pool is full', () => {
  const state = initializeCourseReviewPool(stateFor());
  const id = 'review:linear-algebra:2';
  assert.equal(editReviewPoolItem(state.reviewPool.items, id, { course: '线代', chapter: '第二章' }).chapter, '第2章');
  const before = JSON.stringify(state);
  for (const patch of [{ course: '线性代数B', chapter: '第一章' }, { course: ' ', chapter: 'L8' }, { course: '线代', chapter: ' ' }, { course: '字'.repeat(501), chapter: 'L8' }, { course: '线代', chapter: '字'.repeat(501) }]) {
    assert.throws(() => updateReviewPoolItem(state, id, patch, today));
  }
  assert.throws(() => editReviewPoolItem(state.reviewPool.items, 'missing', { course: '线代', chapter: '第3章' }));
  assert.equal(JSON.stringify(state), before);
  const item = itemById(state, id);
  const full = Array.from({ length: 500 }, (_, index) => ({ ...item, id: `full-${index}`, chapter: `第${index + 1}章` }));
  assert.equal(editReviewPoolItem(full, 'full-0', { course: '线代', chapter: '第五百零一章' }).chapter, '第501章');
});

test('editing selected or completed substeps preserves dates, siblings and chapter progress even with 50 substeps', () => {
  const initial = initializeCourseReviewPool(stateFor());
  const id = 'review:linear-algebra:2';
  const steps = Array.from({ length: 50 }, (_, index) => ({ id: `step-${index}`, title: `例题${index}`, done: false }));
  steps[0] = { ...steps[0], done: true, completedDate: today, selectedDate: today };
  const original = updateReviewPoolItem(initial, id, { steps, note: '学到例题3', progress: 45 }, today);
  const nextSteps = editReviewPoolStep(steps, 'step-0', ' 例题3与练习 ');
  assert.deepEqual(nextSteps[0], { ...steps[0], title: '例题3与练习' });
  assert.equal(nextSteps[1], steps[1]);
  const next = updateReviewPoolItem(original, id, { steps: nextSteps }, tomorrow);
  assert.deepEqual(itemById(next, id), { ...itemById(original, id), steps: nextSteps });
  assert.equal(reviewPoolStepVisibleOnDate(nextSteps[0], today), true);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(next))), next);
  for (const title of [' ', '字'.repeat(501)]) assert.throws(() => editReviewPoolStep(steps, 'step-0', title));
  assert.throws(() => editReviewPoolStep(steps, 'missing', '例题'));
  assert.equal(steps[0].title, '例题0');
});

test('adding within the pool creates an undated checklist item and preserves other work', () => {
  const original = initializeCourseReviewPool(stateFor([task('formal', '线代作业week3', { due: tomorrow })]));
  const before = JSON.stringify(original);
  const item = createReviewPoolItem(original.reviewPool.items, { course: ' 经济学基础 ', chapter: ' L5 ', note: ' 看到第二节，下次继续例题 ' }, 'review-added');
  assert.equal(JSON.stringify(original), before);
  assert.equal(item.course, '经济学基础');
  assert.equal(item.chapter, 'L5');
  assert.equal(item.note, '看到第二节，下次继续例题');
  assert.equal(item.done, false);
  for (const key of ['selectedDate', 'plannedDate', 'due', 'date']) assert.equal(key in item, false);
  let state = { ...original, reviewPool: { ...original.reviewPool, items: [...original.reviewPool.items, item] } };
  assert.equal(reviewPoolItemVisibleOnDate(item, today), false);
  state = chooseReviewPoolItem(state, item.id, today);
  assert.equal(reviewPoolItemVisibleOnDate(itemById(state, item.id), today), true);
  state = updateReviewPoolItem(state, item.id, { done: true }, today);
  state = updateReviewPoolItem(state, item.id, { done: false, selectedDate: undefined }, today);
  assert.equal(itemById(state, item.id).note, item.note);
  assert.equal(reviewPoolItemVisibleOnDate(itemById(state, item.id), tomorrow), false);
  assert.equal(state.tasks, original.tasks);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(state))), state);
});

test('pool additions reject duplicate chapters, missing names and invalid sizes', () => {
  const items = initializeCourseReviewPool(stateFor()).reviewPool.items;
  assert.throws(() => createReviewPoolItem(items, { course: '经济学基础', chapter: 'ｌ １', note: '' }, 'unique'));
  assert.throws(() => createReviewPoolItem(items, { course: ' ', chapter: 'L5', note: '' }, 'unique'));
  assert.throws(() => createReviewPoolItem(items, { course: '经济学基础', chapter: ' ', note: '' }, 'unique'));
  assert.throws(() => createReviewPoolItem(items, { course: '经济学基础', chapter: 'L5', note: '' }, items[0].id));
  assert.throws(() => createReviewPoolItem(items, { course: '经济学基础', chapter: 'L5', note: '长'.repeat(4001) }, 'unique'));
});

test('normal course names reuse existing pool groups and reject aliases of an existing chapter', () => {
  const items = initializeCourseReviewPool(stateFor()).reviewPool.items;
  assert.throws(() => createReviewPoolItem(items, { course: '线性代数B', chapter: '第1章', note: '' }, 'duplicate'));
  assert.throws(() => createReviewPoolItem(items, { course: '会计学基础（全英文）', chapter: 'L1', note: '' }, 'duplicate'));
  const added = createReviewPoolItem(items, { course: '线性代数B', chapter: '第3章', note: '' }, 'new-linear');
  assert.equal(added.course, '线性代数');
  assert.equal(added.chapter, '第3章');
});

test('pool additions format chapter names and prevent Chinese-number duplicates without changing existing items', () => {
  const items = initializeCourseReviewPool(stateFor()).reviewPool.items;
  const before = structuredClone(items);
  assert.throws(() => createReviewPoolItem(items, { course: '线代', chapter: '第一章', note: '' }, 'duplicate'), /已有/);
  assert.equal(createReviewPoolItem(items, { course: '线代', chapter: '第三章', note: '' }, 'third').chapter, '第3章');
  assert.equal(createReviewPoolItem(items, { course: '会计学基础', chapter: 'l4（后半）', note: '' }, 'fourth').chapter, 'L4（后半）');
  assert.deepEqual(items, before);
});
const task = (id, title, extra = {}) => ({ id, title, area: '课内', source: '', done: false, today: false, elapsed: 0, ...extra });
const milestone = (id, title, extra = {}) => ({ id, title, area: '课内', courseId: 'linear', date: today, time: '20:00', location: '', requirements: '', done: false, ...extra });
const stateFor = (tasks = [], milestones = []) => ({ ...createEmptyWorkspaceState(), tasks, milestones });
const itemById = (state, id) => state.reviewPool.items.find(item => item.id === id);
const economicsId = 'review:economics:L1';

const studyState = () => {
  const state = stateFor([], [
    milestone('auto-linear', '自学 · 线性代数B', { automationKey: `study:${today}:review:linear:${today}` }),
    milestone('formal-linear', '线代作业week3', { date: tomorrow }),
  ]);
  state.courses = [{ id: 'linear', title: '线性代数B', term: '', teacher: '', location: '', progress: 0, requirements: '', schedule: [], blocks: [] }];
  return initializeCourseReviewPool(state);
};

test('automatic study can enter the pool as completed today, reusing its chapter and preserving substeps and original records', () => {
  const steps = [{ id: 's1', title: '基础概念', done: true }, { id: 's2', title: '例题', done: false }];
  const original = updateReviewPoolItem(studyState(), 'review:linear-algebra:2', { note: '已有记录', progress: 45, steps }, today);
  const before = structuredClone(original);
  const next = editedStudyToReviewPool(original, { ...original.milestones[0], title: '第二章', requirements: '今天已看完' }, { chapter: '第二章', note: '今天已看完', completedToday: true }, 'unused', today);
  const item = itemById(next, 'review:linear-algebra:2');
  assert.equal(next.reviewPool.items.length, original.reviewPool.items.length);
  assert.equal(item.done, true);
  assert.equal(item.completedDate, today);
  assert.equal(item.selectedDate, today);
  assert.equal(item.previousProgress, 45);
  assert.equal(item.note, '已有记录\n\n今天已看完');
  assert.deepEqual(item.steps, itemById(original, item.id).steps);
  assert.deepEqual(item.sources, [{ kind: 'milestone', id: 'auto-linear' }]);
  assert.equal(next.milestones[0].requirements, '今天已看完');
  assert.equal(next.milestones[0].date, original.milestones[0].date);
  assert.equal(reviewPoolItemVisibleOnDate(item, today), true);
  assert.equal(reviewPoolItemVisibleOnDate(item, tomorrow), false);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(next))), next);
  const undone = updateReviewPoolItem(next, item.id, { done: false }, tomorrow);
  assert.equal(itemById(undone, item.id).progress, 45);
  assert.deepEqual(itemById(undone, item.id).steps, item.steps);
  assert.deepEqual(original, before);
});

test('completed-today also works for a new chapter through later-study, without changing the default unselected transfer', () => {
  const original = studyState();
  const draft = { chapter: '第三章', note: '完成例题', completedToday: true };
  const next = deferStudyToReviewPool(original, 'auto-linear', draft, 'new', tomorrow);
  const item = itemById(next, 'new');
  assert.equal(item.chapter, '第3章');
  assert.equal(item.done, true);
  assert.equal(item.completedDate, tomorrow);
  assert.equal(item.selectedDate, tomorrow);
  assert.equal(reviewPoolItemVisibleOnDate(item, tomorrow), true);
  assert.equal(next.milestones, original.milestones);
  for (const key of ['due', 'date', 'plannedDate']) assert.equal(key in item, false);
  const deferred = deferStudyToReviewPool(original, 'auto-linear', { ...draft, completedToday: false }, 'later');
  assert.equal(itemById(deferred, 'later').done, false);
  assert.equal(itemById(deferred, 'later').selectedDate, undefined);
});

test("a later-study transfer can explicitly rejoin a removed unfinished stage without losing history", () => {
  const id = "review:linear-algebra:2";
  const original = updateReviewPoolItem(studyState(), id, { progress: 35, note: "原复习记录" }, today);
  const removed = { ...original, reviewPool: { ...original.reviewPool, items: setPoolEntryArchived(original.reviewPool.items, id, true) } };
  const next = deferStudyToReviewPool(removed, "auto-linear", { chapter: "第二章", note: "补充内容" }, "unneeded-id");
  const restored = itemById(next, id);
  assert.equal(restored.archived, undefined);
  assert.equal(restored.progress, 35);
  assert.equal(restored.note, "原复习记录\n\n补充内容");
  assert.deepEqual(restored.sources, [{ kind: "milestone", id: "auto-linear" }]);
  assert.equal(itemById(removed, id).archived, true);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(next))), next);
});

test('invalid completion dates and already-completed targets do not save drafts or partial pool changes', () => {
  const original = studyState();
  const before = structuredClone(original);
  const edited = { ...original.milestones[0], title: '未提交草稿' };
  const draft = { chapter: '第2章', note: '', completedToday: true };
  for (const date of [undefined, '', '2026-02-30']) {
    assert.throws(() => editedStudyToReviewPool(original, edited, draft, 'unused', date), /日期/);
    assert.deepEqual(original, before);
  }
  const completed = updateReviewPoolItem(original, 'review:linear-algebra:2', { done: true }, today);
  const completedBefore = structuredClone(completed);
  assert.throws(() => editedStudyToReviewPool(completed, edited, draft, 'unused', tomorrow), /已完成/);
  assert.deepEqual(completed, completedBefore);
});

test('partial substeps and free-text progress survive cancelling today, serialization, removal and restoration', () => {
  const original = studyState();
  const id = 'review:linear-algebra:1';
  const first = createReviewPoolStep([], ' 基础概念 ', 's1');
  const second = createReviewPoolStep([first], '后半章例题', 's2');
  let state = updateReviewPoolItem(original, id, { steps: [{ ...first, done: true }, second], note: '10/28 复习了一半，下次接着做例题', selectedDate: today }, today);
  state = updateReviewPoolItem(state, id, { selectedDate: undefined }, today);
  const item = itemById(state, id);
  assert.equal(item.done, false);
  assert.equal(item.completedDate, undefined);
  assert.equal(reviewPoolItemVisibleOnDate(item, tomorrow), false);
  assert.equal(item.steps[0].title, '基础概念');
  assert.equal(item.steps[0].done, true);
  assert.equal(item.steps[1].done, false);
  assert.equal(state.tasks, original.tasks);
  assert.equal(state.milestones, original.milestones);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(state))), state);
  assert.equal(reviewPoolReadProjection(state).reviewPool, state.reviewPool);
  const removed = deleteReviewPoolItem(state, id);
  const restored = restoreReviewPoolItem(removed, item, 0);
  assert.deepEqual(itemById(restored, id), item);
  const chosen = chooseReviewPoolItem(restored, id, tomorrow);
  assert.deepEqual(itemById(chosen, id).steps, item.steps);
  assert.equal(itemById(chosen, id).note, item.note);
});

test('substep validation rejects invalid or duplicate records and never converts their states into chapter completion', () => {
  const original = studyState();
  const id = 'review:linear-algebra:1';
  const steps = [createReviewPoolStep([], '概念', 's1')];
  for (const invalid of [[steps[0], steps[0]], [{ ...steps[0], title: ' ' }], [{ ...steps[0], done: 'yes' }], [{ ...steps[0], selectedDate: '2026-02-30' }], [{ ...steps[0], completedDate: today }], Array.from({ length: 51 }, (_, i) => ({ ...steps[0], id: String(i) }))]) {
    assert.throws(() => updateReviewPoolItem(original, id, { steps: invalid }, today), /小任务/);
    const state = { ...original, reviewPool: { ...original.reviewPool, items: original.reviewPool.items.map((item) => item.id === id ? { ...item, steps: invalid } : item) } };
    assert.equal(workspaceStateSchema.safeParse(state).success, false);
    assert.equal(reviewPoolReadProjection(state), state);
  }
  assert.throws(() => createReviewPoolStep(steps, '例题', 's1'));
  assert.throws(() => createReviewPoolStep([], ' ', 's2'));
  assert.throws(() => createReviewPoolStep([], '字'.repeat(501), 's2'));
  const allStepsDone = updateReviewPoolItem(original, id, { steps: [{ ...steps[0], done: true }] }, today);
  assert.equal(itemById(allStepsDone, id).done, false);
  assert.equal(itemById(allStepsDone, id).selectedDate, undefined);
  const cleared = updateReviewPoolItem(allStepsDone, id, { steps: [] }, today);
  assert.equal('steps' in itemById(cleared, id), false);
});

test('a selected substep appears only on its chosen day and completion preserves the chapter and other steps', () => {
  const initial = updateReviewPoolItem(studyState(), economicsId, { selectedDate: undefined }, today);
  const id = 'review:linear-algebra:1';
  const selected = { id: 's1', title: '前半章', done: false, selectedDate: today };
  const later = { id: 's2', title: '后半章', done: false };
  const state = updateReviewPoolItem(initial, id, { steps: [selected, later], note: '下次接着学' }, today);
  assert.equal(reviewPoolStepVisibleOnDate(selected, today), true);
  assert.equal(reviewPoolStepVisibleOnDate(selected, tomorrow), false);
  assert.equal(reviewPoolStepVisibleOnDate(later, today), false);
  assert.equal(reviewPoolItemVisibleOnDate(itemById(state, id), today), false);
  assert.deepEqual(reviewPoolTodayCounts(state.reviewPool.items, today), { total: 1, completed: 0 });
  const completed = updateReviewPoolItem(state, id, { steps: [{ ...selected, done: true }, later] }, today);
  const item = itemById(completed, id);
  assert.equal(item.steps[0].completedDate, today);
  assert.equal(reviewPoolStepVisibleOnDate(item.steps[0], today), true);
  assert.equal(reviewPoolStepVisibleOnDate(item.steps[0], tomorrow), false);
  assert.equal(item.done, false);
  assert.equal(item.selectedDate, undefined);
  assert.equal(item.completedDate, undefined);
  assert.deepEqual(item.steps[1], later);
  assert.equal(item.note, '下次接着学');
  assert.deepEqual(reviewPoolTodayCounts(completed.reviewPool.items, today), { total: 1, completed: 1 });
  assert.deepEqual(reviewPoolTodayCounts(completed.reviewPool.items, tomorrow), { total: 0, completed: 0 });
  assert.equal(completed.tasks, initial.tasks);
  assert.equal(completed.milestones, initial.milestones);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(completed))), completed);
  const cancelled = updateReviewPoolItem(completed, id, { steps: [{ ...item.steps[0], selectedDate: undefined }, later] }, tomorrow);
  assert.equal(reviewPoolStepVisibleOnDate(itemById(cancelled, id).steps[0], today), false);
  assert.equal(itemById(cancelled, id).steps[0].completedDate, today);
  const reopened = updateReviewPoolItem(completed, id, { steps: [{ ...item.steps[0], done: false, completedDate: undefined }, later] }, tomorrow);
  assert.equal(itemById(reopened, id).steps[0].completedDate, undefined);
  assert.equal(itemById(reopened, id).steps[0].selectedDate, today);
  assert.equal(reviewPoolStepVisibleOnDate(itemById(reopened, id).steps[0], tomorrow), false);
  const removed = updateReviewPoolItem(completed, id, { steps: [later] }, tomorrow);
  const restored = updateReviewPoolItem(removed, id, { steps: item.steps }, tomorrow);
  assert.deepEqual(itemById(restored, id).steps, item.steps);
  assert.equal(itemById(restored, id).steps[0].completedDate, today);
});

test('edited automatic study saves the requested fields and pool link together without overwriting newer attachments or notes', () => {
  const original = studyState();
  const source = original.milestones[0];
  const edited = { ...source, title: '第3章 矩阵例题', requirements: '先做例题3，再看自己的笔记', date: tomorrow, time: '18:30', location: '图书馆', courseId: 'changed-course', automationKey: '', blocks: [], attachments: [] };
  const attachment = { id: 'kept-file', url: 'https://example.com/notes.html', fileName: '笔记.html', fileSize: 12, mimeType: 'text/html', uploadedAt: '2026-10-23T00:00:00Z' };
  const current = { ...original, milestones: original.milestones.map((node) => node.id === source.id ? { ...node, attachments: [attachment], blocks: [{ id: 'kept-note', type: 'text', text: '刚刚补的笔记' }], outcomeText: '已有成果', elapsed: 30 } : node) };
  const before = structuredClone(current);
  const next = editedStudyToReviewPool(current, edited, { chapter: edited.title, note: edited.requirements }, 'edited-chapter');
  const saved = next.milestones[0];
  assert.equal(saved.title, edited.title);
  assert.equal(saved.requirements, edited.requirements);
  assert.equal(saved.date, tomorrow);
  assert.equal(saved.time, '18:30');
  assert.equal(saved.location, '图书馆');
  assert.equal(saved.courseId, source.courseId);
  assert.equal(saved.automationKey, source.automationKey);
  assert.deepEqual(saved.attachments, [attachment]);
  assert.deepEqual(saved.blocks, current.milestones[0].blocks);
  assert.equal(saved.outcomeText, '已有成果');
  assert.equal(saved.elapsed, 30);
  assert.deepEqual(itemById(next, 'edited-chapter').sources, [{ kind: 'milestone', id: source.id }]);
  assert.equal(itemById(next, 'edited-chapter').selectedDate, undefined);
  assert.equal(next.tasks, current.tasks);
  assert.deepEqual(current, before);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(next))), next);
});

test('edited study reuses an existing chapter, while a rejected transfer does not save any pending edits', () => {
  const original = studyState();
  const source = original.milestones[0];
  const edited = { ...source, title: '我的矩阵复习', requirements: '先看第2章' };
  const next = editedStudyToReviewPool(original, edited, { chapter: '第2章', note: '先看第2章' }, 'unused');
  assert.equal(next.reviewPool.items.length, 17);
  assert.equal(itemById(next, 'review:linear-algebra:2').note, '先看第2章');
  assert.equal(next.milestones[0].title, edited.title);
  assert.deepEqual(withoutReviewPoolSources(next).milestones.map((node) => node.id), ['formal-linear']);
  const completed = updateReviewPoolItem(original, 'review:linear-algebra:2', { done: true }, today);
  const before = structuredClone(completed);
  assert.throws(() => editedStudyToReviewPool(completed, edited, { chapter: '第2章', note: '先看第2章' }, 'unused'), /已完成/);
  assert.deepEqual(completed, before);
  assert.equal(completed.milestones[0].title, source.title);
});

test('only unfinished automatic study can be edited into the pool; system duration text is not copied into personal notes', () => {
  const original = studyState();
  assert.equal(editedStudyToReviewPool(original, { ...original.milestones[1], title: '改动正式作业' }, { chapter: '第2章', note: '' }, 'unused'), original);
  const finished = { ...original, milestones: original.milestones.map((node) => ({ ...node, done: true })) };
  assert.equal(editedStudyToReviewPool(finished, { ...finished.milestones[0], title: '不应改写' }, { chapter: '第2章', note: '' }, 'unused'), finished);
  assert.throws(() => editedStudyToReviewPool(original, { ...original.milestones[0], title: ' ' }, { chapter: '第2章', note: '' }, 'unused'));
  assert.equal(personalStudyRequirements('10–20 分钟\n我的例题和笔记\n对应课程：2026-10-23 09:00-10:00'), '我的例题和笔记');
  assert.equal(personalStudyRequirements('我的 10–20 分钟复习记录'), '我的 10–20 分钟复习记录');
});

test('later study reuses an existing chapter across course aliases, preserving notes, progress and all original records', () => {
  let original = studyState();
  original = updateReviewPoolItem(original, 'review:linear-algebra:2', { progress: 45, selectedDate: today, note: '已有备注' }, today);
  const before = structuredClone(original);
  const next = deferStudyToReviewPool(original, 'auto-linear', { chapter: ' 第2章 ', note: '下次看例题' }, 'must-not-create');
  assert.equal(next.reviewPool.items.length, 17);
  const item = itemById(next, 'review:linear-algebra:2');
  assert.equal(item.progress, 45);
  assert.equal(item.note, '已有备注\n\n下次看例题');
  assert.equal(item.selectedDate, undefined);
  assert.deepEqual(item.sources, [{ kind: 'milestone', id: 'auto-linear' }]);
  assert.equal(next.milestones, original.milestones);
  assert.equal(next.tasks, original.tasks);
  assert.deepEqual(original, before);
  assert.deepEqual(withoutReviewPoolSources(next).milestones.map((node) => node.id), ['formal-linear']);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(next))), next);
  assert.equal(deferStudyToReviewPool(next, 'auto-linear', { chapter: '第3章', note: '' }, 'duplicate'), next);
  const deleted = deleteReviewPoolItem(next, item.id);
  assert.deepEqual(withoutReviewPoolSources(deleted).milestones.map((node) => node.id), ['formal-linear']);
});

test('Chinese chapter aliases reuse the original pool item on both transfer paths and protect completed chapters', () => {
  const original = updateReviewPoolItem(studyState(), 'review:linear-algebra:2', { progress: 45, note: '原有笔记', selectedDate: today }, today);
  const before = structuredClone(original);
  for (const transfer of [
    (state) => deferStudyToReviewPool(state, 'auto-linear', { chapter: '第二章', note: '接着看例题' }, 'unused'),
    (state) => editedStudyToReviewPool(state, { ...state.milestones[0], title: '矩阵复习' }, { chapter: '第二章', note: '接着看例题' }, 'unused'),
  ]) {
    const next = transfer(original);
    const item = itemById(next, 'review:linear-algebra:2');
    assert.equal(next.reviewPool.items.length, original.reviewPool.items.length);
    assert.equal(item.chapter, '第2章');
    assert.equal(item.progress, 45);
    assert.equal(item.note, '原有笔记\n\n接着看例题');
    assert.deepEqual(item.sources, [{ kind: 'milestone', id: 'auto-linear' }]);
    assert.equal(item.selectedDate, undefined);
    const completed = updateReviewPoolItem(original, item.id, { done: true }, today);
    const completedBefore = structuredClone(completed);
    assert.throws(() => transfer(completed), /已完成/);
    assert.deepEqual(completed, completedBefore);
    assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(next))), next);
  }
  assert.deepEqual(original, before);
});

test('undo cannot restore an alias duplicate and incomplete chapter descriptions stay separate', () => {
  const original = studyState();
  const item = itemById(original, 'review:linear-algebra:2');
  const removed = deleteReviewPoolItem(original, item.id);
  const replacement = createReviewPoolItem(removed.reviewPool.items, { course: '线代', chapter: '第二章', note: '' }, 'replacement');
  const state = { ...removed, reviewPool: { ...removed.reviewPool, items: [...removed.reviewPool.items, replacement] } };
  assert.equal(restoreReviewPoolItem(state, { ...item, chapter: '第二章' }, 0), state);
  const next = deferStudyToReviewPool(original, 'auto-linear', { chapter: '第二章（后半）', note: '' }, 'part');
  assert.equal(next.reviewPool.items.length, original.reviewPool.items.length + 1);
  assert.equal(itemById(next, 'part').chapter, '第2章（后半）');
  assert.deepEqual(itemById(next, item.id), item);
});

test('later study creates an undated chapter and choosing it does not hide a separate same-course task', () => {
  const original = studyState();
  const next = deferStudyToReviewPool(original, 'auto-linear', { chapter: '第3章', note: '之后学' }, 'new-chapter');
  const item = itemById(next, 'new-chapter');
  assert.equal(next.reviewPool.items.length, 18);
  assert.equal(item.course, '线性代数');
  for (const key of ['selectedDate', 'plannedDate', 'due', 'date']) assert.equal(key in item, false);
  assert.equal(reviewPoolItemVisibleOnDate(item, today), false);
  assert.equal(reviewPoolItemVisibleOnDate(item, tomorrow), false);
  const futureAuto = { ...original.milestones[0], id: 'future-auto', date: tomorrow };
  const chosen = chooseReviewPoolItem(next, item.id, tomorrow);
  assert.equal(reviewPoolItemVisibleOnDate(itemById(chosen, item.id), tomorrow), true);
  const combined = { ...chosen, milestones: [...chosen.milestones, futureAuto] };
  const visible = withoutReviewPoolSources(combined).milestones.filter((node) => studyTaskVisibleOnDate(node, tomorrow));
  assert.deepEqual(visible.map((node) => node.id), ['formal-linear', 'future-auto']);
  assert.deepEqual(next.milestones, original.milestones);
  assert.deepEqual(initializeCourseReviewPool(workspaceStateSchema.parse(next)), next);
});

test('later study does not absorb formal work or reopen completed chapters, and validates content before changing anything', () => {
  const original = studyState();
  assert.equal(sameReviewCourse('线代', '线性代数B'), true);
  assert.equal(sameReviewCourse('会计学基础', '会计学基础（全英文）'), true);
  assert.equal(sameReviewCourse('概率论', '线性代数B'), false);
  assert.equal(deferStudyToReviewPool(original, 'formal-linear', { chapter: '第2章', note: '' }, 'new'), original);
  assert.equal(deferStudyToReviewPool(original, 'missing', { chapter: '第2章', note: '' }, 'new'), original);
  for (const draft of [{ chapter: '', note: '' }, { chapter: '第3章', note: '长'.repeat(4001) }]) {
    assert.throws(() => deferStudyToReviewPool(original, 'auto-linear', draft, 'new'));
  }
  const completed = updateReviewPoolItem(original, 'review:linear-algebra:2', { done: true }, today);
  assert.throws(() => deferStudyToReviewPool(completed, 'auto-linear', { chapter: '第2章', note: '' }, 'new'), /已完成/);
  assert.equal(itemById(completed, 'review:linear-algebra:2').done, true);
});

test('deleting a pool item hides its selection and keeps merged originals out of work lists after reload', () => {
  const original = initializeCourseReviewPool(stateFor([
    task('review', '线代第二章rev', { requirements: '原备注', due: today, plannedDate: today, progress: 45 }),
    task('stage:review', '阶段推进', { parentId: 'review', plannedDate: today }),
    task('homework', '线代作业week3', { parentId: 'review', due: tomorrow }),
  ], [milestone('tax-review', '税务第一章rev', { courseId: undefined })]));
  const selected = updateReviewPoolItem(original, 'review:linear-algebra:2', { selectedDate: today, note: '我的复习备注' }, today);
  const before = structuredClone(selected);
  const deleted = deleteReviewPoolItem(selected, 'review:linear-algebra:2');
  assert.equal(deleted.reviewPool.items.length, 16);
  assert.equal(deleted.reviewPool.items.some((item) => item.id === 'review:linear-algebra:2'), false);
  assert.equal(deleted.tasks, selected.tasks);
  assert.equal(deleted.milestones, selected.milestones);
  assert.deepEqual(selected, before);
  const saved = workspaceStateSchema.parse(JSON.parse(JSON.stringify(deleted)));
  assert.deepEqual(initializeCourseReviewPool(saved), saved);
  assert.deepEqual(withoutReviewPoolSources(saved).tasks.map((item) => item.id), ['homework']);
  assert.deepEqual(reviewPoolReadProjection(saved).tasks.map((item) => item.id), ['homework']);
  assert.deepEqual(reviewPoolReadProjection(saved).milestones, []);
  assert.deepEqual(upcomingDeadlines(withoutReviewPoolSources(saved).tasks, [], today).map((item) => item.id), ['homework']);
  assert.equal(deleteReviewPoolItem(saved, 'missing'), saved);
});

test('undo restores the exact item, notes, history and ordering without overwriting newly created entries', () => {
  let original = initializeCourseReviewPool(stateFor([task('review', '线代第二章rev', { progress: 45 })]));
  original = updateReviewPoolItem(original, 'review:linear-algebra:2', { note: '保留我的备注', done: true, selectedDate: today }, today);
  const index = original.reviewPool.items.findIndex((item) => item.id === 'review:linear-algebra:2');
  const item = original.reviewPool.items[index];
  const deleted = deleteReviewPoolItem(original, item.id);
  const restored = restoreReviewPoolItem(deleted, item, index);
  assert.deepEqual(restored, original);
  assert.equal(restoreReviewPoolItem(restored, item, index), restored);
  const added = createReviewPoolItem(deleted.reviewPool.items, { course: '马克思主义基本原理', chapter: '第1章', note: '' }, 'new');
  const withNew = { ...deleted, reviewPool: { ...deleted.reviewPool, items: [...deleted.reviewPool.items, added] } };
  const undo = restoreReviewPoolItem(withNew, item, index);
  assert.deepEqual(undo.reviewPool.items[index], item);
  assert.equal(undo.reviewPool.items.at(-1), added);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(undo))), undo);
  const duplicate = createReviewPoolItem(deleted.reviewPool.items, item, 'same-chapter');
  const conflict = { ...deleted, reviewPool: { ...deleted.reviewPool, items: [...deleted.reviewPool.items, duplicate] } };
  assert.equal(restoreReviewPoolItem(conflict, item, index), conflict);
});

test('removed source references survive multiple deletions and reject malformed or overlapping references', () => {
  const original = initializeCourseReviewPool(stateFor([task('linear', '线代第二章rev'), task('tax', '税务第一章rev')]));
  const deleted = deleteReviewPoolItem(deleteReviewPoolItem(original, 'review:linear-algebra:2'), 'review:tax:1');
  assert.deepEqual(withoutReviewPoolSources(workspaceStateSchema.parse(deleted)).tasks, []);
  for (const removedSources of [
    [{ kind: 'event', id: 'linear' }],
    [{ kind: 'task', id: 'linear' }, { kind: 'task', id: 'linear' }],
    [{ kind: 'task', id: '' }],
  ]) {
    const invalid = { ...deleted, reviewPool: { ...deleted.reviewPool, removedSources } };
    assert.equal(workspaceStateSchema.safeParse(invalid).success, false);
    assert.equal(reviewPoolReadProjection(invalid), invalid);
  }
  const overlapping = { ...original, reviewPool: { ...original.reviewPool, removedSources: [{ kind: 'task', id: 'linear' }] } };
  assert.equal(workspaceStateSchema.safeParse(overlapping).success, false);
});

test('initializes seventeen internal chapters with only economics L1 chosen on the fixed request date', () => {
  const original = stateFor();
  const state = initializeCourseReviewPool(original);
  assert.equal(state.reviewPool.items.length, 17);
  assert.deepEqual(state.reviewPool.items.filter(item => reviewPoolItemVisibleOnDate(item, today)).map(item => item.id), [economicsId]);
  assert.equal(state.reviewPool.items.some(item => item.id === 'review:big-data:L1'), false);
  assert.deepEqual([...new Set(state.reviewPool.items.map(item => item.course))], ['大数据分析', '概率论', '会计学基础', '经济学基础', '税收理论与实务', '线性代数']);
  assert.equal(state.tasks, original.tasks);
  assert.equal(state.milestones, original.milestones);
  assert.deepEqual(upcomingDeadlines(state.tasks, state.milestones, today), []);
  assert.equal(state.reviewPool.items.some(item => 'due' in item || 'plannedDate' in item), false);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(state))), state);
});

test('cancelling or revisiting on a later day never recreates the initial selection or rolls it forward', () => {
  const first = initializeCourseReviewPool(stateFor());
  assert.equal(first.reviewPool.items.filter(item => reviewPoolItemVisibleOnDate(item, tomorrow)).length, 0);
  const cancelled = updateReviewPoolItem(first, economicsId, { selectedDate: undefined, progress: 35, note: '已读到第二节' }, today);
  assert.equal(initializeCourseReviewPool(cancelled, tomorrow), cancelled);
  assert.equal(itemById(cancelled, economicsId).selectedDate, undefined);
  assert.equal(itemById(cancelled, economicsId).progress, 35);
  assert.equal(itemById(cancelled, economicsId).note, '已读到第二节');
  const chosen = chooseReviewPoolItem(cancelled, economicsId, tomorrow);
  assert.equal(reviewPoolItemVisibleOnDate(itemById(chosen, economicsId), tomorrow), true);
  assert.equal(itemById(chosen, economicsId).progress, 35);
  assert.equal(chosen.tasks.length, 0);
});

test('merges known review titles, preserving original notes, attachments, progress and time references verbatim', () => {
  const attachment = { id: 'attachment', url: 'https://example.com/review.pdf', fileName: '复习.pdf', fileSize: 25, mimeType: 'application/pdf', uploadedAt: '2026-10-22T10:00:00Z' };
  const linear = task('linear-review', '线代第二章rev', { progress: 45, status: '进行中', elapsed: 20, requirements: '先看自己的笔记', attachments: [attachment], blocks: [{ id: 'note', type: 'text', text: '矩阵例题还没弄懂' }], progressLogs: [{ id: 'progress', date: today, progress: 45, status: '进行中', note: '完成第一节' }], due: today, plannedDate: today });
  const tax = task('tax-review', '税务第一章rev', { progress: 20 });
  const economics = task('economics-review', '经济学基础L1', { plannedDate: today });
  const original = { ...stateFor([linear, tax, economics]), timeEntries: [{ id: 'time', taskId: linear.id, date: today, minutes: 20, mode: 'manual' }] };
  const before = JSON.stringify(original);
  const state = initializeCourseReviewPool(original);
  assert.equal(JSON.stringify(original), before);
  assert.equal(state.tasks, original.tasks);
  assert.equal(state.timeEntries, original.timeEntries);
  assert.equal(itemById(state, 'review:linear-algebra:2').progress, 45);
  assert.deepEqual(itemById(state, 'review:linear-algebra:2').sources, [{ kind: 'task', id: linear.id }]);
  assert.deepEqual(itemById(state, 'review:tax:1').sources, [{ kind: 'task', id: tax.id }]);
  assert.deepEqual(itemById(state, economicsId).sources, [{ kind: 'task', id: economics.id }]);
  const visible = withoutReviewPoolSources(state);
  assert.equal(visible.tasks.length, 0);
  assert.equal(visible.timeEntries, original.timeEntries);
  assert.deepEqual(upcomingDeadlines(visible.tasks, visible.milestones, today), []);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(state))), state);
});

test('formal homework and uncertain titles remain separate with their original requirements and dates', () => {
  const originals = [
    task('linear-homework', '线代作业week3', { due: '2026-10-25', plannedDate: today, requirements: '第2章习题' }),
    task('probability-homework', '概率论作业week4', { due: '2026-10-26' }),
    task('tax-homework', '税法作业2', { due: '2026-10-27' }),
    task('mixed', '税务第一章rev', { requirements: '复习后提交作业2' }),
    task('exam', '会计学基础L1复习', { requirements: 'quiz on Friday' }),
    task('extra', '经济学基础L1复习与整理报告'),
    task('ambiguous', '概率论第1章第2章复习'),
    task('completed-l1', '大数据分析L1复习', { done: true }),
    task('unspecific', '线代第二章'),
    task('ambiguous-content', '经济学基础L1看例题'),
  ];
  const state = initializeCourseReviewPool(stateFor(originals));
  const visible = withoutReviewPoolSources(state);
  assert.deepEqual(visible.tasks, originals.filter(item => item.id !== 'unspecific'));
  assert.equal(state.tasks, originals);
  assert.deepEqual(itemById(state, 'review:linear-algebra:2').sources, [{ kind: 'task', id: 'unspecific' }]);
});

test('course IDs support short chapter titles while automation records stay separate', () => {
  const original = stateFor([], [milestone('short', '第2章复习'), milestone('auto', '第1章复习', { automationKey: 'study:auto' })]);
  original.courses = [{ id: 'linear', title: '线性代数B', term: '', teacher: '', location: '', progress: 0, requirements: '', schedule: [], blocks: [] }];
  const state = initializeCourseReviewPool(original);
  assert.deepEqual(itemById(state, 'review:linear-algebra:2').sources, [{ kind: 'milestone', id: 'short' }]);
  assert.deepEqual(withoutReviewPoolSources(state).milestones.map(item => item.id), ['auto']);
});

test('combines multiple references under one chapter and preserves a completed economics selection', () => {
  const original = stateFor([
    task('tax1', '税务第一章rev', { progress: 15 }),
    task('tax2', '税收理论与实务第1章复习', { progress: 70 }),
    task('econ', '经济学基础L1复习', { done: true, completedDate: '2026-10-22', progress: 100 }),
  ], [milestone('tax-node', '税法第1章复习', { courseId: undefined, outcomeText: '我的成果', outcomeAttachments: [] })]);
  const state = initializeCourseReviewPool(original);
  const tax = itemById(state, 'review:tax:1');
  assert.equal(tax.progress, 70);
  assert.equal(tax.sources.length, 3);
  assert.equal(itemById(state, economicsId).done, true);
  assert.equal(itemById(state, economicsId).completedDate, '2026-10-22');
  assert.equal(itemById(state, economicsId).selectedDate, undefined);
  assert.equal(chooseReviewPoolItem(state, economicsId, today), state);
  assert.equal(state.milestones, original.milestones);
});

test('review completion and partial progress are retained without recreating independent tasks', () => {
  const initial = initializeCourseReviewPool(stateFor());
  const progress = updateReviewPoolItem(initial, economicsId, { progress: 55, note: '下次继续需求弹性' }, today);
  const completed = updateReviewPoolItem(progress, economicsId, { done: true }, today);
  assert.equal(itemById(completed, economicsId).progress, 100);
  assert.equal(reviewPoolItemVisibleOnDate(itemById(completed, economicsId), today), true);
  assert.equal(reviewPoolItemVisibleOnDate(itemById(completed, economicsId), tomorrow), false);
  assert.equal(itemById(completed, economicsId).previousProgress, 55);
  const restored = workspaceStateSchema.parse(JSON.parse(JSON.stringify(completed)));
  const undone = updateReviewPoolItem(restored, economicsId, { done: false }, tomorrow);
  assert.equal(itemById(undone, economicsId).progress, 55);
  assert.equal(itemById(undone, economicsId).previousProgress, undefined);
  assert.equal(itemById(undone, economicsId).completedDate, undefined);
  const sliderCompleted = updateReviewPoolItem(undone, economicsId, { progress: 100 }, tomorrow);
  assert.equal(itemById(sliderCompleted, economicsId).previousProgress, 55);
  const reopened = updateReviewPoolItem(completed, economicsId, { progress: 55 }, tomorrow);
  assert.equal(itemById(reopened, economicsId).completedDate, undefined);
  assert.equal(itemById(reopened, economicsId).note, '下次继续需求弹性');
  assert.equal(reviewPoolItemVisibleOnDate(itemById(reopened, economicsId), tomorrow), false);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(reopened))), reopened);
});

test('generated review stages are retained as sources while formal child assignments remain visible', () => {
  const parent = task('review-parent', '线代第二章rev', { mode: 'multi', plannedDate: today, due: tomorrow });
  const stage = task('stage:review', '线代第二章rev · 阶段推进', { parentId: parent.id, plannedDate: today, requirements: '做到例3', elapsed: 12 });
  const child = task('child-homework', '线代作业week3', { parentId: parent.id, due: tomorrow });
  const formalStage = task('stage:homework', '线代作业week3', { parentId: parent.id, plannedDate: today });
  const state = initializeCourseReviewPool(stateFor([parent, stage, child, formalStage]));
  assert.deepEqual(itemById(state, 'review:linear-algebra:2').sources, [{ kind: 'task', id: parent.id }, { kind: 'task', id: stage.id }]);
  assert.deepEqual(withoutReviewPoolSources(state).tasks, [child, formalStage]);
  const next = { ...state, tasks: state.tasks.map(item => item.id === stage.id ? { ...item, plannedDate: tomorrow } : item) };
  const staged = withPlannedTaskStages(next, today, () => assert.fail('must not create a review stage'), state);
  assert.equal(staged.tasks[0], parent);
  assert.equal(staged.tasks[1].requirements, '做到例3');
  assert.equal(staged.tasks[1].elapsed, 12);
  const noStage = initializeCourseReviewPool(stateFor([parent]));
  assert.equal(withPlannedTaskStages(noStage, today, () => assert.fail('must not generate a stage')), noStage);
});

test('strict schema rejects duplicate IDs/references, invalid dates and extra scheduling fields', () => {
  const state = initializeCourseReviewPool(stateFor([task('tax', '税务第一章rev')]));
  const index = state.reviewPool.items.findIndex(item => item.id === 'review:tax:1');
  const invalid = (patch) => ({ ...state, reviewPool: { ...state.reviewPool, items: state.reviewPool.items.map((item, i) => i === index ? { ...item, ...patch } : item) } });
  for (const patch of [
    { id: state.reviewPool.items[0].id },
    { selectedDate: '2026-02-30' },
    { completedDate: '2026-10-22' },
    { progress: 100, done: false },
    { sources: [{ kind: 'task', id: 'tax' }, { kind: 'task', id: 'tax' }] },
    { due: tomorrow },
    { plannedDate: today },
  ]) assert.equal(workspaceStateSchema.safeParse(invalid(patch)).success, false);
  assert.equal(workspaceStateSchema.safeParse(createEmptyWorkspaceState()).success, true);
  const collision = { ...state, reviewPool: { ...state.reviewPool, items: state.reviewPool.items.map((item, i) => i === 0 ? { ...item, sources: [{ kind: 'task', id: 'tax' }] } : item) } };
  assert.equal(workspaceStateSchema.safeParse(collision).success, false);
});

test('AI read projection hides review sources and their stages without changing stored or unknown legacy data', () => {
  const original = initializeCourseReviewPool(stateFor([
    task('review', '线代第二章rev'),
    task('stage:review', '阶段推进', { parentId: 'review' }),
    task('homework', '线代作业week3', { parentId: 'review', due: tomorrow }),
  ], [milestone('review-node', '税务第一章rev', { courseId: undefined })]));
  original.legacyCustomField = { note: '不能丢弃旧字段' };
  original.tasks.push(null, { oldField: '旧记录' });
  const before = JSON.stringify(original);
  const view = reviewPoolReadProjection(original);
  assert.deepEqual(view.tasks, original.tasks.slice(2));
  assert.deepEqual(view.milestones, []);
  assert.equal(view.reviewPool, original.reviewPool);
  assert.equal(view.legacyCustomField, original.legacyCustomField);
  assert.equal(JSON.stringify(original), before);
  for (const invalidPool of [null, { version: 1, items: [null] }, { version: 1, items: [{ ...original.reviewPool.items[0], sources: [{ kind: 'event', id: 'homework' }] }] }]) {
    const old = { ...original, reviewPool: invalidPool };
    assert.equal(reviewPoolReadProjection(old), old);
  }
  const legacy = { tasks: [{ legacy: true }], arbitrary: '保留' };
  assert.equal(reviewPoolReadProjection(legacy), legacy);
});

test('AI course context includes homework but no pool sources as upcoming milestones', () => {
  const original = stateFor([], [milestone('review', '第2章复习'), milestone('homework', '线代作业week3', { date: tomorrow })]);
  original.courses = [{ id: 'linear', title: '线性代数B', term: '', teacher: '', location: '', progress: 0, requirements: '', schedule: [], blocks: [] }];
  const state = initializeCourseReviewPool(original);
  const context = aiCourseContextFromWorkspace(state, 'linear');
  assert.equal(context.title, '线性代数B');
  assert.deepEqual(context.upcomingMilestones.map(item => item.title), ['线代作业week3']);
  assert.equal(state.milestones.length, 2);
  assert.equal(aiCourseContextFromWorkspace(null, 'linear'), null);
});
test('new knowledge pools start empty and archive or reorder without losing progress or history', () => {
  const oldTask = task('old-learning', '线代第二章rev', { done: true });
  const empty = initializeKnowledgePool(stateFor([oldTask]));
  assert.deepEqual(empty.reviewPool, { version: 1, items: [] });
  assert.deepEqual(empty.tasks, [oldTask]);
  const first = createReviewPoolItem([], { course: '线性代数', chapter: '建立知识框架', note: '保留笔记' }, 'first');
  const other = createReviewPoolItem([first], { course: '统计学', chapter: '练习', note: '' }, 'other');
  const second = createReviewPoolItem([first, other], { course: '线性代数B', chapter: '练习', note: '' }, 'second');
  let state = { ...empty, reviewPool: { version: 1, items: [first, other, second] } };
  const step = { ...createReviewPoolStep([], '画示意图', 'step'), done: true, selectedDate: today, completedDate: today };
  state = updateReviewPoolItem(state, first.id, { progress: 60, steps: [step] }, today);
  const reordered = movePoolEntry(state.reviewPool.items, second.id, -1, (a, b) => sameReviewCourse(a.course, b.course));
  assert.deepEqual(reordered.map((item) => item.id), ['second', 'other', 'first']);
  const archived = setPoolEntryArchived(reordered, first.id, true);
  state = workspaceStateSchema.parse(JSON.parse(JSON.stringify({ ...state, reviewPool: { ...state.reviewPool, items: archived } })));
  assert.deepEqual(groupReviewPoolItems(state.reviewPool.items).map((group) => group.items.map((item) => item.id)), [['second'], ['other']]);
  assert.deepEqual(reviewPoolTodayCounts(state.reviewPool.items, today), { total: 0, completed: 0 });
  const restored = setPoolEntryArchived(state.reviewPool.items, first.id, false).find((item) => item.id === first.id);
  assert.equal(restored.progress, 60);
  assert.equal(restored.note, '保留笔记');
  assert.deepEqual(restored.steps, [step]);
});
test("adding a previously removed learning stage preserves its identity, note and progress", () => {
  const previous = {
    id: "retained", course: "线性代数", chapter: "第1章", archived: true, note: "原笔记",
    progress: 30, done: false, sources: [], steps: [{ id: "read", title: "看视频", done: true }],
  };
  const newStage = addReviewPoolStage([previous], { course: "线代", chapter: "第一章", note: "补充笔记" }, "new-id");
  assert.equal(newStage.id, previous.id);
  assert.equal(newStage.archived, undefined);
  assert.equal(newStage.progress, previous.progress);
  assert.equal(newStage.note, "原笔记\n\n补充笔记");
  assert.deepEqual(newStage.steps, previous.steps);
  assert.equal(previous.archived, true);
  assert.throws(() => addReviewPoolStage([newStage], { course: "线代", chapter: "第一章", note: "" }, "new-id"), /已有/);
});
