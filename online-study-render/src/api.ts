import type { CreatedStudySession, StudyEventInput, StudyMode, StudySnapshot } from "./types";

async function request<T>(url: string, key?: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}), ...init.headers }
  });
  if (!response.ok) throw new Error((await response.text()) || "请求失败，请稍后重试。");
  return response.json() as Promise<T>;
}

export const createStudySession = (mode: StudyMode) => request<CreatedStudySession>("/api/study/sessions", undefined, { method: "POST", body: JSON.stringify({ mode }) });
export const restoreStudySession = (id: string, key: string) => request<{ snapshot: StudySnapshot }>(`/api/study/sessions/${id}`, key);
export const appendStudyEvents = (id: string, key: string, events: StudyEventInput[]) => request<{ nextSequence: number }>(`/api/study/sessions/${id}/events`, key, { method: "POST", body: JSON.stringify({ events }) });
export const completeStudySession = (id: string, key: string, input: { action: "submit" | "end" | "finish_practice"; versionNumber?: number }) => request<{ snapshot: StudySnapshot }>(`/api/study/sessions/${id}/complete`, key, { method: "POST", body: JSON.stringify(input) });

interface GenerationStreamHandlers {
  onStatus?: (message: string) => void;
  onThinking?: (thinking: string, roundNumber: number) => void;
  onHtml?: (html: string, roundNumber: number) => void;
}

async function readSse(response: Response, handlers: GenerationStreamHandlers = {}) {
  if (!response.ok || !response.body) throw new Error((await response.text()) || "生成失败");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: { snapshot: StudySnapshot; roundNumber: number; thinking?: string } | undefined;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/); buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      const event = block.match(/^event:\s*(.+)$/m)?.[1];
      const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).join("\n");
      if (!data) continue;
      const payload = JSON.parse(data);
      if (event === "status") handlers.onStatus?.(payload.message);
      if (event === "thinking") handlers.onThinking?.(payload.thinking, payload.roundNumber);
      if (event === "html") handlers.onHtml?.(payload.html, payload.roundNumber);
      if (event === "final") result = payload;
      if (event === "error") throw new Error(payload.message || "生成失败，请重试。");
    }
  }
  if (!result) throw new Error("生成失败，请重试。");
  return result;
}

export async function generateRound(id: string, key: string, input: { userText: string; baselineVersionNumber: number | null; language: "zh" | "en" }, handlers: GenerationStreamHandlers = {}) {
  const response = await fetch(`/api/study/sessions/${id}/rounds/stream`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(input) });
  return readSse(response, handlers);
}

export async function retryRound(id: string, key: string, roundNumber: number, handlers: GenerationStreamHandlers = {}) {
  const response = await fetch(`/api/study/sessions/${id}/rounds/${roundNumber}/retry-stream`, { method: "POST", headers: { Authorization: `Bearer ${key}` } });
  return readSse(response, handlers);
}
