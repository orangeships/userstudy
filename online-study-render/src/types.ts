export type StudyMode = "practice" | "formal";
export type StudySessionStatus = "active" | "completed";
export type GenerationErrorKind = "refusal" | "network" | "parse" | "resource" | "unknown";

export interface ContentCheck { missing: string[]; }

export interface PageVersion {
  versionNumber: number;
  html: string;
  pngAvailable: boolean;
  sourceRound: number;
  generatedAt: string;
  contentCheck?: ContentCheck;
}

export interface GenerationAttempt {
  attemptNumber: number;
  technicalRetry: boolean;
  status: "running" | "succeeded" | "failed";
  startedAt: string;
  presentedAt?: string;
  durationMs?: number;
  errorKind?: GenerationErrorKind;
  errorMessage?: string;
  versionNumber?: number;
}

export interface StudyRound {
  roundNumber: number;
  userText: string;
  language?: "zh" | "en";
  baselineVersionNumber: number | null;
  createdAt: string;
  attempts: GenerationAttempt[];
  versionNumber?: number;
}

export interface StudySnapshot {
  sessionId: string;
  mode: StudyMode;
  status: StudySessionStatus;
  taskVersion: string;
  taskBrief: string;
  rounds: StudyRound[];
  versions: PageVersion[];
  viewedVersionNumber: number | null;
  finalVersionNumber: number | null;
  completionReason: "submitted" | "ended" | "practice_finished" | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface CreatedStudySession {
  sessionId: string;
  sessionKey: string;
  snapshot: StudySnapshot;
}

export interface StudyEventInput {
  clientTime: string;
  type: string;
  payload?: Record<string, string | number | boolean | null>;
}
