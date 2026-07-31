import dotenv from "dotenv";

// Prefer this project's .env when the parent terminal contains variables
// inherited from another model tool or project.
dotenv.config({ override: process.env.STUDY_ENV_PRESERVE !== "1" });
