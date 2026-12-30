import { describe, expect, it } from "vitest";

import type { EngagementSummary } from "../db";
import type { SyncRunRow } from "../db-types";
import { engagementExceptions, pastDue, syncExceptions, upcoming } from "../exceptions";

const TODAY = "2026-12-30";

function eng(over: Partial<EngagementSummary> = {}): EngagementSummary {
  return {
    id: over.id ?? "e1",
    clientName: "Client",
    programName: "Build A Dream",
    hubspotProgram: "build_a_dream",
    deliveryDate: "2027-02-06",
    datePending: false,
    eventCity: "Boston",
    attendeeCount: 20,
    charityPartner: "Partner",
    charityConfirmed: true,
    leadName: "JC",
    status: "confirmed",
    hubspotDealId: "1",
    openTasks: 10,
    overdueTasks: 0,
    dueThisWeek: 0,
    materialsLate: 0,
    ...over,
  };
}

function run(over: Partial<SyncRunRow> = {}): SyncRunRow {
  return {
    id: "r",
    source: "hubspot",
    started_at: "2026-12-30T06:00:00Z",
    finished_at: "2026-12-30T06:00:10Z",
    status: "ok",
    deals_seen: 11,
    created: 0,
    updated: 11,
    skipped: 0,
    error: null,
    detail: [],
    run_by: null,
    ...over,
  };
}

describe("engagement exceptions", () => {
  it("is silent for a healthy engagement 38 days out", () => {
    expect(engagementExceptions([eng()], TODAY)).toEqual([]);
  });

  it("flags a closed deal with no date as red", () => {
    const x = engagementExceptions([eng({ deliveryDate: null, datePending: true })], TODAY);
    expect(x.map((e) => e.code)).toContain("no_date");
    expect(x.find((e) => e.code === "no_date")!.severity).toBe("red");
  });

  it("flags a program with no template and names the HubSpot value", () => {
    const x = engagementExceptions(
      [eng({ programName: null, hubspotProgram: "facilitation_workshop" })],
      TODAY,
    );
    const e = x.find((e) => e.code === "no_program")!;
    expect(e.severity).toBe("red");
    expect(e.message).toContain("facilitation_workshop");
  });

  it("flags no lead inside 45 days, red inside 21", () => {
    expect(engagementExceptions([eng({ leadName: null, deliveryDate: "2027-03-30" })], TODAY)).toEqual([]);
    const amber = engagementExceptions([eng({ leadName: null, deliveryDate: "2027-02-06" })], TODAY);
    expect(amber.find((e) => e.code === "no_lead")!.severity).toBe("amber");
    const red = engagementExceptions([eng({ leadName: null, deliveryDate: "2027-01-13" })], TODAY);
    expect(red.find((e) => e.code === "no_lead")!.severity).toBe("red");
  });

  it("flags an unconfirmed charity partner inside 30 days", () => {
    const x = engagementExceptions([eng({ charityConfirmed: false, deliveryDate: "2027-01-22" })], TODAY);
    expect(x.find((e) => e.code === "charity_unconfirmed")!.message).toContain("Partner");
  });

  it("does not demand a charity partner for Operation You Matter", () => {
    const x = engagementExceptions(
      [eng({ programName: "Operation You Matter", charityPartner: null, deliveryDate: "2027-01-13" })],
      TODAY,
    );
    expect(x.map((e) => e.code)).not.toContain("charity_unconfirmed");
  });

  it("ignores delivered, closed and cancelled engagements entirely", () => {
    const rows = ["delivered", "closed", "cancelled"].map((status, i) =>
      eng({ id: `d${i}`, status, deliveryDate: null, programName: null, leadName: null, overdueTasks: 9 }),
    );
    expect(engagementExceptions(rows, TODAY)).toEqual([]);
  });

  it("reports overdue tasks and late materials", () => {
    const x = engagementExceptions([eng({ overdueTasks: 2, materialsLate: 1 })], TODAY);
    expect(x.map((e) => e.code).sort()).toEqual(["materials_late", "tasks_overdue"]);
  });

  it("flags two events within two days as a capacity overlap, once", () => {
    const x = engagementExceptions(
      [
        eng({ id: "a", clientName: "A", deliveryDate: "2027-01-20" }),
        eng({ id: "b", clientName: "B", deliveryDate: "2027-01-22", eventCity: "Orlando" }),
        eng({ id: "c", clientName: "C", deliveryDate: "2027-02-20" }),
      ],
      TODAY,
    );
    const overlaps = x.filter((e) => e.code === "capacity_overlap");
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]!.message).toContain("B (Orlando)");
    expect(overlaps[0]!.severity).toBe("amber");
  });

  it("sorts red before amber", () => {
    const x = engagementExceptions(
      [eng({ deliveryDate: "2027-01-04", leadName: null, overdueTasks: 1 })],
      TODAY,
    );
    const sev = x.map((e) => e.severity);
    expect(sev.indexOf("amber")).toBeGreaterThanOrEqual(sev.lastIndexOf("red"));
  });
});

describe("sync exceptions", () => {
  const now = new Date("2026-12-30T12:00:00Z");
  it("says so when HubSpot has never been pulled", () => {
    expect(syncExceptions(null, now)[0]!.code).toBe("sync_never");
  });
  it("is red on failure and names the error", () => {
    const x = syncExceptions(run({ status: "failed", error: "401 from HubSpot" }), now)[0]!;
    expect(x.severity).toBe("red");
    expect(x.message).toContain("401");
  });
  it("goes stale after 36 hours", () => {
    expect(syncExceptions(run(), now)).toEqual([]);
    expect(syncExceptions(run({ started_at: "2026-12-27T06:00:00Z" }), now)[0]!.code).toBe("sync_stale");
  });
});

describe("calendar helpers", () => {
  it("orders upcoming by date with days out, and separates past-dated actives", () => {
    const rows = [
      eng({ id: "late", deliveryDate: "2026-12-02" }),
      eng({ id: "b", deliveryDate: "2027-02-06" }),
      eng({ id: "a", deliveryDate: "2027-01-13" }),
      eng({ id: "done", deliveryDate: "2026-12-02", status: "delivered" }),
    ];
    expect(upcoming(rows, TODAY).map((e) => [e.id, e.daysOut])).toEqual([["a", 14], ["b", 38]]);
    expect(pastDue(rows, TODAY).map((e) => e.id)).toEqual(["late"]);
  });
});
