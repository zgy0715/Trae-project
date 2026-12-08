import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./styles/tokens.css";
import "./styles/motion.css";
import "./styles/base.css";
import "./styles/landing.css";
import "./styles/landing-sections.css";
import "./styles/console.css";
import "./styles/console-pages.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("缺少 #root 挂载节点");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
