import { useEffect, useState } from "react";
import { api, type Member } from "./api";
import KidView from "./KidView";
import CalendarView from "./CalendarView";
import ParentView from "./ParentView";
import GoalsView from "./GoalsView";
import HistoryView from "./HistoryView";
import { BOARD_SUB, useSubscription } from "./live";

type Tab = "kids" | "history" | "calendar" | "goals" | "parent";

export default function App() {
  const [tab, setTab] = useState<Tab>("kids");
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());

  const loadMembers = () =>
    api.members().then(setMembers).catch((e: Error) => setError(e.message));

  useSubscription(BOARD_SUB, { kinds: ["MEMBERS"] }, () => { loadMembers(); });

  useEffect(() => {
    loadMembers();
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const kids = members.filter((m) => m.role === "kid");

  return (
    <div className="app">
      <header className="topbar no-print">
        <div className="clock">
          <div className="time">{now.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}</div>
          <div className="date">{now.toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long" })}</div>
        </div>
        <nav className="tabs">
          <button className={tab === "kids" ? "active" : ""} onClick={() => setTab("kids")}>⭐ Tasks</button>
          <button className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>📜 History</button>
          <button className={tab === "calendar" ? "active" : ""} onClick={() => setTab("calendar")}>📅 Calendar</button>
          <button className={tab === "goals" ? "active" : ""} onClick={() => setTab("goals")}>🎯 Goals</button>
          <button className={tab === "parent" ? "active" : ""} onClick={() => setTab("parent")}>🔒 Parents</button>
        </nav>
      </header>

      {error && <div className="banner error" onClick={() => setError(null)}>{error}</div>}

      <main>
        {tab === "kids" && <KidView kids={kids} />}
        {tab === "history" && <HistoryView kids={kids} />}
        {tab === "calendar" && <CalendarView />}
        {tab === "goals" && <GoalsView members={members} />}
        {tab === "parent" && <ParentView onMembersChanged={loadMembers} />}
      </main>
    </div>
  );
}
