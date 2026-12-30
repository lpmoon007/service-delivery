"use client";

import { markDelivered } from "@/lib/actions";
import { Feedback, useAction } from "./ActionFeedback";

export function MarkDeliveredButton({ engagementId }: { engagementId: string }) {
  const { pending, result, run } = useAction();
  return (
    <>
      <button type="button" className="linkish" disabled={pending} onClick={() => run(() => markDelivered(engagementId))}>
        mark delivered
      </button>
      <Feedback result={result?.ok ? null : result} pending={pending} />
    </>
  );
}
