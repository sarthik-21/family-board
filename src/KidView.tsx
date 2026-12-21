import { useCallback, useEffect, useState } from "react";
import { api, type Member, type Reward, type Today } from "./api";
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
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [burst, setBurst] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (kidId === null && kids.length) setKidId(kids[0].id);
  }, [kids, kidId]);

  const loadRewards = useCallback(() => { api.rewards().then(setRewards).catch(() => {}); }, []);
  useEffect(loadRewards, [loadRewards]);

  // Live: server pushes this kid's tasks + stars on subscribe, on every change, and after midnight
  useSubscription<GqlToday>(TODAY_SUB, kidId === null ? null : { memberId: kidId }, ({ todayChanged: t }) => {
    if (t.memberId !== kidId) return;
    setToday({
      date: t.date,
      balance: t.balance,
      tasks: t.tasks.map((x) => ({ id: x.id, title: x.title, icon: x.icon, stars: x.stars, time_of_day: x.timeOfDay, days: "", done: x.done ? 1 : 0 })),
    });
  });
  useSubscription(BOARD_SUB, { kinds: ["REWARDS"] }, loadRewards);
  const live = useLiveStatus();

  // REST fallback, only used to recover after an error
  const load = useCallback(() => {
    if (kidId !== null) api.today(kidId).then(setToday).catch((e: Error) => setMsg(e.message));
  }, [kidId]);

  if (!kids.length) {
    return <div className="empty">No kids yet. Add one in the 🔒 Parents tab.</div>;
  }

  const kid = kids.find((k) => k.id === kidId) ?? kids[0];

  async function toggle(taskId: number, done: boolean) {
    if (!today) return;
    setToday({ ...today, tasks: today.tasks.map((t) => (t.id === taskId ? { ...t, done: done ? 0 : 1 } : t)) });
    try {
      const r = done ? await api.uncomplete(taskId) : await api.complete(taskId);
      setToday((prev) => (prev ? { ...prev, balance: r.balance } : prev));
      if (!done) {
        setBurst(taskId);
        setTimeout(() => setBurst(null), 900);
      }
    } catch (e) {
      setMsg((e as Error).message);
      load();
    }
  }

  async function redeem(reward: Reward) {
    if (!today || today.balance < reward.cost) return;
    const pin = window.prompt(`Parent PIN to give "${reward.title}" for ${reward.cost} ⭐`);
    if (!pin) return;
    try {
      const r = await api.redeem(kid.id, reward.id, pin);
      setToday({ ...today, balance: r.balance });
      setMsg(`🎉 ${kid.name} got ${reward.title}!`);
    } catch (e) {
      setMsg((e as Error).message);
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
        <div className="balance">⭐ {today?.balance ?? 0}</div>
        <span className={`live-dot ${live}`} title={live === "live" ? "Live" : live === "connecting" ? "Connecting…" : "Offline, reconnecting"} />
      </div>

      {msg && <div className="banner" onClick={() => setMsg(null)}>{msg}</div>}

      {tasks.length === 0 && <div className="empty">Nothing to do today 🎈</div>}

      {SECTIONS.map(({ key, label }) => {
        const list = tasks.filter((t) => t.time_of_day === key);
        if (!list.length) return null;
        return (
          <section key={key}>
            <h2>{label}</h2>
            <div className="task-grid">
              {list.map((t) => (
                <button key={t.id} className={`task-card ${t.done ? "done" : ""}`} onClick={() => toggle(t.id, !!t.done)}>
                  <span className="task-icon">{t.icon}</span>
                  <span className="task-title">{t.title}</span>
                  <span className="task-stars">{"⭐".repeat(Math.min(t.stars, 5))}</span>
                  {t.done ? <span className="check">✔</span> : null}
                  {burst === t.id && <span className="burst">⭐</span>}
                </button>
              ))}
            </div>
          </section>
        );
      })}

      {rewards.length > 0 && (
        <section>
          <h2>🎁 Rewards</h2>
          <div className="reward-row">
            {rewards.map((r) => {
              const can = (today?.balance ?? 0) >= r.cost;
              return (
                <button key={r.id} className={`reward-card ${can ? "can" : ""}`} onClick={() => redeem(r)} disabled={!can}>
                  <span className="task-icon">{r.icon}</span>
                  <span>{r.title}</span>
                  <span className="cost">{r.cost} ⭐</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
