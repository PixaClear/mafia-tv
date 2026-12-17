import { DurableObject } from "cloudflare:workers";

const DEFAULT_ROSTER = [
  { id: "p1", name: "Ali younes" },
  { id: "p2", name: "abdlalahh" },
  { id: "p3", name: "Hamza berro" },
  { id: "p4", name: "ali berro" },
  { id: "p5", name: "Ayman" },
  { id: "p6", name: "hamza Dhaine" },
  { id: "p7", name: "Rashid" },
  { id: "p8", name: "Mahmoud" },
  { id: "p9", name: "Ahmad Ammar" },
  { id: "p10", name: "hassan brahim" },
  { id: "p11", name: "Nabil" },
  { id: "p12", name: "Hassan Saleme" },
  { id: "p13", name: "Kiki" },
  { id: "p14", name: "Ramze" },
  { id: "p15", name: "Ali rida" },
];

const DEFAULT_ROLES = [
  "mafia", "villager", "mafia", "nurse",
  "villager", "leader", "villager", "sniper",
  "villager", "villager", "villager", "villager",
  "villager", "mafia", "villager",
];

function makeDefaultRoom(code = "4082", roster = DEFAULT_ROSTER) {
  const seats = roster.map((player, idx) => ({
    id: player.id,
    name: player.name,
    role: DEFAULT_ROLES[idx] || "villager",
    alive: true,
    eliminatedAt: null,
  }));

  return {
    code,
    version: "new",
    layout: {
      type: "u-shape",
      left: 4,
      bottom: 7,
      right: 4,
      top: 4,
    },
    seats,
    lastEvent: null,
    updatedAt: Date.now(),
  };
}

function sanitizeRoom(room, view) {
  const out = structuredClone(room);
  if (view !== "tv") return out;

  const revealOnDeath = out.version === "new";
  const seats = out.seats || [];
  const aliveCount = seats.filter((s) => s.alive).length;
  const outCount = seats.length - aliveCount;

  out.seats = seats.map((s) => ({
    id: s.id,
    name: s.name,
    alive: Boolean(s.alive),
    eliminatedAt: s.eliminatedAt || null,
    role: !s.alive && revealOnDeath ? s.role : null,
  }));

  let knownRoles = null;
  if (revealOnDeath) {
    const totalMafia = seats.filter((s) => s.role === "mafia").length;
    const foundMafia = seats.filter((s) => s.role === "mafia" && !s.alive).length;
    const nurseExists = seats.some((s) => s.role === "nurse");
    const nurseAlive = seats.some((s) => s.role === "nurse" && s.alive);
    const leaderExists = seats.some((s) => s.role === "leader");
    const leaderAlive = seats.some((s) => s.role === "leader" && s.alive);
    const sniperExists = seats.some((s) => s.role === "sniper");
    const sniperAlive = seats.some((s) => s.role === "sniper" && s.alive);

    knownRoles = {
      mafiaTotal: totalMafia,
      mafiaFound: foundMafia,
      mafiaLeft: Math.max(0, totalMafia - foundMafia),
      nurseStatus: nurseExists ? (nurseAlive ? "still_in" : "out") : "none",
      leaderStatus: leaderExists ? (leaderAlive ? "still_in" : "out") : "none",
      sniperStatus: sniperExists ? (sniperAlive ? "still_in" : "out") : "none",
    };
  }

  if (out.lastEvent && !revealOnDeath) {
    out.lastEvent = {
      playerName: out.lastEvent.playerName,
      action: out.lastEvent.action,
      role: null,
      timestamp: out.lastEvent.timestamp,
    };
  }

  out.stats = {
    alive: aliveCount,
    out: outCount,
    total: seats.length,
    knownRoles,
  };

  return out;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export class MafiaRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.clients = new Set();
    this.encoder = new TextEncoder();
  }

  async _getRoster() {
    let roster = await this.ctx.storage.get("roster");
    if (!Array.isArray(roster)) {
      roster = structuredClone(DEFAULT_ROSTER);
      await this.ctx.storage.put("roster", roster);
    }
    return roster;
  }

  async _getRoom(code) {
    let room = await this.ctx.storage.get("room");
    if (!room) {
      const roster = await this._getRoster();
      room = makeDefaultRoom(code, roster);
      await this.ctx.storage.put("room", room);
    }
    return room;
  }

  async _broadcast(room) {
    const tvPayload = `event: state\ndata: ${JSON.stringify(sanitizeRoom(room, "tv"))}\n\n`;
    const modPayload = `event: state\ndata: ${JSON.stringify(sanitizeRoom(room, "mod"))}\n\n`;
    const tvBytes = this.encoder.encode(tvPayload);
    const modBytes = this.encoder.encode(modPayload);

    for (const client of Array.from(this.clients)) {
      const bytes = client.view === "tv" ? tvBytes : modBytes;
      try {
        await client.writer.write(bytes);
      } catch {
        this.clients.delete(client);
        try {
          await client.writer.close();
        } catch {
          // ignore
        }
      }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const code = (url.searchParams.get("code") || "4082").trim();

    if (path === "/api/roster" && request.method === "GET") {
      return jsonResponse({ roster: await this._getRoster() });
    }

    if (path === "/api/roster" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || !Array.isArray(body.roster)) {
        return jsonResponse({ error: "roster must be a list" }, 400);
      }
      const seen = new Set();
      const cleaned = [];
      for (const item of body.roster) {
        const name = String(item?.name || "").trim();
        if (!name) continue;
        const id = String(item?.id || "").trim() || `p_${Date.now()}_${Math.floor(Math.random() * 900 + 100)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        cleaned.push({ id, name: name.slice(0, 28) });
      }
      await this.ctx.storage.put("roster", cleaned);
      return jsonResponse({ roster: cleaned });
    }

    if (path === "/api/room" && request.method === "GET") {
      const view = (url.searchParams.get("view") || "mod").trim();
      const room = await this._getRoom(code);
      return jsonResponse(sanitizeRoom(room, view));
    }

    if (path === "/api/room/update" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return jsonResponse({ error: "Invalid JSON" }, 400);
      }
      const roomCode = String(body.code || code || "4082").trim();
      const room = await this._getRoom(roomCode);

      if (body.version === "old" || body.version === "new") {
        room.version = body.version;
      }
      if (body.layout && typeof body.layout === "object") {
        if (body.layout.type === "u-shape" || body.layout.type === "square") {
          room.layout.type = body.layout.type;
        }
        for (const side of ["left", "bottom", "right", "top"]) {
          if (side in body.layout) {
            room.layout[side] = Math.max(0, Math.min(12, Number(body.layout[side]) || 0));
          }
        }
      }
      if (Array.isArray(body.seats)) {
        room.seats = body.seats;
      }
      if ("lastEvent" in body) {
        room.lastEvent = body.lastEvent;
      }
      if (body.syncRoster && body.newPlayer && typeof body.newPlayer === "object") {
        const name = String(body.newPlayer.name || "").trim();
        const id = String(body.newPlayer.id || "").trim();
        if (name && id) {
          const roster = await this._getRoster();
          if (!roster.some((r) => r.id === id)) {
            roster.push({ id, name: name.slice(0, 28) });
            await this.ctx.storage.put("roster", roster);
          }
        }
      }

      room.updatedAt = Date.now();
      await this.ctx.storage.put("room", room);
      await this._broadcast(room);
      return jsonResponse(sanitizeRoom(room, "mod"));
    }

    if (path === "/api/events" && request.method === "GET") {
      const view = (url.searchParams.get("view") || "tv").trim();
      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      const client = { view, writer };
      this.clients.add(client);

      const room = await this._getRoom(code);
      const initial = `event: state\ndata: ${JSON.stringify(sanitizeRoom(room, view))}\n\n`;
      writer.write(this.encoder.encode(initial)).catch(() => {
        this.clients.delete(client);
      });

      const keepalive = setInterval(() => {
        writer.write(this.encoder.encode(": keepalive\n\n")).catch(() => {
          clearInterval(keepalive);
          this.clients.delete(client);
        });
      }, 20000);

      request.signal?.addEventListener("abort", () => {
        clearInterval(keepalive);
        this.clients.delete(client);
        writer.close().catch(() => {});
      });

      return new Response(readable, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        },
      });
    }

    return jsonResponse({ error: "Not found" }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/info") {
      const origin = url.origin;
      return jsonResponse({
        activeCode: "4082",
        tvUrl: `${origin}/tv`,
        modUrl: `${origin}/mod`,
      });
    }

    if (path.startsWith("/api/")) {
      let roomCode = (url.searchParams.get("code") || "4082").trim();
      let forwardRequest = request;

      if (path === "/api/room/update" && request.method === "POST") {
        const cloned = request.clone();
        const body = await cloned.json().catch(() => ({}));
        if (body?.code) roomCode = String(body.code).trim();
      }

      // Route roster & room to the room's Durable Object (single-group setup uses "4082" by default)
      const id = env.MAFIA_ROOM.idFromName(roomCode || "4082");
      const stub = env.MAFIA_ROOM.get(id);
      return stub.fetch(forwardRequest);
    }

    if (path === "/tv") {
      return env.ASSETS.fetch(new Request(new URL("/tv.html", url), request));
    }
    if (path === "/mod") {
      return env.ASSETS.fetch(new Request(new URL("/mod.html", url), request));
    }

    return env.ASSETS.fetch(request);
  },
};
