import { useEffect, useState, type FormEvent } from "react";
import { api, getPin, setPin, type CalEvent, type Member, type Reward, type Task } from "./api";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function ParentView({ onMembersChanged }: { onMembersChanged: () => void }) {
  const [unlocked, setUnlocked] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const p = getPin();
    if (p) api.checkPin(p).then(() => setUnlocked(true)).catch(() => setPin(null));
  }, []);

  async function unlock(e: FormEvent) {
    e.preventDefault();
    try {
      await api.checkPin(pinInput);
      setPin(pinInput);
      setUnlocked(true);
      setErr(null);
    } catch {
      setErr("Wrong PIN");
    }
    setPinInput("");
  }

  if (!unlocked) {
    return (
      <form className="pin-form card" onSubmit={unlock}>
        <h2>🔒 Parents only</h2>
        <input type="password" inputMode="numeric" autoFocus placeholder="PIN" value={pinInput} onChange={(e) => setPinInput(e.target.value)} />
        <button type="submit">Unlock</button>
        {err && <div className="error-text">{err}</div>}
      </form>
    );
  }

  return (
    <div className="parent">
      <div className="parent-bar">
        <span>Signed in as parent</span>
        <button className="ghost" onClick={() => { setPin(null); setUnlocked(false); }}>Lock</button>
      </div>
      <EventsAdmin />
      <TasksAdmin />
      <RewardsAdmin />
      <MembersAdmin onChanged={onMembersChanged} />
    </div>
  );
}

function useAsync<T>(fn: () => Promise<T>, initial: T) {
  const [data, setData] = useState<T>(initial);
  const [error, setError] = useState<string | null>(null);
  const reload = () => fn().then(setData).catch((e: Error) => setError(e.message));
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, setError, reload };
}

// ---------- Events ----------
function EventsAdmin() {
  const range = () => {
    const from = new Date(); from.setHours(0, 0, 0, 0);
    return [from.toISOString(), new Date(from.getTime() + 60 * 864e5).toISOString()] as const;
  };
  const { data: events, error, setError, reload } = useAsync<CalEvent[]>(() => api.events(...range()), []);
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [remind, setRemind] = useState("60");
  const [notes, setNotes] = useState("");

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title || !start) return;
    try {
      // datetime-local / date inputs are device-local time; convert to UTC ISO
      const startIso = new Date(allDay ? `${start}T00:00` : start).toISOString();
      await api.addEvent({
        title, notes: notes || undefined, start_at: startIso, all_day: allDay,
        remind_minutes: remind === "" ? null : Number(remind),
      });
      setTitle(""); setStart(""); setNotes("");
      reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <section className="card">
      <h2>📅 Family calendar</h2>
      <form className="row-form" onSubmit={add}>
        <input placeholder="Event (e.g. Swimming)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <label className="inline"><input type="checkbox" checked={allDay} onChange={(e) => { setAllDay(e.target.checked); setStart(""); }} /> All day</label>
        <input type={allDay ? "date" : "datetime-local"} value={start} onChange={(e) => setStart(e.target.value)} />
        <select value={remind} onChange={(e) => setRemind(e.target.value)}>
          <option value="">No reminder</option>
          <option value="15">Email 15 min before</option>
          <option value="60">Email 1 hour before</option>
          <option value="180">Email 3 hours before</option>
          <option value="1440">Email 1 day before</option>
          <option value="2880">Email 2 days before</option>
        </select>
        <input placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <button type="submit">Add</button>
      </form>
      {error && <div className="error-text">{error}</div>}
      <ul className="list">
        {events.map((ev) => (
          <li key={ev.id}>
            <span>
              <b>{ev.title}</b> · {new Date(ev.start_at).toLocaleString("en-AU", ev.all_day
                ? { weekday: "short", day: "numeric", month: "short" }
                : { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
              {ev.remind_minutes != null && (ev.reminder_sent_at ? " · ✅ reminder sent" : " · 🔔")}
            </span>
            <button className="ghost" onClick={() => confirm(`Delete "${ev.title}"?`) && api.deleteEvent(ev.id).then(reload)}>✕</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- Tasks ----------
function TasksAdmin() {
  const { data: tasks, error, setError, reload } = useAsync<Task[]>(api.adminTasks, []);
  const { data: members } = useAsync<Member[]>(api.adminMembers, []);
  const kids = members.filter((m) => m.role === "kid");
  const [memberId, setMemberId] = useState<number | "">("");
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("⭐");
  const [stars, setStars] = useState(1);
  const [tod, setTod] = useState("morning");
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);

  async function add(e: FormEvent) {
    e.preventDefault();
    const mid = memberId || kids[0]?.id;
    if (!mid || !title || !days.length) return;
    try {
      await api.addTask({ member_id: mid, title, icon, stars, time_of_day: tod, days: days.sort().join(",") });
      setTitle("");
      reload();
    } catch (err) { setError((err as Error).message); }
  }

  const toggleDay = (d: number) => setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));

  return (
    <section className="card">
      <h2>⭐ Kids' tasks</h2>
      {kids.length === 0 ? <p className="muted">Add a kid below first.</p> : (
        <form className="row-form" onSubmit={add}>
          <select value={memberId} onChange={(e) => setMemberId(Number(e.target.value))}>
            {kids.map((k) => <option key={k.id} value={k.id}>{k.avatar} {k.name}</option>)}
          </select>
          <input className="emoji" value={icon} onChange={(e) => setIcon(e.target.value)} aria-label="Icon" />
          <input placeholder="Task (e.g. Brush teeth)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <select value={stars} onChange={(e) => setStars(Number(e.target.value))}>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} ⭐</option>)}
          </select>
          <select value={tod} onChange={(e) => setTod(e.target.value)}>
            <option value="morning">Morning</option>
            <option value="afternoon">Afternoon</option>
            <option value="evening">Evening</option>
            <option value="anytime">Anytime</option>
          </select>
          <div className="days">
            {DOW.map((d, i) => (
              <button type="button" key={d} className={days.includes(i) ? "on" : ""} onClick={() => toggleDay(i)}>{d[0]}</button>
            ))}
          </div>
          <button type="submit">Add</button>
        </form>
      )}
      {error && <div className="error-text">{error}</div>}
      <ul className="list">
        {tasks.map((t) => (
          <li key={t.id}>
            <span>{t.icon} <b>{t.title}</b> · {t.member_name} · {t.stars}⭐ · {t.time_of_day} · {t.days.split(",").map((d) => DOW[+d][0]).join("")}</span>
            <button className="ghost" onClick={() => confirm(`Remove "${t.title}"?`) && api.deleteTask(t.id).then(reload)}>✕</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- Rewards ----------
function RewardsAdmin() {
  const { data: rewards, error, setError, reload } = useAsync<Reward[]>(api.rewards, []);
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("🎁");
  const [cost, setCost] = useState(10);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title || cost < 1) return;
    try { await api.addReward({ title, icon, cost }); setTitle(""); reload(); }
    catch (err) { setError((err as Error).message); }
  }

  return (
    <section className="card">
      <h2>🎁 Rewards</h2>
      <form className="row-form" onSubmit={add}>
        <input className="emoji" value={icon} onChange={(e) => setIcon(e.target.value)} aria-label="Icon" />
        <input placeholder="Reward (e.g. Park trip)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input type="number" min={1} value={cost} onChange={(e) => setCost(Number(e.target.value))} aria-label="Cost in stars" />
        <button type="submit">Add</button>
      </form>
      {error && <div className="error-text">{error}</div>}
      <ul className="list">
        {rewards.map((r) => (
          <li key={r.id}>
            <span>{r.icon} <b>{r.title}</b> · {r.cost}⭐</span>
            <button className="ghost" onClick={() => confirm(`Remove "${r.title}"?`) && api.deleteReward(r.id).then(reload)}>✕</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- Members ----------
function MembersAdmin({ onChanged }: { onChanged: () => void }) {
  const { data: members, error, setError, reload } = useAsync<Member[]>(api.adminMembers, []);
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState("🙂");
  const [colour, setColour] = useState("#51cf66");
  const [role, setRole] = useState<"kid" | "parent">("kid");
  const [email, setEmail] = useState("");

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!name) return;
    try {
      await api.addMember({ name, avatar, colour, role, email: role === "parent" ? email : null });
      setName(""); setEmail("");
      reload(); onChanged();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <section className="card">
      <h2>👨‍👩‍👦 Family</h2>
      <form className="row-form" onSubmit={add}>
        <input className="emoji" value={avatar} onChange={(e) => setAvatar(e.target.value)} aria-label="Avatar" />
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input type="color" value={colour} onChange={(e) => setColour(e.target.value)} aria-label="Colour" />
        <select value={role} onChange={(e) => setRole(e.target.value as "kid" | "parent")}>
          <option value="kid">Kid</option>
          <option value="parent">Parent</option>
        </select>
        {role === "parent" && <input type="email" placeholder="Gmail for reminders" value={email} onChange={(e) => setEmail(e.target.value)} />}
        <button type="submit">Add</button>
      </form>
      {error && <div className="error-text">{error}</div>}
      <ul className="list">
        {members.map((m) => (
          <li key={m.id}>
            <span><span className="dot" style={{ background: m.colour }} /> {m.avatar} <b>{m.name}</b> · {m.role}{m.email ? ` · ${m.email}` : ""}</span>
            <button className="ghost" onClick={() => confirm(`Remove ${m.name}? Their tasks and stars are deleted too.`) && api.deleteMember(m.id).then(() => { reload(); onChanged(); })}>✕</button>
          </li>
        ))}
      </ul>
      <p className="muted small">Reminder emails go to every parent with an email. On Cloudflare's free plan each address must be verified once in Email Routing → Destination addresses.</p>
    </section>
  );
}
