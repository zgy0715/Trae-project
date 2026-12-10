import { useState, type FormEvent } from "react";

import { login, type WebUser } from "../api";
import { ErrorBar } from "../components/Bars";
import { FlowMark } from "../components/Brand";
import { ArrowIcon } from "../components/icons";
import { errorMessage } from "../lib/format";
import { Link, navigate } from "../router";

interface LoginPageProps {
  next: string;
  onAuthenticated: (user: WebUser) => void;
}

export function LoginPage({ next, onAuthenticated }: LoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await login(username.trim(), password);
      if (result?.user) {
        onAuthenticated(result.user);
        navigate(next.startsWith("/") ? next : "/videos", { replace: true });
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <div className="auth-card">
        <div className="auth-head">
          <Link to="/" className="auth-brand" aria-label="回到 KnowFlow 介绍页">
            <FlowMark size={40} decorative />
            <span className="brand-name">KnowFlow</span>
          </Link>
          <h1 className="h1">登录控制台</h1>
          <p className="inline-note">用本地账号登录，查看你保存的视频与知识库。</p>
        </div>

        <ErrorBar message={error} onDismiss={() => setError(null)} />

        <form className="stack" onSubmit={handleSubmit}>
          <label className="field">
            <span>用户名</span>
            <input
              className="input"
              value={username}
              onChange={(event) => setUsername(event.currentTarget.value)}
              autoComplete="username"
              autoFocus
              required
            />
          </label>
          <label className="field">
            <span>密码</span>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <button type="submit" className="btn btn-lg" disabled={busy}>
            {busy ? "正在登录" : "登录"}
            <ArrowIcon />
          </button>
        </form>

        <p className="auth-foot">
          账号由本地创建，不开放注册。首次使用请先在服务端运行{" "}
          <code>scripts/create_user.py</code>。
        </p>
      </div>
    </div>
  );
}
