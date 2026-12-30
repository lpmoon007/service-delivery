"use client";

import { syncNow } from "@/lib/actions";
import { Feedback, useAction } from "./ActionFeedback";

export function SyncButton() {
  const { pending, result, run } = useAction();
  return (
    <span className="sync">
      <button type="button" className="secondary" disabled={pending} onClick={() => run(() => syncNow())}>
        {pending ? "Pulling from HubSpot…" : "Pull closed deals from HubSpot"}
      </button>
      <Feedback result={result} pending={false} />
    </span>
  );
}
