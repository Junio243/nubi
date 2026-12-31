import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/nunito";
import "@fontsource-variable/plus-jakarta-sans";
import App from "./App";
import "./styles/theme.css";
import "./styles/mascot.css";
import "./styles/chat.css";
import "./styles/sanctuary.css";
import "./styles/nubi2.css";
import "./styles/plush-stage.css";

document.documentElement.lang =
  localStorage.getItem("nubi_locale") === "pt-BR"
    ? "pt-BR"
    : localStorage.getItem("nubi_locale") === "en"
      ? "en"
      : navigator.language.startsWith("pt")
        ? "pt-BR"
        : "en";

// Honour the saved theme before React paints, so a dark-theme user never sees a light flash.
const savedTheme = localStorage.getItem("nubi_theme");
document.documentElement.setAttribute(
  "data-theme",
  savedTheme === "dark" || savedTheme === "light"
    ? savedTheme
    : window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light",
);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
