// Little rewards for ticking a task: a cheerful chime (Web Audio, no files), confetti and a buzz on phones.

const SOUND_KEY = "fb_sound";
let ctx: AudioContext | null = null;

export function soundOn(): boolean {
  try { return localStorage.getItem(SOUND_KEY) !== "off"; } catch { return true; }
}
export function setSoundOn(on: boolean) {
  try { localStorage.setItem(SOUND_KEY, on ? "on" : "off"); } catch { /* private mode */ }
}

function audio(): AudioContext | null {
  if (!soundOn()) return null;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx ??= new AC();
    if (ctx.state === "suspended") void ctx.resume(); // must happen inside the tap (iOS)
    return ctx;
  } catch { return null; }
}

function note(ac: AudioContext, freq: number, at: number, len = 0.18, type: OscillatorType = "triangle", vol = 0.22) {
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol, at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.001, at + len);
  o.connect(g).connect(ac.destination);
  o.start(at);
  o.stop(at + len + 0.05);
}

/** Rising "ding-ding-ding!" for one task */
export function playDing() {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime;
  [659.25, 783.99, 1046.5].forEach((f, i) => note(ac, f, t + i * 0.09, 0.22));
  note(ac, 2093, t + 0.27, 0.35, "sine", 0.08); // sparkle
}

/** Short fanfare when every task today is done */
export function playFanfare() {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime;
  [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5].forEach((f, i) => note(ac, f, t + i * 0.12, i === 5 ? 0.6 : 0.18, "square", 0.09));
}

export function buzz(pattern: number | number[] = 40) {
  try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
}

const COLOURS = ["#e07a5f", "#3f8fc9", "#4fa86a", "#8f74c9", "#fab005", "#ff8fab"];
const SHAPES = ["⭐", "✨", "", "", "", ""];

/** Burst of confetti from a point (or the whole screen if big) */
export function confetti(x: number, y: number, big = false) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const layer = document.createElement("div");
  layer.className = "confetti-layer";
  document.body.appendChild(layer);
  const count = big ? 90 : 26;
  for (let i = 0; i < count; i++) {
    const p = document.createElement("span");
    const shape = SHAPES[i % SHAPES.length];
    p.className = shape ? "confetti star" : "confetti";
    if (shape) p.textContent = shape;
    else p.style.background = COLOURS[i % COLOURS.length];
    const startX = big ? Math.random() * window.innerWidth : x;
    const startY = big ? -20 : y;
    const angle = big ? Math.PI / 2 + (Math.random() - 0.5) * 0.8 : Math.random() * Math.PI * 2;
    const dist = big ? window.innerHeight * (0.6 + Math.random() * 0.5) : 60 + Math.random() * 110;
    p.style.left = `${startX}px`;
    p.style.top = `${startY}px`;
    p.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
    p.style.setProperty("--dy", `${Math.sin(angle) * dist + (big ? 0 : 60)}px`);
    p.style.setProperty("--rot", `${(Math.random() - 0.5) * 720}deg`);
    p.style.animationDuration = `${big ? 1.6 + Math.random() * 1.2 : 0.8 + Math.random() * 0.5}s`;
    p.style.animationDelay = big ? `${Math.random() * 0.4}s` : "0s";
    layer.appendChild(p);
  }
  window.setTimeout(() => layer.remove(), big ? 3400 : 1500);
}
