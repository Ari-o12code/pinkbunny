import { useState } from "react";
import { createPortal } from "react-dom";
import { reloadKeepingForm } from "./staleChunk";

const SLOT = "update-slot";

/** Where the top bar holds the new-version notice. */
export function UpdateSlot() {
  return <div id={SLOT} className="update-slot" />;
}

/** Shown on a tab running an older build, in the top bar when the page has one. Refresh keeps the form. */
export function UpdateBar() {
  const [slot] = useState(() => (typeof document === "undefined" ? null : document.getElementById(SLOT)));
  const bar = (
    <div className="update" role="status">
      <span>A new version of PinkBunny is ready.</span>
      <button type="button" className="small" onClick={() => reloadKeepingForm()}>
        Refresh
      </button>
    </div>
  );
  return slot ? createPortal(bar, slot) : bar;
}
