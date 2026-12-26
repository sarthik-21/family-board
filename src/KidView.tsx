import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { api, type CalEvent, type Member, type Today } from "./api";
import { buzz, confetti, playDing, playFanfare, setSoundOn, soundOn } from "./celebrate";
import { BOARD_SUB, TODAY_SUB, useLiveStatus, useSubscription, type GqlToday } from "./live";

const SECTIONS: { key: string; label: string }[] = [
  { key: "morning", label: "🌅 Morning" },
  { key: "afternoon", label: "☀️ Afternoon" },
  { key: "evening", label: "🌙 Evening" },
  { key: "anytime", label: "✨ Anytime" },
];

export default function KidView({ kids }: { kids: Member[] }) {
  const [kidId, setKidId] = useState<number | null>(null);
  const [today, setToday] = useState<Today | null>(null);
  const [burst, setBurst] = useState<number | null>(null);
  const [sound, setSound] = useState(soundOn);
  const [events, setEvents] = useState<CalEvent[]>([]);

  // Today's family calendar events show as reminders on the tasks page
  const loadEvents = useCallback(() => {
    const from = new Date(); from.setHours(0, 0, 0, 0);
    const to = new Date(from); to.setDate(to.getDate() + 1);
    api.events(from.toISOString(), to.toISOString()).then(setEvents).catch(() => {});
  }, []);
  useEffect(() => {
    loadEvents();
    const t = setInterval(loadEvents, 15 * 60_000); // also picks up the new day after midnight
    return () => clearInterval(t);
  }, [loadEvents]);
  useSubscription(BOARD_SUB, { kinds: ["EVENTS"] }, loadEvents);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (kidId === null && kids.length) setKidId(kids[0].id);
  }, [kids, kidId]);

  // Live: server pushes this kid's tasks + stars on subscribe, on every change, and after midnight
  useSubscription<GqlToday>(TODAY_SUB, kidId === null ? null : { memberId: kidId }, ({ todayChanged: t }) => {
    if (t.memberId !== kidId) return;
    setToday({
      date: t.date,
      balance: t.balance,
      tasks: t.tasks.map((x) => ({ id: x.id, title: x.title, icon: x.icon, stars: x.stars, time_of_day: x.timeOfDay, days: "", done: x.done ? 1 : 0 })),
    });
  });
  const live = useLiveStatus();

  // REST fallback, only used to recover after an error
  const load = useCallback(() => {
    if (kidId !== null) api.today(kidId).then(setToday).catch((e: Error) => setMsg(e.message));
  }, [kidId]);

  if (!kids.length) {
    return <div className="empty">No kids yet. Add one in the 🔒 Parents tab.</div>;
  }

  const kid = kids.find((k) => k.id === kidId) ?? kids[0];

  async function toggle(taskId: number, done: boolean, ev: MouseEvent<HTMLButtonElement>) {
    if (!today) return;
    const tasksNow = today.tasks.map((t) => (t.id === taskId ? { ...t, done: done ? 0 : 1 } : t));
    setToday({ ...today, tasks: tasksNow });
    if (!done) {
      // Celebrate straight away, inside the tap (needed for sound on phones)
      const r = ev.currentTarget.getBoundingClientRect();
      const allDone = tasksNow.every((t) => t.done);
      if (allDone) { playFanfare(); confetti(0, 0, true); buzz([60, 40, 60, 40, 120]); setMsg(`🏆 Amazing, ${kid.name}! Everything done today!`); }
      else { playDing(); buzz(40); }
      confetti(r.left + r.width / 2, r.top + r.height / 2);
      setBurst(taskId);
      setTimeout(() => setBurst(null), 900);
    }
    try {
      const r = done ? await api.uncomplete(taskId) : await api.complete(taskId);
      setToday((prev) => (prev ? { ...prev, balance: r.balance } : prev));
    } catch (e) {
      setMsg((e as Error).message);
      load();
    }
  }

  const tasks = today?.tasks ?? [];
  const doneCount = tasks.filter((t) => t.done).length;

  return (
    <div className="kid-view">
      {kids.length > 1 && (
        <div className="kid-picker">
          {kids.map((k) => (
            <button
              key={k.id}
              className={k.id === kid.id ? "active" : ""}
              style={{ borderColor: k.colour }}
              onClick={() => setKidId(k.id)}
            >
              <span className="avatar">{k.avatar}</span> {k.name}
            </button>
          ))}
        </div>
      )}

      <div className="kid-header" style={{ background: kid.colour }}>
        <span className="avatar big">{kid.avatar}</span>
        <div>
          <h1>{kid.name}</h1>
          <div className="progress">
            {doneCount} / {tasks.length} done today
            <div className="bar"><div style={{ width: tasks.length ? `${(doneCount / tasks.length) * 100}%` : 0 }} /></div>
          </div>
        </div>
        <div className="balance">⭐ {today?.balance ?? 0}<small>this month</small></div>
        <button className="sound-btn" onClick={() => { setSoundOn(!sound); setSound(!sound); }} aria-label={sound ? "Sound off" : "Sound on"}>{sound ? "🔊" : "🔇"}</button>
        <span className={`live-dot ${live}`} title={live === "live" ? "Live" : live === "connecting" ? "Connecting…" : "Offline, reconnecting"} />
      </div>

      {msg && <div className="banner" onClick={() => setMsg(null)}>{msg}</div>}

      {events.length > 0 && (
        <section className="today-events" aria-label="Today's plans">
          <h2>📅 Today</h2>
          <div className="today-events-row">
            {events.map((e) => {
              const start = new Date(e.start_at);
              const past = !e.all_day && start.getTime() < Date.now() - 60 * 60_000;
              const soon = !e.all_day && !past && start.getTime() - Date.now() < 60 * 60_000;
              return (
                <div key={e.id} className={`today-event ${past ? "past" : ""} ${soon ? "soon" : ""}`}>
                  <span className="te-time">{e.all_day ? "All day" : start.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}</span>
                  <span className="te-title">{e.title}</span>
                  {soon && <span className="te-soon">Soon!</span>}
                  {e.notes && <span className="te-notes">{e.notes}</span>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {tasks.length === 0 && <div className="empty">Nothing to do today 🎈</div>}

      {SECTIONS.map(({ key, label }) => {
        const list = tasks.filter((t) => t.time_of_day === key);
        if (!list.length) return null;
        return (
          <section key={key}>
            <h2>{label}</h2>
            <div className="task-grid">
              {list.map((t) => (
                <button key={t.id} className={`task-card ${t.done ? "done" : ""}`} onClick={(e) => toggle(t.id, !!t.done, e)} aria-pressed={!!t.done}>
                  <span className="task-icon">{t.icon}</span>
                  <span className="task-title">{t.title}</span>
                  <span className="task-stars">{"⭐".repeat(Math.min(t.stars, 5))}</span>
                  {t.done ? <span className="check">✔</span> : null}
                  {burst === t.id && <><span className="burst">⭐</span><span className="plus">+{t.stars}</span></>}
                </button>
              ))}
            </div>
          </section>
        );
      })}

    </div>
  );
}
