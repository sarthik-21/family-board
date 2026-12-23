import { EmailMessage } from "cloudflare:email";
import type { Env } from "./index";
import { formatLocal } from "./time";

type DueEvent = {
  id: number;
  title: string;
  notes: string | null;
  start_at: string;
  all_day: number;
  remind_minutes: number;
  reminder_attempts: number;
};

const MAX_ATTEMPTS = 3;

/**
 * Runs from the cron trigger. Finds events whose reminder time has passed,
 * emails the members picked for it (or every parent with an email), then marks the event as sent
 * so it is never sent twice.
 */
export async function sendDueReminders(env: Env): Promise<void> {
  const { results: due } = await env.DB.prepare(
    `SELECT id, title, notes, start_at, all_day, remind_minutes, reminder_attempts
       FROM events
      WHERE remind_minutes IS NOT NULL
        AND reminder_sent_at IS NULL
        AND reminder_attempts < ?1
        AND datetime(start_at, '-' || remind_minutes || ' minutes') <= datetime('now')
        AND datetime(start_at) > datetime('now', '-1 day')`
  )
    .bind(MAX_ATTEMPTS)
    .all<DueEvent>();

  if (!due.length) return;

  const { results: parents } = await env.DB.prepare(
    "SELECT email FROM members WHERE role = 'parent' AND email IS NOT NULL AND email != ''"
  ).all<{ email: string }>();
  const picked = env.DB.prepare(
    `SELECT m.email FROM event_reminder_recipients r JOIN members m ON m.id = r.member_id
      WHERE r.event_id = ? AND m.email IS NOT NULL AND m.email != ''`
  );

  for (const ev of due) {
    // Chosen members for this event; events without a choice go to every parent
    const { results: chosen } = await picked.bind(ev.id).all<{ email: string }>();
    const recipients = [...new Set((chosen.length ? chosen : parents).map((p) => p.email))];
    if (!recipients.length) {
      console.warn(`Reminder due for event ${ev.id} but nobody has an email`);
      continue;
    }
    try {
      for (const to of recipients) {
        await env.EMAIL.send(new EmailMessage(env.EMAIL_FROM, to, buildMime(env, to, ev)));
      }
      await env.DB.prepare("UPDATE events SET reminder_sent_at = datetime('now') WHERE id = ?").bind(ev.id).run();
      console.log(`Reminder sent for event ${ev.id}`);
    } catch (err) {
      console.error(`Reminder failed for event ${ev.id}`, err);
      await env.DB.prepare("UPDATE events SET reminder_attempts = reminder_attempts + 1 WHERE id = ?")
        .bind(ev.id)
        .run();
    }
  }
}

function encodeHeader(s: string): string {
  // RFC 2047 so emoji / non-ASCII titles survive in the subject line
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return `=?UTF-8?B?${btoa(bin)}?=`;
}

function buildMime(env: Env, to: string, ev: DueEvent): string {
  const when = formatLocal(env.TZ, ev.start_at, !!ev.all_day);
  const domain = env.EMAIL_FROM.split("@")[1] ?? "localhost";
  const body = [
    `Reminder: ${ev.title}`,
    `When: ${when}`,
    ev.notes ? `Notes: ${ev.notes}` : "",
    "",
    `Open the board: ${env.APP_URL}`,
  ]
    .filter((l, i, a) => l !== "" || a[i - 1] !== "")
    .join("\r\n");

  return [
    `From: ${encodeHeader("Family Board")} <${env.EMAIL_FROM}>`,
    `To: <${to}>`,
    `Subject: ${encodeHeader(`⏰ ${ev.title} — ${when}`)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    body,
  ].join("\r\n");
}
