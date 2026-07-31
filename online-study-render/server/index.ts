import "./env";
import cors from "cors";
import express from "express";
import path from "node:path";
import { z } from "zod";
import { GenerationFailure, generateStudyPage } from "./studyGeneration";
import { StudyStoreError, appendStudyEvents, beginAttempt, completeStudy, createRound, createStudySession, finishAttempt, getStudySession, prepareRetry } from "./studyStore";

const app = express();
const port = Number(process.env.PORT ?? 8787);
app.disable("etag");
app.use((_request, response, next) => {
  response.set({ "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate", Pragma: "no-cache", Expires: "0" });
  next();
});
app.use(cors());
app.use(express.json({ limit: "2mb" }));

const modeSchema = z.object({ mode: z.enum(["practice", "formal"]) });
const eventSchema = z.object({ events: z.array(z.object({ clientTime: z.string().datetime(), type: z.string().min(1).max(80), payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional() })).max(100) });
const roundSchema = z.object({ userText: z.string().trim().min(1).max(6000), baselineVersionNumber: z.number().int().positive().nullable(), language: z.enum(["zh", "en"]).default("zh") });
const completeSchema = z.object({ action: z.enum(["submit", "end", "finish_practice"]), versionNumber: z.number().int().positive().optional() });

function bearer(request: express.Request) { const match = request.header("authorization")?.match(/^Bearer\s+(.+)$/i); return match?.[1] ?? ""; }
function sse(response: express.Response) {
  response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  return (event: string, payload: unknown) => { if (!response.writableEnded) response.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`); };
}

app.get("/api/health", (_request, response) => response.json({ ok: true }));
app.post("/api/study/sessions", async (request, response, next) => { try { const { mode } = modeSchema.parse(request.body); response.status(201).json(await createStudySession(mode)); } catch (e) { next(e); } });
app.get("/api/study/sessions/:id", async (request, response, next) => { try { response.json({ snapshot: await getStudySession(request.params.id, bearer(request)) }); } catch (e) { next(e); } });
app.post("/api/study/sessions/:id/events", async (request, response, next) => { try { const { events } = eventSchema.parse(request.body); response.json({ nextSequence: await appendStudyEvents(request.params.id, bearer(request), events) }); } catch (e) { next(e); } });

async function runGeneration(request: express.Request, response: express.Response, roundNumber: number, technicalRetry: boolean) {
  const send = sse(response); const key = bearer(request); let attemptStarted = Date.now();
  const progress = setInterval(() => send("status", { message: `仍在生成，已等待 ${Math.max(1, Math.round((Date.now() - attemptStarted) / 1000))} 秒…` }), 10_000);
  try {
    send("status", { message: "正在生成页面…" }); const begun = await beginAttempt(String(request.params.id), key, roundNumber, technicalRetry); attemptStarted = Date.parse(begun.attempt.startedAt);
    const output = await generateStudyPage(begun.snapshot, roundNumber, {
      onThinking: thinking => send("thinking", { thinking, roundNumber }),
      onHtml: html => send("html", { html, roundNumber })
    });
    const snapshot = await finishAttempt(String(request.params.id), key, roundNumber, output);
    send("final", { snapshot, roundNumber, thinking: output.thinking });
  } catch (error) {
    const failure = error instanceof GenerationFailure ? error : new GenerationFailure("unknown", "生成失败，请重试。", error instanceof Error ? error.message : String(error));
    try { const snapshot = await finishAttempt(String(request.params.id), key, roundNumber, { errorKind: failure.kind, errorMessage: failure.message, startedMs: attemptStarted, artifacts: { ...(failure.artifacts ?? { "raw-response.txt": failure.raw }), "error.json": JSON.stringify({ kind: failure.kind, message: failure.message }, null, 2) } }); send("error", { message: "生成失败，请重试。", kind: failure.kind, snapshot }); }
    catch { send("error", { message: "生成失败，请重试。", kind: failure.kind }); }
  } finally { clearInterval(progress); response.end(); }
}

app.post("/api/study/sessions/:id/rounds/stream", async (request, response, next) => {
  try { const input = roundSchema.parse(request.body); const created = await createRound(request.params.id, bearer(request), input.userText, input.baselineVersionNumber, input.language); await runGeneration(request, response, created.roundNumber, false); } catch (e) { if (!response.headersSent) next(e); }
});
app.post("/api/study/sessions/:id/rounds/:roundId/retry-stream", async (request, response, next) => {
  try { const roundNumber = Number(request.params.roundId); if (!Number.isInteger(roundNumber) || roundNumber < 1) throw new StudyStoreError("INVALID_INPUT", "轮次无效"); await prepareRetry(request.params.id, bearer(request), roundNumber); await runGeneration(request, response, roundNumber, true); } catch (e) { if (!response.headersSent) next(e); }
});
app.post("/api/study/sessions/:id/complete", async (request, response, next) => { try { const input = completeSchema.parse(request.body); response.json({ snapshot: await completeStudy(request.params.id, bearer(request), input.action, input.versionNumber) }); } catch (e) { next(e); } });

app.use("/api", (_request, response) => response.status(404).send("接口不存在"));
const dist = path.resolve(process.cwd(), "dist"); app.use(express.static(dist)); app.get("*splat", (_request, response) => response.sendFile(path.join(dist, "index.html")));
app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  if (error instanceof z.ZodError) return response.status(400).send("请求内容无效");
  if (error instanceof StudyStoreError) { const status = error.code === "SESSION_COMPLETED" ? 409 : error.code === "NOT_FOUND_OR_UNAUTHORIZED" ? 404 : error.code === "CONFLICT" ? 409 : 400; return response.status(status).send(error.message); }
  console.error(error); response.status(500).send("服务暂时不可用");
});

if (process.env.NODE_ENV !== "test") app.listen(port, "0.0.0.0", () => console.log(`Study server listening on http://0.0.0.0:${port}`));
export { app };
