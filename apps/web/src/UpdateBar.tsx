import { reloadKeepingForm } from "./staleChunk";

/** Shown on a tab running an older build. Refresh keeps the form. */
export function UpdateBar() {
  return (
    <div className="update" role="status">
      <span>A new version of PinkBunny is ready.</span>
      <button type="button" className="small" onClick={() => reloadKeepingForm()}>
        Refresh
      </button>
    </div>
  );
}
