/**
 * The morning digest: the same exception list the board shows, as text and
 * as simple HTML, for email. Pure over the data; the route fetches.
 */

import type { EngagementSummary } from "./db";
import type { SyncRunRow } from "./db-types";
import { engagementExceptions, syncExceptions, upcoming, type Exception } from "./exceptions";

export interface Digest {
  subject: string;
  text: string;
  html: string;
  reds: number;
  ambers: number;
}

const SHORT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const d = (iso: string) => SHORT.format(new Date(`${iso}T00:00:00Z`));

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function buildDigest(
  engagements: EngagementSummary[],
  sync: SyncRunRow | null,
  today: string,
  siteUrl: string,
  now = new Date(),
): Digest {
  const exceptions: Exception[] = [...syncExceptions(sync, now), ...engagementExceptions(engagements, today)];
  const cal = upcoming(engagements, today).slice(0, 8);
  const reds = exceptions.filter((e) => e.severity === "red").length;
  const ambers = exceptions.length - reds;

  const subject =
    exceptions.length === 0
      ? `Delivery board: all clear, ${cal.length} upcoming`
      : `Delivery board: ${reds} red, ${ambers} amber`;

  const lines: string[] = [];
  lines.push(subject, "");
  if (exceptions.length === 0) {
    lines.push("Nothing needs a human today.");
  } else {
    lines.push("NEEDS A HUMAN");
    for (const x of exceptions) {
      lines.push(`[${x.severity.toUpperCase()}] ${x.clientName ?? "HubSpot"}: ${x.message}`);
    }
  }
  lines.push("", "COMING UP");
  if (cal.length === 0) lines.push("No dated upcoming engagements.");
  for (const e of cal) {
    lines.push(
      `${d(e.deliveryDate!)} (${e.daysOut}d) ${e.clientName} | ${e.programName ?? e.hubspotProgram ?? "no service"} | ${e.eventCity ?? "city?"} | lead ${e.leadName ?? "unassigned"} | ${e.openTasks ?? 0} open${(e.overdueTasks ?? 0) > 0 ? `, ${e.overdueTasks} overdue` : ""}`,
    );
  }
  lines.push("", siteUrl);

  const row = (x: Exception) =>
    `<li style="padding:6px 10px;border-left:4px solid ${x.severity === "red" ? "#b3261e" : "#8a4b00"};margin:0 0 4px;background:${x.severity === "red" ? "#fbe4e4" : "#fff6e5"}">` +
    (x.engagementId
      ? `<a href="${siteUrl}/engagements/${x.engagementId}/work"><b>${esc(x.clientName ?? "")}</b></a> `
      : `<b>HubSpot</b> `) +
    esc(x.message) +
    `</li>`;

  const html =
    `<div style="font:14px/1.5 Arial,sans-serif;color:#1a1a1a;max-width:640px">` +
    `<h2 style="color:#1F3864;margin:0 0 10px">Needs a human</h2>` +
    (exceptions.length === 0
      ? `<p style="border-left:4px solid #14652c;background:#e8f5ec;padding:8px 12px">Nothing. Every active engagement has a date, a service, a lead, no overdue tasks and no late materials.</p>`
      : `<ul style="list-style:none;padding:0;margin:0 0 16px">${exceptions.map(row).join("")}</ul>`) +
    `<h2 style="color:#1F3864;margin:16px 0 10px">Coming up</h2>` +
    (cal.length === 0
      ? `<p>No dated upcoming engagements.</p>`
      : `<table style="border-collapse:collapse;width:100%">${cal
          .map(
            (e) =>
              `<tr><td style="padding:4px 8px;border-bottom:1px solid #ddd;white-space:nowrap"><b>${d(e.deliveryDate!)}</b> <span style="color:#666">${e.daysOut}d</span></td>` +
              `<td style="padding:4px 8px;border-bottom:1px solid #ddd"><a href="${siteUrl}/engagements/${e.id}/work">${esc(e.clientName)}</a><br><span style="color:#666">${esc(e.programName ?? e.hubspotProgram ?? "no service")} · ${esc(e.eventCity ?? "city?")} · lead ${esc(e.leadName ?? "unassigned")} · ${e.openTasks ?? 0} open${(e.overdueTasks ?? 0) > 0 ? `, <b>${e.overdueTasks} overdue</b>` : ""}</span></td></tr>`,
          )
          .join("")}</table>`) +
    `<p style="margin-top:16px"><a href="${siteUrl}">Open the board</a></p></div>`;

  return { subject, text: lines.join("\n"), html, reds, ambers };
}
