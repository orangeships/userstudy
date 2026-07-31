import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CreatedStudySession, GenerationAttempt, PageVersion, StudyEventInput, StudyMode, StudyRound, StudySnapshot } from "../src/types";
import { taskForMode } from "../src/studyContent";

type CompletionAction = "submit" | "end" | "finish_practice";
interface StoredSession { version: 2; keyHash: string; eventSequence: number; config: Record<string, unknown>; snapshot: StudySnapshot; }
const queues = new Map<string, Promise<void>>();
const idPattern = /^[0-9a-f-]{36}$/;

export class StudyStoreError extends Error {
  constructor(public code: "INVALID_INPUT" | "NOT_FOUND_OR_UNAUTHORIZED" | "SESSION_COMPLETED" | "CONFLICT", message: string) { super(message); }
}

export const fixedGenerationConfig = {
  promptVersion: "study-html-v1", model: process.env.STUDY_LLM_MODEL || process.env.MINIMAX_MODEL || "MiniMax-M2.7",
  temperature: 0.8, maxTokens: 32768, viewport: { width: 1280, height: 720 }, fontEnvironment: "Microsoft YaHei, PingFang SC, sans-serif",
  safety: "sandbox-no-script-no-remote-no-navigation"
};

function rootForMode(mode: StudyMode) {
  const base = path.resolve(process.env.DATA_DIR?.trim() || path.join(process.cwd(), "data"));
  return path.join(base, mode === "practice" ? "practice-sessions" : "study-sessions");
}
function sessionDir(mode: StudyMode, id: string) { return path.join(rootForMode(mode), id); }
function hash(key: string) { return createHash("sha256").update(key).digest("hex"); }
function validateId(id: string) { if (!idPattern.test(id)) throw new StudyStoreError("INVALID_INPUT", "会话地址无效"); }
function publicSnapshot(stored: StoredSession) {
  const snapshot = structuredClone(stored.snapshot);
  snapshot.versions = snapshot.versions.map(({ contentCheck: _privateCheck, ...version }) => version);
  return snapshot;
}

async function atomicJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomBytes(5).toString("hex")}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  try { await rename(temp, file); } catch (error) { await rm(temp, { force: true }); throw error; }
}
async function queued<T>(id: string, fn: () => Promise<T>) {
  const prior = queues.get(id) ?? Promise.resolve();
  const run = prior.catch(() => undefined).then(fn); const tail = run.then(() => undefined, () => undefined); queues.set(id, tail);
  try { return await run; } finally { if (queues.get(id) === tail) queues.delete(id); }
}
async function readCandidate(mode: StudyMode, id: string): Promise<StoredSession | undefined> {
  try { return JSON.parse(await readFile(path.join(sessionDir(mode, id), "session.json"), "utf8")) as StoredSession; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}
async function authorize(id: string, key: string) {
  validateId(id); let found: { mode: StudyMode; stored: StoredSession } | undefined;
  for (const mode of ["practice", "formal"] as const) { const stored = await readCandidate(mode, id); if (stored) { found = { mode, stored }; break; } }
  if (!found || typeof key !== "string" || key.length < 20) throw new StudyStoreError("NOT_FOUND_OR_UNAUTHORIZED", "会话不存在或凭据无效");
  const a = Buffer.from(found.stored.keyHash, "hex"), b = Buffer.from(hash(key), "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new StudyStoreError("NOT_FOUND_OR_UNAUTHORIZED", "会话不存在或凭据无效");
  return found;
}
async function persist(mode: StudyMode, stored: StoredSession) {
  const dir = sessionDir(mode, stored.snapshot.sessionId);
  await atomicJson(path.join(dir, "session.json"), stored);
  await atomicJson(path.join(dir, "snapshots", "latest.json"), stored.snapshot);
}
function active(stored: StoredSession) { if (stored.snapshot.status === "completed") throw new StudyStoreError("SESSION_COMPLETED", "任务已经结束"); }

export async function createStudySession(mode: StudyMode): Promise<CreatedStudySession> {
  if (mode !== "practice" && mode !== "formal") throw new StudyStoreError("INVALID_INPUT", "模式无效");
  const sessionId = randomUUID(), sessionKey = randomBytes(32).toString("base64url"), now = new Date().toISOString(), task = taskForMode(mode);
  const snapshot: StudySnapshot = { sessionId, mode, status: "active", taskVersion: task.version, taskBrief: task.brief, rounds: [], versions: [], viewedVersionNumber: null, finalVersionNumber: null, completionReason: null, createdAt: now, updatedAt: now };
  const stored: StoredSession = { version: 2, keyHash: hash(sessionKey), eventSequence: 0, config: { ...fixedGenerationConfig, taskVersion: task.version }, snapshot };
  await queued(sessionId, async () => { await persist(mode, stored); await appendEventsUnlocked(mode, stored, [{ clientTime: now, type: "task_started", payload: { mode } }]); await persist(mode, stored); });
  return { sessionId, sessionKey, snapshot: publicSnapshot(stored) };
}

export async function getStudySession(id: string, key: string) { return queued(id, async () => publicSnapshot((await authorize(id, key)).stored)); }

async function appendEventsUnlocked(mode: StudyMode, stored: StoredSession, events: StudyEventInput[]) {
  if (!Array.isArray(events) || events.length > 100) throw new StudyStoreError("INVALID_INPUT", "事件批次无效");
  const lines = events.map(event => {
    if (!event || typeof event.type !== "string" || event.type.length > 80 || !Number.isFinite(Date.parse(event.clientTime))) throw new StudyStoreError("INVALID_INPUT", "事件格式无效");
    stored.eventSequence += 1;
    return JSON.stringify({ sequence: stored.eventSequence, clientTime: event.clientTime, serverTime: new Date().toISOString(), type: event.type, payload: event.payload ?? {} });
  });
  if (lines.length) await appendFile(path.join(sessionDir(mode, stored.snapshot.sessionId), "events.jsonl"), `${lines.join("\n")}\n`, "utf8");
}

export async function appendStudyEvents(id: string, key: string, events: StudyEventInput[]) {
  return queued(id, async () => { const { mode, stored } = await authorize(id, key); active(stored); await appendEventsUnlocked(mode, stored, events);
    for (const event of events) if (event.type === "history_version_viewed" && typeof event.payload?.versionNumber === "number" && stored.snapshot.versions.some(v => v.versionNumber === event.payload!.versionNumber)) stored.snapshot.viewedVersionNumber = event.payload.versionNumber;
    stored.snapshot.updatedAt = new Date().toISOString(); await persist(mode, stored); return stored.eventSequence + 1; });
}

export async function createRound(id: string, key: string, userText: string, baseline: number | null, language: "zh" | "en" = "zh") {
  return queued(id, async () => { const { mode, stored } = await authorize(id, key); active(stored);
    const text = typeof userText === "string" ? userText.trim() : ""; if (!text || text.length > 6000) throw new StudyStoreError("INVALID_INPUT", "请输入有效要求");
    if (baseline !== null && !stored.snapshot.versions.some(v => v.versionNumber === baseline)) throw new StudyStoreError("INVALID_INPUT", "参考版本无效");
    const round: StudyRound = { roundNumber: stored.snapshot.rounds.length + 1, userText: text, language, baselineVersionNumber: baseline, createdAt: new Date().toISOString(), attempts: [] };
    stored.snapshot.rounds.push(round); stored.snapshot.updatedAt = new Date().toISOString();
    await appendEventsUnlocked(mode, stored, [{ clientTime: round.createdAt, type: "round_submitted", payload: { roundNumber: round.roundNumber, baselineVersionNumber: baseline, textLength: text.length, text, language } }]); await persist(mode, stored);
    return { mode, stored, roundNumber: round.roundNumber };
  });
}

export async function prepareRetry(id: string, key: string, roundNumber: number) {
  return queued(id, async () => { const { mode, stored } = await authorize(id, key); active(stored); const round = stored.snapshot.rounds.find(r => r.roundNumber === roundNumber);
    if (!round || !round.attempts.length || round.attempts.at(-1)?.status !== "failed") throw new StudyStoreError("CONFLICT", "当前轮次不能重试"); return { mode, stored, roundNumber }; });
}

export async function beginAttempt(id: string, key: string, roundNumber: number, technicalRetry: boolean) {
  return queued(id, async () => { const { mode, stored } = await authorize(id, key); active(stored); const round = stored.snapshot.rounds.find(r => r.roundNumber === roundNumber); if (!round) throw new StudyStoreError("INVALID_INPUT", "轮次不存在");
    const attempt: GenerationAttempt = { attemptNumber: round.attempts.length + 1, technicalRetry, status: "running", startedAt: new Date().toISOString() }; round.attempts.push(attempt); await persist(mode, stored); return { mode, snapshot: publicSnapshot(stored), attempt }; });
}

export async function finishAttempt(id: string, key: string, roundNumber: number, result: { html?: string; contentCheck?: { missing: string[] }; errorKind?: GenerationAttempt["errorKind"]; errorMessage?: string; screenshot?: Buffer; artifacts: Record<string, string>; startedMs: number }) {
  return queued(id, async () => { const { mode, stored } = await authorize(id, key); active(stored); const round = stored.snapshot.rounds.find(r => r.roundNumber === roundNumber); const attempt = round?.attempts.at(-1); if (!round || !attempt || attempt.status !== "running") throw new StudyStoreError("CONFLICT", "生成状态冲突");
    const ended = new Date().toISOString(); attempt.durationMs = Date.now() - result.startedMs; attempt.presentedAt = ended;
    const attemptDir = path.join(sessionDir(mode, id), "rounds", String(roundNumber).padStart(3, "0"), "attempts", String(attempt.attemptNumber).padStart(3, "0")); await mkdir(attemptDir, { recursive: true });
    for (const [name, value] of Object.entries(result.artifacts)) await writeFile(path.join(attemptDir, name), value, "utf8");
    if (result.html && result.contentCheck) { const versionNumber = stored.snapshot.versions.length + 1; const version: PageVersion = { versionNumber, html: result.html, pngAvailable: Boolean(result.screenshot), sourceRound: roundNumber, generatedAt: ended, contentCheck: result.contentCheck }; stored.snapshot.versions.push(version); stored.snapshot.viewedVersionNumber = versionNumber; round.versionNumber = versionNumber; attempt.versionNumber = versionNumber; attempt.status = "succeeded"; if (result.screenshot) await writeFile(path.join(attemptDir, "page.png"), result.screenshot); }
    else { attempt.status = "failed"; attempt.errorKind = result.errorKind ?? "unknown"; attempt.errorMessage = result.errorMessage ?? "生成失败"; await writeFile(path.join(attemptDir, "error.json"), JSON.stringify({ kind: attempt.errorKind, message: attempt.errorMessage }, null, 2), "utf8"); }
    stored.snapshot.updatedAt = ended; await appendEventsUnlocked(mode, stored, [{ clientTime: ended, type: attempt.status === "succeeded" ? "version_presented" : "generation_failed", payload: { roundNumber, attemptNumber: attempt.attemptNumber, technicalRetry: attempt.technicalRetry, durationMs: attempt.durationMs, versionNumber: attempt.versionNumber ?? null, errorKind: attempt.errorKind ?? null } }]); await persist(mode, stored); return publicSnapshot(stored);
  });
}

export async function completeStudy(id: string, key: string, action: CompletionAction, versionNumber?: number) {
  return queued(id, async () => { const { mode, stored } = await authorize(id, key); active(stored);
    if (action === "submit") { if (!Number.isInteger(versionNumber) || !stored.snapshot.versions.some(v => v.versionNumber === versionNumber)) throw new StudyStoreError("INVALID_INPUT", "最终版本无效"); stored.snapshot.finalVersionNumber = versionNumber!; stored.snapshot.completionReason = "submitted"; }
    else if (action === "finish_practice" && mode === "practice") stored.snapshot.completionReason = "practice_finished";
    else if (action === "end") stored.snapshot.completionReason = "ended"; else throw new StudyStoreError("INVALID_INPUT", "结束方式无效");
    const now = new Date().toISOString(); stored.snapshot.status = "completed"; stored.snapshot.completedAt = now; stored.snapshot.updatedAt = now;
    const eventType = action === "submit" ? "final_version_selected" : action === "end" ? "task_ended_early" : "practice_finished";
    await appendEventsUnlocked(mode, stored, [{ clientTime: now, type: eventType, payload: { finalVersionNumber: stored.snapshot.finalVersionNumber } }, { clientTime: now, type: "task_completed", payload: { action, finalVersionNumber: stored.snapshot.finalVersionNumber } }]); await persist(mode, stored); return publicSnapshot(stored);
  });
}

export function artifactDirectory(mode: StudyMode, id: string, round: number, attempt: number) { return path.join(sessionDir(mode, id), "rounds", String(round).padStart(3, "0"), "attempts", String(attempt).padStart(3, "0")); }
