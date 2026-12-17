#!/usr/bin/env python3
"""
Mafia TV & Moderator Companion Server
Zero-dependency Python 3 server with real-time SSE sync and local JSON persistence.
"""

from __future__ import annotations

import copy
import json
import mimetypes
import os
import queue
import random
import socket
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
DATA_DIR = BASE_DIR / "data"
STORE_PATH = DATA_DIR / "store.json"

DEFAULT_ROSTER = [
    {"id": "p1", "name": "Ali younes"},
    {"id": "p2", "name": "abdlalahh"},
    {"id": "p3", "name": "Hamza berro"},
    {"id": "p4", "name": "ali berro"},
    {"id": "p5", "name": "Ayman"},
    {"id": "p6", "name": "hamza Dhaine"},
    {"id": "p7", "name": "Rashid"},
    {"id": "p8", "name": "Mahmoud"},
    {"id": "p9", "name": "Ahmad Ammar"},
    {"id": "p10", "name": "hassan brahim"},
    {"id": "p11", "name": "Nabil"},
    {"id": "p12", "name": "Hassan Saleme"},
    {"id": "p13", "name": "Kiki"},
    {"id": "p14", "name": "Ramze"},
    {"id": "p15", "name": "Ali rida"},
]

DEFAULT_ROLES = [
    "mafia", "villager", "mafia", "nurse",
    "villager", "leader", "villager", "sniper",
    "villager", "villager", "villager", "villager",
    "villager", "mafia", "villager",
]


def get_local_ip() -> str:
    """Best-effort detection of the Mac's local Wi-Fi IP address."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def make_default_room(code: str = "4082", roster: list[dict[str, str]] | None = None) -> dict[str, Any]:
    source = roster if roster else DEFAULT_ROSTER
    seats = []
    for idx, player in enumerate(source):
        seats.append({
            "id": player["id"],
            "name": player["name"],
            "role": DEFAULT_ROLES[idx] if idx < len(DEFAULT_ROLES) else "villager",
            "alive": True,
            "eliminatedAt": None,
        })
    return {
        "code": code,
        "version": "new",  # "new" = reveal roles on death, "old" = hide roles
        "layout": {
            "type": "u-shape",  # "u-shape" | "square"
            "left": 4,
            "bottom": 7,
            "right": 4,
            "top": 4,
        },
        "seats": seats,
        "lastEvent": None,
        "updatedAt": int(time.time() * 1000),
    }


class GameStore:
    """Thread-safe JSON store and SSE subscriber registry."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.lock = threading.Lock()
        self.subscribers: dict[str, list[tuple[str, queue.Queue[str]]]] = {}
        self.data = self._load()

    def _load(self) -> dict[str, Any]:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        if self.path.exists():
            try:
                loaded = json.loads(self.path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict) and "rooms" in loaded and "roster" in loaded:
                    return loaded
            except (json.JSONDecodeError, OSError):
                pass
        roster = copy.deepcopy(DEFAULT_ROSTER)
        data = {
            "roster": roster,
            "activeCode": "4082",
            "rooms": {
                "4082": make_default_room("4082", roster),
            },
        }
        self._save_unlocked(data)
        return data

    def _save_unlocked(self, data: dict[str, Any]) -> None:
        tmp_path = self.path.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
        tmp_path.replace(self.path)

    def get_active_code(self) -> str:
        with self.lock:
            return self.data.get("activeCode", "4082")

    def get_roster(self) -> list[dict[str, str]]:
        with self.lock:
            return copy.deepcopy(self.data["roster"])

    def save_roster(self, roster: list[dict[str, str]]) -> list[dict[str, str]]:
        cleaned = []
        seen = set()
        for item in roster:
            name = str(item.get("name", "")).strip()
            if not name:
                continue
            pid = str(item.get("id", "")).strip() or f"p_{int(time.time() * 1000)}_{random.randint(100, 999)}"
            if pid in seen:
                continue
            seen.add(pid)
            cleaned.append({"id": pid, "name": name[:28]})
        with self.lock:
            self.data["roster"] = cleaned
            self._save_unlocked(self.data)
            return copy.deepcopy(cleaned)

    def get_room(self, code: str, view: str = "mod") -> dict[str, Any]:
        with self.lock:
            room = self.data["rooms"].get(code)
            if room is None:
                room = make_default_room(code, self.data["roster"])
                self.data["rooms"][code] = room
                self._save_unlocked(self.data)
            return sanitize_room(room, view)

    def update_room(self, code: str, updater) -> dict[str, Any]:
        with self.lock:
            room = self.data["rooms"].get(code)
            if room is None:
                room = make_default_room(code, self.data["roster"])
                self.data["rooms"][code] = room
            updater(room, self.data)
            room["updatedAt"] = int(time.time() * 1000)
            self.data["activeCode"] = code
            self._save_unlocked(self.data)
            mod_payload = sanitize_room(room, "mod")
            tv_payload = sanitize_room(room, "tv")
            subs = list(self.subscribers.get(code, []))

        for sub_view, q in subs:
            payload = tv_payload if sub_view == "tv" else mod_payload
            try:
                q.put_nowait(json.dumps(payload))
            except queue.Full:
                pass
        return mod_payload

    def subscribe(self, code: str, view: str) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=32)
        with self.lock:
            self.subscribers.setdefault(code, []).append((view, q))
        return q

    def unsubscribe(self, code: str, view: str, q: queue.Queue[str]) -> None:
        with self.lock:
            subs = self.subscribers.get(code, [])
            self.subscribers[code] = [(v, sq) for (v, sq) in subs if sq is not q]


def sanitize_room(room: dict[str, Any], view: str) -> dict[str, Any]:
    """Strip secret roles when sending state to the public TV view."""
    out = copy.deepcopy(room)
    if view != "tv":
        return out

    reveal_on_death = out.get("version") == "new"
    seats = out.get("seats", [])
    alive_count = sum(1 for s in seats if s.get("alive", True))
    out_count = len(seats) - alive_count

    sanitized_seats = []
    for s in seats:
        is_alive = bool(s.get("alive", True))
        seat_copy = {
            "id": s["id"],
            "name": s["name"],
            "alive": is_alive,
            "eliminatedAt": s.get("eliminatedAt"),
            "role": s.get("role") if (not is_alive and reveal_on_death) else None,
        }
        sanitized_seats.append(seat_copy)

    known_roles = None
    if reveal_on_death:
        total_mafia = sum(1 for s in seats if s.get("role") == "mafia")
        found_mafia = sum(1 for s in seats if s.get("role") == "mafia" and not s.get("alive", True))
        nurse_alive = any(s.get("role") == "nurse" and s.get("alive", True) for s in seats)
        nurse_exists = any(s.get("role") == "nurse" for s in seats)
        leader_alive = any(s.get("role") == "leader" and s.get("alive", True) for s in seats)
        leader_exists = any(s.get("role") == "leader" for s in seats)
        sniper_alive = any(s.get("role") == "sniper" and s.get("alive", True) for s in seats)
        sniper_exists = any(s.get("role") == "sniper" for s in seats)
        known_roles = {
            "mafiaTotal": total_mafia,
            "mafiaFound": found_mafia,
            "mafiaLeft": max(0, total_mafia - found_mafia),
            "nurseStatus": ("still_in" if nurse_alive else "out") if nurse_exists else "none",
            "leaderStatus": ("still_in" if leader_alive else "out") if leader_exists else "none",
            "sniperStatus": ("still_in" if sniper_alive else "out") if sniper_exists else "none",
        }

    last_event = out.get("lastEvent")
    if last_event and not reveal_on_death:
        last_event = {
            "playerName": last_event.get("playerName"),
            "action": last_event.get("action"),
            "role": None,
            "timestamp": last_event.get("timestamp"),
        }

    out["seats"] = sanitized_seats
    out["stats"] = {
        "alive": alive_count,
        "out": out_count,
        "total": len(seats),
        "knownRoles": known_roles,
    }
    out["lastEvent"] = last_event
    return out


STORE = GameStore(STORE_PATH)


class MafiaRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep console output clean
        pass

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _serve_file(self, file_path: Path) -> None:
        if not file_path.exists() or not file_path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Not found")
            return
        mime, _ = mimetypes.guess_type(str(file_path))
        if file_path.suffix == ".webmanifest":
            mime = "application/manifest+json"
        content = file_path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/api/info":
            port = self.server.server_port
            ip = get_local_ip()
            code = STORE.get_active_code()
            self._send_json(HTTPStatus.OK, {
                "ip": ip,
                "port": port,
                "activeCode": code,
                "tvUrl": f"http://{ip}:{port}/tv",
                "modUrl": f"http://{ip}:{port}/mod",
            })
            return

        if path == "/api/roster":
            self._send_json(HTTPStatus.OK, {"roster": STORE.get_roster()})
            return

        if path == "/api/room":
            code = (qs.get("code", [STORE.get_active_code()])[0] or "4082").strip()
            view = (qs.get("view", ["mod"])[0] or "mod").strip()
            self._send_json(HTTPStatus.OK, STORE.get_room(code, view))
            return

        if path == "/api/events":
            code = (qs.get("code", [STORE.get_active_code()])[0] or "4082").strip()
            view = (qs.get("view", ["tv"])[0] or "tv").strip()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            q = STORE.subscribe(code, view)
            try:
                initial = json.dumps(STORE.get_room(code, view))
                self.wfile.write(f"event: state\ndata: {initial}\n\n".encode("utf-8"))
                self.wfile.flush()
                while True:
                    try:
                        data = q.get(timeout=20)
                        self.wfile.write(f"event: state\ndata: {data}\n\n".encode("utf-8"))
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                STORE.unsubscribe(code, view, q)
            return

        # Static routes
        route_map = {
            "/": PUBLIC_DIR / "index.html",
            "/tv": PUBLIC_DIR / "tv.html",
            "/mod": PUBLIC_DIR / "mod.html",
        }
        if path in route_map:
            self._serve_file(route_map[path])
            return

        rel = path.lstrip("/")
        candidate = (PUBLIC_DIR / rel).resolve()
        if PUBLIC_DIR in candidate.parents or candidate == PUBLIC_DIR:
            self._serve_file(candidate)
            return

        self.send_error(HTTPStatus.NOT_FOUND, "Not found")

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json_body()
        except (json.JSONDecodeError, ValueError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON"})
            return

        if path == "/api/roster":
            roster = body.get("roster")
            if not isinstance(roster, list):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "roster must be a list"})
                return
            saved = STORE.save_roster(roster)
            self._send_json(HTTPStatus.OK, {"roster": saved})
            return

        if path == "/api/room/update":
            code = str(body.get("code") or STORE.get_active_code()).strip()

            def apply_update(room: dict[str, Any], store_data: dict[str, Any]) -> None:
                if "version" in body and body["version"] in ("old", "new"):
                    room["version"] = body["version"]
                if "layout" in body and isinstance(body["layout"], dict):
                    lay = body["layout"]
                    if lay.get("type") in ("u-shape", "square"):
                        room["layout"]["type"] = lay["type"]
                    for side in ("left", "bottom", "right", "top"):
                        if side in lay:
                            room["layout"][side] = max(0, min(12, int(lay[side])))
                if "seats" in body and isinstance(body["seats"], list):
                    room["seats"] = body["seats"]
                if "lastEvent" in body:
                    room["lastEvent"] = body["lastEvent"]
                if body.get("syncRoster") and isinstance(body.get("newPlayer"), dict):
                    np = body["newPlayer"]
                    name = str(np.get("name", "")).strip()
                    pid = str(np.get("id", "")).strip()
                    if name and pid and not any(r["id"] == pid for r in store_data["roster"]):
                        store_data["roster"].append({"id": pid, "name": name[:28]})

            updated = STORE.update_room(code, apply_update)
            self._send_json(HTTPStatus.OK, updated)
            return

        self.send_error(HTTPStatus.NOT_FOUND, "Not found")


def main() -> None:
    port = int(os.environ.get("PORT", "8765"))
    server = ThreadingHTTPServer(("0.0.0.0", port), MafiaRequestHandler)
    server.daemon_threads = True
    ip = get_local_ip()
    print(f"Mafia TV Server running!")
    print(f"  Local:     http://localhost:{port}")
    print(f"  TV View:   http://{ip}:{port}/tv")
    print(f"  Mod View:  http://{ip}:{port}/mod")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
        server.server_close()


if __name__ == "__main__":
    main()
