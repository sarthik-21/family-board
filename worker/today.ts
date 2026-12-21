import { localDate, localWeekday } from "./time";

export type TodayTask = { id: number; title: string; icon: string; stars: number; time_of_day: string; days: string; done: number };
export type Today = { date: string; tasks: TodayTask[]; balance: number };

export async function starBalance(db: D1Database, memberId: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT
         COALESCE((SELECT SUM(stars) FROM task_completions WHERE member_id = ?1), 0)
       - COALESCE((SELECT SUM(cost)  FROM redemptions      WHERE member_id = ?1), 0) AS balance`
    )
    .bind(memberId)
    .first<{ balance: number }>();
  return row?.balance ?? 0;
}

/** A kid's tasks for today (Melbourne date) with done flags, plus star balance */
export async function getToday(db: D1Database, tz: string, memberId: number): Promise<Today> {
  const date = localDate(tz);
  const weekday = String(localWeekday(tz));
  const { results } = await db
    .prepare(
      `SELECT t.id, t.title, t.icon, t.stars, t.time_of_day, t.days,
              CASE WHEN tc.id IS NULL THEN 0 ELSE 1 END AS done
         FROM tasks t
         LEFT JOIN task_completions tc ON tc.task_id = t.id AND tc.date = ?2
        WHERE t.member_id = ?1 AND t.active = 1
        ORDER BY CASE t.time_of_day WHEN 'morning' THEN 0 WHEN 'afternoon' THEN 1
                 WHEN 'evening' THEN 2 ELSE 3 END, t.sort_order, t.id`
    )
    .bind(memberId, date)
    .all<TodayTask>();
  const tasks = results.filter((t) => t.days.split(",").includes(weekday));
  return { date, tasks, balance: await starBalance(db, memberId) };
}
