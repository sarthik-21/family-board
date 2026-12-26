import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BOARD_SUB, useSubscription } from "./live";
import DayBreakdown from "./DayBreakdown";
import { api, getPin, setPin, type Contrib, type Goal, type GoalBoard, type GoalCategory, type Member } from "./api";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Original vision board palette: coral, blue, green, family lavender
const DIGIT_COLOURS = ["#e07a5f", "#3f8fc9", "#4fa86a", "#8f74c9"];
const FAMILY = { id: null as number | null, name: "Family", avatar: "🏡", colour: "#8f74c9", role: "family" as const };
const NOTE_COLOURS = ["#fde2e4", "#e2ecf9", "#e3f4e1", "#efe7fb", "#fff1c9"];

const QUOTES: [string, string][] = [
  ["A journey of a thousand miles begins with a single step.", "Lao Tzu"],
  ["Little by little, one travels far.", "Spanish proverb"],
  ["Fall seven times, stand up eight.", "Japanese proverb"],
  ["The best time to plant a tree was twenty years ago. The second best time is now.", "Chinese proverb"],
  ["Well begun is half done.", "Aristotle"],
  ["Small steps every day add up to big changes.", ""],
  ["Dream big. Start small. Begin today.", ""],
  ["Many hands make light work.", "English proverb"],
  ["Be brave, be kind, keep trying.", ""],
  ["Health is the greatest wealth.", "Old saying"],
];

type Role = "parent" | "kid" | "family";
type Board = { id: number | null; name: string; avatar: string; colour: string; role: Role; categories: GoalCategory[] };
type Run = (fn: () => Promise<unknown>) => Promise<void>;
type Undoable = { label: string; undo: () => Promise<unknown> };
type Ctx = { year: number; members: Member[]; canEdit: boolean; run: Run; offerUndo: (u: Undoable) => void };

const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
// A goal's % is its weight in the category; progress = weight of done goals / total weight
// (falls back to counting goals when no weights are set)
function catPct(goals: Goal[]) {
  if (!goals.length) return 0;
  const total = sum(goals.map((g) => g.weight));
  if (!total) return Math.round((goals.filter((g) => g.done).length / goals.length) * 100);
  return Math.round((sum(goals.filter((g) => g.done).map((g) => g.weight)) / total) * 100);
}
const boardPct = (b: Board) => avg(b.categories.filter((c) => c.goals.length).map((c) => catPct(c.goals)));
const ROLE_TAG: Record<Role, string> = { parent: "Parent", kid: "Kid", family: "Together" };

async function restoreGoal(categoryId: number, g: Goal) {
  const row = await api.addGoal(categoryId, g.text, g.target_month, g.weight);
  if (g.done) await api.updateGoal(row.id, { done: true });
  if (g.contrib.length) await api.setContrib(row.id, g.contrib);
}

export default function GoalsView({ members }: { members: Member[] }) {
  const thisYear = new Date().getFullYear();
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [board, setBoard] = useState<GoalBoard | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [paper, setPaper] = useState<"A4" | "A3">("A4");
  const [toast, setToast] = useState<Undoable | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  // Pick a sensible starting year: in Nov/Dec show next year's board if it exists
  useEffect(() => {
    api.goalYears().then((ys) => {
      setYears(ys);
      const next = thisYear + 1;
      setYear(new Date().getMonth() >= 10 && ys.includes(next) ? next : ys.includes(thisYear) ? thisYear : ys.includes(next) ? next : thisYear);
    }).catch((e: Error) => setMsg(e.message));
    const p = getPin();
    if (p) api.checkPin(p).then(() => setCanEdit(true)).catch(() => setPin(null));
  }, [thisYear]);

  const load = useCallback(() => {
    if (year === null) return;
    api.goals(year).then(setBoard).catch((e: Error) => setMsg(e.message));
  }, [year]);
  useEffect(load, [load]);
  useSubscription(BOARD_SUB, { kinds: ["GOALS"] }, load); // live: someone else edited goals

  async function unlock() {
    const pin = window.prompt("Parent PIN to edit goals");
    if (!pin) return;
    try { await api.checkPin(pin); setPin(pin); setCanEdit(true); } catch { setMsg("Wrong PIN"); }
  }

  // Wrap a mutation: run it, reload, show any error
  const run: Run = useCallback(async (fn) => {
    try { await fn(); load(); } catch (e) { setMsg((e as Error).message); load(); }
  }, [load]);

  const offerUndo = useCallback((u: Undoable) => {
    window.clearTimeout(toastTimer.current);
    setToast(u);
    toastTimer.current = window.setTimeout(() => setToast(null), 7000);
  }, []);

  const boards: Board[] = useMemo(() => {
    const cats = board?.categories ?? [];
    const people = [...members].sort((a, b) => (a.role === b.role ? 0 : a.role === "parent" ? -1 : 1));
    const list: Board[] = people.map((m) => ({ id: m.id, name: m.name, avatar: m.avatar, colour: m.colour, role: m.role, categories: cats.filter((c) => c.member_id === m.id) }));
    list.push({ ...FAMILY, categories: cats.filter((c) => c.member_id === null) });
    return list.filter((b) => b.categories.length || b.id === null || canEdit);
  }, [board, members, canEdit]);

  function printBoard() {
    let el = document.getElementById("page-size");
    if (!el) { el = document.createElement("style"); el.id = "page-size"; document.head.appendChild(el); }
    el.textContent = `@page { size: ${paper}; margin: 10mm; }`;
    document.documentElement.dataset.paper = paper;
    window.print();
  }

  if (year === null) return <div className="empty">Loading…</div>;
  const isEmpty = board !== null && board.categories.length === 0;
  const ctx: Ctx = { year, members, canEdit, run, offerUndo };

  return (
    <div className="vb">
      <header className="vb-hero">
        <div className="vb-digits" aria-hidden="true">
          {String(year).split("").map((d, i) => <span key={i} style={{ color: DIGIT_COLOURS[i % 4] }}>{d}</span>)}
        </div>
        <div className="vb-hero-inner">
          <button className="vb-nav no-print" onClick={() => setYear(year - 1)} aria-label="Previous year">‹</button>
          <div className="vb-title">
            <p className="vb-eyebrow">Our family vision board</p>
            <h1>Dreams for {year}</h1>
            <p className="vb-sub">Big hopes, small steps — together.</p>
          </div>
          <button className="vb-nav no-print" onClick={() => setYear(year + 1)} aria-label="Next year">›</button>
        </div>
        <div className="vb-toolbar no-print">
          {years.length > 0 && (
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">
              {[...new Set([...years, thisYear, thisYear + 1, year])].sort().map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
          {canEdit ? <span className="vb-pill">✏️ Editing on</span> : <button className="vb-btn ghost" onClick={unlock}>🔒 Unlock to edit</button>}
          <span className="spacer" />
          <select value={paper} onChange={(e) => setPaper(e.target.value as "A4" | "A3")} aria-label="Paper size">
            <option value="A4">A4</option>
            <option value="A3">A3</option>
          </select>
          <button className="vb-btn ghost" onClick={printBoard}>🖨️ Print</button>
        </div>
      </header>

      {msg && <div className="banner error no-print" onClick={() => setMsg(null)}>{msg}</div>}

      <DayBreakdown members={members} categories={board?.categories ?? []} canEdit={canEdit} />

      {isEmpty && (
        <div className="vb-board vb-start" style={{ ["--c" as string]: FAMILY.colour }}>
          <h2 className="vb-board-title">No {year} board yet</h2>
          {canEdit ? (
            <div className="vb-start-actions">
              <button className="vb-btn" onClick={() => run(async () => { await api.initYear(year); setYears((ys) => [...new Set([...ys, year])]); })}>
                Start {year} board
              </button>
              {years.includes(year - 1) && (
                <button className="vb-btn ghost" onClick={() => run(async () => {
                  const r = await api.carryOver(year);
                  setYears((ys) => [...new Set([...ys, year])]);
                  setMsg(`Copied ${r.copied} unfinished goal(s) from ${year - 1}`);
                })}>
                  Carry over unfinished goals from {year - 1}
                </button>
              )}
            </div>
          ) : <p className="vb-muted">Unlock to create it.</p>}
        </div>
      )}

      {!isEmpty && boards.map((b, bi) => <BoardCard key={b.id ?? "family"} board={b} index={bi} ctx={ctx} />)}
      {!isEmpty && <Summary boards={boards} members={members} />}

      {toast && (
        <div className="vb-toast no-print" role="status">
          <span>{toast.label}</span>
          <button onClick={() => { const u = toast; setToast(null); run(u.undo); }}>Undo</button>
        </div>
      )}
    </div>
  );
}

// ---------- one person's (or the family's) board ----------
function BoardCard({ board, index, ctx }: { board: Board; index: number; ctx: Ctx }) {
  const { year, canEdit, run } = ctx;
  const [newCat, setNewCat] = useState("");
  const [adding, setAdding] = useState(false);
  const pct = boardPct(board);
  const q = QUOTES[(index * 3 + year) % QUOTES.length];
  const goals = board.categories.flatMap((c) => c.goals);
  const done = goals.filter((g) => g.done).length;

  return (
    <section className={`vb-board role-${board.role}`} style={{ ["--c" as string]: board.colour }}>
      <header className="vb-board-head">
        <span className="vb-avatar">{board.avatar}</span>
        <div className="vb-board-name">
          <h2 className="vb-board-title">{board.id === null ? "Our family" : `${board.name}'s`} goals <span className="vb-role">{ROLE_TAG[board.role]}</span></h2>
          <p className="vb-muted">{goals.length ? `${done} of ${goals.length} done` : "Nothing here yet"}</p>
        </div>
        <ConicPie pct={pct} colour={board.colour} size={64} />
      </header>

      <div className="vb-grid">
        {board.categories.map((c) => <CategoryCard key={c.id} cat={c} isFamily={board.id === null} ctx={ctx} />)}
        <figure className="vb-note" style={{ ["--r" as string]: `${index % 2 ? 2 : -2}deg`, ["--n" as string]: NOTE_COLOURS[index % NOTE_COLOURS.length] }}>
          <blockquote>“{q[0]}”</blockquote>
          {q[1] && <figcaption>— {q[1]}</figcaption>}
        </figure>
      </div>

      {canEdit && (adding ? (
        <form className="vb-inline no-print" onSubmit={(e) => { e.preventDefault(); if (!newCat.trim()) return; run(() => api.addCategory(year, board.id, newCat)); setNewCat(""); setAdding(false); }}>
          <input autoFocus placeholder="Category name (e.g. Health, Learning)" value={newCat} onChange={(e) => setNewCat(e.target.value)} />
          <button type="submit" className="vb-btn">Add</button>
          <button type="button" className="vb-btn ghost" onClick={() => { setAdding(false); setNewCat(""); }}>Cancel</button>
        </form>
      ) : (
        <button className="vb-add-cat no-print" onClick={() => setAdding(true)}>＋ Add a category</button>
      ))}
    </section>
  );
}

function CategoryCard({ cat, isFamily, ctx }: { cat: GoalCategory; isFamily: boolean; ctx: Ctx }) {
  const { year, canEdit, run, offerUndo } = ctx;
  const [text, setText] = useState("");
  const [month, setMonth] = useState("");
  const [weight, setWeight] = useState("");
  const [renaming, setRenaming] = useState(false);
  const totalWeight = sum(cat.goals.map((g) => g.weight));
  const [name, setName] = useState(cat.name);

  function add(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    run(() => api.addGoal(cat.id, text, month || null, Number(weight) || 0));
    setText("");
    setMonth("");
    setWeight("");
  }

  function remove() {
    const snap = cat;
    run(() => api.deleteCategory(cat.id));
    offerUndo({
      label: `Deleted “${snap.name}”`,
      undo: async () => {
        const row = await api.addCategory(year, snap.member_id, snap.name);
        for (const g of snap.goals) await restoreGoal(row.id, g);
      },
    });
  }

  return (
    <div className="vb-cat">
      <div className="vb-cat-head">
        {renaming ? (
          <form className="vb-inline" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(() => api.renameCategory(cat.id, name)); setRenaming(false); }}>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-label="Category name" />
            <button type="submit" className="vb-btn small">Save</button>
            <button type="button" className="vb-btn ghost small" onClick={() => { setRenaming(false); setName(cat.name); }}>Cancel</button>
          </form>
        ) : (
          <>
            <h3>{cat.name}</h3>
            <span className="vb-cat-pct" title="Weighted progress">{catPct(cat.goals)}%</span>
            {canEdit && (
              <span className="vb-icons no-print">
                <button title="Rename" onClick={() => { setName(cat.name); setRenaming(true); }}>✎</button>
                <button title="Delete" onClick={remove}>✕</button>
              </span>
            )}
          </>
        )}
      </div>
      {cat.goals.length === 0 && <p className="vb-muted small">No goals yet.</p>}
      {canEdit && cat.goals.length > 0 && totalWeight !== 100 && (
        <p className="vb-weight-warn no-print">Weights add up to {totalWeight}%{totalWeight ? " (progress is scaled to 100)" : " — set a weight on each goal"}</p>
      )}
      <ul className="vb-goals">
        {cat.goals.map((g) => <GoalRow key={g.id} goal={g} isFamily={isFamily} ctx={ctx} />)}
      </ul>
      {canEdit && (
        <form className="vb-goal-add no-print" onSubmit={add}>
          <input placeholder="Add a goal…" value={text} onChange={(e) => setText(e.target.value)} />
          <input className="vb-weight-in" type="number" min={0} max={100} step={5} placeholder="%" value={weight} onChange={(e) => setWeight(e.target.value)} aria-label="Weight %" title="Weight in this category (%)" />
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Target month">
            <option value="">Any time</option>
            {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <button type="submit" aria-label="Add goal">＋</button>
        </form>
      )}
    </div>
  );
}

function GoalRow({ goal, isFamily, ctx }: { goal: Goal; isFamily: boolean; ctx: Ctx }) {
  const { members, canEdit, run, offerUndo } = ctx;
  const [done, setDone] = useState(!!goal.done);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(goal.text);
  const [month, setMonth] = useState(goal.target_month ?? "");
  const [weight, setWeight] = useState(String(goal.weight || ""));
  const [editingContrib, setEditingContrib] = useState(false);
  useEffect(() => setDone(!!goal.done), [goal.done]);

  function toggleDone() {
    setDone(!done);
    run(() => api.updateGoal(goal.id, { done: !done }));
  }

  function remove() {
    const snap = goal;
    run(() => api.deleteGoal(goal.id));
    offerUndo({ label: `Deleted “${snap.text}”`, undo: () => restoreGoal(snap.category_id, snap) });
  }

  const memberById = new Map(members.map((m) => [m.id, m]));

  if (editing) {
    return (
      <li className="vb-goal editing no-print">
        <form className="vb-inline" onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          run(() => api.updateGoal(goal.id, { text, target_month: month || null, weight: Number(weight) || 0 }));
          setEditing(false);
        }}>
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label="Goal" />
          <label className="vb-weight-label">Weight <input className="vb-weight-in" type="number" min={0} max={100} step={5} value={weight} onChange={(e) => setWeight(e.target.value)} aria-label="Weight %" />%</label>
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Target month">
            <option value="">Any time</option>
            {MONTHS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <button type="submit" className="vb-btn small">Save</button>
          <button type="button" className="vb-btn ghost small" onClick={() => setEditing(false)}>Cancel</button>
        </form>
      </li>
    );
  }

  return (
    <li className={`vb-goal ${done ? "done" : ""}`}>
      <div className="vb-goal-main">
        <button
          className={`vb-tick ${done ? "on" : ""}`}
          disabled={!canEdit}
          onClick={toggleDone}
          aria-label={done ? "Mark not done" : "Mark done"}
          aria-pressed={done}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" /></svg>
        </button>
        <span className="vb-goal-text">{goal.text}</span>
        {goal.target_month && <span className="vb-chip">{goal.target_month}</span>}
        {goal.weight > 0 && <span className="vb-weight" title="Weight in this category">{goal.weight}%</span>}
        {canEdit && (
          <span className="vb-icons no-print">
            <button title="Edit" onClick={() => { setText(goal.text); setMonth(goal.target_month ?? ""); setWeight(String(goal.weight || "")); setEditing(true); }}>✎</button>
            <button title="Delete" onClick={remove}>✕</button>
          </span>
        )}
      </div>

      {isFamily && (
        <div className="vb-contrib">
          {goal.contrib.map((c) => {
            const m = memberById.get(c.member_id);
            return m ? <span key={c.member_id} className="vb-chip" style={{ background: `color-mix(in srgb, ${m.colour} 22%, white)` }}>{m.avatar} {m.name} {c.pct}%</span> : null;
          })}
          {canEdit && !editingContrib && <button className="vb-link no-print" onClick={() => setEditingContrib(true)}>{goal.contrib.length ? "edit split" : "+ who's helping"}</button>}
          {editingContrib && <ContribEditor goal={goal} members={members} onDone={(list) => { setEditingContrib(false); if (list) run(() => api.setContrib(goal.id, list)); }} />}
        </div>
      )}
    </li>
  );
}

function ContribEditor({ goal, members, onDone }: { goal: Goal; members: Member[]; onDone: (list: Contrib[] | null) => void }) {
  const [vals, setVals] = useState<Record<number, number>>(() => Object.fromEntries(goal.contrib.map((c) => [c.member_id, c.pct])));
  const total = Object.values(vals).reduce((s, v) => s + (v || 0), 0);
  return (
    <div className="vb-contrib-edit no-print">
      {members.map((m) => (
        <label key={m.id}>
          {m.avatar} {m.name}
          <input type="number" min={0} max={100} step={5} value={vals[m.id] ?? 0} onChange={(e) => setVals({ ...vals, [m.id]: Number(e.target.value) })} />%
        </label>
      ))}
      <span className={total > 100 ? "error-text" : "vb-muted"}>Total {total}%</span>
      <button className="vb-btn small" disabled={total > 100} onClick={() => onDone(Object.entries(vals).map(([id, pct]) => ({ member_id: Number(id), pct })))}>Save</button>
      <button className="vb-btn ghost small" onClick={() => onDone(null)}>Cancel</button>
    </div>
  );
}

// ---------- "Where we're at" + "Who's contributing" ----------
function Summary({ boards, members }: { boards: Board[]; members: Member[] }) {
  const family = boards.find((b) => b.id === null);
  const familyGoals = family?.categories.flatMap((c) => c.goals) ?? [];
  const share = new Map<number, number>();
  for (const g of familyGoals) for (const c of g.contrib) share.set(c.member_id, (share.get(c.member_id) ?? 0) + c.pct);
  const shareTotal = [...share.values()].reduce((s, v) => s + v, 0);
  const slices = members.filter((m) => share.get(m.id)).map((m) => ({ m, value: share.get(m.id)! / shareTotal }));
  let acc = 0;
  const gradient = slices.map(({ m, value }) => { const from = acc; acc += value * 100; return `${m.colour} ${from}% ${acc}%`; }).join(", ");

  return (
    <section className="vb-summary">
      <h2 className="vb-board-title" style={{ ["--c" as string]: FAMILY.colour }}>Where we're at</h2>
      <div className="vb-pies">
        {boards.filter((b) => b.categories.some((c) => c.goals.length)).map((b) => {
          const goals = b.categories.flatMap((c) => c.goals);
          const done = goals.filter((g) => g.done).length;
          return (
            <div key={b.id ?? "family"} className="vb-pie-card" style={{ ["--c" as string]: b.colour }}>
              <ConicPie pct={boardPct(b)} colour={b.colour} size={110} />
              <b>{b.avatar} {b.name}</b>
              <span className="vb-muted small">{done} of {goals.length} goals done</span>
            </div>
          );
        })}
      </div>

      {slices.length > 0 && (
        <>
          <h3 className="vb-sub-title">Who's contributing</h3>
          <div className="vb-contributors">
            <div className="vb-share-pie" style={{ background: `conic-gradient(${gradient})` }} role="img" aria-label="Contribution split" />
            <ul>
              {slices.map(({ m, value }) => (
                <li key={m.id}>
                  <span className="vb-dot" style={{ background: m.colour }} />
                  <span className="vb-who">{m.avatar} {m.name}</span>
                  <span className="vb-share-bar"><span style={{ width: `${Math.round(value * 100)}%`, background: m.colour }} /></span>
                  <b>{Math.round(value * 100)}%</b>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}

function ConicPie({ pct, colour, size }: { pct: number; colour: string; size: number }) {
  return (
    <div
      className="vb-pie"
      role="img"
      aria-label={`${pct}% complete`}
      style={{ width: size, height: size, background: `conic-gradient(${colour} ${pct}%, color-mix(in srgb, ${colour} 16%, white) 0)` }}
    >
      <span style={{ fontSize: Math.round(size / 4.2) }}>{pct}%</span>
    </div>
  );
}
