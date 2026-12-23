import { useState } from "react";
import { createPortal } from "react-dom";
import { reloadKeepingForm } from "./staleChunk";

/** Where the page holds the new-version notice: in the top bar, or under it on narrow screens. */
export function UpdateSlot({ under = false }: { under?: boolean }) {
  return <div className={`update-slot ${under ? "under" : "in-bar"}`} />;
}

/** Shown on a tab running an older build, in the page's slots when it has them. Refresh keeps the form. */
export function UpdateBar() {
  const [slots] = useState(() =>
    typeof document === "undefined" ? [] : [...document.querySelectorAll<HTMLElement>(".update-slot")],
  );
  const bar = (
    <div className="update" role="status">
      <span>A new version of PinkBunny is ready.</span>
      <button type="button" className="small" onClick={() => reloadKeepingForm()}>
        Refresh
      </button>
    </div>
  );
  return slots.length ? slots.map((s, i) => createPortal(bar, s, String(i))) : bar;
}
