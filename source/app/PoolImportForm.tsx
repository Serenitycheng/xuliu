"use client";

import { useId, useMemo, useRef, useState } from "react";
import { reviewPoolCourseVisibility, sameReviewCourse } from "@/lib/course-review-pool";
import { isExamReviewEvent } from "@/lib/exam-review-pool";
import { exportPoolImportPlan, preparePoolImport, type PoolImportMode, type PoolImportTarget, type PoolImportWorkspace } from "@/lib/pool-import";
import { MAX_POOL_IMPORT_SIZE, parsePoolImport, POOL_IMPORT_EXAMPLE, POOL_IMPORT_UPDATE_EXAMPLE, POOL_IMPORT_SYNC_EXAMPLE, type PoolImportPlan } from "@/lib/pool-import-script";

type Props = {
  kind: PoolImportTarget["kind"];
  workspace: PoolImportWorkspace;
  initialEventId?: string;
  onApply: (plan: PoolImportPlan, target: PoolImportTarget, mode: PoolImportMode) => void;
};

export function PoolImportForm({ kind, workspace, initialEventId, onApply }: Props) {
  const courseListId = useId();
  const sourceVersion = useRef(0);
  const [source, setSource] = useState("");
  const [plan, setPlan] = useState<PoolImportPlan | null>(null);
  const [mode, setMode] = useState<PoolImportMode>("add");
  const [course, setCourse] = useState("");
  const [eventId, setEventId] = useState(initialEventId ?? "");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [reading, setReading] = useState(false);
  const courseVisible = reviewPoolCourseVisibility(workspace.courses);
  const courses = [...new Set([
    ...workspace.courses.map((item) => item.title),
    ...(workspace.reviewPool?.groups?.flatMap((group) => "course" in group ? [group.course] : []) ?? []),
    ...(workspace.reviewPool?.items.map((item) => item.course) ?? []),
  ])].filter(courseVisible);
  const exams = workspace.milestones.filter((event) => !event.done && isExamReviewEvent(event));
  const target: PoolImportTarget = kind === "learning" ? { kind, course } : { kind, eventId };
  const canExport = kind === "learning" ? Boolean(course.trim()) : exams.some((exam) => exam.id === eventId);
  const { preview, previewError } = useMemo(() => {
    if (!plan || !(kind === "learning" ? course.trim() : eventId)) return {};
    const target: PoolImportTarget = kind === "learning" ? { kind, course } : { kind, eventId };
    try {
      return { preview: preparePoolImport(workspace, plan, target, () => crypto.randomUUID(), mode) };
    } catch (cause) {
      return { previewError: cause instanceof Error ? cause.message : "无法预览导入。" };
    }
  }, [workspace, plan, kind, course, eventId, mode]);

  function resetPreview() {
    setPlan(null);
    setError("");
    setResult("");
  }

  function downloadPlan() {
    const current = exportPoolImportPlan(workspace, target);
    const url = URL.createObjectURL(new Blob([JSON.stringify(current, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "xuliu-pool-plan.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function summary(value: NonNullable<typeof preview>) {
    const parts = [`新增 ${value.stages} 个阶段、${value.steps} 个小任务`];
    if (value.groupChanges.length) parts.push(value.groupChanges.length + " 项大阶段变更");
    if (value.updated) parts.push(`更新 ${value.updated} 个阶段`);
    if (value.archivedStages) parts.push(`移出 ${value.archivedStages} 个阶段（保留记录）`);
    if (value.archivedSteps) parts.push(`归档 ${value.archivedSteps} 个小任务`);
    if (value.deletedStages || value.deletedSteps) parts.push(`删除 ${value.deletedStages} 个阶段、${value.deletedSteps} 个小任务`);
    if (value.reordered) parts.push("调整阶段顺序");
    return parts.join("；");
  }

  return <form className="reviewPoolAddForm poolImportForm" onSubmit={(event) => {
    event.preventDefault();
    resetPreview();
    try {
      const parsed = parsePoolImport(source);
      if (!course.trim() && parsed.course) setCourse(courses.find((title) => sameReviewCourse(title, parsed.course!)) ?? parsed.course);
      if (!exams.some((exam) => exam.id === eventId)) {
        const named = parsed.exam ?? parsed.course;
        const matching = named ? exams.filter((exam) => sameReviewCourse(exam.title, named)
          || workspace.courses.some((item) => item.id === exam.linkedCourseId && sameReviewCourse(item.title, named))) : [];
        if (matching.length === 1) setEventId(matching[0].id);
        else if (exams.length === 1) setEventId(exams[0].id);
      }
      setPlan(parsed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法读取导入数据。");
    }
  }}>
    <label>选择文件
      <input type="file" accept=".js,.json,.txt" onChange={async (event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (!file) return;
        const version = ++sourceVersion.current;
        resetPreview();
        setSource("");
        setReading(true);
        try {
          if (file.size > MAX_POOL_IMPORT_SIZE) throw new Error("文件不能超过 256 KB。");
          const script = await file.text();
          if (sourceVersion.current === version) setSource(script);
        } catch (cause) {
          if (sourceVersion.current === version) setError(cause instanceof Error ? cause.message : "无法读取文件。");
        } finally {
          if (sourceVersion.current === version) setReading(false);
        }
      }} />
    </label>
    {kind === "learning" ? <label>导入到课程
      <input list={courseListId} value={course} maxLength={500} placeholder="选择或输入课程" onChange={(event) => { setCourse(event.target.value); setError(""); setResult(""); }} />
      <datalist id={courseListId}>{courses.map((title) => <option key={title} value={title} />)}</datalist>
    </label> : <label>导入到考试
      <select value={eventId} onChange={(event) => { setEventId(event.target.value); setError(""); setResult(""); }}>
        <option value="">{exams.length ? "选择未结束的考试" : "暂无未结束的考试"}</option>
        {exams.map((exam) => <option key={exam.id} value={exam.id}>{exam.title}{exam.date ? ` · ${exam.date}` : ""}</option>)}
      </select>
    </label>}
    <label className="reviewPoolAddNote">任务脚本
      <textarea value={source} maxLength={MAX_POOL_IMPORT_SIZE} rows={5} placeholder="粘贴 AI 生成的任务脚本或 JSON" onChange={(event) => {
        sourceVersion.current++;
        setReading(false);
        setSource(event.target.value);
        resetPreview();
      }} />
    </label>
    <label className="reviewPoolAddNote">导入方式
      <select value={mode} onChange={(event) => { setMode(event.target.value === "sync" ? "sync" : event.target.value === "update" ? "update" : "add"); setError(""); setResult(""); }}>
        <option value="add">只添加新任务</option>
        <option value="update">更新已有阶段</option>
        <option value="sync">同步完整计划</option>
      </select>
      {mode === "update" && <span>更新列出的阶段，未列出的小任务归档。</span>}
      {mode === "sync" && <span>同步所选{kind === "learning" ? "课程" : "考试"}的完整清单及顺序。移出旧阶段时保留历史记录，无记录的未完成项删除。省略 steps 则保留原小任务。</span>}
    </label>
    <details className="poolImportTemplate"><summary>导入模板</summary>
      <span>groups 是大阶段，每个大阶段包含 stages（阶段），每个阶段可含 steps（小任务）。顶层 stages 用于未分组阶段。旧版清单可省略 groups，保留原分组。</span>
      {mode !== "add" && <span>跨大阶段移动时保留阶段 id。完整同步会移除清单外的大阶段。</span>}
      {mode !== "add" && <span>改名时保留原 id，或用 previousTitle 指定原名称。</span>}
      {kind === "exam" && <span>可用 exam 指定考试名称。</span>}
      <pre>{(mode === "sync" ? POOL_IMPORT_SYNC_EXAMPLE : mode === "update" ? POOL_IMPORT_UPDATE_EXAMPLE : POOL_IMPORT_EXAMPLE)
        .replace('"course": "课程名称"', kind === "exam" ? '"exam": "考试名称"' : '"course": "课程名称"')}</pre>
    </details>
    <div className="reviewPoolAddActions">{canExport && <button type="button" className="textButton" onClick={downloadPlan}>导出当前计划</button>}<button type="submit" className="softButton" disabled={reading || !source.trim()}>预览导入</button></div>
    {plan && !preview && !previewError && <span className="poolImportResult" role="status">已识别 {plan.groups?.length ?? 0} 个大阶段、{plan.stages.length + (plan.groups ?? []).reduce((n, group) => n + group.stages.length, 0)} 个阶段，请选择{kind === "learning" ? "课程" : "考试"}。</span>}
    {error || previewError ? <p role="alert">{error || previewError}</p> : null}
    {preview && plan && <section className="poolImportPreview" aria-label="导入预览">
      <strong>{preview.hasChanges ? summary(preview) : "没有可导入的改动，请核对各阶段状态"}</strong>
      {mode === "sync" && <p>同步目标：{kind === "learning" ? course : exams.find((exam) => exam.id === eventId)?.title}</p>}
      <ul>{preview.groupChanges.map((change, index) => <li key={"group-" + index}>{change}</li>)}{preview.rows.map((row, index) => <li key={index}>
        {row.group && <strong>{row.group} › </strong>}{row.title} <span>· {row.status}</span>
        {(row.added.length > 0 || !!row.changes?.length) && <ul>
          {row.added.map((title) => <li key={`added-${title}`}>新增「{title}」</li>)}
          {row.changes?.map((change, index) => <li key={`change-${index}`}>{change}</li>)}
        </ul>}
      </li>)}</ul>
      <div className="reviewPoolAddActions"><button type="button" className="primaryButton" disabled={!preview.hasChanges} onClick={() => {
        try {
          onApply(plan, kind === "learning" ? { kind, course } : { kind, eventId }, mode);
          setPlan(null);
          setError("");
          setResult(`${summary(preview)}。已应用到当前工作区，请留意同步状态。`);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "无法导入任务。");
        }
      }}>{mode === "sync" ? "确认同步" : "确认导入"}</button></div>
    </section>}
    {result && <span className="poolImportResult" role="status">{result}</span>}
  </form>;
}
