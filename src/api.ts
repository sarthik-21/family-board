export type Member = { id: number; name: string; avatar: string; colour: string; role: "parent" | "kid"; email?: string | null };
export type Task = { id: number; title: string; icon: string; stars: number; time_of_day: string; days: string; done?: number; member_id?: number; member_name?: string; end_date?: string | null };
export type Reward = { id: number; title: string; icon: string; cost: number };
export type CalEvent = { id: number; title: string; notes: string | null; start_at: string; end_at: string | null; all_day: number; remind_minutes: number | null; reminder_sent_at: string | null; remind_to: string | null; series_id: string | null; repeat: string | null };
export type Contrib = { member_id: number; pct: number };
export type Goal = { id: number; category_id: number; text: string; target_month: string | null; weight: number; done: number; contrib: Contrib[] };
export type GoalCategory = { id: number; member_id: number | null; name: string; sort_order: number; goals: Goal[] };
export type GoalBoard = { year: number; categories: GoalCategory[] };
export type Repeat = { freq: "daily" | "weekly" | "fortnightly" | "monthly"; days?: number[]; until: string };
export type EventInput = { title: string; notes?: string; start_at: string; all_day?: boolean; remind_minutes?: number | null; remind_to?: number[]; occurrences?: string[]; repeat?: Repeat };
export type RewardsProgress = { month: string; kids: { id: number; name: string; avatar: string; colour: string; stars: number; given: number[] }[] };
export type HistoryDay = {
  date: string;
  done: { task_id: number; title: string; icon: string; stars: number; time_of_day: string }[];
  missed: { task_id: number; title: string; icon: string; time_of_day: string }[];
  stars: number;
};
export type DayBlock = { key: string; label: string; icon: string; hours: number; colour: string; fixed?: boolean; dev?: boolean };
export type DayPart = { blocks: DayBlock[]; dev: { name: string; hours: number }[] };
export type DayKind = "weekday" | "saturday" | "sunday";
export type DayPlan = Record<DayKind, DayPart>;
export type Today = { date: string; tasks: Task[]; balance: number };

const PIN_KEY = "fb_parent_pin";

export function getPin(): string | null {
  try {
    return sessionStorage.getItem(PIN_KEY);
  } catch {
    return memPin;
  }
}
let memPin: string | null = null;
export function setPin(pin: string | null) {
  memPin = pin;
  try {
    if (pin) sessionStorage.setItem(PIN_KEY, pin);
    else sessionStorage.removeItem(PIN_KEY);
  } catch {
    /* storage unavailable: keep in memory */
  }
}

async function req<T>(method: string, path: string, body?: unknown, pin?: string | null): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  const p = pin ?? getPin();
  if (p) headers["x-parent-pin"] = p;
  const res = await fetch(`/api${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  members: () => req<Member[]>("GET", "/members"),
  today: (memberId: number) => req<Today>("GET", `/today/${memberId}`),
  complete: (taskId: number) => req<{ balance: number }>("POST", `/complete/${taskId}`),
  uncomplete: (taskId: number) => req<{ balance: number }>("DELETE", `/complete/${taskId}`),
  history: (memberId: number, from: string, to: string) => req<HistoryDay[]>("GET", `/history/${memberId}?from=${from}&to=${to}`),
  dayPlan: (memberId: number) => req<DayPlan>("GET", `/day-plans/${memberId}`),
  saveDayPlan: (memberId: number, plan: DayPlan) => req<DayPlan>("PUT", `/day-plans/${memberId}`, plan),
  rewards: () => req<Reward[]>("GET", "/rewards"),
  events: (from: string, to: string) =>
    req<CalEvent[]>("GET", `/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),

  checkPin: (pin: string) => req<{ ok: true }>("POST", "/pin/check", undefined, pin),
  rewardsProgress: () => req<RewardsProgress>("GET", "/admin/rewards-progress"),
  giveReward: (member_id: number, reward_id: number) => req("POST", "/redeem", { member_id, reward_id }),
  ungiveReward: (member_id: number, reward_id: number) => req("DELETE", "/redeem", { member_id, reward_id }),

  adminMembers: () => req<Member[]>("GET", "/admin/members"),
  addMember: (m: Partial<Member>) => req("POST", "/members", m),
  updateMember: (id: number, patch: Partial<Pick<Member, "email" | "colour" | "name" | "avatar">>) => req("PATCH", `/members/${id}`, patch),
  deleteMember: (id: number) => req("DELETE", `/members/${id}`),
  adminTasks: () => req<Task[]>("GET", "/admin/tasks"),
  addTask: (t: Partial<Task> & { member_id: number }) => req("POST", "/tasks", t),
  updateTask: (id: number, t: Partial<Task>) => req("PATCH", `/tasks/${id}`, t),
  deleteTask: (id: number) => req("DELETE", `/tasks/${id}`),
  addReward: (r: Partial<Reward>) => req("POST", "/rewards", r),
  deleteReward: (id: number) => req("DELETE", `/rewards/${id}`),
  addEvent: (e: EventInput) =>
    req<{ id: number; count: number }>("POST", "/events", e),
  updateEvent: (id: number, e: EventInput, scope: "one" | "series" = "one") => req<{ count: number }>("PATCH", `/events/${id}?scope=${scope}`, e),
  deleteEvent: (id: number, scope: "one" | "series" = "one") => req("DELETE", `/events/${id}?scope=${scope}`),

  // yearly goals
  goalYears: () => req<number[]>("GET", "/goal-years"),
  goals: (year: number) => req<GoalBoard>("GET", `/goals/${year}`),
  initYear: (year: number) => req("POST", `/goals/${year}/init`),
  carryOver: (year: number) => req<{ copied: number }>("POST", `/goals/${year}/carry-over`),
  addCategory: (year: number, member_id: number | null, name: string) => req<{ id: number }>("POST", "/goal-categories", { year, member_id, name }),
  renameCategory: (id: number, name: string) => req("PATCH", `/goal-categories/${id}`, { name }),
  deleteCategory: (id: number) => req("DELETE", `/goal-categories/${id}`),
  addGoal: (category_id: number, text: string, target_month: string | null, weight = 0) => req<{ id: number }>("POST", "/goals", { category_id, text, target_month, weight }),
  updateGoal: (id: number, patch: { text?: string; target_month?: string | null; weight?: number; done?: boolean }) => req("PATCH", `/goals/${id}`, patch),
  deleteGoal: (id: number) => req("DELETE", `/goals/${id}`),
  setContrib: (id: number, list: Contrib[]) => req("PUT", `/goals/${id}/contrib`, list),
};
