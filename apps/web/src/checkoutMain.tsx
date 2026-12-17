import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/montserrat";
import "./index.css";
import CheckoutPage from "./CheckoutPage.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CheckoutPage />
  </StrictMode>,
);
