import acorn from "next/dist/compiled/acorn/acorn.js";
import { z } from "zod";

export const MAX_POOL_IMPORT_SIZE = 256_000;
const title = z.string().trim().min(1).max(500);
const id = z.string().trim().min(1).max(120);
const steps = z.array(z.union([title, z.object({ id: id.optional(), title, previousTitle: title.optional() })])).max(50);
const rawStage = z.object({
  id: id.optional(), stages: z.never().optional(), groups: z.never().optional(),
  title: title.optional(), chapter: title.optional(), note: z.string().trim().max(4000).optional(),
  previousTitle: title.optional(),
  steps: steps.optional(), subtasks: steps.optional(),
}).refine((stage) => stage.title || stage.chapter);
const planSchema = z.object({
  course: title.optional(), exam: title.optional(), stages: z.array(rawStage).max(500).default([]),
  groups: z.array(z.object({
    id: id.optional(), title, previousTitle: title.optional(), stages: z.array(rawStage).max(500),
  }).strict()).max(500).optional(),
}).refine((plan) => {
  const count = plan.stages.length + (plan.groups ?? []).reduce((n, group) => n + group.stages.length, 0);
  return count <= 500 && (count > 0 || Boolean(plan.groups?.length));
});

export type PoolImportStep = string | { id?: string; title: string; previousTitle?: string };
export type PoolImportStage = { id?: string; title: string; previousTitle?: string; note?: string; steps?: PoolImportStep[]; legacyNumber?: number; legacyCode?: string; legacyTitle?: string };
export type PoolImportPlan = {
  course?: string; exam?: string;
  groups?: { id?: string; title: string; previousTitle?: string; stages: PoolImportStage[] }[];
  stages: PoolImportStage[];
};

export const POOL_IMPORT_EXAMPLE = JSON.stringify({
  course: "课程名称",
  groups: [{ title: "基础知识", stages: [{ title: "第1章", note: "可选备注", steps: ["复习知识点", "完成例题"] }] }],
}, null, 2);

export const POOL_IMPORT_UPDATE_EXAMPLE = JSON.stringify({
  course: "课程名称",
  groups: [{ title: "基础知识", stages: [{
    title: "矩阵与线性变换", previousTitle: "矩阵",
    steps: [{ title: "结合示例理解线性变换", previousTitle: "复习知识点" }, "完成例题"],
  }] }],
}, null, 2);

export const POOL_IMPORT_SYNC_EXAMPLE = JSON.stringify({
  course: "课程名称",
  groups: [{ title: "基础知识", stages: [
    { title: "矩阵与线性变换", previousTitle: "矩阵", steps: [
      { title: "结合示例理解线性变换", previousTitle: "复习知识点" }, "完成例题",
    ] },
    { title: "向量空间", steps: ["阅读知识点", "整理题型与通法"] },
  ] }],
}, null, 2);

type Node = {
  type: string;
  value?: unknown;
  name?: string;
  body?: Node[] | Node;
  expression?: Node;
  callee?: Node;
  object?: Node;
  property?: Node;
  declaration?: Node;
  declarations?: Node[];
  id?: Node;
  init?: Node;
  elements?: (Node | null)[];
  properties?: Node[];
  key?: Node;
  computed?: boolean;
  kind?: string;
  arguments?: Node[];
  operator?: string;
  left?: Node;
  right?: Node;
  test?: Node;
  consequent?: Node;
  alternate?: Node;
};

function literal(node: Node | null | undefined, depth = 0): unknown {
  if (!node || depth > 20) throw new Error("任务数据缺失或嵌套过深。");
  switch (node.type) {
    case "Literal":
      if (node.value === null || ["string", "number", "boolean"].includes(typeof node.value)) return node.value;
      break;
    case "ArrayExpression":
      return node.elements?.map((item) => literal(item, depth + 1));
    case "ObjectExpression":
      return Object.fromEntries((node.properties ?? []).map((property) => {
        const key = property.key?.type === "Identifier" ? property.key.name : property.key?.value;
        if (property.type !== "Property" || property.kind !== "init" || typeof key !== "string" || property.computed) {
          throw new Error("任务数据须使用普通的字段和字面值。");
        }
        return [key, literal(property.value as Node, depth + 1)];
      }));
  }
  throw new Error("任务数据须使用直接给出的文字和列表。");
}

function declarations(body: Node[]) {
  return body.flatMap((statement) => (statement.declaration ?? statement).declarations ?? []);
}

function iifeBody(expression: Node | undefined): Node[] {
  const callee = expression?.callee;
  const fn = callee?.type === "MemberExpression" ? callee.object?.callee : callee;
  const fnBody = fn && ["ArrowFunctionExpression", "FunctionExpression"].includes(fn.type) ? fn.body : undefined;
  return fnBody && !Array.isArray(fnBody) && Array.isArray(fnBody.body) ? fnBody.body : [];
}

const legacyChapters = z.array(z.tuple([title, z.string().max(3000)])).min(1).max(50);
type LegacyValue = string | number | string[] | string[][];

// Read the small set of text expressions used in older scripts. Calls, writes and
// access to browser objects are never part of this projection.
function legacyText(node: Node | undefined, fields: ReadonlyMap<string, LegacyValue>, depth = 0): LegacyValue | undefined {
  if (!node || depth > 20) return undefined;
  const read = (child: Node | undefined) => legacyText(child, fields, depth + 1);
  if (node.type === "Literal" && (typeof node.value === "string" || typeof node.value === "number")) return node.value;
  if (node.type === "Identifier" && node.name) return fields.get(node.name);
  if (node.type === "MemberExpression" && node.computed) {
    const array = read(node.object);
    const index = read(node.property);
    return Array.isArray(array) && typeof index === "number" && Number.isInteger(index) && index >= 0 ? array[index] : undefined;
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const left = read(node.left);
    const right = read(node.right);
    if (typeof left === "number" && typeof right === "number") return left + right;
    if ((typeof left === "string" || typeof left === "number") && (typeof right === "string" || typeof right === "number")) return `${left}${right}`;
  }
  if (node.type === "ConditionalExpression" && node.test?.type === "BinaryExpression" && node.test.operator === "===") {
    const left = read(node.test.left);
    const right = read(node.test.right);
    if (left !== undefined && right !== undefined) return read(left === right ? node.consequent : node.alternate);
  }
}

function pushedNote(loop: Node[]) {
  for (const statement of loop) {
    const branch = statement.type === "IfStatement" ? statement.consequent : statement;
    const body = Array.isArray(branch?.body) ? branch.body : [branch];
    for (const entry of body) {
      const call = entry?.expression;
      if (call?.type !== "CallExpression" || call.callee?.object?.name !== "items" || call.callee.property?.name !== "push") continue;
      return call.arguments?.[0]?.properties?.find((field) => field.key?.name === "note")?.value as Node | undefined;
    }
  }
}

function legacyPlan(body: Node[], vars: Node[]): PoolImportPlan | undefined {
  const get = (name: string) => vars.find((entry) => entry.id?.name === name)?.init;
  const courseInit = get("course");
  const course = courseInit?.operator === "??" ? courseInit.right?.value : courseInit?.value;
  const loop = body.find((entry) => entry.type === "ForStatement" || entry.type === "ForOfStatement")?.body;
  const statements = loop && !Array.isArray(loop) && Array.isArray(loop.body) ? loop.body : [];
  const note = pushedNote(statements);
  if (get("stages") && get("spec")) {
    const stages = z.array(z.tuple([z.string().regex(/^\d+(?:\.\d+)+$/), title])).min(1).max(500).safeParse(literal(get("stages")));
    const steps = z.array(z.tuple([z.number().int(), title])).min(1).max(50).safeParse(literal(get("spec")));
    if (stages.success && steps.success) return {
      course: typeof course === "string" ? course : undefined,
      stages: stages.data.map(([code, name]) => ({
        title: `${code} ${name}`,
        note: String(legacyText(note, new Map()) ?? ""),
        steps: steps.data.map(([, label]) => label),
        legacyCode: code, legacyTitle: name,
      })),
    };
  }
  if (get("chapters") && get("steps")) {
    const steps = z.array(title).min(1).max(50).parse(literal(get("steps")));
    const chapters = legacyChapters.parse(literal(get("chapters")));
    return {
      course: typeof course === "string" ? course : undefined,
      stages: chapters.map(([name, description], index) => ({
        title: `第${index + 1}章｜${name}`,
        note: String(legacyText(note, new Map<string, LegacyValue>([["chapters", chapters], ["i", index]])) ?? description),
        steps, legacyNumber: index + 1, legacyTitle: name,
      })),
    };
  }
  const lectureSteps = declarations(statements).find((entry) => entry.id?.name === "steps")?.init;
  if (get("lectures") && lectureSteps?.type === "ArrayExpression" && lectureSteps.elements?.length) {
    return {
      course: typeof course === "string" ? course : undefined,
      stages: legacyChapters.parse(literal(get("lectures"))).map(([name, topics], index) => {
        const n = index + 1;
        const fields = new Map<string, LegacyValue>([["n", n], ["name", name], ["topics", topics]]);
        return {
          title: `L${n}｜${name}`,
          note: String(legacyText(note, fields) ?? topics),
          steps: z.array(title).min(1).max(50).parse(lectureSteps.elements?.map((row) => legacyText(row?.elements?.[1] ?? undefined, fields))),
          legacyNumber: n, legacyTitle: name,
        };
      }),
    };
  }
}

export function parsePoolImport(source: string): PoolImportPlan {
  const input = source.trim().replace(/^```(?:json|javascript|js)?\s*\r?\n([\s\S]*?)\r?\n```$/i, "$1");
  if (!input) throw new Error("请粘贴任务脚本或选择文件。");
  if (input.length > MAX_POOL_IMPORT_SIZE) throw new Error("任务文件超过大小限制。");
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    let body: Node[];
    try { body = (acorn.parse(input, { ecmaVersion: "latest", sourceType: "module" }) as { body: Node[] }).body; }
    catch { throw new Error("无法读取任务数据，请检查脚本或 JSON 的语法。"); }
    const scriptBody = [...body, ...body.flatMap((statement) => iifeBody(statement.expression))];
    const vars = declarations(scriptBody);
    const plan = body.find((statement) => statement.type === "ExportDefaultDeclaration")?.declaration
      ?? vars.find((entry) => entry.id?.name === "plan")?.init;
    if (plan) value = literal(plan);
    else {
      const legacy = legacyPlan(scriptBody, vars);
      if (legacy && planSchema.safeParse(legacy).success) return legacy;
      const stages = vars.find((entry) => ["stages", "tasks"].includes(entry.id?.name ?? "") && entry.init?.type === "ArrayExpression")?.init;
      if (stages) value = literal(stages);
    }
  }
  const parsed = planSchema.safeParse(Array.isArray(value) ? { stages: value } : value);
  if (!parsed.success) throw new Error("未识别到可导入的阶段。请按模板填写 groups、stages 和小任务，阶段总数不超过 500。");
  const normalize = (stage: z.infer<typeof rawStage>): PoolImportStage => {
    const rawSteps = stage.steps ?? stage.subtasks;
    return {
      title: stage.title ?? stage.chapter!,
      ...(stage.id !== undefined && { id: stage.id }),
      ...(stage.previousTitle !== undefined && { previousTitle: stage.previousTitle }),
      ...(stage.note !== undefined && { note: stage.note }),
      ...(rawSteps !== undefined && { steps: rawSteps.map((step) => {
        if (typeof step === "string") return step;
        return step.id || step.previousTitle ? {
          title: step.title,
          ...(step.id && { id: step.id }),
          ...(step.previousTitle && { previousTitle: step.previousTitle }),
        } : step.title;
      }) }),
    };
  };
  return {
    course: parsed.data.course, exam: parsed.data.exam,
    stages: parsed.data.stages.map(normalize),
    ...(parsed.data.groups && { groups: parsed.data.groups.map((group) => ({ ...group, stages: group.stages.map(normalize) })) }),
  };
}
