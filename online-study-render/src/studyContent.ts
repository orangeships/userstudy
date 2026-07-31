import type { StudyMode } from "./types";

export const FORMAL_TASK_VERSION = "campus-market-v1";
export const PRACTICE_TASK_VERSION = "library-closure-v1";

export const FORMAL_TASK_LINES = [
  "任务：为校园二手市集制作一张 16:9 活动信息页，用于校园公众号或公共屏幕展示。",
  "活动名称：校园二手市集",
  "口号：让闲置重新流动",
  "市集包括：书籍与学习资料、数码配件、衣物与生活用品、手工作品。",
  "摊主须在 9 月 17 日前扫码报名；所有商品应保持整洁并明确标价。",
  "现场禁止销售食品、药品及其他违规物品；普通同学可自由到场选购。",
  "主办方：绿色校园社与学生会共同主办。",
  "输出要求：完成一版你认为可以正式发布的设计。"
];

export const PRACTICE_TASK_LINES = [
  "练习任务：制作一张 16:9 图书馆临时闭馆通知页。",
  "通知标题：图书馆临时闭馆通知",
  "闭馆时间：本周三 13:00—18:00",
  "闭馆原因：设备检修",
  "提示：闭馆期间自习区和借还书服务暂停，线上数据库正常开放。",
  "落款：校图书馆"
];

export function taskForMode(mode: StudyMode) {
  return {
    version: mode === "formal" ? FORMAL_TASK_VERSION : PRACTICE_TASK_VERSION,
    title: mode === "formal" ? "校园二手市集" : "图书馆临时闭馆通知页",
    brief: (mode === "formal" ? FORMAL_TASK_LINES : PRACTICE_TASK_LINES).join("\n"),
    required: mode === "formal"
      ? ["校园二手市集", "让闲置重新流动", "书籍与学习资料", "数码配件", "衣物与生活用品", "手工作品", "9 月 17 日", "食品", "药品", "绿色校园社", "学生会"]
      : ["图书馆临时闭馆通知", "本周三", "13:00", "18:00", "设备检修", "校图书馆"]
  };
}
