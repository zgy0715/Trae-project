import { useEffect, useState, type FormEvent } from "react";

import {
  fetchRegistrationInfo,
  register,
  type RegistrationInfo,
  type WebUser,
} from "../api";
import { ErrorBar } from "../components/Bars";
import { FlowMark } from "../components/Brand";
import { ArrowIcon } from "../components/icons";
import { errorMessage } from "../lib/format";
import { Link, navigate } from "../router";

interface RegisterPageProps {
  next: string;
  onAuthenticated: (user: WebUser) => void;
}

export function RegisterPage({ next, onAuthenticated }: RegisterPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [info, setInfo] = useState<RegistrationInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchRegistrationInfo()
      .then((data) => {
        if (active && data) {
          setInfo(data);
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(errorMessage(caught));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (info?.enabled === false) {
      return;
    }
    const name = username.trim();
    if (!name) {
      setError("请输入用户名。");
      return;
    }
    if (password.length < 8) {
      setError("密码至少需要 8 个字符。");
      return;
    }
    if (password !== confirm) {
      setError("两次输入的密码不一致。");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await register(
        name,
        password,
        info?.invite_required ? inviteCode.trim() : undefined,
      );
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
          <h1 className="h1">创建账号</h1>
          <p className="inline-note">注册后视频、卡片和知识库都只属于这个账号。</p>
        </div>

        <ErrorBar message={error} onDismiss={() => setError(null)} />

        {info === null && !error && <p className="inline-note">正在读取注册状态…</p>}

        {info && !info.enabled && (
          <p className="inline-note" role="status">
            管理员未开放注册，请使用已有账号登录，或联系管理员开通。
          </p>
        )}

        {info?.enabled && (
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
                autoComplete="new-password"
                minLength={8}
                required
              />
            </label>
            <label className="field">
              <span>确认密码</span>
              <input
                className="input"
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.currentTarget.value)}
                autoComplete="new-password"
                minLength={8}
                required
              />
            </label>
            {info.invite_required && (
              <label className="field">
                <span>邀请码</span>
                <input
                  className="input"
                  value={inviteCode}
                  onChange={(event) => setInviteCode(event.currentTarget.value)}
                  autoComplete="off"
                  required
                />
              </label>
            )}
            <button type="submit" className="btn btn-lg" disabled={busy}>
              {busy ? "正在创建" : "注册并进入"}
              <ArrowIcon />
            </button>
          </form>
        )}

        <p className="auth-foot">
          已有账号？<Link to="/login">去登录</Link>。
        </p>
      </div>
    </div>
  );
}
