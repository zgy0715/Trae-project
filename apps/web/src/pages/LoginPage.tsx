import { useState, type FormEvent } from "react";

import { login, type WebUser } from "../api";
import { ErrorBar } from "../components/Bars";
import { errorMessage } from "../lib/format";

interface LoginPageProps {
  initialError?: string | null;
  onAuthenticated: (user: WebUser) => void;
}

export function LoginPage({ initialError, onAuthenticated }: LoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await login(username.trim(), password);
      if (data?.user) {
        setPassword("");
        onAuthenticated(data.user);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-hero">
        <span className="login-brand">KnowFlow</span>
        <h1>
          把看过的课，<br className="hero-br" />
          变成能跳回证据的知识。
        </h1>
        <p>
          在 B 站视频页用扩展保存字幕，回到这里查看快速总结、章节与知识卡片。
          每一条结论都能回到原视频的那一句字幕。
        </p>
      </section>

      <section className="login-card" aria-labelledby="login-title">
        <h2 id="login-title">登录</h2>
        <ErrorBar message={error} onDismiss={() => setError(null)} />
        <form onSubmit={handleSubmit}>
          <label className="field">
            <span>用户名</span>
            <input
              value={username}
              onChange={(event) => setUsername(event.currentTarget.value)}
              autoComplete="username"
              required
            />
          </label>
          <label className="field">
            <span>密码</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <button type="submit" className="btn btn-block" disabled={busy}>
            {busy ? "正在登录" : "登录"}
          </button>
        </form>
        <p className="fineprint">账号由本地创建，不开放注册。</p>
      </section>
    </div>
  );
}
