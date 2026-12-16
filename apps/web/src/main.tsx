import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { LanguageProvider } from "./lib/i18n.js";
import "./styles.css";

const container = document.getElementById("root");
if (container === null) throw new Error("缺少 #root 挂载节点");

createRoot(container).render(
  <StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </StrictMode>,
);
