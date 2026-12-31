import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export interface VenueHit {
  name: string;
  address: string;
  phone: string | null;
}

/**
 * Venue search for the engagement forms. Google Places, called from the
 * server so the key never reaches the browser. Signed-in users only; the
 * middleware already redirects anyone else, and this checks again because a
 * paid API behind an open route is how a bill arrives.
 *
 * Without GOOGLE_PLACES_API_KEY the route answers 503 and the field falls
 * back to plain typing.
 */
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < 3) return NextResponse.json({ hits: [] });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "sign in" }, { status: 401 });

  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) {
    return NextResponse.json({ error: "Venue search is not configured (GOOGLE_PLACES_API_KEY)." }, { status: 503 });
  }

  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.nationalPhoneNumber",
    },
    body: JSON.stringify({ textQuery: q, pageSize: 6, languageCode: "en" }),
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return NextResponse.json(
      { error: `Places ${res.status}: ${body.slice(0, 200)}` },
      { status: 502 },
    );
  }
  const data = (await res.json()) as {
    places?: { displayName?: { text?: string }; formattedAddress?: string; nationalPhoneNumber?: string }[];
  };
  const hits: VenueHit[] = (data.places ?? [])
    .filter((p) => p.displayName?.text && p.formattedAddress)
    .map((p) => ({
      name: p.displayName!.text!,
      address: p.formattedAddress!,
      phone: p.nationalPhoneNumber ?? null,
    }));
  return NextResponse.json({ hits });
}
