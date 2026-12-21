// GraphQL subscriptions over WebSocket (graphql-transport-ws), with automatic reconnect.
import { createClient, type Client } from "graphql-ws";
import { useEffect, useRef, useState } from "react";

let client: Client | null = null;
type Status = "connecting" | "live" | "offline";
const statusListeners = new Set<(s: Status) => void>();
let status: Status = "connecting";
const setStatus = (s: Status) => { status = s; statusListeners.forEach((f) => f(s)); };

function getClient(): Client {
  if (!client) {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    client = createClient({
      url: `${proto}://${location.host}/api/graphql`,
      lazy: true,
      keepAlive: 30_000,                  // ping every 30s (answered by the server without waking it)
      retryAttempts: Infinity,            // tablet should always come back
      shouldRetry: () => true,
      retryWait: async (n) => new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** n) + Math.random() * 1000)),
      on: {
        connecting: () => setStatus("connecting"),
        connected: () => setStatus("live"),
        closed: () => setStatus("offline"),
      },
    });
  }
  return client;
}

/** Subscribe while mounted; `onData` gets each `data` payload */
export function useSubscription<T>(query: string, variables: Record<string, unknown> | null, onData: (data: T) => void) {
  const cb = useRef(onData);
  cb.current = onData;
  const key = variables ? JSON.stringify(variables) : null;

  useEffect(() => {
    if (key === null) return;
    return getClient().subscribe<T>(
      { query, variables: JSON.parse(key) },
      {
        next: (msg) => { if (msg.data) cb.current(msg.data as T); },
        error: (err) => console.warn("subscription error", err),
        complete: () => {},
      }
    );
  }, [query, key]);
}

export function useLiveStatus(): Status {
  const [s, setS] = useState(status);
  useEffect(() => { statusListeners.add(setS); return () => { statusListeners.delete(setS); }; }, []);
  return s;
}

export const TODAY_SUB = /* GraphQL */ `
  subscription Today($memberId: Int!) {
    todayChanged(memberId: $memberId) {
      memberId date balance
      tasks { id title icon stars timeOfDay done }
    }
  }
`;

export const BOARD_SUB = /* GraphQL */ `
  subscription Board($kinds: [ChangeKind!]) {
    boardChanged(kinds: $kinds) { kind memberId at }
  }
`;

export type GqlToday = {
  todayChanged: {
    memberId: number; date: string; balance: number;
    tasks: { id: number; title: string; icon: string; stars: number; timeOfDay: string; done: boolean }[];
  };
};
export type GqlBoardChange = { boardChanged: { kind: string; memberId: number | null; at: string } };
