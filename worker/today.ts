import { localDate, localWeekday } from "./time";

export type TodayTask = { id: number; title: string; icon: string; stars: number; time_of_day: string; days: string; done: number };
export type Today = { date: string; tasks: TodayTask[]; balance: number };

/** Stars earned this month (Melbourne). Rewards are monthly goals, so giving one doesn't spend stars. */
export async function monthStars(db: D1Database, tz: string, memberId: number): Promise<number> {
  const row = await db
    .prepare("SELECT COALESCE(SUM(stars), 0) AS n FROM task_completions WHERE member_id = ?1 AND date LIKE ?2")
    .bind(memberId, `${localDate(tz).slice(0, 7)}-%`)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** A kid's tasks for today (Melbourne date) with done flags, plus stars earned this month */
export async function getToday(db: D1Database, tz: string, memberId: number): Promise<Today> {
  const date = localDate(tz);
  const weekday = String(localWeekday(tz));
  const { results } = await db
    .prepare(
      `SELECT t.id, t.title, t.icon, t.stars, t.time_of_day, t.days,
              CASE WHEN tc.id IS NULL THEN 0 ELSE 1 END AS done
         FROM tasks t
         LEFT JOIN task_completions tc ON tc.task_id = t.id AND tc.date = ?2
        WHERE t.member_id = ?1 AND t.active = 1 AND (t.end_date IS NULL OR t.end_date >= ?2)
        ORDER BY CASE t.time_of_day WHEN 'morning' THEN 0 WHEN 'afternoon' THEN 1
                 WHEN 'evening' THEN 2 ELSE 3 END, t.sort_order, t.id`
    )
    .bind(memberId, date)
    .all<TodayTask>();
  const tasks = results.filter((t) => t.days.split(",").includes(weekday));
  return { date, tasks, balance: await monthStars(db, tz, memberId) };
}
