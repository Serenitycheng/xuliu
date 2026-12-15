"use client";

import { useId, useMemo, useRef, useState } from "react";
import { reviewPoolCourseVisibility, sameReviewCourse } from "@/lib/course-review-pool";
import { isExamReviewEvent } from "@/lib/exam-review-pool";
import { preparePoolImport, type PoolImportMode, type PoolImportTarget, type PoolImportWorkspace } from "@/lib/pool-import";
import { MAX_POOL_IMPORT_SIZE, parsePoolImport, POOL_IMPORT_EXAMPLE, POOL_IMPORT_UPDATE_EXAMPLE, type PoolImportPlan } from "@/lib/pool-import-script";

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
    ...(workspace.reviewPool?.items.map((item) => item.course) ?? []),
  ])].filter(courseVisible);
  const exams = workspace.milestones.filter((event) => !event.done && isExamReviewEvent(event));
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
      <select value={mode} onChange={(event) => { setMode(event.target.value === "update" ? "update" : "add"); setError(""); setResult(""); }}>
        <option value="add">只添加新任务</option>
        <option value="update">更新已有阶段</option>
      </select>
      {mode === "update" && <span>同名阶段按清单更新。该阶段清单之外的小任务会归档，其他阶段保留。</span>}
    </label>
    <details className="poolImportTemplate"><summary>导入模板</summary>
      {mode === "update" && <span>改名时用 previousTitle 填写原名称。直接更新同名阶段时可省略。</span>}
      <pre>{mode === "update" ? POOL_IMPORT_UPDATE_EXAMPLE : POOL_IMPORT_EXAMPLE}</pre>
    </details>
    <div className="reviewPoolAddActions"><button type="submit" className="softButton" disabled={reading || !source.trim()}>预览导入</button></div>
    {plan && !preview && !previewError && <span className="poolImportResult" role="status">已识别 {plan.stages.length} 个阶段，请选择{kind === "learning" ? "课程" : "考试"}。</span>}
    {error || previewError ? <p role="alert">{error || previewError}</p> : null}
    {preview && plan && <section className="poolImportPreview" aria-label="导入预览">
      <strong>新增 {preview.stages} 个阶段、{preview.steps} 个小任务{preview.updated > 0 ? `，更新 ${preview.updated} 个阶段` : ""}</strong>
      <ul>{preview.rows.map((row, index) => <li key={index}>
        {row.title} <span>· {row.status}</span>
        {(row.added.length > 0 || !!row.changes?.length) && <ul>
          {row.added.map((title) => <li key={`added-${title}`}>新增「{title}」</li>)}
          {row.changes?.map((change, index) => <li key={`change-${index}`}>{change}</li>)}
        </ul>}
      </li>)}</ul>
      <div className="reviewPoolAddActions"><button type="button" className="primaryButton" disabled={!preview.stages && !preview.steps && !preview.updated} onClick={() => {
        try {
          onApply(plan, kind === "learning" ? { kind, course } : { kind, eventId }, mode);
          setPlan(null);
          setError("");
          setResult(`已新增 ${preview.stages} 个阶段、${preview.steps} 个小任务${preview.updated > 0 ? `，更新 ${preview.updated} 个阶段` : ""}。`);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "无法导入任务。");
        }
      }}>确认导入</button></div>
    </section>}
    {result && <span className="poolImportResult" role="status">{result}</span>}
  </form>;
}
