import { useCallback, useEffect, useState } from "react";
import { api, type CalEvent } from "./api";
import { BOARD_SUB, useSubscription } from "./live";

const DAYS_AHEAD = 14;

function dayKey(d: Date) {
  return d.toLocaleDateString("en-CA"); // YYYY-MM-DD in device time zone
}

export default function CalendarView() {
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + DAYS_AHEAD * 864e5);
    api.events(start.toISOString(), end.toISOString()).then(setEvents).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  useSubscription(BOARD_SUB, { kinds: ["EVENTS"] }, load); // live: refetch when an event is added/removed

  const days: Date[] = [];
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  for (let i = 0; i < DAYS_AHEAD; i++) days.push(new Date(base.getTime() + i * 864e5));

  const byDay = new Map<string, CalEvent[]>();
  for (const e of events) {
    const k = dayKey(new Date(e.start_at));
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  }

  return (
    <div className="calendar">
      {error && <div className="banner error">{error}</div>}
      {days.map((d, i) => {
        const list = byDay.get(dayKey(d)) ?? [];
        return (
          <div key={i} className={`cal-day ${i === 0 ? "today" : ""} ${list.length ? "" : "quiet"}`}>
            <div className="cal-date">
              <div className="dow">{i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-AU", { weekday: "short" })}</div>
              <div className="dom">{d.getDate()}</div>
              <div className="mon">{d.toLocaleDateString("en-AU", { month: "short" })}</div>
            </div>
            <div className="cal-events">
              {list.length === 0 && <span className="muted">—</span>}
              {list.map((e) => (
                <div key={e.id} className="cal-event">
                  <span className="cal-time">
                    {e.all_day ? "All day" : new Date(e.start_at).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}
                  </span>
                  <span className="cal-title">{e.title}</span>
                  {e.remind_minutes != null && <span title="Email reminder">🔔</span>}
                  {e.notes && <div className="cal-notes">{e.notes}</div>}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
