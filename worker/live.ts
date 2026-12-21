/**
 * Live updates: GraphQL subscriptions over WebSocket (graphql-transport-ws protocol),
 * served by one Durable Object using the WebSocket Hibernation API so idle
 * connections cost nothing.
 *
 * Queries and mutations stay on the REST API. After a mutation the Worker calls
 * LiveHub.publish(), which pushes the new data to matching subscribers.
 */
import { DurableObject } from "cloudflare:workers";
import {
  buildSchema, execute, getArgumentValues, getOperationAST, getVariableValues, parse, validate,
  type DocumentNode, type ExecutionResult, type FieldNode,
} from "graphql";
import type { Env } from "./index";
import { getToday, type Today } from "./today";
import { localDate } from "./time";

export const PROTOCOL = "graphql-transport-ws";

const schema = buildSchema(/* GraphQL */ `
  type Task {
    id: Int!
    title: String!
    icon: String!
    stars: Int!
    timeOfDay: String!
    done: Boolean!
  }

  type Today {
    memberId: Int!
    date: String!
    balance: Int!
    tasks: [Task!]!
  }

  enum ChangeKind { TASKS EVENTS GOALS MEMBERS REWARDS }

  type BoardChange {
    kind: ChangeKind!
    memberId: Int
    at: String!
  }

  type Query {
    "Queries are served by the REST API; this socket is for subscriptions."
    _ok: Boolean
  }

  type Subscription {
    "A kid's tasks + star balance. Sends the current value straight away, then on every change and at midnight."
    todayChanged(memberId: Int!): Today!
    "Something on the board changed (calendar, goals, family...). Clients refetch what they show."
    boardChanged(kinds: [ChangeKind!]): BoardChange!
  }
`);

export type ChangeKind = "TASKS" | "EVENTS" | "GOALS" | "MEMBERS" | "REWARDS";
export type LiveEvent =
  | { type: "today"; memberId: number }
  | { type: "change"; kind: ChangeKind; memberId?: number | null };

type Sub = {
  id: string;
  field: "todayChanged" | "boardChanged";
  args: { memberId?: number; kinds?: ChangeKind[] | null };
  query: string;
  variables?: Record<string, unknown>;
  operationName?: string | null;
};
type Attachment = { acked: boolean; subs: Sub[] };

const toGqlToday = (memberId: number, t: Today) => ({
  memberId,
  date: t.date,
  balance: t.balance,
  tasks: t.tasks.map((x) => ({ id: x.id, title: x.title, icon: x.icon, stars: x.stars, timeOfDay: x.time_of_day, done: !!x.done })),
});

export class LiveHub extends DurableObject<Env> {
  private docs = new Map<string, DocumentNode>(); // parse cache (lost on hibernation, that's fine)

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answer keep-alive pings without waking the object
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const offered = (request.headers.get("Sec-WebSocket-Protocol") ?? "").split(",").map((s) => s.trim());
    if (!offered.includes(PROTOCOL)) return new Response(`Use the ${PROTOCOL} subprotocol`, { status: 400 });

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ acked: false, subs: [] } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": PROTOCOL } });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    let msg: { type?: string; id?: string; payload?: { query?: string; variables?: Record<string, unknown>; operationName?: string | null } };
    try {
      msg = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
    } catch {
      return ws.close(4400, "Invalid message");
    }
    const att = (ws.deserializeAttachment() as Attachment | null) ?? { acked: false, subs: [] };

    switch (msg.type) {
      case "connection_init":
        if (att.acked) return ws.close(4429, "Too many initialisation requests");
        att.acked = true;
        ws.serializeAttachment(att);
        ws.send(JSON.stringify({ type: "connection_ack" }));
        return;

      case "ping":
        ws.send(JSON.stringify({ type: "pong" }));
        return;
      case "pong":
        return;

      case "subscribe": {
        if (!att.acked) return ws.close(4401, "Unauthorized");
        const id = msg.id;
        const query = msg.payload?.query;
        if (!id || !query) return ws.close(4400, "Invalid subscribe message");
        if (att.subs.some((s) => s.id === id)) return ws.close(4409, `Subscriber for ${id} already exists`);

        const fail = (message: string) => ws.send(JSON.stringify({ id, type: "error", payload: [{ message }] }));
        let doc: DocumentNode;
        try {
          doc = this.doc(query);
        } catch (e) {
          return fail((e as Error).message);
        }
        const errors = validate(schema, doc);
        if (errors.length) return ws.send(JSON.stringify({ id, type: "error", payload: errors.map((e) => ({ message: e.message })) }));

        const op = getOperationAST(doc, msg.payload?.operationName ?? undefined);
        if (!op || op.operation !== "subscription") return fail("Only subscriptions are served on this socket; use the REST API for the rest");
        const node = op.selectionSet.selections[0] as FieldNode;
        const field = node.name.value as Sub["field"];
        const vars = getVariableValues(schema, op.variableDefinitions ?? [], msg.payload?.variables ?? {});
        if (vars.errors) return ws.send(JSON.stringify({ id, type: "error", payload: vars.errors.map((e) => ({ message: e.message })) }));
        const args = getArgumentValues(schema.getSubscriptionType()!.getFields()[field], node, vars.coerced) as Sub["args"];

        const sub: Sub = { id, field, args, query, variables: msg.payload?.variables, operationName: msg.payload?.operationName };
        att.subs.push(sub);
        ws.serializeAttachment(att);

        // Send the current value immediately so the client needs no separate fetch
        if (field === "todayChanged" && args.memberId) {
          const today = await getToday(this.env.DB, this.env.TZ, args.memberId);
          this.send(ws, sub, { todayChanged: toGqlToday(args.memberId, today) });
        }
        return;
      }

      case "complete":
        att.subs = att.subs.filter((s) => s.id !== msg.id);
        ws.serializeAttachment(att);
        return;

      default:
        return ws.close(4400, `Unexpected message type ${msg.type}`);
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      /* already closed */
    }
  }

  /** Called by the Worker (RPC) after something changed */
  async publish(event: LiveEvent): Promise<void> {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return;

    let today: Today | null = null; // computed at most once per publish
    const at = new Date().toISOString();

    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as Attachment | null;
      for (const sub of att?.subs ?? []) {
        if (event.type === "today" && sub.field === "todayChanged" && sub.args.memberId === event.memberId) {
          today ??= await getToday(this.env.DB, this.env.TZ, event.memberId);
          this.send(ws, sub, { todayChanged: toGqlToday(event.memberId, today) });
        } else if (event.type === "change" && sub.field === "boardChanged" && (!sub.args.kinds?.length || sub.args.kinds.includes(event.kind))) {
          this.send(ws, sub, { boardChanged: { kind: event.kind, memberId: event.memberId ?? null, at } });
        }
      }
    }
  }

  /** Called by the cron every few minutes: after local midnight, push the new day's tasks */
  async rollover(): Promise<void> {
    const date = localDate(this.env.TZ);
    const last = await this.ctx.storage.get<string>("lastDate");
    if (last === date) return;
    await this.ctx.storage.put("lastDate", date);
    if (!last) return; // first run, nothing to reset

    const memberIds = new Set<number>();
    for (const ws of this.ctx.getWebSockets()) {
      for (const s of (ws.deserializeAttachment() as Attachment | null)?.subs ?? []) {
        if (s.field === "todayChanged" && s.args.memberId) memberIds.add(s.args.memberId);
      }
    }
    for (const memberId of memberIds) await this.publish({ type: "today", memberId });
  }

  private doc(query: string): DocumentNode {
    let d = this.docs.get(query);
    if (!d) {
      d = parse(query);
      this.docs.set(query, d);
    }
    return d;
  }

  private send(ws: WebSocket, sub: Sub, rootValue: Record<string, unknown>) {
    const result = execute({
      schema,
      document: this.doc(sub.query),
      rootValue,
      variableValues: sub.variables,
      operationName: sub.operationName ?? undefined,
    }) as ExecutionResult;
    try {
      ws.send(JSON.stringify({ id: sub.id, type: "next", payload: result }));
    } catch {
      /* socket went away */
    }
  }
}

/** Helper for the Worker: fire-and-forget publish to the single hub */
export function publish(env: Env, event: LiveEvent): Promise<void> {
  return env.LIVE.get(env.LIVE.idFromName("family")).publish(event).catch((e: unknown) => console.error("publish failed", e));
}
