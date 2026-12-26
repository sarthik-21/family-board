import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import type { Env } from "./index";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Starting categories when a new year's board is created
const DEFAULT_CATEGORIES = {
  parent: ["Financial", "Personal", "Physical", "Emotional & mental"],
  kid: ["Personal", "Physical"],
  family: ["Time together", "Trips & adventures", "Home & routines", "Family finances"],
};

type CategoryRow = { id: number; member_id: number | null; name: string; sort_order: number };
type GoalRow = { id: number; category_id: number; text: string; target_month: string | null; weight: number; done: number; sort_order: number };
type ContribRow = { goal_id: number; member_id: number; pct: number };

async function createDefaultCategories(db: D1Database, year: number): Promise<number> {
  const { results: members } = await db.prepare("SELECT id, role FROM members").all<{ id: number; role: "parent" | "kid" }>();
  const stmt = db.prepare("INSERT INTO goal_categories (year, member_id, name, sort_order) VALUES (?, ?, ?, ?)");
  const inserts: D1PreparedStatement[] = [];
  for (const m of members) DEFAULT_CATEGORIES[m.role].forEach((name, i) => inserts.push(stmt.bind(year, m.id, name, i)));
  DEFAULT_CATEGORIES.family.forEach((name, i) => inserts.push(stmt.bind(year, null, name, i)));
  if (inserts.length) await db.batch(inserts);
  return inserts.length;
}

async function yearExists(db: D1Database, year: number): Promise<boolean> {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM goal_categories WHERE year = ?").bind(year).first<{ n: number }>();
  return !!r && r.n > 0;
}

export function goalRoutes(parentOnly: MiddlewareHandler<{ Bindings: Env }>) {
  const r = new Hono<{ Bindings: Env }>();

  // Years that have a board (for the year picker)
  r.get("/goal-years", async (c) => {
    const { results } = await c.env.DB.prepare("SELECT DISTINCT year FROM goal_categories ORDER BY year").all<{ year: number }>();
    return c.json(results.map((x) => x.year));
  });

  // Whole board for a year: categories + goals + contributions, grouped by board
  r.get("/goals/:year", async (c) => {
    const year = Number(c.req.param("year"));
    const db = c.env.DB;
    const [cats, goals, contribs] = await db.batch([
      db.prepare("SELECT id, member_id, name, sort_order FROM goal_categories WHERE year = ? ORDER BY sort_order, id").bind(year),
      db.prepare(
        `SELECT g.id, g.category_id, g.text, g.target_month, g.weight, g.done, g.sort_order
           FROM goals g JOIN goal_categories gc ON gc.id = g.category_id
          WHERE gc.year = ? ORDER BY g.sort_order, g.id`
      ).bind(year),
      db.prepare(
        `SELECT gcn.goal_id, gcn.member_id, gcn.pct
           FROM goal_contributions gcn
           JOIN goals g ON g.id = gcn.goal_id
           JOIN goal_categories gc ON gc.id = g.category_id
          WHERE gc.year = ?`
      ).bind(year),
    ]);

    const contribByGoal = new Map<number, ContribRow[]>();
    for (const x of contribs.results as ContribRow[]) {
      contribByGoal.set(x.goal_id, [...(contribByGoal.get(x.goal_id) ?? []), x]);
    }
    const goalsByCat = new Map<number, unknown[]>();
    for (const g of goals.results as GoalRow[]) {
      const contrib = (contribByGoal.get(g.id) ?? []).map(({ member_id, pct }) => ({ member_id, pct }));
      goalsByCat.set(g.category_id, [...(goalsByCat.get(g.category_id) ?? []), { ...g, contrib }]);
    }
    const categories = (cats.results as CategoryRow[]).map((cat) => ({ ...cat, goals: goalsByCat.get(cat.id) ?? [] }));
    return c.json({ year, categories });
  });

  // Create default categories for every member + family for a year
  r.post("/goals/:year/init", parentOnly, async (c) => {
    const year = Number(c.req.param("year"));
    if (!(year >= 2000 && year <= 2100)) return c.json({ error: "Invalid year" }, 400);
    if (await yearExists(c.env.DB, year)) return c.json({ error: `${year} board already exists` }, 409);
    const n = await createDefaultCategories(c.env.DB, year);
    return c.json({ ok: true, categories: n }, 201);
  });

  // Copy unfinished (not done) goals from one year into another
  r.post("/goals/:year/carry-over", parentOnly, async (c) => {
    const year = Number(c.req.param("year"));
    const from = year - 1;
    const db = c.env.DB;
    if (!(await yearExists(db, year))) await createDefaultCategories(db, year);
    const { results: oldCats } = await db.prepare("SELECT id, member_id, name, sort_order FROM goal_categories WHERE year = ?").bind(from).all<CategoryRow>();
    let copied = 0;
    for (const oc of oldCats) {
      const { results: unfinished } = await db.prepare("SELECT id, text, target_month, weight FROM goals WHERE category_id = ? AND done = 0").bind(oc.id).all<GoalRow>();
      if (!unfinished.length) continue;
      let cat = await db
        .prepare("SELECT id FROM goal_categories WHERE year = ? AND name = ? AND member_id IS ?")
        .bind(year, oc.name, oc.member_id)
        .first<{ id: number }>();
      if (!cat) {
        cat = await db
          .prepare("INSERT INTO goal_categories (year, member_id, name, sort_order) VALUES (?, ?, ?, ?) RETURNING id")
          .bind(year, oc.member_id, oc.name, oc.sort_order)
          .first<{ id: number }>();
      }
      for (const g of unfinished) {
        const ng = await db
          .prepare("INSERT INTO goals (category_id, text, target_month, weight) VALUES (?, ?, ?, ?) RETURNING id")
          .bind(cat!.id, g.text, g.target_month, g.weight)
          .first<{ id: number }>();
        await db
          .prepare("INSERT INTO goal_contributions (goal_id, member_id, pct) SELECT ?, member_id, pct FROM goal_contributions WHERE goal_id = ?")
          .bind(ng!.id, g.id)
          .run();
        copied++;
      }
    }
    return c.json({ copied });
  });

  // ----- categories -----
  r.post("/goal-categories", parentOnly, async (c) => {
    const b = await c.req.json<{ year: number; member_id: number | null; name: string }>();
    if (!b.year || !b.name?.trim()) return c.json({ error: "year and name required" }, 400);
    const row = await c.env.DB.prepare(
      `INSERT INTO goal_categories (year, member_id, name, sort_order)
       VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM goal_categories WHERE year = ?1 AND member_id IS ?2))
       RETURNING id`
    )
      .bind(b.year, b.member_id ?? null, b.name.trim())
      .first();
    return c.json(row, 201);
  });

  r.patch("/goal-categories/:id", parentOnly, async (c) => {
    const b = await c.req.json<{ name: string }>();
    if (!b.name?.trim()) return c.json({ error: "name required" }, 400);
    await c.env.DB.prepare("UPDATE goal_categories SET name = ? WHERE id = ?").bind(b.name.trim(), Number(c.req.param("id"))).run();
    return c.json({ ok: true });
  });

  r.delete("/goal-categories/:id", parentOnly, async (c) => {
    await c.env.DB.prepare("DELETE FROM goal_categories WHERE id = ?").bind(Number(c.req.param("id"))).run();
    return c.json({ ok: true });
  });

  // ----- goals -----
  r.post("/goals", parentOnly, async (c) => {
    const b = await c.req.json<{ category_id: number; text: string; target_month?: string | null; weight?: number }>();
    if (!b.category_id || !b.text?.trim()) return c.json({ error: "category_id and text required" }, 400);
    const month = b.target_month && MONTHS.includes(b.target_month) ? b.target_month : null;
    const row = await c.env.DB.prepare(
      `INSERT INTO goals (category_id, text, target_month, weight, sort_order)
       VALUES (?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM goals WHERE category_id = ?1))
       RETURNING id`
    )
      .bind(b.category_id, b.text.trim(), month, Math.max(0, Math.min(100, Math.round(Number(b.weight) || 0))))
      .first();
    return c.json(row, 201);
  });

  r.patch("/goals/:id", parentOnly, async (c) => {
    const id = Number(c.req.param("id"));
    const b = await c.req.json<{ text?: string; target_month?: string | null; weight?: number; done?: boolean }>();
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (b.text !== undefined) {
      if (!b.text.trim()) return c.json({ error: "text cannot be empty" }, 400);
      sets.push("text = ?");
      vals.push(b.text.trim());
    }
    if (b.target_month !== undefined) {
      sets.push("target_month = ?");
      vals.push(b.target_month && MONTHS.includes(b.target_month) ? b.target_month : null);
    }
    if (b.weight !== undefined) {
      sets.push("weight = ?");
      vals.push(Math.max(0, Math.min(100, Math.round(Number(b.weight) || 0))));
    }
    if (b.done !== undefined) {
      sets.push("done = ?");
      vals.push(b.done ? 1 : 0);
    }
    if (!sets.length) return c.json({ ok: true });
    sets.push("updated_at = datetime('now')");
    await c.env.DB.prepare(`UPDATE goals SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
    return c.json({ ok: true });
  });

  r.delete("/goals/:id", parentOnly, async (c) => {
    await c.env.DB.prepare("DELETE FROM goals WHERE id = ?").bind(Number(c.req.param("id"))).run();
    return c.json({ ok: true });
  });

  // Replace a family goal's contribution split, e.g. [{member_id:1,pct:50},{member_id:2,pct:30},...]
  r.put("/goals/:id/contrib", parentOnly, async (c) => {
    const id = Number(c.req.param("id"));
    const list = await c.req.json<{ member_id: number; pct: number }[]>();
    const clean = (Array.isArray(list) ? list : [])
      .map((x) => ({ member_id: Number(x.member_id), pct: Math.max(0, Math.min(100, Math.round(Number(x.pct) || 0))) }))
      .filter((x) => x.member_id && x.pct > 0);
    const total = clean.reduce((s, x) => s + x.pct, 0);
    if (total > 100) return c.json({ error: `Contributions add up to ${total}%, max is 100%` }, 400);
    const db = c.env.DB;
    const ins = db.prepare("INSERT INTO goal_contributions (goal_id, member_id, pct) VALUES (?, ?, ?)");
    await db.batch([db.prepare("DELETE FROM goal_contributions WHERE goal_id = ?").bind(id), ...clean.map((x) => ins.bind(id, x.member_id, x.pct))]);
    return c.json({ ok: true });
  });

  return r;
}
