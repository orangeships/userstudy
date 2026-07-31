import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";

async function storedCredentials(page: import("@playwright/test").Page, key: string) {
  return page.evaluate(storageKey => JSON.parse(sessionStorage.getItem(storageKey)!), key) as Promise<{ sessionId: string; sessionKey: string }>;
}

function assertPng1280x720(png: Buffer) {
  expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
  expect(png.readUInt32BE(16)).toBe(1280);
  expect(png.readUInt32BE(20)).toBe(720);
}

test("两个入口隔离，正式任务支持生成、历史回看和提交", async ({ page }) => {
  await page.goto("/study");
  await expect(page.getByText("校园二手市集", { exact: true }).first()).toBeVisible();
  const language = page.getByLabel("语言 / Language");
  const sessionBeforeLanguageSwitch = await storedCredentials(page, "campus-market-formal-session");
  await language.selectOption("en");
  await expect(page.getByText("Current task", { exact: true })).toBeVisible();
  await expect(page.getByText("Campus Second-hand Market", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Conversation" })).toBeVisible();
  expect((await storedCredentials(page, "campus-market-formal-session")).sessionId).toBe(sessionBeforeLanguageSwitch.sessionId);
  await page.getByLabel("Language / 语言").selectOption("zh");
  await page.setViewportSize({ width: 1080, height: 560 });
  const [composerBox, endButtonBox] = await Promise.all([page.locator(".composer").boundingBox(), page.getByRole("button", { name: "结束任务" }).boundingBox()]);
  expect(composerBox!.y + composerBox!.height).toBeLessThanOrEqual(560);
  expect(endButtonBox!.y + endButtonBox!.height).toBeLessThanOrEqual(560);
  await page.setViewportSize({ width: 1280, height: 720 });
  const [chatBox, taskBox] = await Promise.all([page.locator(".chat-pane").boundingBox(), page.locator(".task-pane").boundingBox()]);
  expect(chatBox!.x).toBeLessThan(taskBox!.x);
  await expect(page.getByText("让闲置重新流动", { exact: false })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/条件|形成性研究|偏好|模板|模型设置/);
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.getByPlaceholder("输入你的要求").fill([
    "校园二手市集",
    "口号：让闲置重新流动",
    "内容：书籍与学习资料、数码配件、衣物与生活用品、手工作品",
    "摊主须在 9 月 17 日前扫码报名，商品保持整洁并明确标价",
    "禁止销售食品、药品及其他违规物品，普通同学可自由到场选购",
    "主办方：绿色校园社与学生会",
    "请制作一张可正式发布的 16:9 活动信息页"
  ].join("\n"));
  await page.getByLabel("发送").click();
  await expect(page.getByText("第 1 版已生成")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("生成过程").first()).toBeVisible();
  await expect(page.getByText(/正在梳理任务信息/).first()).toBeVisible();
  await page.evaluate(() => { document.documentElement.style.zoom = "125%"; });
  const [stageBox, iframeBox] = await Promise.all([page.locator(".preview-stage").boundingBox(), page.locator("iframe").boundingBox()]);
  expect(Math.abs(iframeBox!.width / iframeBox!.height - 16 / 9)).toBeLessThan(0.01);
  expect(iframeBox!.width).toBeLessThanOrEqual(stageBox!.width);
  expect(iframeBox!.height).toBeLessThanOrEqual(stageBox!.height);
  await page.evaluate(() => { document.documentElement.style.zoom = ""; });
  await page.getByPlaceholder("输入你的要求").fill("请增加留白");
  await page.getByLabel("发送").click();
  await expect(page.getByText("第 2 版已生成")).toBeVisible({ timeout: 30_000 });
  const credentials = await storedCredentials(page, "campus-market-formal-session");
  const sessionRoot = path.join(process.cwd(), "test-results", "runtime-data", "study-sessions", credentials.sessionId);
  const secondAttempt = path.join(sessionRoot, "rounds", "002", "attempts", "001");
  const savedHtml = await readFile(path.join(secondAttempt, "sanitized.html"), "utf8");
  expect(savedHtml).not.toMatch(/<script|https?:\/\/|javascript:/i);
  expect(savedHtml).toContain('data-study-fixed-qr="true"');
  expect(savedHtml).not.toContain("扫码报名");
  const fixedAssets = JSON.parse(await readFile(path.join(secondAttempt, "fixed-assets.json"), "utf8"));
  expect(fixedAssets.qrCode).toMatchObject({ source: "qrcode.png", width: 300, height: 300 });
  const layoutCheck = JSON.parse(await readFile(path.join(secondAttempt, "layout-check.json"), "utf8"));
  expect(layoutCheck.viewport).toEqual({ width: 1280, height: 720 });
  expect(Array.isArray(layoutCheck.textOverflow)).toBe(true);
  expect(Array.isArray(layoutCheck.clippedContainers)).toBe(true);
  assertPng1280x720(await readFile(path.join(secondAttempt, "page.png")));
  const context = JSON.parse(await readFile(path.join(secondAttempt, "context.json"), "utf8"));
  expect(context.history).toHaveLength(2);
  expect(context.allVersions).toHaveLength(1);
  expect(context.systemPrompt).not.toMatch(/固定任务简报|9 月 17 日|绿色校园社/);
  await page.getByRole("button", { name: "查看第 1 版" }).click();
  await expect(page.getByText("正在回看历史版本")).toBeVisible();
  await page.getByRole("button", { name: "设为最终版本" }).click();
  await expect(page.getByRole("dialog")).toContainText("是否提交第 1 版作为最终页面？");
  await page.getByRole("button", { name: "确认提交" }).click();
  await expect(page.getByText("已提交第 1 版作为最终页面")).toBeVisible();
  await expect(page.getByPlaceholder("输入你的要求")).toBeDisabled();
  const events = (await readFile(path.join(sessionRoot, "events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  expect(events.map(event => event.sequence)).toEqual(events.map((_event, index) => index + 1));
  expect(events.map(event => event.type)).toEqual(expect.arrayContaining(["round_submitted", "version_presented", "history_version_viewed", "version_view_duration", "final_version_selected"]));

  await page.goto("/study");
  await expect(page.locator("iframe")).toHaveCount(0);
  const freshCredentials = await storedCredentials(page, "campus-market-formal-session");
  expect(freshCredentials.sessionId).not.toBe(credentials.sessionId);
});

test("练习入口使用独立任务并限制为首次生成和一次修改", async ({ page }) => {
  await page.goto("/practice");
  await expect(page.getByText("图书馆临时闭馆通知页", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("校园二手市集");
  await page.getByLabel("语言 / Language").selectOption("en");
  await expect(page.getByText("Temporary Library Closure Notice", { exact: true }).first()).toBeVisible();
  for (const prompt of ["Generate the notice in English", "Make the closure time more prominent"]) {
    await page.getByPlaceholder("Enter your request").fill(prompt); await page.getByLabel("Send").click();
    await expect(page.getByText(/Version [12] generated/).last()).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.getByText("You have completed the initial generation and one revision.")).toBeVisible();
  await expect(page.getByPlaceholder("Enter your request")).toBeDisabled();
  const credentials = await storedCredentials(page, "campus-market-practice-session");
  const practicePng = path.join(process.cwd(), "test-results", "runtime-data", "practice-sessions", credentials.sessionId, "rounds", "002", "attempts", "001", "page.png");
  assertPng1280x720(await readFile(practicePng));
  const practiceHtml = await readFile(path.join(process.cwd(), "test-results", "runtime-data", "practice-sessions", credentials.sessionId, "rounds", "002", "attempts", "001", "sanitized.html"), "utf8");
  expect(practiceHtml).not.toContain("data-study-fixed-qr");
  expect(practiceHtml).toContain("Temporary Library Closure Notice");
  expect(practiceHtml).not.toContain("图书馆临时闭馆通知");
  const practiceContext = JSON.parse(await readFile(path.join(process.cwd(), "test-results", "runtime-data", "practice-sessions", credentials.sessionId, "rounds", "002", "attempts", "001", "context.json"), "utf8"));
  expect(practiceContext.outputLanguage).toBe("en");
});
