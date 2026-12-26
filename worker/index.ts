import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { sendDueReminders } from "./reminders";
import { localDate } from "./time";
import { goalRoutes } from "./goals";
import { LiveHub, publish, type ChangeKind } from "./live";
import { getToday, monthStars } from "./today";
import { getHistory } from "./history";

export { LiveHub };

export type Env = {
  DB: D1Database;
  EMAIL: SendEmail;
  ASSETS: Fetcher;
  LIVE: DurableObjectNamespace<LiveHub>;
  PARENT_PIN: string;
  TZ: string;
  EMAIL_FROM: string;
  APP_URL: string;
};

const app = new Hono<{ Bindings: Env }>().basePath("/api");

// ---------- helpers ----------
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const parentOnly = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  const pin = c.req.header("x-parent-pin");
  if (!c.env.PARENT_PIN || pin !== c.env.PARENT_PIN) {
    return c.json({ error: "Parent PIN required" }, 401);
  }
  await next();
});

// Push updates to live subscribers without delaying the response
type Ctx = { env: Env; executionCtx: { waitUntil(p: Promise<unknown>): void } };
function notifyToday(c: Ctx, memberId: number) {
  c.executionCtx.waitUntil(publish(c.env, { type: "today", memberId }));
}
function notifyChange(c: Ctx, kind: ChangeKind, memberId?: number | null) {
  c.executionCtx.waitUntil(publish(c.env, { type: "change", kind, memberId }));
}

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message }, 500);
});

// ---------- public (kid tablet) ----------
app.get("/members", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, name, avatar, colour, role FROM members ORDER BY role DESC, name"
  ).all();
  return c.json(results);
});

// Today's tasks for one kid + star balance
app.get("/today/:memberId", async (c) => {
  return c.json(await getToday(c.env.DB, c.env.TZ, Number(c.req.param("memberId"))));
});

// Task history for one kid between two local dates (max ~3 months)
app.get("/history/:memberId", async (c) => {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const today = localDate(c.env.TZ);
  const to = re.test(c.req.query("to") ?? "") ? c.req.query("to")! : today;
  let from = re.test(c.req.query("from") ?? "") ? c.req.query("from")! : to;
  const min = new Date(Date.parse(`${to}T12:00:00Z`) - 92 * 864e5).toISOString().slice(0, 10);
  if (from < min) from = min;
  return c.json(await getHistory(c.env.DB, c.env.TZ, Number(c.req.param("memberId")), from, to));
});

// GraphQL subscriptions (WebSocket) -> the LiveHub Durable Object
app.get("/graphql", (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return c.text("GraphQL subscriptions only: connect with a WebSocket using the graphql-transport-ws protocol", 426);
  }
  return c.env.LIVE.get(c.env.LIVE.idFromName("family")).fetch(c.req.raw);
});

app.post("/complete/:taskId", async (c) => {
  const taskId = Number(c.req.param("taskId"));
  const task = await c.env.DB.prepare("SELECT id, member_id, stars FROM tasks WHERE id = ? AND active = 1")
    .bind(taskId)
    .first<{ id: number; member_id: number; stars: number }>();
  if (!task) return c.json({ error: "Task not found" }, 404);

  await c.env.DB.prepare(
    `INSERT INTO task_completions (task_id, member_id, date, stars) VALUES (?, ?, ?, ?)
     ON CONFLICT (task_id, date) DO NOTHING`
  )
    .bind(task.id, task.member_id, localDate(c.env.TZ), task.stars)
    .run();
  notifyToday(c, task.member_id);
  return c.json({ balance: await monthStars(c.env.DB, c.env.TZ, task.member_id) });
});

// Undo today's tick
app.delete("/complete/:taskId", async (c) => {
  const taskId = Number(c.req.param("taskId"));
  const task = await c.env.DB.prepare("SELECT member_id FROM tasks WHERE id = ?")
    .bind(taskId)
    .first<{ member_id: number }>();
  if (!task) return c.json({ error: "Task not found" }, 404);
  await c.env.DB.prepare("DELETE FROM task_completions WHERE task_id = ? AND date = ?")
    .bind(taskId, localDate(c.env.TZ))
    .run();
  notifyToday(c, task.member_id);
  return c.json({ balance: await monthStars(c.env.DB, c.env.TZ, task.member_id) });
});

app.get("/rewards", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, title, icon, cost FROM rewards WHERE active = 1 ORDER BY cost"
  ).all();
  return c.json(results);
});

app.get("/events", async (c) => {
  const from = c.req.query("from") ?? new Date().toISOString();
  const to = c.req.query("to") ?? new Date(Date.now() + 14 * 864e5).toISOString();
  const { results } = await c.env.DB.prepare(
    `SELECT e.id, e.title, e.notes, e.start_at, e.end_at, e.all_day, e.remind_minutes, e.reminder_sent_at, e.series_id, e.repeat,
            (SELECT GROUP_CONCAT(member_id) FROM event_reminder_recipients r WHERE r.event_id = e.id) AS remind_to
       FROM events e WHERE e.start_at >= ? AND e.start_at < ? ORDER BY e.start_at`
  )
    .bind(from, to)
    .all();
  return c.json(results);
});

// ---------- parent (PIN) ----------
app.post("/pin/check", parentOnly, (c) => c.json({ ok: true }));

app.get("/admin/members", parentOnly, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM members ORDER BY role DESC, name").all();
  return c.json(results);
});

app.post("/members", parentOnly, async (c) => {
  const b = await c.req.json<{ name: string; avatar?: string; colour?: string; role: string; email?: string }>();
  if (!b.name || !["parent", "kid"].includes(b.role)) return c.json({ error: "name and role required" }, 400);
  const r = await c.env.DB.prepare(
    "INSERT INTO members (name, avatar, colour, role, email) VALUES (?, ?, ?, ?, ?) RETURNING id"
  )
    .bind(b.name, b.avatar || "🙂", b.colour || "#6c8cff", b.role, b.email || null)
    .first();
  notifyChange(c, "MEMBERS");
  return c.json(r, 201);
});

app.patch("/members/:id", parentOnly, async (c) => {
  const b = await c.req.json<{ email?: string | null; colour?: string; name?: string; avatar?: string }>();
  const sets: string[] = [];
  const vals: (string | null)[] = [];
  if ("email" in b) {
    const email = b.email?.trim() || null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.json({ error: "That email doesn't look right" }, 400);
    sets.push("email = ?"); vals.push(email);
  }
  for (const k of ["colour", "name", "avatar"] as const) if (b[k]?.trim()) { sets.push(`${k} = ?`); vals.push(b[k]!.trim()); }
  if (!sets.length) return c.json({ ok: true });
  await c.env.DB.prepare(`UPDATE members SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, Number(c.req.param("id"))).run();
  notifyChange(c, "MEMBERS");
  return c.json({ ok: true });
});

app.delete("/members/:id", parentOnly, async (c) => {
  await c.env.DB.prepare("DELETE FROM members WHERE id = ?").bind(Number(c.req.param("id"))).run();
  notifyChange(c, "MEMBERS");
  return c.json({ ok: true });
});

app.get("/admin/tasks", parentOnly, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT t.*, m.name AS member_name FROM tasks t JOIN members m ON m.id = t.member_id
      WHERE t.active = 1 ORDER BY m.name, t.time_of_day, t.sort_order`
  ).all();
  return c.json(results);
});

app.post("/tasks", parentOnly, async (c) => {
  const b = await c.req.json<{
    member_id: number; title: string; icon?: string; stars?: number; days?: string; time_of_day?: string; end_date?: string | null;
  }>();
  if (!b.member_id || !b.title) return c.json({ error: "member_id and title required" }, 400);
  const r = await c.env.DB.prepare(
    `INSERT INTO tasks (member_id, title, icon, stars, days, time_of_day, end_date) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`
  )
    .bind(b.member_id, b.title, b.icon || "⭐", b.stars ?? 1, b.days || "0,1,2,3,4,5,6", b.time_of_day || "anytime", isDate(b.end_date) ? b.end_date : null)
    .first();
  notifyToday(c, b.member_id);
  notifyChange(c, "TASKS", b.member_id);
  return c.json(r, 201);
});

app.patch("/tasks/:id", parentOnly, async (c) => {
  const id = Number(c.req.param("id"));
  const b = await c.req.json<{ member_id?: number; title?: string; icon?: string; stars?: number; days?: string; time_of_day?: string; end_date?: string | null }>();
  const old = await c.env.DB.prepare("SELECT member_id FROM tasks WHERE id = ? AND active = 1").bind(id).first<{ member_id: number }>();
  if (!old) return c.json({ error: "Task not found" }, 404);
  if (b.title !== undefined && !b.title.trim()) return c.json({ error: "title required" }, 400);
  if (b.days !== undefined && !/^[0-6](,[0-6])*$/.test(b.days)) return c.json({ error: "pick at least one day" }, 400);
  if (b.time_of_day !== undefined && !["morning", "afternoon", "evening", "anytime"].includes(b.time_of_day)) return c.json({ error: "bad time of day" }, 400);
  const sets: string[] = [];
  const vals: (string | number)[] = [];
  for (const k of ["member_id", "title", "icon", "stars", "days", "time_of_day"] as const) {
    const v = b[k];
    if (v !== undefined) { sets.push(`${k} = ?`); vals.push(typeof v === "string" ? v.trim() : v); }
  }
  if (b.end_date !== undefined) { sets.push("end_date = ?"); vals.push(isDate(b.end_date) ? b.end_date : (null as unknown as string)); }
  if (sets.length) await c.env.DB.prepare(`UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
  for (const m of new Set([old.member_id, b.member_id ?? old.member_id])) { notifyToday(c, m); notifyChange(c, "TASKS", m); }
  return c.json({ ok: true });
});

// Soft delete keeps star history intact
app.delete("/tasks/:id", parentOnly, async (c) => {
  const t = await c.env.DB.prepare("UPDATE tasks SET active = 0 WHERE id = ? RETURNING member_id")
    .bind(Number(c.req.param("id")))
    .first<{ member_id: number }>();
  if (t) {
    notifyToday(c, t.member_id);
    notifyChange(c, "TASKS", t.member_id);
  }
  return c.json({ ok: true });
});

app.post("/rewards", parentOnly, async (c) => {
  const b = await c.req.json<{ title: string; icon?: string; cost: number }>();
  if (!b.title || !(b.cost > 0)) return c.json({ error: "title and cost required" }, 400);
  const r = await c.env.DB.prepare("INSERT INTO rewards (title, icon, cost) VALUES (?, ?, ?) RETURNING id")
    .bind(b.title, b.icon || "🎁", b.cost)
    .first();
  notifyChange(c, "REWARDS");
  return c.json(r, 201);
});

app.delete("/rewards/:id", parentOnly, async (c) => {
  await c.env.DB.prepare("UPDATE rewards SET active = 0 WHERE id = ?").bind(Number(c.req.param("id"))).run();
  notifyChange(c, "REWARDS");
  return c.json({ ok: true });
});

// Monthly rewards: each kid's stars this month + which rewards are already given
app.get("/admin/rewards-progress", parentOnly, async (c) => {
  const month = localDate(c.env.TZ).slice(0, 7);
  const db = c.env.DB;
  const [{ results: kids }, { results: given }] = await Promise.all([
    db.prepare(
      `SELECT m.id, m.name, m.avatar, m.colour,
              COALESCE((SELECT SUM(stars) FROM task_completions tc WHERE tc.member_id = m.id AND tc.date LIKE ?1), 0) AS stars
         FROM members m WHERE m.role = 'kid' ORDER BY m.name`
    ).bind(`${month}-%`).all<{ id: number; name: string; avatar: string; colour: string; stars: number }>(),
    db.prepare("SELECT reward_id, member_id FROM redemptions WHERE month = ?").bind(month).all<{ reward_id: number; member_id: number }>(),
  ]);
  return c.json({ month, kids: kids.map((k) => ({ ...k, given: given.filter((g) => g.member_id === k.id).map((g) => g.reward_id) })) });
});

app.post("/redeem", parentOnly, async (c) => {
  const b = await c.req.json<{ member_id: number; reward_id: number }>();
  const reward = await c.env.DB.prepare("SELECT id, cost FROM rewards WHERE id = ? AND active = 1")
    .bind(b.reward_id)
    .first<{ id: number; cost: number }>();
  if (!reward) return c.json({ error: "Reward not found" }, 404);
  const stars = await monthStars(c.env.DB, c.env.TZ, b.member_id);
  if (stars < reward.cost) return c.json({ error: "Not enough stars this month yet" }, 400);
  const month = localDate(c.env.TZ).slice(0, 7);
  const r = await c.env.DB.prepare(
    "INSERT INTO redemptions (reward_id, member_id, cost, month) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING"
  ).bind(reward.id, b.member_id, reward.cost, month).run();
  if (!r.meta.changes) return c.json({ error: "Already given this month" }, 409);
  notifyChange(c, "REWARDS");
  return c.json({ ok: true });
});

// Undo "given" for this month
app.delete("/redeem", parentOnly, async (c) => {
  const b = await c.req.json<{ member_id: number; reward_id: number }>();
  await c.env.DB.prepare("DELETE FROM redemptions WHERE reward_id = ? AND member_id = ? AND month = ?")
    .bind(b.reward_id, b.member_id, localDate(c.env.TZ).slice(0, 7)).run();
  notifyChange(c, "REWARDS");
  return c.json({ ok: true });
});

type EventBody = {
  title: string; notes?: string; start_at: string; all_day?: boolean; remind_minutes?: number | null; remind_to?: number[];
  // Recurring: the client expands the rule into local-time occurrences (keeps DST right) and sends them all
  occurrences?: string[]; repeat?: unknown;
};
const MAX_OCCURRENCES = 400;

function cleanEvent(b: EventBody) {
  if (!b.title?.trim() || !b.start_at || isNaN(Date.parse(b.start_at))) return null;
  const starts = (b.occurrences?.length ? b.occurrences : [b.start_at]).filter((x) => !isNaN(Date.parse(x)));
  if (!starts.length || starts.length > MAX_OCCURRENCES) return null;
  return {
    title: b.title.trim(),
    notes: b.notes?.trim() || null,
    all_day: b.all_day ? 1 : 0,
    remind: b.remind_minutes ?? null,
    to: b.remind_minutes != null && Array.isArray(b.remind_to) ? b.remind_to.filter(Number.isInteger) : [],
    starts: [...new Set(starts.map((x) => new Date(x).toISOString()))].sort(),
    repeat: starts.length > 1 && b.repeat ? JSON.stringify(b.repeat) : null,
  };
}

// Insert one event or a whole recurring series (one row per occurrence, shared series_id)
async function insertEvents(db: D1Database, e: NonNullable<ReturnType<typeof cleanEvent>>, seriesId: string | null) {
  const ins = db.prepare(
    `INSERT INTO events (title, notes, start_at, all_day, remind_minutes, series_id, repeat)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`
  );
  const rows = await db.batch<{ id: number }>(e.starts.map((st) => ins.bind(e.title, e.notes, st, e.all_day, e.remind, seriesId, e.repeat)));
  const ids = rows.map((r) => r.results[0].id);
  if (e.to.length) {
    const rec = db.prepare("INSERT OR IGNORE INTO event_reminder_recipients (event_id, member_id) VALUES (?, ?)");
    await db.batch(ids.flatMap((id) => e.to.map((m) => rec.bind(id, m))));
  }
  return ids;
}

app.post("/events", parentOnly, async (c) => {
  const e = cleanEvent(await c.req.json<EventBody>());
  if (!e) return c.json({ error: `title and a valid date required (max ${MAX_OCCURRENCES} repeats)` }, 400);
  const ids = await insertEvents(c.env.DB, e, e.starts.length > 1 ? crypto.randomUUID() : null);
  notifyChange(c, "EVENTS");
  return c.json({ id: ids[0], count: ids.length }, 201);
});

// scope=one (default): just this event. scope=series: this and all later events in its series are replaced.
app.patch("/events/:id", parentOnly, async (c) => {
  const id = Number(c.req.param("id"));
  const scope = c.req.query("scope") === "series" ? "series" : "one";
  const e = cleanEvent(await c.req.json<EventBody>());
  if (!e) return c.json({ error: `title and a valid date required (max ${MAX_OCCURRENCES} repeats)` }, 400);
  const db = c.env.DB;
  const cur = await db.prepare("SELECT series_id, start_at FROM events WHERE id = ?").bind(id).first<{ series_id: string | null; start_at: string }>();
  if (!cur) return c.json({ error: "Event not found" }, 404);

  if (scope === "series" || e.starts.length > 1) {
    // Replace this occurrence (and, for a series, every later one) with the new rule's occurrences
    if (scope === "series" && cur.series_id) {
      await db.prepare("DELETE FROM events WHERE series_id = ? AND start_at >= ?").bind(cur.series_id, cur.start_at).run();
    } else {
      await db.prepare("DELETE FROM events WHERE id = ?").bind(id).run();
    }
    const keepSeries = scope === "series" && cur.series_id ? cur.series_id : null;
    const ids = await insertEvents(db, e, e.starts.length > 1 ? (keepSeries ?? crypto.randomUUID()) : keepSeries);
    notifyChange(c, "EVENTS");
    return c.json({ ok: true, id: ids[0], count: ids.length });
  }

  // Single occurrence edit; it stays in its series but keeps its own changes. Any edit re-arms the reminder.
  const rec = db.prepare("INSERT OR IGNORE INTO event_reminder_recipients (event_id, member_id) VALUES (?, ?)");
  await db.batch([
    db.prepare(
      `UPDATE events SET title = ?, notes = ?, start_at = ?, all_day = ?, remind_minutes = ?,
              reminder_sent_at = NULL, reminder_attempts = 0 WHERE id = ?`
    ).bind(e.title, e.notes, e.starts[0], e.all_day, e.remind, id),
    db.prepare("DELETE FROM event_reminder_recipients WHERE event_id = ?").bind(id),
    ...e.to.map((m) => rec.bind(id, m)),
  ]);
  notifyChange(c, "EVENTS");
  return c.json({ ok: true, id, count: 1 });
});

// scope=series deletes this and every later occurrence
app.delete("/events/:id", parentOnly, async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  if (c.req.query("scope") === "series") {
    const cur = await db.prepare("SELECT series_id, start_at FROM events WHERE id = ?").bind(id).first<{ series_id: string | null; start_at: string }>();
    if (cur?.series_id) await db.prepare("DELETE FROM events WHERE series_id = ? AND start_at >= ?").bind(cur.series_id, cur.start_at).run();
    else await db.prepare("DELETE FROM events WHERE id = ?").bind(id).run();
  } else {
    await db.prepare("DELETE FROM events WHERE id = ?").bind(id).run();
  }
  notifyChange(c, "EVENTS");
  return c.json({ ok: true });
});

// ---------- day breakdown (ideal 24h day per member, per day type) ----------
type DayBlock = { key: string; label: string; icon: string; hours: number; colour: string; fixed?: boolean; dev?: boolean };
type DayPart = { blocks: DayBlock[]; dev: { name: string; hours: number }[] };
type DayKind = "weekday" | "saturday" | "sunday";
type DayPlan = Record<DayKind, DayPart>;
const DAY_KINDS: DayKind[] = ["weekday", "saturday", "sunday"];
const SLEEP: DayBlock = { key: "sleep", label: "Sleep", icon: "😴", hours: 8, colour: "#5a63c4", fixed: true };
const DEFAULT_DAY: DayPlan = {
  // Mon–Fri: 8 sleep + 4 free/errands are non-negotiable; 8 office; 4 development toward goals
  weekday: { blocks: [
    SLEEP,
    { key: "free", label: "Free time & errands", icon: "🧺", hours: 4, colour: "#4fa86a", fixed: true },
    { key: "office", label: "Office job", icon: "💼", hours: 8, colour: "#3f8fc9" },
    { key: "dev", label: "Development", icon: "🌱", hours: 4, colour: "#e07a5f", dev: true },
  ], dev: [] },
  // Saturday is a goal day: the 8 work hours become improvement time, the rest is free
  saturday: { blocks: [
    SLEEP,
    { key: "improve", label: "Improvement (goal day)", icon: "🎯", hours: 8, colour: "#e07a5f", dev: true },
    { key: "free", label: "Free time", icon: "🧺", hours: 8, colour: "#4fa86a" },
  ], dev: [] },
  // Sunday is completely free: sleep, relax, shop nearby
  sunday: { blocks: [
    SLEEP,
    { key: "free", label: "Relax & shop nearby", icon: "🛍️", hours: 16, colour: "#4fa86a" },
  ], dev: [] },
};
const hrs = (v: unknown) => Math.max(0, Math.min(24, Math.round((Number(v) || 0) * 4) / 4)); // quarter hours

function cleanPart(x: Partial<DayPart> | undefined, fallback: DayPart): DayPart | string {
  if (!x || !Array.isArray(x.blocks)) return fallback;
  if (!x.blocks.length || x.blocks.length > 12) return "1–12 blocks per day";
  const part: DayPart = {
    blocks: x.blocks.map((b, i) => ({
      key: String(b.key || `b${i}`).slice(0, 24),
      label: String(b.label || "Block").trim().slice(0, 40),
      icon: String(b.icon || "⏱️").slice(0, 8),
      hours: hrs(b.hours),
      colour: /^#[0-9a-f]{6}$/i.test(b.colour) ? b.colour : "#8f74c9",
      fixed: !!b.fixed,
      dev: !!b.dev,
    })),
    dev: (Array.isArray(x.dev) ? x.dev : []).filter((d) => d?.name).map((d) => ({ name: String(d.name).slice(0, 60), hours: hrs(d.hours) })).filter((d) => d.hours > 0),
  };
  const total = part.blocks.reduce((t, b) => t + b.hours, 0);
  if (total > 24) return `That's ${total}h — a day only has 24`;
  const devHours = part.blocks.filter((b) => b.dev).reduce((t, b) => t + b.hours, 0);
  if (part.dev.reduce((t, d) => t + d.hours, 0) > devHours) return `Goal time is more than the ${devHours}h of development time`;
  return part;
}

app.get("/day-plans/:memberId", async (c) => {
  const row = await c.env.DB.prepare("SELECT plan FROM day_plans WHERE member_id = ?").bind(Number(c.req.param("memberId"))).first<{ plan: string }>();
  const saved = row ? (JSON.parse(row.plan) as Partial<DayPlan>) : {};
  return c.json(Object.fromEntries(DAY_KINDS.map((k) => [k, saved[k] ?? DEFAULT_DAY[k]])));
});

app.put("/day-plans/:memberId", parentOnly, async (c) => {
  const b = await c.req.json<Partial<DayPlan>>();
  const plan = {} as DayPlan;
  for (const k of DAY_KINDS) {
    const r = cleanPart(b[k], DEFAULT_DAY[k]);
    if (typeof r === "string") return c.json({ error: `${k === "weekday" ? "Mon–Fri" : k[0].toUpperCase() + k.slice(1)}: ${r}` }, 400);
    plan[k] = r;
  }
  await c.env.DB.prepare(
    `INSERT INTO day_plans (member_id, plan) VALUES (?, ?)
     ON CONFLICT (member_id) DO UPDATE SET plan = excluded.plan, updated_at = datetime('now')`
  ).bind(Number(c.req.param("memberId")), JSON.stringify(plan)).run();
  notifyChange(c, "GOALS");
  return c.json(plan);
});

// ---------- yearly goals / vision board ----------
const goalsChanged = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) notifyChange(c, "GOALS");
});
for (const path of ["/goals", "/goals/*", "/goal-categories", "/goal-categories/*"]) app.use(path, goalsChanged);
app.route("/", goalRoutes(parentOnly));

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(sendDueReminders(env));
    // after Melbourne midnight, push the new day's tasks to open tablets
    ctx.waitUntil(env.LIVE.get(env.LIVE.idFromName("family")).rollover());
  },
} satisfies ExportedHandler<Env>;
