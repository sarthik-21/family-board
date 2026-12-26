import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type DayBlock, type DayKind, type DayPart, type DayPlan, type GoalCategory, type Member } from "./api";
import { BOARD_SUB, useSubscription } from "./live";
import IconPicker from "./IconPicker";

// Validated with the dataviz palette checker (light surface): blocks, then goal categories, in fixed order
const BLOCK_COLOURS = ["#5a63c4", "#4fa86a", "#3f8fc9", "#e07a5f", "#8f74c9", "#c9971a"];
const GOAL_COLOURS = ["#8f74c9", "#2a9d8f", "#c9971a", "#c2577a", "#6f8f2f"];
const KINDS: { key: DayKind; label: string; days: number; hint: string }[] = [
  { key: "weekday", label: "Mon–Fri", days: 5, hint: "Work days" },
  { key: "saturday", label: "Saturday", days: 1, hint: "Goal day" },
  { key: "sunday", label: "Sunday", days: 1, hint: "Free day" },
];
const todayKind = (): DayKind => { const d = new Date().getDay(); return d === 6 ? "saturday" : d === 0 ? "sunday" : "weekday"; };
const fmt = (h: number) => `${Math.round(h * 100) / 100}h`;
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const devOf = (part: DayPart) => sum(part.blocks.filter((b) => b.dev).map((b) => b.hours));

type Seg = { key: string; label: string; icon?: string; hours: number; colour: string; hatch?: boolean; note?: string };

/** One stacked bar (segments sized by hours) with hover/focus tooltip, inline labels and a legend */
function StackBar({ segs, total, scale }: { segs: Seg[]; total: number; scale?: number[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const shown = segs.filter((s) => s.hours > 0);
  let left = 0;
  const placed = shown.map((s) => { const p = { ...s, left: (left / total) * 100, width: (s.hours / total) * 100 }; left += s.hours; return p; });
  const h = placed.find((p) => p.key === hover);
  return (
    <div className="db-chart">
      <div className="db-bar" role="img" aria-label={shown.map((s) => `${s.label} ${fmt(s.hours)}`).join(", ")} onMouseLeave={() => setHover(null)}>
        <div className="db-track">
          {placed.map((p) => (
            <div
              key={p.key}
              className={`db-seg ${p.hatch ? "hatch" : ""} ${hover && hover !== p.key ? "dim" : ""}`}
              style={{ width: `${p.width}%`, ["--seg" as string]: p.colour }}
              tabIndex={0}
              onMouseEnter={() => setHover(p.key)}
              onFocus={() => setHover(p.key)}
              onBlur={() => setHover(null)}
              onClick={() => setHover(hover === p.key ? null : p.key)}
            >
              {p.width >= 11 && <span className="db-seg-label">{p.icon} {p.width >= 22 ? `${p.label} ` : ""}{fmt(p.hours)}</span>}
            </div>
          ))}
        </div>
        {h && (
          <div className="db-tip" style={{ left: `${Math.min(85, Math.max(15, h.left + h.width / 2))}%` }}>
            <b>{h.icon} {h.label}</b>
            <span>{fmt(h.hours)} · {Math.round((h.hours / total) * 100)}%{h.note ? ` · ${h.note}` : ""}</span>
          </div>
        )}
      </div>
      {scale && (
        <div className="db-scale" aria-hidden="true">
          {scale.map((t) => <span key={t} style={{ left: `${(t / total) * 100}%` }}>{t}h</span>)}
        </div>
      )}
      <ul className="db-legend">
        {shown.map((s) => (
          <li key={s.key} className={hover === s.key ? "on" : ""} onMouseEnter={() => setHover(s.key)} onMouseLeave={() => setHover(null)}>
            <i className={s.hatch ? "hatch" : ""} style={{ ["--seg" as string]: s.colour }} />
            <span>{s.icon} {s.label}</span>
            <b>{fmt(s.hours)}</b>
            {s.note && <small>{s.note}</small>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function DayBreakdown({ members, categories, canEdit }: { members: Member[]; categories: GoalCategory[]; canEdit: boolean }) {
  const people = useMemo(() => [...members].sort((a, b) => (a.role === b.role ? 0 : a.role === "parent" ? -1 : 1)), [members]);
  const [memberId, setMemberId] = useState<number | null>(null);
  const [kind, setKind] = useState<DayKind>(todayKind);
  const [plan, setPlan] = useState<DayPlan | null>(null);
  const [draft, setDraft] = useState<DayPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (memberId === null && people.length) setMemberId(people[0].id); }, [people, memberId]);

  const load = useCallback(() => {
    if (memberId === null) return;
    api.dayPlan(memberId).then(setPlan).catch((e: Error) => setError(e.message));
  }, [memberId]);
  useEffect(load, [load]);
  useSubscription(BOARD_SUB, { kinds: ["GOALS"] }, () => { if (!draft) load(); });

  if (!people.length || !plan) return null;
  const member = people.find((m) => m.id === memberId) ?? people[0];
  const full = draft ?? plan;
  const p = full[kind];
  const total = sum(p.blocks.map((b) => b.hours));
  const devHours = devOf(p);
  const planned = sum(p.dev.map((d) => d.hours));
  const goalCats = [...new Set(categories.filter((c) => c.member_id === member.id || c.member_id === null).map((c) => `${c.member_id === null ? "🏡 " : ""}${c.name}`))];
  // keep allocations for categories missing from this year's board visible so nothing silently disappears
  const allDevNames = [...new Set([...goalCats, ...KINDS.flatMap((k) => full[k.key].dev.map((d) => d.name))])];
  const colourOf = (name: string) => GOAL_COLOURS[allDevNames.indexOf(name) % GOAL_COLOURS.length];

  const daySegs: Seg[] = [
    ...p.blocks.map((b) => ({ key: b.key, label: b.label, icon: b.icon, hours: b.hours, colour: b.colour, note: b.fixed ? "non-negotiable" : b.dev ? "for goals" : undefined })),
    ...(total < 24 ? [{ key: "_left", label: "Not planned", icon: "❔", hours: 24 - total, colour: "#adb5bd", hatch: true }] : []),
  ];
  const devSegs: Seg[] = [
    ...p.dev.map((d) => ({ key: d.name, label: d.name, hours: d.hours, colour: colourOf(d.name) })),
    ...(devHours > planned ? [{ key: "_free", label: "Not linked to a goal yet", hours: devHours - planned, colour: "#adb5bd", hatch: true }] : []),
  ];

  // Week: goal time across Mon–Fri ×5, Saturday, Sunday
  const weekGoalHours = sum(KINDS.map((k) => devOf(full[k.key]) * k.days));
  const weekByCat = allDevNames
    .map((n) => ({ name: n, hours: sum(KINDS.map((k) => (full[k.key].dev.find((d) => d.name === n)?.hours ?? 0) * k.days)) }))
    .filter((x) => x.hours > 0);
  const weekSegs: Seg[] = [
    ...weekByCat.map((x) => ({ key: x.name, label: x.name, hours: x.hours, colour: colourOf(x.name) })),
    ...(weekGoalHours > sum(weekByCat.map((x) => x.hours)) ? [{ key: "_free", label: "Not linked to a goal yet", hours: weekGoalHours - sum(weekByCat.map((x) => x.hours)), colour: "#adb5bd", hatch: true }] : []),
  ];

  const setPart = (part: DayPart) => setDraft({ ...full, [kind]: part });
  const setBlock = (i: number, patch: Partial<DayBlock>) => setPart({ ...p, blocks: p.blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const setDev = (name: string, hours: number) => {
    const rest = p.dev.filter((d) => d.name !== name);
    setPart({ ...p, dev: hours > 0 ? [...rest, { name, hours }].sort((a, b) => allDevNames.indexOf(a.name) - allDevNames.indexOf(b.name)) : rest });
  };
  const addBlock = () => {
    const used = new Set(p.blocks.map((b) => b.colour));
    const colour = BLOCK_COLOURS.find((c) => !used.has(c)) ?? BLOCK_COLOURS[p.blocks.length % BLOCK_COLOURS.length];
    setPart({ ...p, blocks: [...p.blocks, { key: `b${Date.now()}`, label: "New block", icon: "⏱️", hours: Math.min(1, Math.max(0, 24 - total)), colour }] });
  };
  const badKinds = KINDS.filter((k) => sum(full[k.key].blocks.map((b) => b.hours)) > 24 || sum(full[k.key].dev.map((d) => d.hours)) > devOf(full[k.key]));

  async function save() {
    if (!draft || memberId === null) return;
    try { setPlan(await api.saveDayPlan(memberId, draft)); setDraft(null); setError(null); }
    catch (e) { setError((e as Error).message); }
  }

  const status = total === 24 ? null : total < 24 ? `${fmt(24 - total)} of the day isn't planned yet` : `Over by ${fmt(total - 24)} — a day only has 24h`;

  return (
    <section className="vb-board vb-day" style={{ ["--c" as string]: member.colour }}>
      <header className="vb-board-head">
        <span className="vb-avatar">⏰</span>
        <div className="vb-board-name">
          <h2 className="vb-board-title">Day breakdown <span className="vb-role">24 hours</span></h2>
          <p className="vb-muted">How {member.name}'s ideal day is spent — plan everything to fit this.</p>
        </div>
        {canEdit && !draft && <button className="vb-btn ghost no-print" onClick={() => setDraft(structuredClone(plan))}>✎ Edit</button>}
      </header>

      <div className="db-controls no-print">
        {people.length > 1 && (
          <div className="db-people">
            {people.map((m) => (
              <button key={m.id} className={m.id === member.id ? "on" : ""} style={{ ["--c" as string]: m.colour }} onClick={() => { setDraft(null); setMemberId(m.id); }}>
                {m.avatar} {m.name}
              </button>
            ))}
          </div>
        )}
        <div className="cal-modes" role="tablist" aria-label="Day type">
          {KINDS.map((k) => (
            <button key={k.key} role="tab" aria-selected={kind === k.key} className={kind === k.key ? "active" : ""} onClick={() => setKind(k.key)}>
              {k.label} <small>{k.hint}</small>
            </button>
          ))}
        </div>
      </div>
      <h3 className="db-print-title">{KINDS.find((k) => k.key === kind)!.label}</h3>

      <StackBar segs={daySegs} total={Math.max(24, total)} scale={[0, 6, 12, 18, 24]} />
      {status && <p className={`db-status ${total > 24 ? "bad" : ""}`}>⚠️ {status}</p>}

      {devHours > 0 ? (
        <div className="db-dev">
          <h3>🎯 Goal time — {fmt(devHours)} on {KINDS.find((k) => k.key === kind)!.label}</h3>
          <StackBar segs={devSegs} total={Math.max(devHours, planned)} />
          {planned > devHours && <p className="db-status bad">⚠️ Goal time is {fmt(planned - devHours)} more than the time set aside</p>}
          {!draft && p.dev.length === 0 && <p className="vb-muted small">{canEdit ? "Tap ✎ Edit to split this time across goal categories." : "Not linked to goals yet."}</p>}
        </div>
      ) : (
        <p className="vb-muted db-rest">😌 No goal planning on this day — it's for rest.</p>
      )}

      {weekGoalHours > 0 && (
        <div className="db-dev db-week">
          <h3>📆 This adds up to {fmt(weekGoalHours)} of goal time a week</h3>
          <p className="vb-muted small">{KINDS.filter((k) => devOf(full[k.key])).map((k) => `${k.label} ${fmt(devOf(full[k.key]))}${k.days > 1 ? ` × ${k.days}` : ""}`).join(" + ")}</p>
          <StackBar segs={weekSegs} total={weekGoalHours} />
        </div>
      )}

      {draft && (
        <div className="db-edit no-print">
          <h3>{KINDS.find((k) => k.key === kind)!.label} blocks <small className={total === 24 ? "ok" : "warn"}>{fmt(total)} / 24h</small></h3>
          {p.blocks.map((b, i) => (
            <div key={b.key} className="db-row">
              <IconPicker value={b.icon} onChange={(v) => setBlock(i, { icon: v })} kind="task" />
              <input value={b.label} onChange={(e) => setBlock(i, { label: e.target.value })} aria-label="Block name" />
              <input type="number" min={0} max={24} step={0.25} value={b.hours} onChange={(e) => setBlock(i, { hours: Number(e.target.value) })} aria-label={`${b.label} hours`} className="db-hours" />
              <span className="muted small">h</span>
              <div className="db-swatches" role="radiogroup" aria-label="Colour">
                {BLOCK_COLOURS.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={b.colour === c} aria-label={c} className={b.colour === c ? "on" : ""} style={{ background: c }} onClick={() => setBlock(i, { colour: c })} />
                ))}
              </div>
              <label className="inline small" title="Mandatory / non-negotiable"><input type="checkbox" checked={!!b.fixed} onChange={(e) => setBlock(i, { fixed: e.target.checked })} /> 🔒</label>
              <label className="inline small" title="This time is planned against goals"><input type="checkbox" checked={!!b.dev} onChange={(e) => setBlock(i, { dev: e.target.checked })} /> 🎯 goals</label>
              <button type="button" className="ghost" title="Remove block" onClick={() => setPart({ ...p, blocks: p.blocks.filter((_, j) => j !== i) })}>✕</button>
            </div>
          ))}
          <button type="button" className="vb-link" onClick={addBlock}>＋ Add a block</button>

          {devHours > 0 && (
            <>
              <h3>Goal time per category <small className={planned <= devHours ? "ok" : "warn"}>{fmt(planned)} / {fmt(devHours)}</small></h3>
              {allDevNames.length === 0 && <p className="vb-muted small">Add goal categories on the boards below first.</p>}
              {allDevNames.map((n) => (
                <div key={n} className="db-row">
                  <i className="db-dot" style={{ background: colourOf(n) }} />
                  <span className="db-cat">{n}{!goalCats.includes(n) && <small className="muted"> (not on this year's board)</small>}</span>
                  <input type="number" min={0} max={24} step={0.25} value={p.dev.find((d) => d.name === n)?.hours ?? 0} onChange={(e) => setDev(n, Number(e.target.value))} aria-label={`${n} hours`} className="db-hours" />
                  <span className="muted small">h</span>
                </div>
              ))}
            </>
          )}

          {badKinds.length > 0 && <p className="error-text">Fix {badKinds.map((k) => k.label).join(", ")} before saving.</p>}
          {error && <p className="error-text">{error}</p>}
          <div className="db-actions">
            <button className="vb-btn" onClick={save} disabled={badKinds.length > 0}>Save all days</button>
            <button className="vb-btn ghost" onClick={() => { setDraft(null); setError(null); }}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
