"use client";

import { useRef } from "react";

import { addMaterial, removeMaterial, saveMaterial } from "@/lib/actions";
import type { EngagementMaterialRow, MaterialState } from "@/lib/db-types";
import { Feedback, useAction } from "./ActionFeedback";

const STATES: { value: MaterialState; label: string }[] = [
  { value: "needed", label: "Needed" },
  { value: "ordered", label: "Ordered" },
  { value: "shipped", label: "Shipped" },
  { value: "arrived", label: "Arrived" },
  { value: "packed", label: "Packed" },
  { value: "on_site", label: "On site" },
  { value: "na", label: "N/A" },
];

const IN_HAND = new Set<MaterialState>(["arrived", "packed", "on_site", "na"]);

function flag(m: EngagementMaterialRow, today: string, weekOut: string): "" | "LATE" | "SOON" {
  if (IN_HAND.has(m.state) || !m.needed_by) return "";
  if (m.needed_by < today) return "LATE";
  if (m.state === "needed" && m.needed_by <= weekOut) return "SOON";
  return "";
}

function MaterialRow({
  engagementId,
  m,
  today,
  weekOut,
  canDelete,
}: {
  engagementId: string;
  m: EngagementMaterialRow;
  today: string;
  weekOut: string;
  canDelete: boolean;
}) {
  const save = useAction();
  const remove = useAction();
  const mark = flag(m, today, weekOut);
  const formId = `material-${m.id}`;

  return (
    <>
      <tr className={mark === "LATE" ? "row-overdue" : mark === "SOON" ? "row-soon" : ""}>
        <td>
          <strong>{m.item}</strong>
          {m.source_key && <span className="tag">from template</span>}
          {m.note && <div className="det">{m.note}</div>}
        </td>
        <td>
          <input form={formId} name="quantity" className="num" inputMode="decimal" defaultValue={m.quantity ?? ""} aria-label={`Quantity of ${m.item}`} style={{ width: 70 }} />
        </td>
        <td>
          <select form={formId} name="state" defaultValue={m.state} aria-label={`State of ${m.item}`}>
            {STATES.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </td>
        <td>
          <input form={formId} type="date" name="needed_by" defaultValue={m.needed_by ?? ""} aria-label={`Needed by for ${m.item}`} />
        </td>
        <td>
          <input form={formId} name="vendor" defaultValue={m.vendor ?? ""} placeholder="vendor" aria-label={`Vendor for ${m.item}`} />
          <input form={formId} type="date" name="order_date" defaultValue={m.order_date ?? ""} aria-label={`Order date for ${m.item}`} style={{ marginTop: 4 }} />
        </td>
        <td>
          <input form={formId} name="carrier" defaultValue={m.carrier ?? ""} placeholder="carrier" aria-label={`Carrier for ${m.item}`} />
          <input form={formId} name="tracking_number" defaultValue={m.tracking_number ?? ""} placeholder="tracking #" aria-label={`Tracking number for ${m.item}`} style={{ marginTop: 4 }} />
          {m.tracking_url ? (
            <div className="det"><a href={m.tracking_url} target="_blank" rel="noreferrer">track</a></div>
          ) : null}
          <input form={formId} name="tracking_url" defaultValue={m.tracking_url ?? ""} placeholder="tracking link" aria-label={`Tracking link for ${m.item}`} style={{ marginTop: 4 }} />
        </td>
        <td>
          <input form={formId} name="cost" className="num" inputMode="decimal" defaultValue={m.cost ?? ""} aria-label={`Cost of ${m.item}`} style={{ width: 90 }} />
        </td>
        <td className="ctr">
          <strong>{mark}</strong>
        </td>
        <td>
          <form
            id={formId}
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              save.run(() => saveMaterial(engagementId, m.id, fd));
            }}
          >
            <input type="hidden" name="unit" value={m.unit ?? ""} />
            <input type="hidden" name="note" value={m.note ?? ""} />
            <button type="submit" className="secondary" disabled={save.pending}>Save</button>
          </form>
          {canDelete && (
            <button
              type="button"
              className="linkish"
              disabled={remove.pending}
              onClick={() => remove.run(() => removeMaterial(engagementId, m.id))}
              style={{ marginTop: 6 }}
            >
              Remove
            </button>
          )}
          <Feedback result={save.result?.ok ? null : save.result} pending={save.pending} />
          <Feedback result={remove.result?.ok ? null : remove.result} pending={remove.pending} />
        </td>
      </tr>
    </>
  );
}

/**
 * Every physical thing the delivery needs, one row each, with its own state.
 * Template rows carry the computed quantity; a coordinator adds the rest
 * (signage, a specific client's swag, a rental). The dashboard reads the state
 * and needed-by date, so saving here is what clears the exception.
 */
export function MaterialsEditor({
  engagementId,
  materials,
  today,
  isOwner,
}: {
  engagementId: string;
  materials: EngagementMaterialRow[];
  today: string;
  isOwner: boolean;
}) {
  const add = useAction();
  const formRef = useRef<HTMLFormElement>(null);
  const soon = new Date(`${today}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + 7);
  const weekOut = soon.toISOString().slice(0, 10);

  const inHand = materials.filter((m) => IN_HAND.has(m.state)).length;
  const late = materials.filter((m) => flag(m, today, weekOut) === "LATE").length;

  return (
    <>
      {materials.length > 0 && (
        <>
          <p className={late > 0 ? "warn" : "band"}>
            <strong>{inHand} of {materials.length} in hand</strong>
            {late > 0 && <> &middot; <strong>{late} late</strong></>}
            {" "}&middot; Needed-by defaults to two weeks before the event. Move it if a vendor needs longer.
          </p>
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Qty</th>
                <th>State</th>
                <th>Needed by</th>
                <th>Vendor / ordered</th>
                <th>Shipment</th>
                <th>Cost</th>
                <th className="ctr">Flag</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {materials.map((m) => (
                <MaterialRow
                  key={m.id}
                  engagementId={engagementId}
                  m={m}
                  today={today}
                  weekOut={weekOut}
                  canDelete={isOwner}
                />
              ))}
            </tbody>
          </table>
        </>
      )}

      <h3>Add a material line</h3>
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          add.run(async () => {
            const r = await addMaterial(engagementId, fd);
            if (r.ok) formRef.current?.reset();
            return r;
          });
        }}
      >
        <div className="grid">
          <label>
            <span>Item<span className="req"> required</span></span>
            <input name="item" required disabled={add.pending} />
          </label>
          <label>
            <span>Quantity</span>
            <input name="quantity" className="num" inputMode="decimal" disabled={add.pending} />
          </label>
          <label>
            <span>Unit</span>
            <input name="unit" placeholder="each, box, case" disabled={add.pending} />
          </label>
          <label>
            <span>Vendor</span>
            <input name="vendor" disabled={add.pending} />
          </label>
          <label>
            <span>Needed by</span>
            <input type="date" name="needed_by" disabled={add.pending} />
          </label>
          <label>
            <span>Note</span>
            <input name="note" disabled={add.pending} />
          </label>
        </div>
        <button type="submit" className="secondary" disabled={add.pending}>Add material</button>
        <Feedback result={add.result} pending={add.pending} />
      </form>
    </>
  );
}
