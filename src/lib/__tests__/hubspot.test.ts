import { describe, expect, it } from "vitest";

import { PROGRAM_CODES, parseDeal } from "../hubspot";

describe("parseDeal", () => {
  it("reads the deal fields HubSpot returns as strings", () => {
    const d = parseDeal("379343679174", {
      dealname: "New England College of Optometry (NECO), Boston",
      amount: "5000",
      closedate: "2026-12-29T15:00:00Z",
      event_date: "2027-02-06",
      event_date_pending: "false",
      program: "operation_you_matter",
      event_city: "Boston",
      venue_name: null,
      event_start_time: "2:30 PM",
      charity_partner: "",
      attendee_count: "20",
      description: "Board of Trustees retreat.",
      hs_next_step: null,
    });
    expect(d.amount).toBe(5000);
    expect(d.eventDate).toBe("2027-02-06");
    expect(d.eventDatePending).toBe(false);
    expect(d.program).toBe("operation_you_matter");
    expect(d.eventStartTime).toBe("14:30");
    expect(d.charityPartner).toBeNull();
    expect(d.attendeeCount).toBe(20);
    expect(PROGRAM_CODES[d.program!]).toBe("OYM");
  });

  it("treats blanks and junk as unknown, never as zero or today", () => {
    const d = parseDeal("1", {
      dealname: "  ",
      amount: "",
      event_date: "soon",
      event_date_pending: "true",
      program: "",
      event_start_time: "afternoon",
      attendee_count: "about 40",
    });
    expect(d.name).toBe("Deal 1");
    expect(d.amount).toBeNull();
    expect(d.eventDate).toBeNull();
    expect(d.eventDatePending).toBe(true);
    expect(d.program).toBeNull();
    expect(d.eventStartTime).toBeNull();
    expect(d.attendeeCount).toBeNull();
  });

  it.each([
    ["13:00", "13:00"],
    ["1:00 PM", "13:00"],
    ["1pm", "13:00"],
    ["12:15 am", "00:15"],
    ["9", "09:00"],
    ["25:00", null],
  ])("parses start time %s", (input, want) => {
    expect(parseDeal("1", { event_start_time: input }).eventStartTime).toBe(want);
  });
});
