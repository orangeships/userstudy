import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { StudySnapshot } from "../src/types";
import { taskForMode } from "../src/studyContent";
import { fixedGenerationConfig } from "./studyStore";

export class GenerationFailure extends Error {
  artifacts?: Record<string, string>;
  constructor(public kind: "refusal" | "network" | "parse" | "resource" | "unknown", message: string, public raw = "") { super(message); }
}

function systemPrompt(snapshot: StudySnapshot, outputLanguage: "zh" | "en") {
  const shared = [
    `固定提示版本：${fixedGenerationConfig.promptVersion}`,
    "你是单页视觉设计工具。只输出完整 HTML 文档，不要 Markdown，不要解释。",
    "先固定一次页面结构，然后直接完成 HTML，不要反复推翻布局、配色或层级；HTML 应控制在 12000 字符以内，必须完整闭合 head、body 和 html。",
    "页面固定为 1280×720、16:9，全部内容必须在一屏内清晰呈现。",
    "把版面高度当作硬约束：先计算页眉、标题、主体、页脚、内边距和间距的总高度，合计不得超过 720px；如果空间不足，主动缩小字号、间距或模块高度，而不是让内容延伸到画布外。",
    "除纯装饰出血元素外，所有文字、卡片、图标和关键信息必须完整位于安全区 x=32–1248、y=32–688 内；底部必须至少保留 32px 安全边距，任何文字或卡片都不能被裁切。",
    "核心内容使用正常文档流、Grid 或 Flex 排版，不要用 absolute、fixed、负边距或 transform 把主要文字和信息卡片推到画布边缘；页面不得出现横向或纵向滚动。",
    "只能使用内联 CSS；禁止 JavaScript、外部资源、表单、跳转、iframe、远程字体或图片。",
    "使用 Microsoft YaHei、PingFang SC 和通用 sans-serif 字体。",
    "根据用户实际发送的想法和要求创建设计；不要向用户提建议或说明诊断。",
    outputLanguage === "en"
      ? "本轮输出语言固定为英文（English）。页面中所有面向读者的可见文字必须使用自然、准确的英文；即使练习简报、历史版本或更早请求含有中文，也要翻译成英文，不得沿用中文界面文案。"
      : "本轮输出语言固定为简体中文。页面中所有面向读者的可见文字必须使用自然、准确的简体中文；即使历史版本或更早请求含有英文，也应在保留必要专有名词的前提下使用中文表达。",
    "用户发送的请求历史是页面内容与事实的唯一来源。历史 HTML 只可作为视觉参考，其中可能含有错误信息；不得继承或新增用户请求中没有的日期、地点、年份、数量、摊位数、报名方式、主办方或其他事实。",
    snapshot.mode === "formal"
      ? "不要绘制、生成或模拟二维码。请把一个且仅一个空元素 <div data-study-qr-slot=\"true\"></div> 作为正常版面元素放进页面布局，并围绕它设计协调的背景、边框、留白和信息层级；二维码区域的尺寸由页面构图决定，建议为 120 至 220 像素，不能使用 position:fixed，也不能遮挡其他内容。元素内部必须保持为空，系统只会把固定二维码图片等比嵌入其中；是否添加说明文字及其内容、位置和样式由你根据用户请求设计，不要在插槽内部放置文字。"
      : "本任务不需要二维码；不要绘制、生成或模拟二维码。",
    "上下文中 history 是完整请求与版本引用；allVersions 是各版本 HTML 的唯一来源；currentRound.referenceBaselineVersionNumber 明确标记本轮参考基线。"
  ];
  if (snapshot.mode === "practice") shared.push(`练习任务简报：\n${snapshot.taskBrief}`);
  return shared.join("\n\n");
}

export function buildGenerationContext(snapshot: StudySnapshot, roundNumber: number) {
  const round = snapshot.rounds.find(r => r.roundNumber === roundNumber);
  if (!round) throw new GenerationFailure("unknown", "轮次不存在");
  const outputLanguage: "zh" | "en" = round.language === "en" ? "en" : "zh";
  return {
    promptVersion: fixedGenerationConfig.promptVersion,
    taskVersion: snapshot.taskVersion,
    mode: snapshot.mode,
    outputLanguage,
    systemPrompt: systemPrompt(snapshot, outputLanguage),
    history: snapshot.rounds.filter(r => r.roundNumber <= roundNumber).map(r => ({
      roundNumber: r.roundNumber, userText: r.userText, language: r.language ?? "zh", baselineVersionNumber: r.baselineVersionNumber,
      versionNumber: r.versionNumber ?? null
    })),
    allVersions: snapshot.versions.map(v => ({ versionNumber: v.versionNumber, html: stripFixedAssets(v.html), sourceRound: v.sourceRound })),
    currentRound: { roundNumber, userText: round.userText, outputLanguage, referenceBaselineVersionNumber: round.baselineVersionNumber }
  };
}

function mockHtml(snapshot: StudySnapshot, userText: string, outputLanguage: "zh" | "en") {
  const task = taskForMode(snapshot.mode);
  const englishPractice = ["Temporary Library Closure Notice", "Closure time: This Wednesday, 13:00–18:00", "Reason: Equipment maintenance", "The study area and borrowing and return services will be suspended. Online databases will remain available.", "University Library"].join("\n");
  const source = snapshot.mode === "formal" ? userText : outputLanguage === "en" ? englishPractice : task.brief;
  const lines = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const title = snapshot.mode === "formal" ? (lines[0] || (outputLanguage === "en" ? "Information Page" : "信息页面")) : outputLanguage === "en" ? "Temporary Library Closure Notice" : task.title;
  const items = lines.slice(1).map(line => `<li>${escapeHtml(line)}</li>`).join("");
  const qrSlot = snapshot.mode === "formal" ? '<div data-study-qr-slot="true" style="width:176px;height:198px;margin:18px 0 0 auto;padding:10px;background:#fff;border:1px solid #d9cdb9;border-radius:16px;color:#17324d"></div>' : "";
  return `<!doctype html><html lang="${outputLanguage === "en" ? "en" : "zh-CN"}"><head><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;width:1280px;height:720px;overflow:hidden}body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;background:#f5f1e8;color:#17324d}.page{height:720px;padding:58px 72px;display:grid;grid-template-columns:1.1fr .9fr;gap:50px}.tag{color:#d55c3e;font-weight:700}.title{font-size:54px;line-height:1.12;margin:18px 0}.request{font-size:18px;color:#596a79}.panel{background:#fff;border-radius:24px;padding:34px;box-shadow:0 18px 50px #17324d22}li{font-size:18px;line-height:1.55;margin:11px 0}</style></head><body><main class="page"><section><div class="tag">${outputLanguage === "en" ? "INFORMATION" : "信息发布"}</div><h1 class="title">${escapeHtml(title)}</h1></section><section class="panel"><ul>${items}</ul>${qrSlot}</section></main></body></html>`;
}
function escapeHtml(value: string) { return value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)); }

interface GenerationStreamHandlers {
  onThinking?: (thinking: string) => void;
  onHtml?: (html: string) => void;
}

function appendStreamText(current: string, incoming: string) {
  if (!incoming) return current;
  if (incoming.startsWith(current)) return incoming;
  if (current.endsWith(incoming)) return current;
  return current + incoming;
}

export function sanitizePartialHtml(raw: string) {
  const doctypeIndex = raw.search(/<!doctype\s+html\b/i);
  const htmlIndex = raw.search(/<html\b/i);
  const start = doctypeIndex >= 0 ? doctypeIndex : htmlIndex;
  if (start < 0) return "";
  return raw.slice(start)
    .replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, "")
    .replace(/<iframe\b[\s\S]*?(?:<\/iframe\s*>|$)/gi, "")
    .replace(/<(?:object|embed|form|base)\b[\s\S]*?(?:<\/(?:object|form)\s*>|$)/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, "")
    .replace(/\s+(?:src|href|action)\s*=\s*(["'])\s*(?:https?:|\/\/|javascript:|data:)[\s\S]*?(?:\1|$)/gi, "")
    .replace(/@import\s+url\([\s\S]*?(?:\)|$)\s*;?/gi, "")
    .replace(/url\(\s*(["']?)(?:https?:|\/\/|data:)[\s\S]*?(?:\)|$)/gi, "none");
}

const fixedQrStart = "<!-- STUDY_FIXED_QR_START -->";
const fixedQrEnd = "<!-- STUDY_FIXED_QR_END -->";

export function stripFixedAssets(html: string) {
  return html.replace(/<!-- STUDY_FIXED_QR_START -->[\s\S]*?<!-- STUDY_FIXED_QR_END -->/gi, "");
}

export function injectFixedQr(html: string, dataUrl: string) {
  const clean = stripFixedAssets(html);
  const qrContent = `${fixedQrStart}<span data-study-fixed-qr="true" aria-label="固定二维码" style="display:flex;width:100%;height:100%;min-width:0;min-height:0;align-items:center;justify-content:center;overflow:hidden"><img alt="二维码" src="${dataUrl}" style="display:block;width:100%;height:100%;max-width:100%;max-height:100%;object-fit:contain;aspect-ratio:1/1;background:#fff;padding:3px"></span>${fixedQrEnd}`;
  const slot = /(<div\b(?=[^>]*\bdata-study-qr-slot\s*=\s*(["'])true\2)[^>]*>)\s*(<\/div\s*>)/i;
  if (slot.test(clean)) return clean.replace(slot, `$1${qrContent}$3`);

  const body = clean.match(/(<body\b[^>]*>)([\s\S]*)(<\/body\s*>)/i);
  if (!body) return clean;
  const fallback = `<div data-study-qr-fallback="true" style="position:absolute;inset:0;z-index:2147483000;display:grid;grid-template-columns:1076px 204px;width:1280px;height:720px;overflow:hidden;background:#f3f3f3"><div style="position:relative;width:1076px;height:720px;overflow:hidden"><div style="width:1280px;height:720px;transform:scale(.840625);transform-origin:left top">${body[2]}</div></div><aside data-study-qr-slot="true" style="display:flex;align-items:center;justify-content:center;width:204px;height:720px;padding:20px;background:rgba(255,255,255,.96);color:#17212b;border-left:1px solid rgba(20,30,40,.14)">${qrContent}</aside></div>`;
  return clean.replace(body[0], `${body[1]}${fallback}${body[3]}`);
}

async function loadFixedQr() {
  const file = path.resolve(process.cwd(), "qrcode.png");
  const png = await readFile(file);
  if (png.length < 24 || png.subarray(1, 4).toString("ascii") !== "PNG") throw new Error("qrcode.png is not a valid PNG");
  return {
    dataUrl: `data:image/png;base64,${png.toString("base64")}`,
    report: { source: "qrcode.png", sha256: createHash("sha256").update(png).digest("hex"), width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
  };
}

async function callModel(context: ReturnType<typeof buildGenerationContext>, snapshot: StudySnapshot, handlers: GenerationStreamHandlers) {
  if (process.env.MOCK_LLM === "1") {
    const raw = mockHtml(snapshot, context.currentRound.userText, context.outputLanguage);
    handlers.onThinking?.("正在梳理任务信息并组织页面层级。\n正在确定标题、时间和提示信息的视觉重点。");
    handlers.onHtml?.(raw);
    return { raw, modelResponse: raw, model: "mock-llm", thinking: "正在梳理任务信息并组织页面层级。\n正在确定标题、时间和提示信息的视觉重点。", finishReason: "stop", usage: null };
  }
  const apiKey = process.env.STUDY_LLM_API_KEY || process.env.MINIMAX_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new GenerationFailure("network", "生成服务暂时不可用");
  const protocol = (process.env.STUDY_LLM_PROTOCOL || process.env.MINIMAX_API_PROTOCOL)?.trim().toLowerCase() === "anthropic" ? "anthropic" : "openai";
  const anthropic = protocol === "anthropic";
  const configuredBase = (process.env.STUDY_LLM_BASE_URL || process.env.MINIMAX_BASE_URL)?.trim();
  const base = (anthropic
    ? configuredBase?.includes("/anthropic") ? configuredBase : "https://api.minimaxi.com/anthropic"
    : configuredBase || "https://api.minimaxi.com/v1").replace(/\/$/, "");
  const url = anthropic
    ? base.endsWith("/v1/messages") ? base : `${base}/v1/messages`
    : base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 600_000);
  try {
    const progressLines = ["正在读取任务要求并核对固定信息。"];
    handlers.onThinking?.(progressLines.join("\n"));
    const userContent = JSON.stringify({ history: context.history, allVersions: context.allVersions, currentRound: context.currentRound });
    const headers: Record<string, string> = anthropic
      ? { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" }
      : { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
    const body = anthropic
      ? { model: fixedGenerationConfig.model, temperature: fixedGenerationConfig.temperature, max_tokens: fixedGenerationConfig.maxTokens, stream: true, system: context.systemPrompt, messages: [{ role: "user", content: userContent }] }
      : { model: fixedGenerationConfig.model, temperature: fixedGenerationConfig.temperature, max_completion_tokens: fixedGenerationConfig.maxTokens, stream: true, stream_options: { include_usage: true }, reasoning_split: true, thinking: { type: "disabled" }, messages: [{ role: "system", content: context.systemPrompt }, { role: "user", content: userContent }] };
    const response = await fetch(url, { method: "POST", signal: controller.signal, headers, body: JSON.stringify(body) });
    if (!response.ok || !response.body) {
      const rawResponse = await response.text();
      throw new GenerationFailure(response.status === 400 || response.status === 422 ? "refusal" : "network", "生成服务暂时不可用", rawResponse);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "", rawResponse = "", content = "", thinking = "", finishReason: string | null = null, usage: unknown = null;
    const handleData = (data: string) => {
      if (!data || data === "[DONE]") return;
      let parsed: any;
      try { parsed = JSON.parse(data); } catch { return; }
      if (anthropic) {
        const delta = parsed?.delta;
        if (typeof parsed?.stop_reason === "string") finishReason = parsed.stop_reason;
        if (parsed?.usage) usage = parsed.usage;
        if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") thinking = appendStreamText(thinking, delta.thinking);
        if (delta?.type === "text_delta" && typeof delta.text === "string") content = appendStreamText(content, delta.text);
      } else {
        const choice = parsed?.choices?.[0];
        const delta = choice?.delta;
        if (typeof choice?.finish_reason === "string") finishReason = choice.finish_reason;
        if (parsed?.usage) usage = parsed.usage;
        if (typeof delta?.reasoning_content === "string") thinking = appendStreamText(thinking, delta.reasoning_content);
        if (Array.isArray(delta?.reasoning_details)) for (const detail of delta.reasoning_details) if (typeof detail?.text === "string") thinking = appendStreamText(thinking, detail.text);
        if (typeof delta?.content === "string") content = appendStreamText(content, delta.content);
      }
      const partialHtml = sanitizePartialHtml(content);
      if (partialHtml) {
        if (progressLines.length === 1) { progressLines.push("页面结构已经确定，正在生成布局与样式。"); handlers.onThinking?.(progressLines.join("\n")); }
        if (/<body[\s>]/i.test(partialHtml) && progressLines.length === 2) { progressLines.push("正在填充并核对页面内容。"); handlers.onThinking?.(progressLines.join("\n")); }
        if (/<\/html>/i.test(partialHtml) && progressLines.length === 3) { progressLines.push("页面代码已完成，正在执行安全检查和截图。"); handlers.onThinking?.(progressLines.join("\n")); }
        handlers.onHtml?.(partialHtml);
      }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      rawResponse += chunk; buffer += chunk;
      const blocks = buffer.split(/\r?\n\r?\n/); buffer = blocks.pop() ?? "";
      for (const block of blocks) for (const line of block.split(/\r?\n/)) if (line.startsWith("data:")) handleData(line.slice(5).trim());
    }
    if (buffer.trim()) for (const line of buffer.split(/\r?\n/)) if (line.startsWith("data:")) handleData(line.slice(5).trim());
    if (typeof content !== "string" || !content.trim()) throw new GenerationFailure("refusal", "本次生成未能完成", rawResponse);
    return { raw: content, modelResponse: rawResponse, model: fixedGenerationConfig.model, thinking, finishReason, usage };
  } catch (error) { if (error instanceof GenerationFailure) throw error; throw new GenerationFailure("network", "生成服务暂时不可用", error instanceof Error ? error.message : String(error)); }
  finally { clearTimeout(timer); }
}

export function sanitizeHtml(raw: string) {
  let html = raw.replace(/^```(?:html)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const report: string[] = [];
  const doctypeIndex = html.search(/<!doctype\s+html\b/i);
  const htmlIndex = html.search(/<html\b/i);
  const documentStart = doctypeIndex >= 0 ? doctypeIndex : htmlIndex;
  if (documentStart > 0) {
    html = html.slice(documentStart);
    report.push("non-html-prefix");
  }
  const documentEnd = html.toLowerCase().lastIndexOf("</html>");
  if (documentEnd >= 0 && documentEnd + 7 < html.length) {
    html = html.slice(0, documentEnd + 7);
    report.push("non-html-suffix");
  }
  if (!/<html[\s>]/i.test(html) || !/<body[\s>]/i.test(html)) throw new GenerationFailure("parse", "生成结果无法显示", raw);
  const transforms: Array<[RegExp, string, string]> = [
    [/<script\b[\s\S]*?<\/script\s*>/gi, "", "script"], [/<iframe\b[\s\S]*?<\/iframe\s*>/gi, "", "iframe"], [/<(?:object|embed|form|base)\b[^>]*>[\s\S]*?<\/(?:object|form)>/gi, "", "active-element"],
    [/<(?:object|embed|base)\b[^>]*\/?\s*>/gi, "", "active-element"], [/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "", "event-handler"],
    [/\s+(?:src|href|action)\s*=\s*(["'])\s*(?:https?:|\/\/|javascript:|data:)[\s\S]*?\1/gi, "", "remote-or-active-url"], [/@import\s+url\([^)]*\)\s*;?/gi, "", "css-import"], [/url\(\s*(["']?)(?:https?:|\/\/|data:)[^)]*\)/gi, "none", "css-remote-url"],
    [/<meta\b[^>]*http-equiv\s*=\s*(["'])?refresh\1?[^>]*>/gi, "", "meta-refresh"]
  ];
  for (const [pattern, replacement, label] of transforms) { if (pattern.test(html)) { report.push(label); html = html.replace(pattern, replacement); } }
  return { html, report };
}

export function checkRequiredContent(snapshot: StudySnapshot, html: string) {
  const text = html.replace(/<style\b[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  return { missing: taskForMode(snapshot.mode).required.filter(item => !text.includes(item)) };
}

async function screenshot(html: string) {
  let browser;
  try {
    browser = process.env.PLAYWRIGHT_CHANNEL === "bundled"
      ? await chromium.launch({ headless: true })
      : await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || "msedge" });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: "load" });
    const layoutCheck = await page.evaluate(() => {
      const textOverflow: Array<Record<string, unknown>> = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const text = node.data.replace(/\s+/g, " ").trim();
        const parent = node.parentElement;
        if (!text || !parent) continue;
        const style = getComputedStyle(parent);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
        const range = document.createRange(); range.selectNodeContents(node);
        for (const rect of Array.from(range.getClientRects())) {
          if (!rect.width || !rect.height) continue;
          if (rect.left < 31.5 || rect.top < 31.5 || rect.right > 1248.5 || rect.bottom > 688.5) {
            textOverflow.push({ text: text.slice(0, 100), left: Math.round(rect.left * 10) / 10, top: Math.round(rect.top * 10) / 10, right: Math.round(rect.right * 10) / 10, bottom: Math.round(rect.bottom * 10) / 10 });
            break;
          }
        }
        if (textOverflow.length >= 50) break;
      }
      const clippedContainers = Array.from(document.body.querySelectorAll("*")).flatMap(element => {
        const item = element as HTMLElement; const style = getComputedStyle(item);
        if (!/(hidden|clip)/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) return [];
        if (item.scrollHeight <= item.clientHeight + 1 && item.scrollWidth <= item.clientWidth + 1) return [];
        const rect = item.getBoundingClientRect();
        return [{ tag: item.tagName.toLowerCase(), id: item.id || null, className: typeof item.className === "string" ? item.className.slice(0, 120) : "", clientWidth: item.clientWidth, clientHeight: item.clientHeight, scrollWidth: item.scrollWidth, scrollHeight: item.scrollHeight, left: Math.round(rect.left * 10) / 10, top: Math.round(rect.top * 10) / 10, right: Math.round(rect.right * 10) / 10, bottom: Math.round(rect.bottom * 10) / 10 }];
      }).slice(0, 50);
      return {
        viewport: { width: innerWidth, height: innerHeight },
        document: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
        safeArea: { left: 32, top: 32, right: 1248, bottom: 688 },
        passed: textOverflow.length === 0 && clippedContainers.length === 0,
        textOverflow, clippedContainers
      };
    });
    return { png: await page.screenshot({ type: "png" }) as Buffer, layoutCheck };
  }
  catch (error) { return { error: error instanceof Error ? error.message : String(error) }; } finally { await browser?.close().catch(() => undefined); }
}

export async function generateStudyPage(snapshot: StudySnapshot, roundNumber: number, handlers: GenerationStreamHandlers = {}) {
  const startedMs = Date.now(), context = buildGenerationContext(snapshot, roundNumber), prompt = `${context.systemPrompt}\n\n${JSON.stringify({ history: context.history, allVersions: context.allVersions, currentRound: context.currentRound }, null, 2)}`;
  let modelResult;
  try { modelResult = await callModel(context, snapshot, handlers); }
  catch (error) { if (error instanceof GenerationFailure) error.artifacts = { "context.json": JSON.stringify(context, null, 2), "prompt.txt": prompt, "raw-response.txt": error.raw }; throw error; }
  let cleaned;
  try { cleaned = sanitizeHtml(modelResult.raw); }
  catch (error) {
    if (error instanceof GenerationFailure) error.artifacts = {
      "context.json": JSON.stringify(context, null, 2), "prompt.txt": prompt,
      "raw-response.txt": modelResult.modelResponse ?? modelResult.raw, "model-output.txt": modelResult.raw,
      "stream-metadata.json": JSON.stringify({ finishReason: modelResult.finishReason ?? null, usage: modelResult.usage ?? null, outputChars: modelResult.raw.length }, null, 2)
    };
    throw error;
  }
  let finalHtml = cleaned.html;
  let fixedAssets: Record<string, unknown> = { qrCode: null };
  if (snapshot.mode === "formal") {
    try { const qr = await loadFixedQr(); finalHtml = injectFixedQr(finalHtml, qr.dataUrl); fixedAssets = { qrCode: qr.report }; }
    catch (error) {
      const failure = new GenerationFailure("resource", "固定二维码资源无法加载", error instanceof Error ? error.message : String(error));
      failure.artifacts = { "context.json": JSON.stringify(context, null, 2), "prompt.txt": prompt, "raw-response.txt": modelResult.modelResponse ?? modelResult.raw, "model-output.txt": modelResult.raw, "fixed-assets.json": JSON.stringify({ error: failure.raw }, null, 2) };
      throw failure;
    }
  }
  const contentCheck = checkRequiredContent(snapshot, finalHtml); const shot = await screenshot(finalHtml);
  const artifacts: Record<string, string> = {
    "context.json": JSON.stringify(context, null, 2), "prompt.txt": prompt, "raw-response.txt": modelResult.modelResponse ?? modelResult.raw, "model-output.txt": modelResult.raw,
    "stream-metadata.json": JSON.stringify({ finishReason: modelResult.finishReason ?? null, usage: modelResult.usage ?? null, outputChars: modelResult.raw.length }, null, 2),
    "sanitized.html": finalHtml, "cleanup-report.json": JSON.stringify({ removals: cleaned.report }, null, 2), "content-check.json": JSON.stringify(contentCheck, null, 2), "fixed-assets.json": JSON.stringify(fixedAssets, null, 2),
    "layout-check.json": JSON.stringify(shot.layoutCheck ?? { passed: null, error: shot.error ?? "layout check unavailable" }, null, 2),
    "timing.json": JSON.stringify({ startedAt: new Date(startedMs).toISOString(), finishedAt: new Date().toISOString(), durationMs: Date.now() - startedMs }, null, 2)
  };
  if (shot.error) artifacts["screenshot-error.json"] = JSON.stringify({ kind: "resource", message: shot.error }, null, 2);
  return { html: finalHtml, contentCheck, screenshot: shot.png, artifacts, startedMs, thinking: modelResult.thinking };
}
