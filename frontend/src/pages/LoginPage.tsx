import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth";
import { clearServerCopies } from "../cache/clear-server-copies";
import { colors, fonts } from "../theme";
import { clearReadingFlag } from "../utils/readerFlag";

const inputStyle: React.CSSProperties = {
  width: "100%",
  backgroundColor: "rgba(255, 255, 255, 0.06)",
  border: `1px solid ${colors.border}`,
  borderRadius: 6,
  padding: "10px 14px",
  fontSize: 15,
  color: colors.text,
  outline: "none",
  boxSizing: "border-box",
  fontFamily: "inherit",
};

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { login } = useAuth();

  // User is on /login — session is invalid (expired cookie, explicit logout,
  // 401 redirect). Reader context is meaningless without a session.
  useEffect(() => {
    clearReadingFlag();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    const err = await login(username, password);

    setLoading(false);

    if (err) {
      setError(err);
    } else {
      clearServerCopies();
      navigate("/");
    }
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.bg,
      }}
    >
      <div style={{ width: 340 }}>
        <h1
          style={{
            fontFamily: fonts.display,
            fontSize: 36,
            fontWeight: 700,
            color: colors.accent,
            textAlign: "center",
            marginBottom: 32,
          }}
        >
          Librarium
        </h1>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 16 }}>
            <input
              style={inputStyle}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Имя пользователя"
              autoComplete="username"
              autoFocus
            />
          </div>
          <div style={{ marginBottom: 16 }}>
            <input
              style={inputStyle}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Пароль"
              autoComplete="current-password"
            />
          </div>

          {error && (
            <div style={{ fontSize: 13, color: colors.danger, marginBottom: 16 }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              width: "100%",
              padding: "10px 0",
              fontSize: 15,
              fontFamily: "inherit",
              fontWeight: 600,
              borderRadius: 6,
              border: "none",
              backgroundColor: colors.accent,
              color: colors.sidebar,
              cursor: loading ? "wait" : "pointer",
            }}
          >
            {loading ? "..." : "Войти"}
          </button>
        </form>
      </div>
    </div>
  );
}
