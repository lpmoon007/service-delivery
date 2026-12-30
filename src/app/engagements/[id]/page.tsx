import Link from "next/link";
import { notFound } from "next/navigation";

import { CoordinationDoc } from "@/components/CoordinationDoc";
import { currentProfile, getEngagement } from "@/lib/db";
import { isSupabaseConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function EngagementPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!isSupabaseConfigured) notFound();

  const [detail, profile] = await Promise.all([getEngagement(id), currentProfile()]);
  // getEngagement returns null both for "no such engagement" and "not yours".
  // Keeping them indistinguishable is deliberate.
  if (!detail) notFound();

  if (!detail.generated) {
    return (
      <main>
        <nav className="crumbs no-print">
          <Link href="/">Board</Link> / <Link href={`/engagements/${id}/work`}>Tasks</Link>
        </nav>
        <h1>{detail.row.client_name}</h1>
        <p className="err">
          <strong>No coordination doc yet.</strong> {detail.generationError}
        </p>
      </main>
    );
  }

  const costs: Record<string, { amount?: number; note?: string }> = {};
  for (const c of detail.costs) {
    costs[c.line_key] = {
      amount: c.amount ?? undefined,
      note: c.note ?? undefined,
    };
  }

  return (
    <>
      <nav className="crumbs no-print">
        <Link href="/">Board</Link> / <Link href={`/engagements/${id}/work`}>Tasks</Link>
        {profile?.role === "owner" && (
          <>
            {" / "}
            <Link href={`/engagements/${id}/edit`}>Edit</Link>
          </>
        )}
      </nav>
      <CoordinationDoc
        engagement={detail.generated}
        resourceValues={detail.resourceValues}
        costs={costs}
        staff={detail.staff}
        audience={profile?.role === "owner" ? "owner" : "contractor"}
      />
    </>
  );
}
