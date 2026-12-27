import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Root } from "./app";
import { AskHost } from "./components/ui/ask";
import "./globals.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
    <AskHost />
  </StrictMode>,
);
