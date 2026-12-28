import { client } from "../client";
import type { User } from "../types";

export interface LoginBody {
  username: string;
  password: string;
}

interface ServerLimits {
  /** Наибольший размер файла книги, байты. */
  maxUploadSize: number;
}

export interface LoginResponse extends ServerLimits {
  ok: true;
  user: User;
}

export function getMe(): Promise<User & ServerLimits> {
  return client<User & ServerLimits>("GET", "/api/auth/me");
}

export function login(body: LoginBody): Promise<LoginResponse> {
  return client<LoginResponse>("POST", "/api/auth/login", { body });
}

export function logout(): Promise<{ ok: true }> {
  return client<{ ok: true }>("POST", "/api/auth/logout");
}
