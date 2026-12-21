import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BOARD_SUB, useSubscription } from "./live";
import { api, getPin, setPin, type Contrib, type Goal, type GoalBoard, type GoalCategory, type Member } from "./api";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DIGIT_COLOURS = ["#ff6b6b", "#4dabf7", "#51cf66", "#b197fc"];
const FAMILY = { id: null as number | null, name: "Family", avatar: "🏡", colour: "#b197fc" };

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

type Board = { id: number | null; name: string; avatar: string; colour: string; categories: GoalCategory[] };

const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
const boardPct = (b: Board) => avg(b.categories.flatMap((c) => c.goals.map((g) => g.pct)));

export default function GoalsView({ members }: { members: Member[] }) {
  const thisYear = new Date().getFullYear();
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [board, setBoard] = useState<GoalBoard | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [paper, setPaper] = useState<"A4" | "A3">("A4");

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
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    try { await fn(); load(); } catch (e) { setMsg((e as Error).message); load(); }
  }, [load]);

  const boards: Board[] = useMemo(() => {
    const cats = board?.categories ?? [];
    const people = [...members].sort((a, b) => (a.role === b.role ? 0 : a.role === "parent" ? -1 : 1));
    const list: Board[] = people.map((m) => ({ id: m.id, name: m.name, avatar: m.avatar, colour: m.colour, categories: cats.filter((c) => c.member_id === m.id) }));
    list.push({ ...FAMILY, categories: cats.filter((c) => c.member_id === null) });
    return list.filter((b) => b.categories.length || b.id === null || canEdit);
  }, [board, members, canEdit]);

  function printBoard() {
    let el = document.getElementById("page-size");
    if (!el) { el = document.createElement("style"); el.id = "page-size"; document.head.appendChild(el); }
    el.textContent = `@page { size: ${paper}; margin: 12mm; }`;
    window.print();
  }

  if (year === null) return <div className="empty">Loading…</div>;
  const isEmpty = board !== null && board.categories.length === 0;

  return (
    <div className="goals-view">
      <div className="goals-head">
        <div className="year-nav no-print">
          <button className="ghost" onClick={() => setYear(year - 1)} aria-label="Previous year">‹</button>
        </div>
        <h1 className="year-title">
          {String(year).split("").map((d, i) => <span key={i} style={{ color: DIGIT_COLOURS[i % 4] }}>{d}</span>)}
          <small>Family vision board</small>
        </h1>
        <div className="year-nav no-print">
          <button className="ghost" onClick={() => setYear(year + 1)} aria-label="Next year">›</button>
        </div>
      </div>

      <div className="goals-toolbar no-print">
        {years.length > 0 && (
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">
            {[...new Set([...years, thisYear, thisYear + 1, year])].sort().map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        )}
        {canEdit ? <span className="muted">✏️ Editing on</span> : <button className="ghost" onClick={unlock}>🔒 Unlock to edit</button>}
        <span className="spacer" />
        <select value={paper} onChange={(e) => setPaper(e.target.value as "A4" | "A3")} aria-label="Paper size">
          <option value="A4">A4</option>
          <option value="A3">A3</option>
        </select>
        <button className="ghost" onClick={printBoard}>🖨️ Print</button>
      </div>

      {msg && <div className="banner error no-print" onClick={() => setMsg(null)}>{msg}</div>}

      {isEmpty && (
        <div className="card start-year">
          <h2>No {year} board yet</h2>
          {canEdit ? (
            <div className="row-form" style={{ justifyContent: "center" }}>
              <button type="submit" onClick={() => run(async () => { await api.initYear(year); setYears((ys) => [...new Set([...ys, year])]); })}>
                Start {year} board
              </button>
              {years.includes(year - 1) && (
                <button className="ghost" onClick={() => run(async () => {
                  const r = await api.carryOver(year);
                  setYears((ys) => [...new Set([...ys, year])]);
                  setMsg(`Copied ${r.copied} unfinished goal(s) from ${year - 1}`);
                })}>
                  Carry over unfinished goals from {year - 1}
                </button>
              )}
            </div>
          ) : <p className="muted">Unlock to create it.</p>}
        </div>
      )}

      {!isEmpty && boards.map((b, bi) => (
        <BoardCard key={b.id ?? "family"} board={b} index={bi} year={year} members={members} canEdit={canEdit} run={run} />
      ))}

      {!isEmpty && <Summary boards={boards} members={members} />}
    </div>
  );
}

// ---------- one person's (or the family's) board ----------
function BoardCard({ board, index, year, members, canEdit, run }: {
  board: Board; index: number; year: number; members: Member[]; canEdit: boolean; run: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [newCat, setNewCat] = useState("");
  const pct = boardPct(board);
  const q = QUOTES[(index * 3 + year) % QUOTES.length];

  return (
    <section className="board" style={{ ["--c" as string]: board.colour }}>
      <header className="board-head">
        <span className="avatar big">{board.avatar}</span>
        <h2>{board.name}</h2>
        <Ring pct={pct} colour={board.colour} />
      </header>

      <div className="cat-grid">
        {board.categories.map((c) => (
          <CategoryCard key={c.id} cat={c} isFamily={board.id === null} members={members} canEdit={canEdit} run={run} />
        ))}
        <figure className="quote" style={{ ["--r" as string]: `${index % 2 ? 1.5 : -1.5}deg` }}>
          <p>{q[0]}</p>
          {q[1] && <span>— {q[1]}</span>}
        </figure>
      </div>

      {canEdit && (
        <form className="row-form add-cat no-print" onSubmit={(e) => { e.preventDefault(); if (!newCat.trim()) return; run(() => api.addCategory(year, board.id, newCat)); setNewCat(""); }}>
          <input placeholder="New category" value={newCat} onChange={(e) => setNewCat(e.target.value)} />
          <button type="submit">Add category</button>
        </form>
      )}
    </section>
  );
}

function CategoryCard({ cat, isFamily, members, canEdit, run }: {
  cat: GoalCategory; isFamily: boolean; members: Member[]; canEdit: boolean; run: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [month, setMonth] = useState("");

  function add(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    run(() => api.addGoal(cat.id, text, month || null));
    setText("");
    setMonth("");
  }

  return (
    <div className="cat-card">
      <div className="cat-head">
        <h3>{cat.name}</h3>
        <span className="cat-pct">{avg(cat.goals.map((g) => g.pct))}%</span>
        {canEdit && (
          <span className="no-print">
            <button className="ghost" title="Rename" onClick={() => { const n = window.prompt("Category name", cat.name); if (n && n.trim()) run(() => api.renameCategory(cat.id, n)); }}>✎</button>
            <button className="ghost" title="Delete" onClick={() => confirm(`Delete "${cat.name}" and its goals?`) && run(() => api.deleteCategory(cat.id))}>✕</button>
          </span>
        )}
      </div>
      {cat.goals.length === 0 && <p className="muted small">No goals yet.</p>}
      <ul className="goal-list">
        {cat.goals.map((g) => <GoalRow key={g.id} goal={g} isFamily={isFamily} members={members} canEdit={canEdit} run={run} />)}
      </ul>
      {canEdit && (
        <form className="goal-add no-print" onSubmit={add}>
          <input placeholder="Add a goal" value={text} onChange={(e) => setText(e.target.value)} />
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

function GoalRow({ goal, isFamily, members, canEdit, run }: {
  goal: Goal; isFamily: boolean; members: Member[]; canEdit: boolean; run: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [pct, setPct] = useState(goal.pct);
  const [editingContrib, setEditingContrib] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => setPct(goal.pct), [goal.pct]);

  // Save slider changes shortly after the user stops dragging
  function changePct(v: number) {
    setPct(v);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => run(() => api.updateGoal(goal.id, { pct: v })), 500);
  }

  const done = pct >= 100;
  const memberById = new Map(members.map((m) => [m.id, m]));

  return (
    <li className={`goal ${done ? "done" : ""}`}>
      <div className="goal-main">
        {canEdit ? (
          <input type="checkbox" className="no-print" checked={done} onChange={() => changePct(done ? 0 : 100)} aria-label="Done" />
        ) : <span className="tick">{done ? "✅" : "▫️"}</span>}
        <span className="goal-text">{goal.text}</span>
        {goal.target_month && <span className="chip">{goal.target_month}</span>}
        {canEdit && (
          <span className="no-print goal-actions">
            <button className="ghost" title="Edit" onClick={() => {
              const t = window.prompt("Goal", goal.text);
              if (t === null) return;
              const m = window.prompt("Target month (Jan–Dec, blank = any time)", goal.target_month ?? "");
              run(() => api.updateGoal(goal.id, { text: t, target_month: m && MONTHS.includes(m.slice(0, 3)) ? m.slice(0, 3) : null }));
            }}>✎</button>
            <button className="ghost" title="Delete" onClick={() => confirm(`Delete "${goal.text}"?`) && run(() => api.deleteGoal(goal.id))}>✕</button>
          </span>
        )}
      </div>

      <div className="goal-progress">
        {canEdit ? (
          <input type="range" className="no-print" min={0} max={100} step={5} value={pct} onChange={(e) => changePct(Number(e.target.value))} aria-label="Progress" />
        ) : null}
        <div className="pbar"><div style={{ width: `${pct}%` }} /></div>
        <span className="pnum">{pct}%</span>
      </div>

      {isFamily && (
        <div className="contrib">
          {goal.contrib.map((c) => {
            const m = memberById.get(c.member_id);
            return m ? <span key={c.member_id} className="chip" style={{ background: m.colour + "33" }}>{m.avatar} {m.name} {c.pct}%</span> : null;
          })}
          {canEdit && !editingContrib && <button className="ghost small no-print" onClick={() => setEditingContrib(true)}>{goal.contrib.length ? "edit split" : "+ who's helping"}</button>}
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
    <div className="contrib-edit no-print">
      {members.map((m) => (
        <label key={m.id}>
          {m.avatar} {m.name}
          <input type="number" min={0} max={100} step={5} value={vals[m.id] ?? 0} onChange={(e) => setVals({ ...vals, [m.id]: Number(e.target.value) })} />%
        </label>
      ))}
      <span className={total > 100 ? "error-text" : "muted"}>Total {total}%</span>
      <button type="submit" disabled={total > 100} onClick={() => onDone(Object.entries(vals).map(([id, pct]) => ({ member_id: Number(id), pct })))}>Save</button>
      <button className="ghost" onClick={() => onDone(null)}>Cancel</button>
    </div>
  );
}

// ---------- "Where we're at" summary ----------
function Summary({ boards, members }: { boards: Board[]; members: Member[] }) {
  const family = boards.find((b) => b.id === null);
  const familyGoals = family?.categories.flatMap((c) => c.goals) ?? [];
  const share = new Map<number, number>();
  for (const g of familyGoals) for (const c of g.contrib) share.set(c.member_id, (share.get(c.member_id) ?? 0) + c.pct);
  const shareTotal = [...share.values()].reduce((s, v) => s + v, 0);
  const slices = members
    .filter((m) => share.get(m.id))
    .map((m) => ({ label: `${m.avatar} ${m.name}`, value: share.get(m.id)! / shareTotal, colour: m.colour }));

  return (
    <section className="summary">
      <h2>Where we're at</h2>
      <div className="pies">
        {boards.filter((b) => b.categories.some((c) => c.goals.length)).map((b) => {
          const goals = b.categories.flatMap((c) => c.goals);
          const done = goals.filter((g) => g.pct >= 100).length;
          return (
            <div key={b.id ?? "family"} className="pie-card">
              <Ring pct={boardPct(b)} colour={b.colour} size={120} />
              <div><b>{b.avatar} {b.name}</b><div className="muted small">{done} of {goals.length} goals done</div></div>
            </div>
          );
        })}
        {slices.length > 0 && (
          <div className="pie-card">
            <Pie slices={slices} />
            <div>
              <b>🏡 Who's helping the family</b>
              {slices.map((s) => <div key={s.label} className="small"><span className="dot" style={{ background: s.colour }} /> {s.label} {Math.round(s.value * 100)}%</div>)}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function Ring({ pct, colour, size = 72 }: { pct: number; colour: string; size?: number }) {
  const r = 42, c = 2 * Math.PI * r;
  return (
    <svg className="ring" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={`${pct}% complete`}>
      <circle cx="50" cy="50" r={r} fill="none" stroke="#edf0f7" strokeWidth="12" />
      {pct > 0 && (
        <circle cx="50" cy="50" r={r} fill="none" stroke={colour} strokeWidth="12" strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 50 50)" />
      )}
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central" fontSize="22" fontWeight="800" fill="#1e2a4a">{pct}%</text>
    </svg>
  );
}

function Pie({ slices }: { slices: { value: number; colour: string; label: string }[] }) {
  let a = -Math.PI / 2;
  return (
    <svg width={120} height={120} viewBox="0 0 100 100" role="img" aria-label="Contribution split">
      {slices.length === 1 ? <circle cx="50" cy="50" r="46" fill={slices[0].colour} /> : slices.map((s) => {
        const a2 = a + s.value * 2 * Math.PI;
        const d = `M50 50 L${50 + 46 * Math.cos(a)} ${50 + 46 * Math.sin(a)} A46 46 0 ${s.value > 0.5 ? 1 : 0} 1 ${50 + 46 * Math.cos(a2)} ${50 + 46 * Math.sin(a2)} Z`;
        a = a2;
        return <path key={s.label} d={d} fill={s.colour} stroke="#fff" strokeWidth="1.5" />;
      })}
    </svg>
  );
}
