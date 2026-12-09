// Imported first by scripts that use app modules, so their environment is
// loaded before any module reads it.
import dotenv from "dotenv";

dotenv.config({ path: [".env.local", ".env"], quiet: true });
