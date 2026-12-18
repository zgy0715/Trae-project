(() => {
  try {
    const allowed = ["paper", "mono", "forest"];
    let saved = null;
    try {
      saved = localStorage.getItem("knowflow.theme");
    } catch {
      saved = null;
    }
    // localStorage 被禁用或被清理时，用同源 Cookie 兜底，避免刷新回退默认主题。
    if (!allowed.includes(saved)) {
      const match = document.cookie.match(/(?:^|;\s*)knowflow_theme=([^;]+)/);
      if (match && allowed.includes(match[1])) {
        saved = match[1];
      }
    }
    const theme = allowed.includes(saved) ? saved : "paper";
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute(
        "content",
        theme === "forest" ? "#07130e" : theme === "mono" ? "#ffffff" : "#f7f3eb",
      );
  } catch {
    document.documentElement.dataset.theme = "paper";
  }
})();
