import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type HistoryDay, type Member } from "./api";
import { TODAY_SUB, useSubscription } from "./live";

type Range = "7" | "30" | "month" | "lastmonth";
const RANGES: { key: Range; label: string }[] = [
  { key: "7", label: "Last 7 days" },
  { key: "30", label: "Last 30 days" },
  { key: "month", label: "This month" },
  { key: "lastmonth", label: "Last month" },
];
const ymd = (d: Date) => d.toLocaleDateString("en-CA");

function rangeDates(r: Range): [string, string] {
  const now = new Date();
  if (r === "month") return [ymd(new Date(now.getFullYear(), now.getMonth(), 1)), ymd(now)];
  if (r === "lastmonth") return [ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)), ymd(new Date(now.getFullYear(), now.getMonth(), 0))];
  const from = new Date(now); from.setDate(now.getDate() - (Number(r) - 1));
  return [ymd(from), ymd(now)];
}

export default function HistoryView({ kids }: { kids: Member[] }) {
  const [kidId, setKidId] = useState<number | null>(null);
  const [range, setRange] = useState<Range>("7");
  const [days, setDays] = useState<HistoryDay[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (kidId === null && kids.length) setKidId(kids[0].id); }, [kids, kidId]);

  const load = useCallback(() => {
    if (kidId === null) return;
    const [from, to] = rangeDates(range);
    api.history(kidId, from, to).then(setDays).catch((e: Error) => setError(e.message));
  }, [kidId, range]);
  useEffect(load, [load]);
  // Live: refresh when this kid ticks something
  useSubscription(TODAY_SUB, kidId === null ? null : { memberId: kidId }, load);

  const totals = useMemo(() => {
    const list = days ?? [];
    const done = list.reduce((s, d) => s + d.done.length, 0);
    const missed = list.reduce((s, d) => s + d.missed.length, 0);
    const stars = list.reduce((s, d) => s + d.stars, 0);
    const perfect = list.filter((d) => d.done.length && !d.missed.length).length;
    return { done, missed, stars, perfect, pct: done + missed ? Math.round((done / (done + missed)) * 100) : 0 };
  }, [days]);

  if (!kids.length) return <div className="empty">No kids yet. Add one in the 🔒 Parents tab.</div>;
  const kid = kids.find((k) => k.id === kidId) ?? kids[0];

  return (
    <div className="history" style={{ ["--c" as string]: kid.colour }}>
      <div className="history-bar">
        {kids.length > 1 && (
          <div className="kid-picker">
            {kids.map((k) => (
              <button key={k.id} className={k.id === kid.id ? "active" : ""} style={{ borderColor: k.colour }} onClick={() => setKidId(k.id)}>
                <span className="avatar">{k.avatar}</span> {k.name}
              </button>
            ))}
          </div>
        )}
        <div className="cal-modes">
          {RANGES.map((r) => (
            <button key={r.key} className={range === r.key ? "active" : ""} onClick={() => setRange(r.key)}>{r.label}</button>
          ))}
        </div>
      </div>

      {error && <div className="banner error" onClick={() => setError(null)}>{error}</div>}

      <div className="history-stats">
        <div><b>⭐ {totals.stars}</b><span>stars</span></div>
        <div><b>✅ {totals.done}</b><span>tasks done</span></div>
        <div><b>{totals.pct}%</b><span>done on time</span></div>
        <div><b>🏆 {totals.perfect}</b><span>perfect days</span></div>
      </div>

      {days && days.length === 0 && <div className="empty">No history yet.</div>}
      <div className="history-days">
        {(days ?? []).map((d) => {
          const total = d.done.length + d.missed.length;
          const date = new Date(`${d.date}T12:00`);
          return (
            <section key={d.date} className={`history-day ${total && !d.missed.length ? "perfect" : ""}`}>
              <header>
                <div>
                  <b>{date.toLocaleDateString("en-AU", { weekday: "long" })}</b>{" "}
                  <span className="muted">{date.toLocaleDateString("en-AU", { day: "numeric", month: "short" })}</span>
                </div>
                <span className="history-score">{total ? `${d.done.length}/${total}` : "—"} · ⭐ {d.stars}{total && !d.missed.length ? " 🏆" : ""}</span>
              </header>
              {total > 0 && <div className="rp-bar"><div style={{ width: `${(d.done.length / total) * 100}%` }} /></div>}
              <div className="history-chips">
                {d.done.map((t) => <span key={`d${t.task_id}`} className="hchip done">{t.icon} {t.title} <small>+{t.stars}</small></span>)}
                {d.missed.map((t) => <span key={`m${t.task_id}`} className="hchip missed">{t.icon} {t.title}</span>)}
                {total === 0 && <span className="muted small">No tasks this day</span>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
