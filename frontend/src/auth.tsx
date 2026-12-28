import { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { Navigate } from "react-router-dom";
import * as authApi from "./api/endpoints/auth";
import type { UploadLimits } from "./api/endpoints/auth";
import type { User } from "./api/types";
import { ApiError } from "./api/errors";
import { errorReason } from "./api/error-reason";
import { clearAllProgress } from "./utils/offline-storage";
import { clearServerCopies } from "./cache/clear-server-copies";

const LOCALSTORAGE_AUTH_KEY = "librarium_user";
const LOCALSTORAGE_AUTH_SCHEMA_VERSION = 1;

interface StoredAuth {
  schemaVersion: number;
  user: User;
}

interface AuthContextValue {
  user: User | null;
  isAdmin: boolean;
  /** null — сервер их ещё не назвал. */
  uploadLimits: UploadLimits | null;
  loading: boolean;
  /** null — вошли, иначе текст ошибки для человека. */
  login: (username: string, password: string) => Promise<string | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>(null!);

export function useAuth() {
  return useContext(AuthContext);
}

/** Пределы — одно значение: сервер прежней версии называл не все, тогда решает он сам. */
function knownLimits({ maxUploadSize, uploadExtensions }: Partial<UploadLimits>): UploadLimits | null {
  return maxUploadSize && uploadExtensions ? { maxUploadSize, uploadExtensions } : null;
}

export function AuthProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [user, setUser] = useState<User | null>(null);
  const [uploadLimits, setUploadLimits] = useState<UploadLimits | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    authApi
      .getMe()
      .then(({ maxUploadSize, uploadExtensions, ...me }) => {
        setUser(me);
        setUploadLimits(knownLimits({ maxUploadSize, uploadExtensions }));
        try {
          const entry: StoredAuth = { schemaVersion: LOCALSTORAGE_AUTH_SCHEMA_VERSION, user: me };
          localStorage.setItem(LOCALSTORAGE_AUTH_KEY, JSON.stringify(entry));
        } catch {}
      })
      .catch(() => {
        if (!navigator.onLine) {
          try {
            const raw = localStorage.getItem(LOCALSTORAGE_AUTH_KEY);
            if (raw) {
              const stored: StoredAuth = JSON.parse(raw);
              if (stored.schemaVersion === LOCALSTORAGE_AUTH_SCHEMA_VERSION && stored.user) {
                setUser(stored.user);
                return;
              }
            }
          } catch {}
        }
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const isAdmin = user?.role === "admin";

  async function login(username: string, password: string) {
    try {
      const data = await authApi.login({ username, password });
      setUser(data.user);
      setUploadLimits(knownLimits(data));
      return null;
    } catch (e: unknown) {
      // Что попытки ограничены (429), странице входа знать не положено.
      if (e instanceof ApiError && [401, 429].includes(e.status)) return "Неверное имя пользователя или пароль";
      return errorReason(e).text;
    }
  }

  async function logout() {
    await authApi.logout().catch((err) => console.warn("Logout request failed:", err));
    // Локальные позиции чтения — след ушедшего: иначе они уйдут на сервер под следующим вошедшим.
    await clearAllProgress().catch((err) => console.warn("Failed to clear reading progress:", err));
    // Кэш метаданных несёт оценки и «прочитано» ушедшего — следующему вошедшему они достаться не должны.
    try {
      clearServerCopies();
    } catch (err) {
      console.warn("Failed to clear metadata cache:", err);
    }
    setUser(null);
    try {
      localStorage.removeItem(LOCALSTORAGE_AUTH_KEY);
    } catch {}
  }

  return (
    <AuthContext.Provider value={{ user, isAdmin, uploadLimits, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function ProtectedRoute({ children, adminOnly = false }: Readonly<{ children: ReactNode; adminOnly?: boolean }>) {
  const { user, isAdmin, loading } = useAuth();

  if (loading) return <div style={{ textAlign: "center", padding: 48, color: "#666" }}>Загрузка...</div>;
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (adminOnly && !isAdmin) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}
