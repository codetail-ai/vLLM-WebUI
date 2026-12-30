import { fileURLToPath } from "node:url";

export const ADMIN = { username: "admin", password: "e2e-password-123" };
export const STORAGE_STATE = fileURLToPath(new URL("../.auth/admin.json", import.meta.url));
