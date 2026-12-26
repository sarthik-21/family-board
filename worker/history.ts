import { localDate } from "./time";

export type HistoryDay = {
  date: string; // YYYY-MM-DD (Melbourne)
  done: { task_id: number; title: string; icon: string; stars: number; time_of_day: string }[];
  missed: { task_id: number; title: string; icon: string; time_of_day: string }[];
  stars: number;
};

/**
 * One kid's task history between two local dates (inclusive), newest first.
 * "Missed" uses each task's current schedule, counting only days after the task was created
 * and while it was active (soft-deleted tasks only show where they were done).
 */
export async function getHistory(db: D1Database, tz: string, memberId: number, from: string, to: string): Promise<HistoryDay[]> {
  const [{ results: done }, { results: tasks }] = await Promise.all([
    db.prepare(
      `SELECT tc.date, tc.task_id, tc.stars, t.title, t.icon, t.time_of_day
         FROM task_completions tc JOIN tasks t ON t.id = tc.task_id
        WHERE tc.member_id = ?1 AND tc.date BETWEEN ?2 AND ?3
        ORDER BY tc.completed_at`
    ).bind(memberId, from, to).all<{ date: string; task_id: number; stars: number; title: string; icon: string; time_of_day: string }>(),
    db.prepare("SELECT id, title, icon, time_of_day, days, created_at, end_date FROM tasks WHERE member_id = ? AND active = 1")
      .bind(memberId).all<{ id: number; title: string; icon: string; time_of_day: string; days: string; created_at: string; end_date: string | null }>(),
  ]);

  const today = localDate(tz);
  const days: HistoryDay[] = [];
  // Walk dates as UTC noon so DST never skips/duplicates a day
  for (let d = new Date(`${to}T12:00:00Z`); d >= new Date(`${from}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 1)) {
    const date = d.toISOString().slice(0, 10);
    if (date > today) continue;
    const weekday = String(d.getUTCDay());
    const doneToday = done.filter((x) => x.date === date);
    const doneIds = new Set(doneToday.map((x) => x.task_id));
    const missed = date === today ? [] : tasks
      .filter((t) => t.days.split(",").includes(weekday) && (!t.end_date || t.end_date >= date) && localDate(tz, new Date(`${t.created_at.replace(" ", "T")}Z`)) <= date && !doneIds.has(t.id))
      .map((t) => ({ task_id: t.id, title: t.title, icon: t.icon, time_of_day: t.time_of_day }));
    days.push({
      date,
      done: doneToday.map(({ date: _d, ...x }) => x),
      missed,
      stars: doneToday.reduce((s, x) => s + x.stars, 0),
    });
  }
  return days;
}
