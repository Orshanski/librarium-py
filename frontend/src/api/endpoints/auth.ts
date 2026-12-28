import { client } from "../client";
import type { User } from "../types";

export interface LoginBody {
  username: string;
  password: string;
}

/** Какие файлы книг принимает сервер. */
export interface UploadLimits {
  /** Байты. */
  maxUploadSize: number;
  uploadExtensions: string[];
}

export interface LoginResponse extends UploadLimits {
  ok: true;
  user: User;
}

export function getMe(): Promise<User & UploadLimits> {
  return client<User & UploadLimits>("GET", "/api/auth/me");
}

export function login(body: LoginBody): Promise<LoginResponse> {
  return client<LoginResponse>("POST", "/api/auth/login", { body });
}

export function logout(): Promise<{ ok: true }> {
  return client<{ ok: true }>("POST", "/api/auth/logout");
}
