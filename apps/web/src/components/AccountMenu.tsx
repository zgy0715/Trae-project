import { useEffect, useRef, useState } from "react";

import type { WebUser } from "../api";
import { formatDateTime } from "../lib/format";
import { navigate } from "../router";
import { HomeIcon, LogoutIcon, SettingsIcon, SparkIcon } from "./icons";

interface AccountMenuProps {
  user: WebUser;
  onLogout: () => void;
  onTour: () => void;
}

/** 账号菜单：rail 底部与移动端 topbar 共用同一份内容。 */
export function AccountMenu({ user, onLogout, onTour }: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div
      className={`popnav is-end${open ? " is-open" : ""}`}
      ref={rootRef}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="avatar-btn"
        data-tour="account"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label="账号菜单"
        onClick={() => setOpen((value) => !value)}
      >
        {user.username.slice(0, 1).toUpperCase()}
      </button>
      <div className="popnav-panel is-tight">
        <div className="popnav-account">
          <span className="avatar" aria-hidden="true">
            {user.username.slice(0, 1).toUpperCase()}
          </span>
          <span className="popnav-account-main">
            <strong>{user.username}</strong>
            <span>本地账号 · 创建于 {formatDateTime(user.created_at)}</span>
          </span>
        </div>
        <button
          type="button"
          className="popnav-item"
          onClick={() => {
            setOpen(false);
            navigate("/?landing=1");
          }}
        >
          <span className="popnav-title">
            <HomeIcon />
            产品介绍页
          </span>
          <span className="popnav-body">KnowFlow 是怎么工作的</span>
        </button>
        <button
          type="button"
          className="popnav-item"
          onClick={() => {
            setOpen(false);
            onTour();
          }}
        >
          <span className="popnav-title">
            <SparkIcon />
            使用指引
          </span>
          <span className="popnav-body">五步走完核心流程</span>
        </button>
        <button
          type="button"
          className="popnav-item"
          onClick={() => {
            setOpen(false);
            navigate("/settings");
          }}
        >
          <span className="popnav-title">
            <SettingsIcon />
            设置
          </span>
          <span className="popnav-body">账号、扩展配对、服务状态</span>
        </button>
        <button
          type="button"
          className="popnav-item"
          onClick={() => {
            setOpen(false);
            onLogout();
          }}
        >
          <span className="popnav-title">
            <LogoutIcon />
            退出登录
          </span>
          <span className="popnav-body">清除本机会话</span>
        </button>
        <p className="popnav-note">数据只保存在你的电脑</p>
      </div>
    </div>
  );
}
