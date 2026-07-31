import path from "node:path";

process.env.MOCK_LLM = "1";
process.env.STUDY_ENV_PRESERVE = "1";
process.env.PORT = "8799";
process.env.DATA_DIR = path.resolve("test-results", "runtime-data");
await import("../server/index");
