"use client";

import { useEffect, useRef, useState } from "react";

interface Hit {
  name: string;
  address: string;
  phone: string | null;
}

/**
 * Venue name with lookup. Typing searches Google Places through the server;
 * picking a result fills the name, the address, and the program's venue
 * phone parameter when the form has one. Everything stays editable after.
 *
 * When search is not configured or fails, the inputs behave as plain text
 * and a one-line note says why, so a blank list is never mistaken for
 * "no such venue".
 */
export function VenueFields({
  name,
  address,
  disabled = false,
}: {
  name: string | null | undefined;
  address: string | null | undefined;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState(name ?? "");
  const [addr, setAddr] = useState(address ?? "");
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const picked = useRef<string | null>(name ?? null);

  useEffect(() => {
    // Do not search for a value that was just picked or came from the row.
    if (query.trim().length < 3 || query === picked.current) {
      setHits([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/venues?q=${encodeURIComponent(query)}`, { signal: ctrl.signal });
        const data = (await res.json()) as { hits?: Hit[]; error?: string };
        if (!res.ok) {
          setNote(data.error ?? `Venue search failed (${res.status}).`);
          setHits([]);
        } else {
          setNote(null);
          setHits(data.hits ?? []);
          setOpen(true);
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") setNote("Venue search failed.");
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query]);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  function pick(h: Hit) {
    picked.current = h.name;
    setQuery(h.name);
    setAddr(h.address);
    setHits([]);
    setOpen(false);
    // The venue phone is a program parameter, present only on some forms.
    const form = box.current?.closest("form");
    const phone = form?.querySelector<HTMLInputElement>('input[name="param.venue_phone"]');
    if (phone && h.phone && !phone.value) phone.value = h.phone;
  }

  return (
    <>
      <label>
        <span>Venue name</span>
        <div className="lookup" ref={box}>
          <input
            name="venue_name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => hits.length > 0 && setOpen(true)}
            autoComplete="off"
            disabled={disabled}
            placeholder="Type to search"
          />
          {open && hits.length > 0 && (
            <ul className="lookup-list" role="listbox">
              {hits.map((h) => (
                <li key={`${h.name}|${h.address}`} role="option" aria-selected={false}>
                  <button type="button" onClick={() => pick(h)}>
                    <strong>{h.name}</strong>
                    <span className="det">{h.address}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {searching && <span className="det">Searching…</span>}
        {note && <span className="det">{note} Type the address by hand.</span>}
      </label>
      <label>
        <span>Venue address</span>
        <input
          name="venue_address"
          value={addr}
          onChange={(e) => setAddr(e.target.value)}
          disabled={disabled}
        />
      </label>
    </>
  );
}
