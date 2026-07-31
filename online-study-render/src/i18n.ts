import type { StudyMode } from "./types";

export type UiLanguage = "zh" | "en";

export const uiText = {
  zh: {
    language: "语言 / Language", currentTask: "本次任务", endPractice: "结束体验", endTask: "结束任务",
    generatingPage: "正在生成页面", pagePreview: "页面预览", reviewingHistory: "正在回看历史版本",
    fullscreenView: "全屏查看", fullscreen: "全屏", startFirstRequest: "从你的第一条要求开始", previewHint: "生成的页面会显示在这里。",
    returnLatest: "返回最新版", setFinal: "设为最终版本", conversation: "对话", notGenerated: "尚未生成",
    describePage: "请描述你希望页面怎样呈现。", process: "生成过程", generationFailed: "生成失败，请重试。",
    retry: "重试生成", practiceLimit: "你已完成首次生成和一次修改。", inputPlaceholder: "输入你的要求", send: "发送",
    close: "关闭", cancel: "取消", confirmSubmit: "确认提交", preparing: "正在准备页面…", bootError: "页面暂时无法开始，请刷新重试。",
    practiceEnded: "体验已结束", taskEnded: "任务已结束", loadingDefault: "正在生成页面…", retrying: "正在重试生成…",
    versionGenerated: (n: number) => `第 ${n} 版已生成`, version: (n: number) => `第 ${n} 版`, versions: (n: number) => `${n} 个版本`,
    viewVersion: (n: number) => `查看第 ${n} 版`, iframeVersion: (n?: number) => `第 ${n ?? ""} 版页面`,
    generationMissed: "这次没有生成成功。", submitted: (n: number | null) => `已提交第 ${n} 版作为最终页面`,
    submitQuestion: (n: number) => `是否提交第 ${n} 版作为最终页面？`
  },
  en: {
    language: "Language / 语言", currentTask: "Current task", endPractice: "Finish practice", endTask: "End task",
    generatingPage: "Generating page", pagePreview: "Page preview", reviewingHistory: "Viewing an earlier version",
    fullscreenView: "View fullscreen", fullscreen: "Fullscreen", startFirstRequest: "Start with your first request", previewHint: "Your generated page will appear here.",
    returnLatest: "Return to latest", setFinal: "Set as final", conversation: "Conversation", notGenerated: "Not generated yet",
    describePage: "Describe how you want the page to look.", process: "Generation progress", generationFailed: "Generation failed. Please retry.",
    retry: "Retry generation", practiceLimit: "You have completed the initial generation and one revision.", inputPlaceholder: "Enter your request", send: "Send",
    close: "Close", cancel: "Cancel", confirmSubmit: "Confirm submission", preparing: "Preparing the page…", bootError: "The page could not be started. Please refresh and try again.",
    practiceEnded: "Practice finished", taskEnded: "Task ended", loadingDefault: "Generating page…", retrying: "Retrying generation…",
    versionGenerated: (n: number) => `Version ${n} generated`, version: (n: number) => `Version ${n}`, versions: (n: number) => `${n} version${n === 1 ? "" : "s"}`,
    viewVersion: (n: number) => `View version ${n}`, iframeVersion: (n?: number) => `Version ${n ?? ""} page`,
    generationMissed: "This generation did not complete.", submitted: (n: number | null) => `Version ${n} submitted as the final page`,
    submitQuestion: (n: number) => `Submit version ${n} as the final page?`
  }
} as const;

const formalEnglish = [
  "Task: Create a 16:9 event information page for a campus second-hand market, for use on campus social media or public displays.",
  "Event name: Campus Second-hand Market",
  "Slogan: Give Unused Items a New Life",
  "The market includes books and study materials, digital accessories, clothing and daily necessities, and handmade items.",
  "Vendors must register by scanning the QR code before September 17. All items must be clean and clearly priced.",
  "Food, medicine, and other prohibited items may not be sold. Other students may visit and shop freely.",
  "Organized jointly by the Green Campus Club and the Student Union.",
  "Output requirement: Complete a polished design that you consider ready for publication."
];

const practiceEnglish = [
  "Practice task: Create a 16:9 temporary library closure notice page.",
  "Title: Temporary Library Closure Notice",
  "Closure time: This Wednesday, 13:00–18:00",
  "Reason: Equipment maintenance",
  "Notice: The study area and borrowing and return services will be suspended during the closure. Online databases will remain available.",
  "Signature: University Library"
];

export function participantTask(mode: StudyMode, language: UiLanguage, chineseTitle: string, chineseBrief: string) {
  if (language === "zh") return { title: chineseTitle, brief: chineseBrief };
  return {
    title: mode === "formal" ? "Campus Second-hand Market" : "Temporary Library Closure Notice",
    brief: (mode === "formal" ? formalEnglish : practiceEnglish).join("\n")
  };
}

export function localizeStatus(value: string, language: UiLanguage) {
  if (language === "zh") return value;
  const seconds = value.match(/已等待\s*(\d+)\s*秒/);
  if (seconds) return `Still generating — ${seconds[1]} seconds elapsed…`;
  if (value.includes("重试")) return "Retrying generation…";
  if (value.includes("截图")) return "Finalizing the page and screenshot…";
  return "Generating page…";
}

export function localizeProgress(value: string, language: UiLanguage) {
  if (language === "zh") return value;
  return value
    .replaceAll("正在读取任务要求并核对固定信息。", "Reading the request and checking the provided information.")
    .replaceAll("正在梳理任务信息并组织页面层级。", "Organizing the requested information and page hierarchy.")
    .replaceAll("正在确定标题、时间和提示信息的视觉重点。", "Defining the visual emphasis for the page content.")
    .replaceAll("页面结构已经确定，正在生成布局与样式。", "The page structure is set; generating layout and styles.")
    .replaceAll("正在填充并核对页面内容。", "Adding and checking the page content.")
    .replaceAll("页面代码已完成，正在执行安全检查和截图。", "The page is complete; running final checks and creating the screenshot.");
}
