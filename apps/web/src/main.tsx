import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import { PageScrollbar } from "./components/PageScrollbar";
import { ThemeProvider } from "./lib/theme";
import "./styles/tailwind.css";
import "./styles/tokens.css";
import "./styles/theme.css";
import "./styles/base.css";
import "./styles/landing.css";
import "./styles/console.css";
import "./styles/console-pages.css";
import "./styles/qa.css";
import "./styles/graph.css";
import "./styles/transcript.css";
import "./styles/shell.css";
import "./styles/home.css";
import "./styles/collections.css";
import "./styles/settings.css";
import "./styles/knowledge.css";
import "./styles/cards.css";
import "./styles/search.css";
import "./styles/analysis.css";
import "./styles/mobile.css";
import "./styles/interactions.css";
import "./styles/scroll.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("缺少 #root 挂载节点");
}

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider>
      <App />
      <PageScrollbar />
    </ThemeProvider>
  </StrictMode>,
);
