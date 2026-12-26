import { useEffect, useState, type FormEvent } from "react";
import { api, getPin, setPin, type CalEvent, type Member, type Repeat, type Reward, type RewardsProgress, type Task } from "./api";
import { BOARD_SUB, useSubscription } from "./live";
import IconPicker from "./IconPicker";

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
const pad = (n: number) => String(n).padStart(2, "0");
const ymdLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// UTC ISO -> value for a date / datetime-local input (device time)
function toInput(iso: string, allDay: boolean) {
  const d = new Date(iso);
  return allDay ? ymdLocal(d) : `${ymdLocal(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const inputToDate = (v: string, allDay: boolean) => new Date(allDay ? `${v.slice(0, 10)}T00:00` : v);

const MAX_REPEATS = 400;
/** Expand a repeat rule into device-local start times (so DST keeps the same clock time) */
function expandRepeat(start: Date, r: Repeat): Date[] {
  const until = new Date(`${r.until}T23:59:59`);
  const out: Date[] = [];
  const h = start.getHours(), m = start.getMinutes();
  if (r.freq === "monthly") {
    for (let i = 0; out.length < MAX_REPEATS + 1; i++) {
      const d = new Date(start.getFullYear(), start.getMonth() + i, start.getDate(), h, m);
      if (d > until) break;
      if (d.getDate() === start.getDate()) out.push(d); // skip months without this day (e.g. 31st)
    }
    return out;
  }
  const days = r.freq === "daily" ? [0, 1, 2, 3, 4, 5, 6] : r.days?.length ? r.days : [start.getDay()];
  const weekOf = (d: Date) => Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(start.getFullYear(), start.getMonth(), start.getDate() - start.getDay()).getTime()) / (7 * 864e5));
  for (let i = 0; out.length < MAX_REPEATS + 1; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, h, m);
    if (d > until) break;
    if (!days.includes(d.getDay())) continue;
    if (r.freq === "fortnightly" && weekOf(d) % 2 !== 0) continue;
    out.push(d);
  }
  return out;
}

function repeatLabel(json: string | null) {
  if (!json) return "";
  try {
    const r = JSON.parse(json) as Repeat;
    const until = new Date(`${r.until}T12:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
    const days = (r.days ?? []).map((d) => DOW[d]).join(", ");
    const what = r.freq === "daily" ? "Every day" : r.freq === "monthly" ? "Every month" : `${r.freq === "fortnightly" ? "Every 2 weeks" : "Every week"}${days ? ` on ${days}` : ""}`;
    return `${what} until ${until}`;
  } catch { return "Repeats"; }
}

/** Add form (no event) or inline edit form (event given). Reminder and repeat options only show once turned on. */
function EventForm({ event, members, onSaved, onCancel }: {
  event?: CalEvent; members: Member[]; onSaved: (msg?: string) => void; onCancel?: () => void;
}) {
  const withEmail = members.filter((m) => m.email);
  const oldRepeat: Repeat | null = (() => { try { return event?.repeat ? JSON.parse(event.repeat) : null; } catch { return null; } })();
  const inSeries = !!event?.series_id;
  const [title, setTitle] = useState(event?.title ?? "");
  const [allDay, setAllDay] = useState(!!event?.all_day);
  const [start, setStart] = useState(event ? toInput(event.start_at, !!event.all_day) : "");
  const [notes, setNotes] = useState(event?.notes ?? "");
  const [sendReminder, setSendReminder] = useState(event ? event.remind_minutes != null : false);
  const [remind, setRemind] = useState(String(event?.remind_minutes ?? 60));
  const [remindTo, setRemindTo] = useState<number[] | null>(event?.remind_to ? event.remind_to.split(",").map(Number) : null);
  const [scope, setScope] = useState<"one" | "series">(inSeries ? "series" : "one");
  const [freq, setFreq] = useState<Repeat["freq"] | "none">(oldRepeat?.freq ?? "none");
  const [repDays, setRepDays] = useState<number[]>(oldRepeat?.days ?? []);
  const [until, setUntil] = useState(oldRepeat?.until ?? "");
  const [error, setError] = useState<string | null>(null);
  const chosen = remindTo ?? withEmail.map((m) => m.id); // default: everyone with an email
  const toggleWho = (id: number) => setRemindTo(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const repeating = freq !== "none" && !(inSeries && scope === "one");
  const startDate = start ? inputToDate(start, allDay) : null;
  const defaultUntil = startDate ? `${startDate.getFullYear()}-12-31` : "";
  const rule: Repeat | null = repeating ? { freq: freq as Repeat["freq"], days: freq === "weekly" || freq === "fortnightly" ? (repDays.length ? repDays : startDate ? [startDate.getDay()] : []) : undefined, until: until || defaultUntil } : null;
  const occurrences = rule && startDate && !isNaN(startDate.getTime()) ? expandRepeat(startDate, rule) : [];

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!title || !startDate || isNaN(startDate.getTime())) { setError("Add a name and a date."); return; }
    if (sendReminder && !chosen.length) { setError("Pick at least one person to email, or turn the reminder off."); return; }
    if (rule && !occurrences.length) { setError("No dates match that repeat — check the days and the end date."); return; }
    if (occurrences.length > MAX_REPEATS) { setError(`That's more than ${MAX_REPEATS} events — pick an earlier end date.`); return; }
    try {
      const body = {
        title, notes: notes || undefined, start_at: startDate.toISOString(), all_day: allDay,
        remind_minutes: sendReminder ? Number(remind) : null,
        remind_to: sendReminder ? chosen : undefined,
        ...(rule ? { occurrences: occurrences.map((d) => d.toISOString()), repeat: rule } : {}),
      };
      const r = event ? await api.updateEvent(event.id, body, inSeries ? scope : "one") : await api.addEvent(body);
      if (!event) { setTitle(""); setStart(""); setNotes(""); setSendReminder(false); setRemindTo(null); setFreq("none"); setRepDays([]); setUntil(""); }
      setError(null);
      onSaved(r.count > 1 ? `Saved ${r.count} events 🔁` : undefined);
    } catch (err) { setError((err as Error).message); }
  }

  const toggleRepDay = (d: number) => {
    const base = repDays.length ? repDays : startDate ? [startDate.getDay()] : [];
    setRepDays(base.includes(d) ? base.filter((x) => x !== d) : [...base, d]);
  };
  const shownDays = repDays.length ? repDays : startDate ? [startDate.getDay()] : [];

  return (
    <form className={`row-form event-form ${event ? "inline-edit" : ""}`} onSubmit={save}>
      {inSeries && (
        <div className="scope-pick">
          🔁 This is a repeating event. Change:
          <label className="inline"><input type="radio" checked={scope === "one"} onChange={() => setScope("one")} /> Only this one</label>
          <label className="inline"><input type="radio" checked={scope === "series"} onChange={() => setScope("series")} /> This and all following</label>
        </div>
      )}
      <input autoFocus={!!event} placeholder="Event or booking (e.g. Swimming)" value={title} onChange={(e) => setTitle(e.target.value)} />
      <label className="inline"><input type="checkbox" checked={allDay} onChange={(e) => { setAllDay(e.target.checked); setStart(start ? (e.target.checked ? start.slice(0, 10) : `${start.slice(0, 10)}T09:00`) : ""); }} /> All day</label>
      <input type={allDay ? "date" : "datetime-local"} value={start} onChange={(e) => setStart(e.target.value)} aria-label="When" />
      <input placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
      {!(inSeries && scope === "one") && (
        <select className={`repeat-select ${freq !== "none" ? "on" : ""}`} value={freq} onChange={(e) => setFreq(e.target.value as Repeat["freq"] | "none")} aria-label="Repeat">
          <option value="none">Doesn't repeat</option>
          <option value="daily">🔁 Every day</option>
          <option value="weekly">🔁 Every week</option>
          <option value="fortnightly">🔁 Every 2 weeks</option>
          <option value="monthly">🔁 Every month</option>
        </select>
      )}
      <button type="button" className={`remind-toggle ${sendReminder ? "on" : ""}`} aria-pressed={sendReminder} onClick={() => setSendReminder(!sendReminder)}>
        {sendReminder ? "🔔 Reminder on" : "🔕 Add reminder"}
      </button>
      <button type="submit">{event ? "Save" : "Add"}</button>
      {onCancel && <button type="button" className="ghost" onClick={onCancel}>Cancel</button>}
      {repeating && (
        <div className="remind-box repeat-box">
          {(freq === "weekly" || freq === "fortnightly") && (
            <div className="days" aria-label="Repeat on">
              {DOW.map((d, i) => (
                <button type="button" key={d} className={shownDays.includes(i) ? "on" : ""} onClick={() => toggleRepDay(i)} aria-pressed={shownDays.includes(i)}>{d[0]}</button>
              ))}
            </div>
          )}
          <label className="inline small">until <input type="date" value={until || defaultUntil} min={start.slice(0, 10)} onChange={(e) => setUntil(e.target.value)} /></label>
          <span className={occurrences.length > MAX_REPEATS ? "error-text small" : "muted small"}>
            {startDate ? `${occurrences.length} event${occurrences.length === 1 ? "" : "s"}` : "Pick a start date"}
            {occurrences.length > 1 && ` · last on ${occurrences[occurrences.length - 1].toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })}`}
          </span>
        </div>
      )}
      {sendReminder && (
        <div className="remind-box">
          {withEmail.length === 0 ? (
            <span className="muted small">📧 Add an email to a family member (Family section below) to send reminders.</span>
          ) : (
            <>
              <span className="small">📧 Email</span>
              <select value={remind} onChange={(e) => setRemind(e.target.value)} aria-label="When to send">
                <option value="15">15 min before</option>
                <option value="60">1 hour before</option>
                <option value="180">3 hours before</option>
                <option value="1440">1 day before</option>
                <option value="2880">2 days before</option>
              </select>
              <span className="muted small">to</span>
              {withEmail.map((m) => (
                <label key={m.id} className="who-chip" style={{ borderColor: m.colour }}>
                  <input type="checkbox" checked={chosen.includes(m.id)} onChange={() => toggleWho(m.id)} /> {m.avatar} {m.name}
                </label>
              ))}
            </>
          )}
        </div>
      )}
      {error && <div className="error-text">{error}</div>}
    </form>
  );
}

function EventsAdmin() {
  const range = () => {
    const from = new Date(); from.setHours(0, 0, 0, 0);
    return [from.toISOString(), new Date(from.getTime() + 60 * 864e5).toISOString()] as const;
  };
  const { data: events, error, reload } = useAsync<CalEvent[]>(() => api.events(...range()), []);
  const { data: members } = useAsync<Member[]>(api.adminMembers, []);
  const [editId, setEditId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const nameOf = new Map(members.map((m) => [String(m.id), m.name]));
  const saved = (msg?: string) => { setNote(msg ?? null); reload(); };
  const remove = (ev: CalEvent, scope: "one" | "series") => api.deleteEvent(ev.id, scope).then(() => { setDeleting(null); reload(); });

  return (
    <section className="card">
      <h2>📅 Family calendar</h2>
      <EventForm members={members} onSaved={saved} />
      {note && <div className="banner" onClick={() => setNote(null)}>{note}</div>}
      {error && <div className="error-text">{error}</div>}
      <p className="muted small">Next 60 days</p>
      <ul className="list">
        {events.map((ev) => (
          <li key={ev.id} className={editId === ev.id ? "is-editing" : ""}>
            {editId === ev.id ? (
              <EventForm event={ev} members={members} onSaved={(m) => { setEditId(null); saved(m); }} onCancel={() => setEditId(null)} />
            ) : deleting === ev.id ? (
              <>
                <span>Delete <b>{ev.title}</b>?</span>
                <button className="ghost" onClick={() => remove(ev, "one")}>This one</button>
                <button className="ghost danger" onClick={() => remove(ev, "series")}>This &amp; all following</button>
                <button className="ghost" onClick={() => setDeleting(null)}>Cancel</button>
              </>
            ) : (
              <>
                <span>
                  <b>{ev.title}</b> · {new Date(ev.start_at).toLocaleString("en-AU", ev.all_day
                    ? { weekday: "short", day: "numeric", month: "short" }
                    : { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                  {ev.series_id && <span className="muted small" title={repeatLabel(ev.repeat)}> · 🔁 {repeatLabel(ev.repeat)}</span>}
                  {ev.remind_minutes != null && (ev.reminder_sent_at ? " · ✅ reminder sent" : " · 🔔")}
                  {ev.remind_minutes != null && <span className="muted small"> → {ev.remind_to ? ev.remind_to.split(",").map((id) => nameOf.get(id) ?? "?").join(", ") : "all parents"}</span>}
                </span>
                <button className="ghost" title="Edit" onClick={() => { setDeleting(null); setEditId(ev.id); }}>✎</button>
                <button className="ghost" title="Delete" onClick={() => ev.series_id ? setDeleting(ev.id) : confirm(`Delete "${ev.title}"?`) && remove(ev, "one")}>✕</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- Tasks ----------
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [0, 6];
const WEEKEND_STARTERS = [
  { title: "Help make lunch", icon: "🥪", stars: 2 },
  { title: "Play outside", icon: "⚽", stars: 2 },
  { title: "Tidy bedroom", icon: "🛏️", stars: 2 },
  { title: "Help in the garden", icon: "🌱", stars: 2 },
];
const sameDays = (a: number[], b: number[]) => a.length === b.length && b.every((d) => a.includes(d));

function TasksAdmin() {
  const { data: tasks, error, setError, reload } = useAsync<Task[]>(api.adminTasks, []);
  const { data: members } = useAsync<Member[]>(api.adminMembers, []);
  const kids = members.filter((m) => m.role === "kid");
  const [editId, setEditId] = useState<number | null>(null);
  const [memberId, setMemberId] = useState<number | "">("");
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("⭐");
  const [stars, setStars] = useState(1);
  const [tod, setTod] = useState("morning");
  const [days, setDays] = useState<number[]>(ALL_DAYS);
  const [endDate, setEndDate] = useState("");
  const mid = memberId || kids[0]?.id;

  function reset() { setEditId(null); setTitle(""); setIcon("⭐"); setStars(1); setTod("morning"); setDays(ALL_DAYS); setEndDate(""); }

  function edit(t: Task) {
    setEditId(t.id);
    setMemberId(t.member_id ?? "");
    setTitle(t.title); setIcon(t.icon); setStars(t.stars); setTod(t.time_of_day);
    setDays(t.days.split(",").map(Number));
    setEndDate(t.end_date ?? "");
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!mid || !title || !days.length) return;
    const body = { member_id: mid, title, icon, stars, time_of_day: tod, days: [...days].sort().join(","), end_date: endDate || null };
    try {
      if (editId) await api.updateTask(editId, body); else await api.addTask(body);
      reset();
      reload();
    } catch (err) { setError((err as Error).message); }
  }

  async function addWeekendStarters() {
    if (!mid) return;
    const kidName = kids.find((k) => k.id === mid)?.name ?? "";
    const have = new Set(tasks.filter((t) => t.member_id === mid).map((t) => t.title.toLowerCase()));
    const todo = WEEKEND_STARTERS.filter((s) => !have.has(s.title.toLowerCase()));
    if (!todo.length) { setError(`${kidName} already has the weekend starter tasks.`); return; }
    try {
      for (const s of todo) await api.addTask({ member_id: mid, ...s, time_of_day: "afternoon", days: WEEKEND.join(",") });
      reload();
    } catch (err) { setError((err as Error).message); }
  }

  const toggleDay = (d: number) => setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));

  return (
    <section className="card">
      <h2>⭐ Kids' tasks</h2>
      {kids.length === 0 ? <p className="muted">Add a kid below first.</p> : (
        <>
          <form className="row-form" onSubmit={save}>
            {editId && <div className="editing-note">✏️ Editing “{tasks.find((x) => x.id === editId)?.title}”</div>}
            <select value={mid} onChange={(e) => setMemberId(Number(e.target.value))}>
              {kids.map((k) => <option key={k.id} value={k.id}>{k.avatar} {k.name}</option>)}
            </select>
            <IconPicker value={icon} onChange={setIcon} kind="task" />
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
            <button type="button" className="preset" aria-pressed={sameDays(days, ALL_DAYS)} onClick={() => setDays(ALL_DAYS)}>Every day</button>
            <button type="button" className="preset" aria-pressed={sameDays(days, WEEKDAYS)} onClick={() => setDays(WEEKDAYS)}>Weekdays</button>
            <button type="button" className="preset" aria-pressed={sameDays(days, WEEKEND)} onClick={() => { setDays(WEEKEND); setTod("afternoon"); }}>Weekend afternoon</button>
            <label className="inline small" title="Leave empty to repeat forever">until <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} aria-label="Repeat until (optional)" />
              {!endDate && <button type="button" className="preset" onClick={() => setEndDate(`${new Date().getFullYear()}-12-31`)}>End of year</button>}
              {endDate && <button type="button" className="ghost small" onClick={() => setEndDate("")} aria-label="Clear end date">✕</button>}
            </label>
            <button type="submit">{editId ? "Save changes" : "Add"}</button>
            {editId && <button type="button" className="ghost" onClick={reset}>Cancel</button>}
          </form>
          {!editId && (
            <button type="button" className="ghost small" onClick={addWeekendStarters}>
              ＋ Add weekend afternoon starter tasks for {kids.find((k) => k.id === mid)?.name} ({WEEKEND_STARTERS.map((s) => s.icon).join(" ")})
            </button>
          )}
        </>
      )}
      {error && <div className="error-text" onClick={() => setError(null)}>{error}</div>}
      <ul className="list">
        {tasks.map((t) => (
          <li key={t.id} className={editId === t.id ? "is-editing" : ""}>
            <span>{t.icon} <b>{t.title}</b> · {t.member_name} · {t.stars}⭐ · {t.time_of_day} · {t.days.split(",").map((d) => DOW[+d][0]).join("")}{t.end_date && <span className="muted small"> · until {new Date(`${t.end_date}T12:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}</span>}</span>
            <button className="ghost" title="Edit" onClick={() => edit(t)}>✎</button>
            <button className="ghost" title="Remove" onClick={() => confirm(`Remove "${t.title}"?`) && api.deleteTask(t.id).then(() => { if (editId === t.id) reset(); reload(); })}>✕</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- Rewards (monthly star goals) ----------
function RewardsAdmin() {
  const { data: rewards, error, setError, reload } = useAsync<Reward[]>(api.rewards, []);
  const { data: progress, reload: reloadProgress } = useAsync<RewardsProgress | null>(api.rewardsProgress, null);
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("🎁");
  const [cost, setCost] = useState(50);
  useSubscription(BOARD_SUB, { kinds: ["REWARDS", "TASKS"] }, () => { reload(); reloadProgress(); });

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title || cost < 1) return;
    try { await api.addReward({ title, icon, cost }); setTitle(""); reload(); }
    catch (err) { setError((err as Error).message); }
  }

  async function give(kidId: number, rewardId: number, undo = false) {
    try { await (undo ? api.ungiveReward(kidId, rewardId) : api.giveReward(kidId, rewardId)); reloadProgress(); }
    catch (err) { setError((err as Error).message); }
  }

  const monthName = progress ? new Date(`${progress.month}-01T00:00`).toLocaleDateString("en-AU", { month: "long", year: "numeric" }) : "";

  return (
    <section className="card">
      <h2>🎁 Monthly rewards</h2>
      <p className="muted small">Each reward is a monthly star goal. Stars count from the 1st of each month; when a kid reaches the goal, tap “Give”.</p>
      <form className="row-form" onSubmit={add}>
        <IconPicker value={icon} onChange={setIcon} kind="reward" />
        <input placeholder="Reward (e.g. Park trip)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <label className="inline"><input type="number" min={1} value={cost} onChange={(e) => setCost(Number(e.target.value))} aria-label="Stars needed this month" style={{ width: 90 }} /> ⭐ / month</label>
        <button type="submit">Add</button>
      </form>
      {error && <div className="error-text" onClick={() => setError(null)}>{error}</div>}
      <ul className="list">
        {rewards.map((r) => (
          <li key={r.id}>
            <span>{r.icon} <b>{r.title}</b> · {r.cost}⭐ a month</span>
            <button className="ghost" onClick={() => confirm(`Remove "${r.title}"?`) && api.deleteReward(r.id).then(reload)}>✕</button>
          </li>
        ))}
      </ul>

      {progress && rewards.length > 0 && progress.kids.length > 0 && (
        <div className="reward-progress">
          <h3 style={{ margin: "8px 0 0" }}>{monthName}</h3>
          {progress.kids.map((k) => (
            <div key={k.id} className="rp-kid" style={{ ["--c" as string]: k.colour }}>
              <div className="rp-head"><b>{k.avatar} {k.name}</b><b>⭐ {k.stars}</b></div>
              {rewards.map((r) => {
                const given = k.given.includes(r.id);
                const pct = Math.min(100, Math.round((k.stars / r.cost) * 100));
                return (
                  <div key={r.id} className="rp-row">
                    <span>{r.icon} {r.title}</span>
                    <div className="rp-bar"><div style={{ width: `${pct}%` }} /></div>
                    {given ? (
                      <span className="rp-given">✅ Given <button className="ghost small" onClick={() => give(k.id, r.id, true)}>undo</button></span>
                    ) : k.stars >= r.cost ? (
                      <button type="button" className="give" onClick={() => give(k.id, r.id)}>Give 🎉</button>
                    ) : (
                      <span className="muted small">{k.stars}/{r.cost}</span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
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
      await api.addMember({ name, avatar, colour, role, email: email || null });
      setName(""); setEmail("");
      reload(); onChanged();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <section className="card">
      <h2>👨‍👩‍👦 Family</h2>
      <form className="row-form" onSubmit={add}>
        <IconPicker value={avatar} onChange={setAvatar} kind="avatar" label="Avatar" />
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input type="color" value={colour} onChange={(e) => setColour(e.target.value)} aria-label="Colour" />
        <select value={role} onChange={(e) => setRole(e.target.value as "kid" | "parent")}>
          <option value="kid">Kid</option>
          <option value="parent">Parent</option>
        </select>
        <input type="email" placeholder="Gmail for reminders (optional)" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button type="submit">Add</button>
      </form>
      {error && <div className="error-text">{error}</div>}
      <ul className="list">
        {members.map((m) => (
          <li key={m.id}>
            <span><span className="dot" style={{ background: m.colour }} /> {m.avatar} <b>{m.name}</b> · {m.role}</span>
            <EmailEdit member={m} onSaved={reload} onError={setError} />
            <button className="ghost" onClick={() => confirm(`Remove ${m.name}? Their tasks and stars are deleted too.`) && api.deleteMember(m.id).then(() => { reload(); onChanged(); })}>✕</button>
          </li>
        ))}
      </ul>
      <p className="muted small">When adding an event, tick “Send email reminder” and choose who gets it. On Cloudflare's free plan each address must be verified once in Email Routing → Destination addresses.</p>
    </section>
  );
}

function EmailEdit({ member, onSaved, onError }: { member: Member; onSaved: () => void; onError: (e: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(member.email ?? "");
  if (!editing) {
    return (
      <button className="ghost small email-btn" onClick={() => { setVal(member.email ?? ""); setEditing(true); }}>
        {member.email ? `📧 ${member.email}` : "+ add email"}
      </button>
    );
  }
  return (
    <form className="email-edit" onSubmit={async (e) => {
      e.preventDefault();
      try { await api.updateMember(member.id, { email: val.trim() || null }); setEditing(false); onSaved(); }
      catch (err) { onError((err as Error).message); }
    }}>
      <input type="email" autoFocus placeholder="name@gmail.com" value={val} onChange={(e) => setVal(e.target.value)} />
      <button type="submit">Save</button>
      <button type="button" className="ghost" onClick={() => setEditing(false)}>Cancel</button>
    </form>
  );
}
