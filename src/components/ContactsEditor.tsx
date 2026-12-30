"use client";

import { useRef } from "react";

import { addContact, removeContact } from "@/lib/actions";
import type { ContactKind, EngagementContactRow } from "@/lib/db-types";
import { Feedback, useAction } from "./ActionFeedback";

const KINDS: { value: ContactKind; label: string }[] = [
  { value: "client", label: "Client" },
  { value: "venue", label: "Venue" },
  { value: "charity", label: "Charity partner" },
  { value: "crew", label: "Crew" },
  { value: "vendor", label: "Vendor" },
  { value: "other", label: "Other" },
];

/**
 * Who a contractor needs to reach, with email and phone, so nobody has to go
 * back to HubSpot. Client contacts arrive from the HubSpot pull and are
 * refreshed by it; venue, charity and vendor contacts are typed here.
 */
export function ContactsEditor({
  engagementId,
  contacts,
  isOwner,
}: {
  engagementId: string;
  contacts: EngagementContactRow[];
  isOwner: boolean;
}) {
  const add = useAction();
  const remove = useAction();
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <>
      {contacts.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Kind</th>
              <th>Organization</th>
              <th>Email</th>
              <th>Phone</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {contacts.map((c) => (
              <tr key={c.id}>
                <td>
                  {c.name}
                  {c.is_primary && <span className="tag">primary</span>}
                  {c.hubspot_contact_id && <span className="tag">HubSpot</span>}
                  {c.title && <div className="det">{c.title}</div>}
                  {c.notes && <div className="det">{c.notes}</div>}
                </td>
                <td>{KINDS.find((k) => k.value === c.kind)?.label ?? c.kind}</td>
                <td>{c.organization ?? ""}</td>
                <td>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : ""}</td>
                <td>{c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : ""}</td>
                <td>
                  {isOwner && (
                    <button
                      type="button"
                      className="linkish"
                      disabled={remove.pending}
                      onClick={() => remove.run(() => removeContact(engagementId, c.id))}
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="band">No contacts yet. The HubSpot pull adds the client&rsquo;s; add venue and charity contacts below.</p>
      )}
      <Feedback result={remove.result?.ok ? null : remove.result} pending={remove.pending} />

      <h3>Add a contact</h3>
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          add.run(async () => {
            const r = await addContact(engagementId, fd);
            if (r.ok) formRef.current?.reset();
            return r;
          });
        }}
      >
        <div className="grid">
          <label>
            <span>Name<span className="req"> required</span></span>
            <input name="name" required disabled={add.pending} />
          </label>
          <label>
            <span>Kind</span>
            <select name="kind" defaultValue="venue" disabled={add.pending}>
              {KINDS.map((k) => (
                <option key={k.value} value={k.value}>{k.label}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Organization</span>
            <input name="organization" disabled={add.pending} />
          </label>
          <label>
            <span>Title</span>
            <input name="title" disabled={add.pending} />
          </label>
          <label>
            <span>Email</span>
            <input name="email" type="email" disabled={add.pending} />
          </label>
          <label>
            <span>Phone</span>
            <input name="phone" disabled={add.pending} />
          </label>
          <label>
            <span>Notes</span>
            <input name="notes" placeholder="day-of cell, loading dock, hours" disabled={add.pending} />
          </label>
        </div>
        <button type="submit" className="secondary" disabled={add.pending}>Add contact</button>
        <Feedback result={add.result} pending={add.pending} />
      </form>
    </>
  );
}
