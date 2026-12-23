import { useEffect, useRef, useState } from "react";
// Bundled locally so the picker works offline on the tablet (no CDN)
import emojiDataUrl from "emoji-picker-element-data/en/emojibase/data.json?url";

// Quick picks for kids' tasks / rewards; "More" opens the full searchable emoji library
const SUGGESTED: Record<string, string[]> = {
  task: ["🪥", "🛁", "🚿", "👕", "🧦", "👟", "🛏️", "🧸", "🎒", "📚", "✏️", "🎹", "🎻", "⚽", "🚲", "🏊", "🥣", "🥪", "🍎", "🥦", "🍽️", "🧹", "🧺", "🗑️", "🌱", "🐶", "🐱", "🐟", "💧", "😴", "🙏", "💊", "🧴", "🎨", "🧩", "⭐"],
  reward: ["🎁", "📺", "🎮", "🍕", "🍦", "🍫", "🛝", "🎬", "🏖️", "🎢", "🧁", "🍿", "📱", "🎈", "🧸", "🚗", "🏕️", "💰", "🎟️", "🌟"],
  avatar: ["🙂", "😀", "😎", "🤓", "👩", "👨", "👧", "👦", "🧒", "👶", "👵", "👴", "🦖", "🦄", "🐻", "🐼", "🐯", "🦊", "🐸", "🐵", "🦁", "🐨", "🐰", "🐙"],
};

type PickerEl = HTMLElement & { dataSource?: string };

export default function IconPicker({ value, onChange, kind = "task", label = "Icon" }: {
  value: string; onChange: (v: string) => void; kind?: keyof typeof SUGGESTED; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);

  // Close when tapping outside
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) { setOpen(false); setMore(false); } };
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  }, [open]);

  // Lazy-load the full emoji library only when asked for
  useEffect(() => {
    if (!more || !host.current) return;
    let el: PickerEl | null = null;
    let cancelled = false;
    import("emoji-picker-element").then(() => {
      if (cancelled || !host.current) return;
      el = document.createElement("emoji-picker") as PickerEl;
      el.dataSource = emojiDataUrl;
      el.classList.add("light");
      el.addEventListener("emoji-click", (e) => {
        const u = (e as CustomEvent<{ unicode?: string }>).detail.unicode;
        if (u) { onChange(u); setOpen(false); setMore(false); }
      });
      host.current.appendChild(el);
    });
    return () => { cancelled = true; el?.remove(); };
  }, [more, onChange]);

  return (
    <div className="icon-picker" ref={wrap}>
      <button type="button" className="icon-btn" onClick={() => setOpen(!open)} aria-label={`${label}: ${value || "none"}. Tap to change`} aria-expanded={open}>
        {value || "➕"}
      </button>
      {open && (
        <div className="icon-pop" role="dialog" aria-label={`Pick ${label.toLowerCase()}`}>
          {!more && (
            <>
              <div className="icon-grid">
                {SUGGESTED[kind].map((e) => (
                  <button type="button" key={e} className={e === value ? "on" : ""} onClick={() => { onChange(e); setOpen(false); }}>{e}</button>
                ))}
              </div>
              <button type="button" className="icon-more" onClick={() => setMore(true)}>🔍 Search all emoji…</button>
            </>
          )}
          {more && <div ref={host} className="icon-lib" />}
        </div>
      )}
    </div>
  );
}
