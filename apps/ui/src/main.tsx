import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/archivo/wdth.css";
import { App } from "./App.tsx";
import "./styles.css";
import "./front-row.css";
import { goBy } from "./route.ts";
import { startTheme } from "./theme.ts";
import { watchForUpdates } from "./updates.ts";
import { zoom } from "./zoom.ts";

startTheme();
goBy(zoom);
watchForUpdates();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
