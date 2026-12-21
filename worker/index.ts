import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { sendDueReminders } from "./reminders";
import { localDate } from "./time";
import { goalRoutes } from "./goals";
import { LiveHub, publish, type ChangeKind } from "./live";
import { getToday, starBalance } from "./today";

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
  return c.json({ balance: await starBalance(c.env.DB, task.member_id) });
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
  return c.json({ balance: await starBalance(c.env.DB, task.member_id) });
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
    `SELECT id, title, notes, start_at, end_at, all_day, remind_minutes, reminder_sent_at
       FROM events WHERE start_at >= ? AND start_at < ? ORDER BY start_at`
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
    member_id: number; title: string; icon?: string; stars?: number; days?: string; time_of_day?: string;
  }>();
  if (!b.member_id || !b.title) return c.json({ error: "member_id and title required" }, 400);
  const r = await c.env.DB.prepare(
    `INSERT INTO tasks (member_id, title, icon, stars, days, time_of_day) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`
  )
    .bind(b.member_id, b.title, b.icon || "⭐", b.stars ?? 1, b.days || "0,1,2,3,4,5,6", b.time_of_day || "anytime")
    .first();
  notifyToday(c, b.member_id);
  notifyChange(c, "TASKS", b.member_id);
  return c.json(r, 201);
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

app.post("/redeem", parentOnly, async (c) => {
  const b = await c.req.json<{ member_id: number; reward_id: number }>();
  const reward = await c.env.DB.prepare("SELECT id, cost FROM rewards WHERE id = ? AND active = 1")
    .bind(b.reward_id)
    .first<{ id: number; cost: number }>();
  if (!reward) return c.json({ error: "Reward not found" }, 404);
  const balance = await starBalance(c.env.DB, b.member_id);
  if (balance < reward.cost) return c.json({ error: "Not enough stars yet" }, 400);
  await c.env.DB.prepare("INSERT INTO redemptions (reward_id, member_id, cost) VALUES (?, ?, ?)")
    .bind(reward.id, b.member_id, reward.cost)
    .run();
  notifyToday(c, b.member_id);
  return c.json({ balance: balance - reward.cost });
});

app.post("/events", parentOnly, async (c) => {
  const b = await c.req.json<{
    title: string; notes?: string; start_at: string; end_at?: string; all_day?: boolean; remind_minutes?: number | null;
  }>();
  if (!b.title || !b.start_at || isNaN(Date.parse(b.start_at))) return c.json({ error: "title and start_at required" }, 400);
  const r = await c.env.DB.prepare(
    `INSERT INTO events (title, notes, start_at, end_at, all_day, remind_minutes)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING id`
  )
    .bind(
      b.title,
      b.notes || null,
      new Date(b.start_at).toISOString(),
      b.end_at ? new Date(b.end_at).toISOString() : null,
      b.all_day ? 1 : 0,
      b.remind_minutes ?? null
    )
    .first();
  notifyChange(c, "EVENTS");
  return c.json(r, 201);
});

app.delete("/events/:id", parentOnly, async (c) => {
  await c.env.DB.prepare("DELETE FROM events WHERE id = ?").bind(Number(c.req.param("id"))).run();
  notifyChange(c, "EVENTS");
  return c.json({ ok: true });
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
