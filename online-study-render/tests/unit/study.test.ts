import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { buildGenerationContext, checkRequiredContent, injectFixedQr, sanitizeHtml, sanitizePartialHtml, stripFixedAssets } from "../../server/studyGeneration";
import { appendStudyEvents, beginAttempt, completeStudy, createRound, createStudySession, finishAttempt, getStudySession, prepareRetry, StudyStoreError } from "../../server/studyStore";

const testRoot = path.join(tmpdir(), `campus-market-study-${process.pid}-${Date.now()}`);
process.env.DATA_DIR = testRoot;

test.after(async () => { await rm(testRoot, { recursive: true, force: true }); });

test("会话鉴权、模式隔离、事件顺序和完成锁定", async () => {
  const formal = await createStudySession("formal");
  const practice = await createStudySession("practice");
  assert.notEqual(formal.sessionId, practice.sessionId);
  assert.equal((await getStudySession(formal.sessionId, formal.sessionKey)).mode, "formal");
  await assert.rejects(() => getStudySession(formal.sessionId, practice.sessionKey), (error: StudyStoreError) => error.code === "NOT_FOUND_OR_UNAUTHORIZED");
  await appendStudyEvents(formal.sessionId, formal.sessionKey, [
    { clientTime: new Date().toISOString(), type: "input_focused", payload: { currentLength: 0 } },
    { clientTime: new Date().toISOString(), type: "preview_scrolled", payload: { scrollTop: 12 } }
  ]);
  await completeStudy(formal.sessionId, formal.sessionKey, "end");
  await assert.rejects(() => appendStudyEvents(formal.sessionId, formal.sessionKey, [{ clientTime: new Date().toISOString(), type: "late" }]), (error: StudyStoreError) => error.code === "SESSION_COMPLETED");
  const eventFile = path.join(testRoot, "study-sessions", formal.sessionId, "events.jsonl");
  const events = (await readFile(eventFile, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(events.map(event => event.sequence), events.map((_event, index) => index + 1));
});

test("技术重试不增加轮次，完整上下文包含历史版本", async () => {
  const created = await createStudySession("formal");
  const round = await createRound(created.sessionId, created.sessionKey, "先做一个清晰的版本", null);
  const firstAttempt = await beginAttempt(created.sessionId, created.sessionKey, round.roundNumber, false);
  await finishAttempt(created.sessionId, created.sessionKey, round.roundNumber, { errorKind: "network", errorMessage: "offline", artifacts: {}, startedMs: Date.parse(firstAttempt.attempt.startedAt) });
  await prepareRetry(created.sessionId, created.sessionKey, round.roundNumber);
  const retry = await beginAttempt(created.sessionId, created.sessionKey, round.roundNumber, true);
  const html = "<!doctype html><html><body>校园二手市集 让闲置重新流动</body></html>";
  const afterRetry = await finishAttempt(created.sessionId, created.sessionKey, round.roundNumber, { html, contentCheck: { missing: ["数码配件"] }, artifacts: {}, startedMs: Date.parse(retry.attempt.startedAt) });
  assert.equal(afterRetry.rounds.length, 1);
  assert.equal(afterRetry.rounds[0].attempts.length, 2);
  assert.equal(afterRetry.versions[0].contentCheck, undefined, "固定内容检测不应进入参与者响应");
  const second = await createRound(created.sessionId, created.sessionKey, "Make the key information more prominent", 1, "en");
  const snapshot = await getStudySession(created.sessionId, created.sessionKey);
  const context = buildGenerationContext(snapshot, second.roundNumber);
  assert.equal(context.history.length, 2);
  assert.equal(context.allVersions[0].html, html);
  assert.equal(context.currentRound.referenceBaselineVersionNumber, 1);
  assert.equal(context.currentRound.outputLanguage, "en");
  assert.equal(context.outputLanguage, "en");
  assert.match(context.systemPrompt, /输出语言固定为英文/);
  assert.match(context.systemPrompt, /所有面向读者的可见文字必须使用自然、准确的英文/);
  assert.match(context.systemPrompt, /底部必须至少保留 32px 安全边距/);
  assert.match(context.systemPrompt, /页面不得出现横向或纵向滚动/);
  assert.match(context.systemPrompt, /用户发送的请求历史是页面内容与事实的唯一来源/);
  assert.match(context.systemPrompt, /不得继承或新增/);
  assert.doesNotMatch(context.systemPrompt, /校园二手市集|让闲置重新流动|9 月 17 日/);
  assert.equal("versionHtml" in context.history[0], false, "版本 HTML 不应在历史中重复");
  assert.equal("referenceBaselineHtml" in context.currentRound, false, "基线 HTML 不应重复");
});

test("HTML 安全清理和固定内容检查", () => {
  const unsafe = '<!doctype html><html><head><style>.x{background:url(https://bad.test/a.png)}</style></head><body onclick="go()"><script>alert(1)</script><a href="javascript:go()">校园二手市集</a></body></html>';
  const cleaned = sanitizeHtml(unsafe);
  assert.doesNotMatch(cleaned.html, /script|onclick|javascript:|https:\/\//i);
  assert.ok(cleaned.report.length >= 3);
  const snapshot = { ...({} as any), mode: "formal" };
  assert.ok(checkRequiredContent(snapshot, cleaned.html).missing.includes("让闲置重新流动"));
});

test("模型思考前缀和 HTML 后缀不会进入展示页面", () => {
  const response = '<think>English reasoning that must stay private\n<!doctype html><html><head></head><body><main>图书馆临时闭馆通知</main></body></html>``` trailing notes';
  const cleaned = sanitizeHtml(response);
  assert.match(cleaned.html, /^<!doctype html>/i);
  assert.match(cleaned.html, /<\/html>$/i);
  assert.doesNotMatch(cleaned.html, /English reasoning|trailing notes|<think>/i);
  assert.deepEqual(cleaned.report.slice(0, 2), ["non-html-prefix", "non-html-suffix"]);
});

test("流式 HTML 中间态只从文档开始并移除活动与远程内容", () => {
  const partial = 'reasoning first<!doctype html><html><body onclick="bad()"><h1>通知</h1><script>fetch("x")';
  const cleaned = sanitizePartialHtml(partial);
  assert.match(cleaned, /^<!doctype html>/i);
  assert.doesNotMatch(cleaned, /reasoning first|onclick|<script|fetch/i);
});

test("固定二维码由服务器注入且可从模型历史中剥离", () => {
  const html = '<!doctype html><html><body><main>校园二手市集<div data-study-qr-slot="true" style="width:210px;height:230px"></div></main></body></html>';
  const injected = injectFixedQr(html, "data:image/png;base64,AAAA");
  assert.match(injected, /data-study-fixed-qr="true"/);
  assert.doesNotMatch(injected, /扫码报名/);
  assert.match(injected, /data:image\/png;base64,AAAA/);
  assert.match(injected, /width:100%;height:100%;max-width:100%;max-height:100%/);
  assert.doesNotMatch(injected, /position:fixed/);
  assert.equal(stripFixedAssets(injected), html);
});

test("缺少二维码插槽时使用不遮挡正文的侧栏降级布局", () => {
  const html = "<!doctype html><html><body><main>正文内容</main></body></html>";
  const injected = injectFixedQr(html, "data:image/png;base64,AAAA");
  assert.match(injected, /data-study-qr-fallback="true"/);
  assert.match(injected, /grid-template-columns:1076px 204px/);
  assert.match(injected, /transform:scale\(\.840625\)/);
});
