import { Check, Expand, History, LoaderCircle, RotateCcw, Send, X } from "lucide-react";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { appendStudyEvents, completeStudySession, createStudySession, generateRound, restoreStudySession, retryRound } from "./api";
import { localizeProgress, localizeStatus, participantTask, type UiLanguage, uiText } from "./i18n";
import { taskForMode } from "./studyContent";
import type { StudyEventInput, StudyMode, StudySnapshot } from "./types";

interface Credentials { sessionId: string; sessionKey: string; }
const storageKey = (mode: StudyMode) => mode === "practice" ? "campus-market-practice-session" : "campus-market-formal-session";
const now = () => new Date().toISOString();

function displayDocument(html: string) {
  const doctypeIndex = html.search(/<!doctype\s+html\b/i);
  const htmlIndex = html.search(/<html\b/i);
  const start = doctypeIndex >= 0 ? doctypeIndex : htmlIndex;
  const document = start > 0 ? html.slice(start) : html;
  const end = document.toLowerCase().lastIndexOf("</html>");
  return end >= 0 ? document.slice(0, end + 7) : document;
}

function modeFromPath(): StudyMode | null { return location.pathname.startsWith("/study") ? "formal" : location.pathname.startsWith("/practice") ? "practice" : null; }

export default function App() {
  const [mode] = useState<StudyMode | null>(() => modeFromPath());
  const [language, setLanguage] = useState<UiLanguage>(() => {
    const saved = sessionStorage.getItem("participant-ui-language");
    return saved === "en" || saved === "zh" ? saved : "zh";
  });
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [snapshot, setSnapshot] = useState<StudySnapshot | null>(null);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingText, setLoadingText] = useState("正在生成页面…");
  const [streamHtml, setStreamHtml] = useState("");
  const [pendingMessage, setPendingMessage] = useState<{ roundNumber: number; text: string } | null>(null);
  const [thinkingByRound, setThinkingByRound] = useState<Record<number, string>>({});
  const [errorRound, setErrorRound] = useState<number | null>(null);
  const [confirmVersion, setConfirmVersion] = useState<number | null>(null);
  const [ending, setEnding] = useState(false);
  const [bootError, setBootError] = useState("");
  const [previewScale, setPreviewScale] = useState(0.5);
  const previewRef = useRef<HTMLDivElement>(null);
  const bootPromise = useRef<Promise<{ credentials: Credentials; snapshot: StudySnapshot }> | null>(null);
  const viewStarted = useRef(Date.now());
  const mutationCounts = useRef({ inputCount: 0, deleteCount: 0, previousLength: 0 });
  const sourceTask = mode ? taskForMode(mode) : null;
  const task = mode && sourceTask ? participantTask(mode, language, sourceTask.title, sourceTask.brief) : null;
  const t = uiText[language];

  useEffect(() => { if (!mode) location.replace("/practice"); }, [mode]);
  useEffect(() => { document.documentElement.lang = language === "zh" ? "zh-CN" : "en"; }, [language]);
  useEffect(() => {
    if (!mode) return;
    let cancelled = false;
    (async () => {
      try {
        if (!bootPromise.current) bootPromise.current = (async () => {
          const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
          const mayRestoreRefresh = navigation?.type === "reload";
          const raw = mayRestoreRefresh ? sessionStorage.getItem(storageKey(mode)) : null;
          if (raw) {
            const saved = JSON.parse(raw) as Credentials;
            try { const restored = await restoreStudySession(saved.sessionId, saved.sessionKey); return { credentials: saved, snapshot: restored.snapshot }; }
            catch { sessionStorage.removeItem(storageKey(mode)); }
          } else sessionStorage.removeItem(storageKey(mode));
          const created = await createStudySession(mode);
          const next = { sessionId: created.sessionId, sessionKey: created.sessionKey };
          sessionStorage.setItem(storageKey(mode), JSON.stringify(next));
          return { credentials: next, snapshot: created.snapshot };
        })();
        const booted = await bootPromise.current;
        if (!cancelled) {
          setCredentials(booted.credentials);
          setSnapshot(booted.snapshot);
          setErrorRound([...booted.snapshot.rounds].reverse().find(r => r.attempts.at(-1)?.status === "failed")?.roundNumber ?? null);
        }
      } catch { if (!cancelled) setBootError("页面暂时无法开始，请刷新重试。"); }
    })();
    return () => { cancelled = true; };
  }, [mode]);

  useEffect(() => {
    const onFullscreen = () => {
      if (!document.fullscreenElement && credentials && snapshot?.status === "active") {
        void appendStudyEvents(credentials.sessionId, credentials.sessionKey, [{ clientTime: now(), type: "fullscreen_closed", payload: { versionNumber: snapshot.viewedVersionNumber } }]).catch(() => undefined);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => document.removeEventListener("fullscreenchange", onFullscreen);
  }, [credentials, snapshot?.status, snapshot?.viewedVersionNumber]);

  useEffect(() => {
    const stage = previewRef.current;
    if (!stage) return;
    const fitPreview = () => {
      const style = getComputedStyle(stage);
      const availableWidth = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const availableHeight = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      setPreviewScale(Math.max(0.05, Math.min(availableWidth / 1280, availableHeight / 720)));
    };
    const observer = new ResizeObserver(fitPreview);
    observer.observe(stage);
    document.addEventListener("fullscreenchange", fitPreview);
    fitPreview();
    return () => { observer.disconnect(); document.removeEventListener("fullscreenchange", fitPreview); };
  }, [snapshot?.status]);

  const sendEvents = (events: StudyEventInput[]) => { if (!credentials || snapshot?.status === "completed") return; void appendStudyEvents(credentials.sessionId, credentials.sessionKey, events).catch(() => undefined); };
  const changeLanguage = (next: UiLanguage) => {
    sessionStorage.setItem("participant-ui-language", next);
    setLanguage(next);
    sendEvents([{ clientTime: now(), type: "interface_language_changed", payload: { language: next } }]);
  };
  const viewedVersion = snapshot?.versions.find(v => v.versionNumber === snapshot.viewedVersionNumber) ?? null;
  const latestVersion = snapshot?.versions.at(-1) ?? null;
  const practiceLimit = mode === "practice" && (snapshot?.versions.length ?? 0) >= 2;
  const activePreviewHtml = loading && streamHtml ? streamHtml : viewedVersion ? displayDocument(viewedVersion.html) : "";

  const streamHandlers = {
    onStatus: setLoadingText,
    onThinking: (thinking: string, roundNumber: number) => setThinkingByRound(current => ({ ...current, [roundNumber]: thinking })),
    onHtml: (html: string) => setStreamHtml(html)
  };

  const switchVersion = (versionNumber: number) => {
    if (!snapshot || versionNumber === snapshot.viewedVersionNumber) return;
    const durationMs = Date.now() - viewStarted.current;
    sendEvents([{ clientTime: now(), type: "version_view_duration", payload: { versionNumber: snapshot.viewedVersionNumber, durationMs } }, { clientTime: now(), type: "history_version_viewed", payload: { versionNumber } }]);
    viewStarted.current = Date.now(); setSnapshot({ ...snapshot, viewedVersionNumber: versionNumber });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault(); if (!credentials || !snapshot || !input.trim() || loading || practiceLimit || snapshot.status === "completed") return;
    const userText = input.trim(); const baselineVersionNumber = snapshot.viewedVersionNumber; const metrics = mutationCounts.current;
    const roundNumber = snapshot.rounds.length + 1;
    setInput(""); setLoading(true); setErrorRound(null); setLoadingText("正在生成页面…"); setStreamHtml(""); setPendingMessage({ roundNumber, text: userText });
    sendEvents([{ clientTime: now(), type: "input_submitted", payload: { length: userText.length, inputCount: metrics.inputCount, deleteCount: metrics.deleteCount, baselineVersionNumber, language } }]);
    mutationCounts.current = { inputCount: 0, deleteCount: 0, previousLength: 0 };
    try { const result = await generateRound(credentials.sessionId, credentials.sessionKey, { userText, baselineVersionNumber, language }, streamHandlers); if (result.thinking) setThinkingByRound(current => ({ ...current, [result.roundNumber]: result.thinking! })); setSnapshot(result.snapshot); setStreamHtml(""); setPendingMessage(null); viewStarted.current = Date.now(); }
    catch { const restored = await restoreStudySession(credentials.sessionId, credentials.sessionKey).catch(() => null); if (restored) { setSnapshot(restored.snapshot); setErrorRound(restored.snapshot.rounds.at(-1)?.roundNumber ?? null); } }
    finally { setLoading(false); setStreamHtml(""); setPendingMessage(null); }
  };

  const retry = async () => {
    if (!credentials || !errorRound || loading) return; setLoading(true); setLoadingText("正在重试生成…"); setStreamHtml("");
    sendEvents([{ clientTime: now(), type: "technical_retry", payload: { roundNumber: errorRound } }]);
    try { const result = await retryRound(credentials.sessionId, credentials.sessionKey, errorRound, streamHandlers); if (result.thinking) setThinkingByRound(current => ({ ...current, [result.roundNumber]: result.thinking! })); setSnapshot(result.snapshot); setErrorRound(null); setStreamHtml(""); viewStarted.current = Date.now(); }
    catch { const restored = await restoreStudySession(credentials.sessionId, credentials.sessionKey).catch(() => null); if (restored) setSnapshot(restored.snapshot); }
    finally { setLoading(false); setStreamHtml(""); }
  };

  const complete = async (action: "submit" | "end" | "finish_practice", versionNumber?: number) => {
    if (!credentials || !snapshot || ending) return; setEnding(true);
    try {
      if (snapshot.viewedVersionNumber) await appendStudyEvents(credentials.sessionId, credentials.sessionKey, [{ clientTime: now(), type: "version_view_duration", payload: { versionNumber: snapshot.viewedVersionNumber, durationMs: Date.now() - viewStarted.current } }]).catch(() => undefined);
      const result = await completeStudySession(credentials.sessionId, credentials.sessionKey, { action, versionNumber }); setSnapshot(result.snapshot); setConfirmVersion(null);
    }
    finally { setEnding(false); }
  };

  const onInput = (value: string) => {
    const prior = mutationCounts.current.previousLength;
    if (value.length > prior) mutationCounts.current.inputCount += 1; else if (value.length < prior) mutationCounts.current.deleteCount += 1;
    mutationCounts.current.previousLength = value.length; setInput(value);
  };
  const messages = useMemo<Array<{ key: string; role: "user" | "assistant" | "thinking"; text: string; version?: number }>>(() => snapshot?.rounds.flatMap(round => {
    const response = round.versionNumber
      ? [{ key: `a-${round.roundNumber}`, role: "assistant" as const, text: t.versionGenerated(round.versionNumber), version: round.versionNumber }]
      : round.attempts.at(-1)?.status === "failed" && !(loading && errorRound === round.roundNumber)
        ? [{ key: `e-${round.roundNumber}`, role: "assistant" as const, text: t.generationMissed }]
        : [];
    const thinking = thinkingByRound[round.roundNumber]
      ? [{ key: `t-${round.roundNumber}`, role: "thinking" as const, text: thinkingByRound[round.roundNumber] }]
      : [];
    return [{ key: `u-${round.roundNumber}`, role: "user" as const, text: round.userText }, ...thinking, ...response];
  }) ?? [], [snapshot, thinkingByRound, loading, errorRound, language]);

  if (!mode) return null;
  if (bootError) return <main className="boot-state">{t.bootError}</main>;
  if (!snapshot || !task) return <main className="boot-state"><LoaderCircle className="spin" /> {t.preparing}</main>;
  const completedLabel = snapshot.completionReason === "submitted" ? t.submitted(snapshot.finalVersionNumber) : snapshot.completionReason === "practice_finished" ? t.practiceEnded : t.taskEnded;

  return <main className="workspace">
    <aside className="task-pane">
      <div className="task-topbar"><div className="eyebrow">{t.currentTask}</div><label className="language-picker"><span>{t.language}</span><select aria-label={t.language} value={language} onChange={event => changeLanguage(event.target.value as UiLanguage)}><option value="zh">中文</option><option value="en">English</option></select></label></div><h1>{task.title}</h1>
      <div className="task-copy">{task.brief.split("\n").map((line, index) => <p key={index}>{line}</p>)}</div>
      {snapshot.status === "active" && <button className="quiet danger" onClick={() => complete(mode === "practice" ? "finish_practice" : "end")}>{mode === "practice" ? t.endPractice : t.endTask}</button>}
    </aside>

    <section className="preview-pane">
      <header className="preview-header"><div><strong>{loading && streamHtml ? t.generatingPage : viewedVersion ? t.version(viewedVersion.versionNumber) : t.pagePreview}</strong>{latestVersion && viewedVersion?.versionNumber !== latestVersion.versionNumber && !streamHtml && <span>{t.reviewingHistory}</span>}</div>
        <button className="icon-button" disabled={!activePreviewHtml} aria-label={t.fullscreenView} onClick={() => { sendEvents([{ clientTime: now(), type: "fullscreen_opened", payload: { versionNumber: viewedVersion?.versionNumber ?? null } }]); void previewRef.current?.requestFullscreen(); }}><Expand size={18} /> {t.fullscreen}</button></header>
      <div className="preview-stage" ref={previewRef} onScroll={event => sendEvents([{ clientTime: now(), type: "preview_scrolled", payload: { scrollTop: event.currentTarget.scrollTop } }])}>
        {activePreviewHtml ? <div className="iframe-frame" style={{ width: 1280 * previewScale, height: 720 * previewScale }}><iframe title={loading && streamHtml ? t.generatingPage : t.iframeVersion(viewedVersion?.versionNumber)} sandbox="" srcDoc={activePreviewHtml} style={{ transform: `scale(${previewScale})` }} /></div> : <div className="empty-preview"><div className="empty-mark">16:9</div><h2>{t.startFirstRequest}</h2><p>{t.previewHint}</p></div>}
        {loading && !streamHtml && <div className="loading-overlay"><LoaderCircle className="spin" /><strong>{localizeStatus(loadingText, language)}</strong></div>}
        {loading && streamHtml && <div className="stream-badge"><LoaderCircle className="spin" size={14} /> {localizeStatus(loadingText, language)}</div>}
      </div>
      {viewedVersion && snapshot.status === "active" && <div className="preview-actions">
        {latestVersion && viewedVersion.versionNumber !== latestVersion.versionNumber && <button className="quiet" onClick={() => switchVersion(latestVersion.versionNumber)}><RotateCcw size={16} /> {t.returnLatest}</button>}
        {mode === "formal" && <button className="primary" onClick={() => setConfirmVersion(viewedVersion.versionNumber)}><Check size={17} /> {t.setFinal}</button>}
      </div>}
    </section>

    <section className="chat-pane">
      <header><h2>{t.conversation}</h2><span>{snapshot.versions.length ? t.versions(snapshot.versions.length) : t.notGenerated}</span></header>
      <div className="conversation" onScroll={event => sendEvents([{ clientTime: now(), type: "conversation_scrolled", payload: { scrollTop: event.currentTarget.scrollTop } }])}>
        <div className="assistant message">{t.describePage}</div>
        {messages.map(message => <div className={`${message.role === "thinking" ? "assistant thinking-stream" : message.role} message`} key={message.key}>{message.role === "thinking" && <span>{t.process}</span>}{message.role === "thinking" ? <pre>{localizeProgress(message.text, language)}</pre> : message.text}{typeof message.version === "number" && <button onClick={() => switchVersion(message.version!)}><History size={14} /> {t.viewVersion(message.version)}</button>}</div>)}
        {pendingMessage && <div className="user message">{pendingMessage.text}</div>}
        {pendingMessage && thinkingByRound[pendingMessage.roundNumber] && <div className="assistant thinking-stream message"><span>{t.process}</span><pre>{localizeProgress(thinkingByRound[pendingMessage.roundNumber], language)}</pre></div>}
        {errorRound && !loading && <div className="retry-card"><span>{t.generationFailed}</span><button onClick={retry}><RotateCcw size={15} /> {t.retry}</button></div>}
        {practiceLimit && snapshot.status === "active" && <div className="finish-card">{t.practiceLimit}<button onClick={() => complete("finish_practice")}>{t.endPractice}</button></div>}
        {snapshot.status === "completed" && <div className="completed-card"><Check size={20} /> {completedLabel}</div>}
      </div>
      <form className="composer" onSubmit={submit}>
        <textarea value={input} disabled={loading || snapshot.status === "completed" || practiceLimit} placeholder={t.inputPlaceholder} onFocus={() => sendEvents([{ clientTime: now(), type: "input_focused", payload: { currentLength: input.length } }])} onChange={event => onInput(event.target.value)} />
        <button aria-label={t.send} disabled={!input.trim() || loading || snapshot.status === "completed" || practiceLimit}><Send size={18} /></button>
      </form>
    </section>

    {confirmVersion !== null && <div className="modal-backdrop" role="dialog" aria-modal="true"><div className="modal"><button className="modal-close" aria-label={t.close} onClick={() => setConfirmVersion(null)}><X /></button><p>{t.submitQuestion(confirmVersion)}</p><div><button className="quiet" onClick={() => setConfirmVersion(null)}>{t.cancel}</button><button className="primary" disabled={ending} onClick={() => complete("submit", confirmVersion)}>{t.confirmSubmit}</button></div></div></div>}
  </main>;
}
