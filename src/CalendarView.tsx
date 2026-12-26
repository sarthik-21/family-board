import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type CalEvent } from "./api";
import { BOARD_SUB, useSubscription } from "./live";

type Mode = "day" | "week" | "month";
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const dayKey = (d: Date) => d.toLocaleDateString("en-CA"); // YYYY-MM-DD in device time zone
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7)); // Monday
const timeOf = (e: CalEvent) => (e.all_day ? "All day" : new Date(e.start_at).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }));

// Visible date range [from, to) for a mode around an anchor date
function rangeFor(mode: Mode, anchor: Date): [Date, Date] {
  if (mode === "day") return [startOfDay(anchor), addDays(startOfDay(anchor), 1)];
  if (mode === "week") { const s = startOfWeek(anchor); return [s, addDays(s, 7)]; }
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  return [startOfWeek(first), addDays(startOfWeek(last), 7)];
}

function titleFor(mode: Mode, anchor: Date) {
  if (mode === "month") return anchor.toLocaleDateString("en-AU", { month: "long", year: "numeric" });
  if (mode === "day") return anchor.toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const s = startOfWeek(anchor), e = addDays(s, 6);
  const sameMonth = s.getMonth() === e.getMonth();
  return `${s.toLocaleDateString("en-AU", sameMonth ? { day: "numeric" } : { day: "numeric", month: "short" })} – ${e.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}`;
}

export default function CalendarView() {
  const [mode, setMode] = useState<Mode>("month");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [from, to] = useMemo(() => rangeFor(mode, anchor), [mode, anchor]);

  const load = useCallback(() => {
    api.events(from.toISOString(), to.toISOString()).then(setEvents).catch((e: Error) => setError(e.message));
  }, [from, to]);
  useEffect(load, [load]);
  useSubscription(BOARD_SUB, { kinds: ["EVENTS"] }, load); // live: refetch when an event is added/removed

  const byDay = useMemo(() => {
    const m = new Map<string, CalEvent[]>();
    for (const e of events) { const k = dayKey(new Date(e.start_at)); m.set(k, [...(m.get(k) ?? []), e]); }
    return m;
  }, [events]);

  function step(dir: 1 | -1) {
    if (mode === "day") setAnchor(addDays(anchor, dir));
    else if (mode === "week") setAnchor(addDays(anchor, 7 * dir));
    else setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1));
  }
  const openDay = (d: Date) => { setAnchor(d); setMode("day"); };
  const todayKey = dayKey(new Date());

  return (
    <div className="calendar">
      <div className="cal-toolbar">
        <div className="cal-nav">
          <button className="ghost" onClick={() => step(-1)} aria-label="Previous">‹</button>
          <button className="cal-today" onClick={() => setAnchor(startOfDay(new Date()))}>Today</button>
          <button className="ghost" onClick={() => step(1)} aria-label="Next">›</button>
        </div>
        <h2 className="cal-title-range">{titleFor(mode, anchor)}</h2>
        <div className="cal-modes" role="tablist">
          {(["day", "week", "month"] as Mode[]).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>
              {m[0].toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="banner error" onClick={() => setError(null)}>{error}</div>}

      {mode === "month" && (
        <div className="cal-month">
          {DOW.map((d) => <div key={d} className="cal-dow">{d}</div>)}
          {Array.from({ length: Math.round((to.getTime() - from.getTime()) / 864e5) }, (_, i) => addDays(from, i)).map((d) => {
            const k = dayKey(d);
            const list = byDay.get(k) ?? [];
            return (
              <button key={k} className={`cal-cell ${d.getMonth() !== anchor.getMonth() ? "other" : ""} ${k === todayKey ? "today" : ""}`} onClick={() => openDay(d)}>
                <span className="cal-num">{d.getDate()}</span>
                {list.slice(0, 3).map((e) => (
                  <span key={e.id} className="cal-pill" title={`${timeOf(e)} ${e.title}`}>
                    {!e.all_day && <b>{timeOf(e)}</b>} {e.title}
                  </span>
                ))}
                {list.length > 3 && <span className="cal-more">+{list.length - 3} more</span>}
                {list.length > 0 && <span className="cal-dots">{list.slice(0, 4).map((e) => <i key={e.id} />)}</span>}
              </button>
            );
          })}
        </div>
      )}

      {mode === "week" && (
        <div className="cal-week">
          {Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d, i) => {
            const k = dayKey(d);
            const list = byDay.get(k) ?? [];
            return (
              <div key={k} className={`cal-wday ${k === todayKey ? "today" : ""}`}>
                <button className="cal-whead" onClick={() => openDay(d)}>
                  <span className="dow">{DOW[i]}</span>
                  <span className="dom">{d.getDate()}</span>
                </button>
                <div className="cal-wlist">
                  {list.length === 0 && <span className="muted small">—</span>}
                  {list.map((e) => (
                    <div key={e.id} className="cal-wevent">
                      <span className="cal-time">{timeOf(e)}</span>
                      <span className="cal-title">{e.title}{e.series_id && " 🔁"}{e.remind_minutes != null && " 🔔"}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {mode === "day" && (
        <div className={`cal-day ${dayKey(anchor) === todayKey ? "today" : ""}`}>
          {(byDay.get(dayKey(anchor)) ?? []).length === 0 && <div className="empty">Nothing planned 🌤️</div>}
          {(byDay.get(dayKey(anchor)) ?? []).map((e) => (
            <div key={e.id} className="cal-event">
              <span className="cal-time">{timeOf(e)}</span>
              <span className="cal-title">{e.title}</span>
              {e.series_id && <span title="Repeats">🔁</span>}
              {e.remind_minutes != null && <span title="Email reminder">🔔</span>}
              {e.notes && <div className="cal-notes">{e.notes}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
