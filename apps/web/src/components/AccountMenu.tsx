import type { WebUser } from "../api";
import { navigate } from "../router";
import { HomeIcon, LogoutIcon, SettingsIcon } from "./icons";

interface AccountMenuProps {
  user: WebUser;
  onLogout: () => void;
}

/** 账号菜单：rail 底部与移动端 topbar 共用同一份内容。 */
export function AccountMenu({ user, onLogout }: AccountMenuProps) {
  return (
    <div className="popnav is-end">
      <button
        type="button"
        className="avatar-btn"
        aria-haspopup="true"
        aria-label="账号菜单"
      >
        {user.username.slice(0, 1).toUpperCase()}
      </button>
      <div className="popnav-panel is-tight">
        <button
          type="button"
          className="popnav-item"
          onClick={() => navigate("/?landing=1")}
        >
          <span className="popnav-title">
            <HomeIcon />
            介绍页
          </span>
          <span className="popnav-body">KnowFlow 是怎么工作的</span>
        </button>
        <button
          type="button"
          className="popnav-item"
          onClick={() => navigate("/settings")}
        >
          <span className="popnav-title">
            <SettingsIcon />
            设置
          </span>
          <span className="popnav-body">账号、扩展配对、服务状态</span>
        </button>
        <button type="button" className="popnav-item" onClick={onLogout}>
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
