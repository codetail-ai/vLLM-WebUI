import { getJson, sendJson } from "./http";

export interface AuthStatus {
  initialized: boolean;
  authenticated: boolean;
  username: string | null;
}

export interface LoginPayload {
  username: string;
  password: string;
}

export interface SetupPayload {
  username: string;
  password: string;
}

export function fetchAuthStatus(): Promise<AuthStatus> {
  return getJson("/api/auth/status");
}

async function post(path: string, body: unknown): Promise<void> {
  await sendJson("POST", path, body);
}

export const login = ({ username, password }: LoginPayload) =>
  post("/api/auth/login", { username, password });
export const setup = ({ username, password }: SetupPayload) =>
  post("/api/auth/setup", { username, password });
export const logout = () => post("/api/auth/logout", {});
export const logoutAll = () => post("/api/auth/logout-all", {});
export const changePassword = (currentPassword: string, newPassword: string) =>
  post("/api/auth/change-password", {
    current_password: currentPassword,
    new_password: newPassword,
  });
