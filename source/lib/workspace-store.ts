import "server-only";

import type { AccountId } from "./accounts";
import { getRedis } from "./redis";

export type WorkspaceRecord = {
  data: unknown;
  updatedAt: string;
  revision: number;
};

// Compare inside Redis so old and new writers can keep using the same record.
const readChangedWorkspaceScript = `
local current = redis.call("GET", KEYS[1])
local knownRevision = tonumber(ARGV[1])
if not current then
  if knownRevision == 0 then return 1 end
  return false
end
local ok, record = pcall(cjson.decode, current)
if ok and type(record) == "table" then
  local revision = record.revision
  if type(revision) ~= "number" or revision < 0 or revision % 1 ~= 0 then
    revision = 0
  end
  if revision == knownRevision then return 1 end
end
return current
`;

const saveWorkspaceScript = `
if #KEYS == 3 and redis.call("GET", KEYS[3]) ~= ARGV[3] then
  return -2
end
local current = redis.call("GET", KEYS[1])
local expected = tonumber(ARGV[1])
if current then
  local ok, decoded = pcall(cjson.decode, current)
  local currentRevision = 0
  if ok and decoded and decoded["revision"] then
    currentRevision = tonumber(decoded["revision"]) or 0
  end
  if currentRevision ~= expected then
    return -1
  end
  redis.call("LPUSH", KEYS[2], current)
  redis.call("LTRIM", KEYS[2], 0, 9)
elseif expected ~= 0 then
  return -1
end
redis.call("SET", KEYS[1], ARGV[2])
return expected + 1
`;

const saveAiWorkspaceScript = `
local previousResult = redis.call("GET", KEYS[3])
if previousResult then
  return previousResult
end

local current = redis.call("GET", KEYS[1])
local expected = tonumber(ARGV[1])
if current then
  local ok, decoded = pcall(cjson.decode, current)
  local currentRevision = 0
  if ok and decoded and decoded["revision"] then
    currentRevision = tonumber(decoded["revision"]) or 0
  end
  if currentRevision ~= expected then
    return cjson.encode({ status = "conflict" })
  end
  redis.call("LPUSH", KEYS[2], current)
  redis.call("LTRIM", KEYS[2], 0, 9)
elseif expected ~= 0 then
  return cjson.encode({ status = "conflict" })
end

redis.call("SET", KEYS[1], ARGV[2])
local result = cjson.encode({ status = "applied", revision = expected + 1 })
redis.call("SET", KEYS[3], result, "EX", 86400)
return result
`;

function keys(ownerId: AccountId) {
  return {
    workspace: `xuliu-ai-v1:workspace:${ownerId}`,
    history: `xuliu-ai-v1:workspace:history:${ownerId}`,
  };
}

export function parseKnownWorkspaceRevision(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const revision = Number(value);
  return Number.isSafeInteger(revision) ? revision : undefined;
}

export function getWorkspaceRecord(ownerId: AccountId): Promise<WorkspaceRecord | null>;
// Undefined means that the caller already has the requested revision.
export function getWorkspaceRecord(ownerId: AccountId, knownRevision: number | undefined): Promise<WorkspaceRecord | null | undefined>;
export async function getWorkspaceRecord(ownerId: AccountId, knownRevision?: number) {
  const redis = getRedis();
  const { workspace } = keys(ownerId);
  const record = knownRevision === undefined
    ? await redis.get<WorkspaceRecord>(workspace)
    : await redis.eval<[number], WorkspaceRecord | 1 | null>(readChangedWorkspaceScript, [workspace], [knownRevision]);
  if (record === 1) return undefined;
  if (!record) return null;
  return {
    data: record.data,
    updatedAt: String(record.updatedAt ?? ""),
    revision: Number.isInteger(record.revision) && record.revision >= 0 ? record.revision : 0,
  };
}

async function writeWorkspace(ownerId: AccountId, data: unknown, baseRevision: number, authorization?: { key: string; value: string }) {
  const updatedAt = new Date().toISOString();
  const record: WorkspaceRecord = { data, updatedAt, revision: baseRevision + 1 };
  const target = keys(ownerId);
  const revision = Number(await getRedis().eval(
    saveWorkspaceScript,
    [target.workspace, target.history, ...(authorization ? [authorization.key] : [])],
    [String(baseRevision), JSON.stringify(record), ...(authorization ? [authorization.value] : [])],
  ));
  return { revision, updatedAt };
}

export async function saveWorkspaceData(ownerId: AccountId, data: unknown, baseRevision: number) {
  const result = await writeWorkspace(ownerId, data, baseRevision);
  return result.revision < 0 ? { status: "conflict" as const } : { status: "applied" as const, ...result };
}

export async function saveDesktopWidgetWorkspace(data: unknown, baseRevision: number, authorization: { accountId: AccountId; key: string; value: string }) {
  const result = await writeWorkspace(authorization.accountId, data, baseRevision, authorization);
  if (result.revision === -2) return { status: "unauthorized" as const };
  if (result.revision < 0) return { status: "conflict" as const };
  return { status: "applied" as const, ...result };
}

export async function saveAiWorkspaceData(ownerId: AccountId, data: unknown, baseRevision: number, executionId: string) {
  const updatedAt = new Date().toISOString();
  const record: WorkspaceRecord = { data, updatedAt, revision: baseRevision + 1 };
  const target = keys(ownerId);
  const resultKey = `xuliu-ai-v1:ai:execution:${ownerId}:${executionId}`;
  const raw = await getRedis().eval(
    saveAiWorkspaceScript,
    [target.workspace, target.history, resultKey],
    [String(baseRevision), JSON.stringify(record)],
  );
  const parsed = typeof raw === "string" ? JSON.parse(raw) as { status?: string; revision?: number } : raw as { status?: string; revision?: number };
  return parsed?.status === "applied"
    ? { status: "applied" as const, revision: Number(parsed.revision), updatedAt }
    : { status: "conflict" as const };
}
