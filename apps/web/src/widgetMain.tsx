import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./fonts";
import { reloadOnStaleChunk } from "./staleChunk";
import "./index.css";
import Widget from "./Widget.tsx";

reloadOnStaleChunk();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Widget />
  </StrictMode>,
);
