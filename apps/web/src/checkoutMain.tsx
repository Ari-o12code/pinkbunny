import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./fonts";
import { reloadOnStaleChunk } from "./staleChunk";
import { preloadPayPaths } from "./preload";
import "./index.css";
import CheckoutPage from "./CheckoutPage.tsx";

reloadOnStaleChunk();
preloadPayPaths();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CheckoutPage />
  </StrictMode>,
);
