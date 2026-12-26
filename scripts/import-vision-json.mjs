#!/usr/bin/env node
// Convert the old vision board data.json into SQL for D1.
//
// Usage:
//   node scripts/import-vision-json.mjs data.json --year 2027 --map satya=1,husband=2,son=3 > import.sql
//   npx wrangler d1 execute family-board --remote --file=import.sql
//
// --map links the old board ids to member ids in the new app (see Parents → Family,
// or: npx wrangler d1 execute family-board --remote --command "select id,name from members").
// The old "family" board becomes the shared family board automatically.
// Run it on a year that has no board yet, or categories will be duplicated.
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && !/^\d{4}$/.test(a) && !a.includes("="));
const get = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const year = Number(get("year") ?? 2027);
const map = Object.fromEntries((get("map") ?? "").split(",").filter(Boolean).map((p) => p.split("=")).map(([k, v]) => [k.trim(), Number(v)]));
if (!file) { console.error("Give the path to data.json"); process.exit(1); }

const raw = JSON.parse(readFileSync(file, "utf8"));
const boards = raw.boards ?? raw; // supports { boards: {...} } or { satya: {...}, ... }
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const q = (v) => (v === null || v === undefined ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);
// The old board's % is the goal's weight; completion is a separate "done" flag
const weightOf = (g) => Number(g.weight ?? g.pct ?? 0) || 0;

const out = ["-- Imported from vision board data.json"];
let cats = 0, goals = 0;
for (const [boardId, board] of Object.entries(boards)) {
  if (!board || typeof board !== "object") continue;
  const memberId = boardId === "family" ? null : map[boardId];
  if (boardId !== "family" && !memberId) { console.error(`Skipping board "${boardId}": add it to --map`); continue; }
  const list = board.cats ?? board.categories ?? [];
  list.forEach((cat, ci) => {
    const name = cat.name ?? cat.title ?? cat.label ?? `Category ${ci + 1}`;
    out.push(`INSERT INTO goal_categories (year, member_id, name, sort_order) VALUES (${year}, ${memberId ?? "NULL"}, ${q(name)}, ${ci});`);
    cats++;
    (cat.goals ?? []).forEach((g, gi) => {
      const month = g.when && MONTHS.includes(String(g.when).slice(0, 3)) ? String(g.when).slice(0, 3) : null;
      const weight = Math.max(0, Math.min(100, Math.round(weightOf(g))));
      const done = g.done ? 1 : 0;
      out.push(
        `INSERT INTO goals (category_id, text, target_month, weight, done, sort_order) VALUES ((SELECT MAX(id) FROM goal_categories), ${q(g.text ?? g.title ?? "")}, ${q(month)}, ${weight}, ${done}, ${gi});`
      );
      goals++;
      for (const [who, share] of Object.entries(g.contrib ?? {})) {
        const mid = map[who];
        const v = Math.round(Number(share) || 0);
        if (mid && v > 0) out.push(`INSERT INTO goal_contributions (goal_id, member_id, pct) VALUES ((SELECT MAX(id) FROM goals), ${mid}, ${v});`);
      }
    });
  });
}
console.log(out.join("\n"));
console.error(`Prepared ${cats} categories and ${goals} goals for ${year}.`);
