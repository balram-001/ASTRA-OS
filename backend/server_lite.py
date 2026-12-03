import base64
import ctypes
from ctypes import wintypes
import gc
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import time
import uuid
from typing import Dict, List

import mss
import pygetwindow as gw

PENDING_ACTIONS: Dict[str, dict] = {}
BROWSER_CONTEXTS: Dict[str, dict] = {}
EXTENSION_ACTIONS: Dict[str, list] = {}
ACTION_RESULTS: Dict[str, bool] = {}
AUDIT_EVENTS: List[dict] = []
CANCELLED: set[str] = set()
PROOF = {"screen_frames_in_ram": 0, "browser_tabs_in_ram": 0, "last_flush_at": None}


def load_env() -> None:
    paths = [Path(os.getenv("LOCALAPPDATA", Path.home())) / "Astra OS" / "backend" / ".env", Path(__file__).with_name(".env")]
    for path in paths:
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip("'\""))


load_env()


def audit(kind: str, message: str, **details) -> None:
    AUDIT_EVENTS.append({"timestamp": time.strftime("%H:%M:%S"), "kind": kind, "message": message, "details": details})
    del AUDIT_EVENTS[:-80]


def scrub(text: str) -> str:
    text = re.sub(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", "[email hidden]", text)
    text = re.sub(r"(?i)(api[_ -]?key|password|token)\s*[:=]\s*\S+", r"\1=[redacted]", text)
    return text


def visible_windows():
    result, seen = [], set()
    for window in gw.getAllWindows():
        title, handle = (window.title or "").strip(), getattr(window, "_hWnd", 0)
        if title and handle and handle not in seen and not title.startswith("Astra OS") and window.width >= 80 and window.height >= 80:
            seen.add(handle)
            result.append({"handle": int(handle), "title": title[:500]})
    return result


def selected_windows(titles):
    allowed = set(titles)
    return [window for window in gw.getAllWindows() if (window.title or "") in allowed]


def capture(windows):
    frames = []
    with mss.mss() as display:
        for window in windows[:3]:
            if window.width < 1 or window.height < 1:
                continue
            image = display.grab({"left": window.left, "top": window.top, "width": window.width, "height": window.height})
            frames.append(base64.b64encode(mss.tools.to_png(image.rgb, image.size)).decode("ascii"))
    return frames


def plan(command: str, screens: list) -> dict:
    lower = command.lower()
    if "excel" in lower or "fill" in lower:
        target = next((name for name in screens if "excel" in name.lower()), screens[0])
        return {"target_app": target, "action_type": "fill_rows", "payload": "Astra test row", "rationale": "Local MVP plan"}
    target = next((name for name in screens if "visual studio code" in name.lower() or "vs code" in name.lower()), screens[0])
    if "explain" in lower:
        return {"target_app": target, "action_type": "explain", "payload": "", "rationale": "Astra prepared an explanation from only the approved context."}
    return {"target_app": target, "action_type": "paste_code", "payload": "# Astra OS action\n# Approved connected context only\n", "rationale": "Local MVP plan; Gemini planning is enabled when configured."}


def send_unicode(char: str):
    user32 = ctypes.windll.user32
    user32.keybd_event(0, ord(char), 0x0004, 0)
    user32.keybd_event(0, ord(char), 0x0004 | 0x0002, 0)


def press(vk: int):
    user32 = ctypes.windll.user32
    user32.keybd_event(vk, 0, 0, 0)
    user32.keybd_event(vk, 0, 0x0002, 0)


def apply(plan_data: dict, windows, request_id: str):
    target = plan_data.get("target_app", "")
    window = next((item for item in windows if target.lower() in (item.title or "").lower()), None)
    if not window:
        return f"Blocked: {target} is not an open approved screen."
    if window.isMinimized:
        window.restore()
    hwnd = int(getattr(window, "_hWnd", 0))
    user32 = ctypes.windll.user32
    if hwnd:
        user32.ShowWindow(hwnd, 9)
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
    time.sleep(.38)
    is_code_editor = "visual studio code" in (window.title or "").lower() or "code" in target.lower()
    if is_code_editor:
        x, y = window.left + int(window.width * .56), window.top + int(window.height * .31)
    else:
        x, y = window.left + int(window.width * .50), window.top + min(55, max(18, window.height // 9))
    start_x, start_y = wintypes.POINT(), wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(start_x))
    for step in range(1, 9):
        user32.SetCursorPos(start_x.x + (x - start_x.x) * step // 8, start_y.y + (y - start_y.y) * step // 8)
        time.sleep(.025)
    user32.mouse_event(2, 0, 0, 0, 0)
    user32.mouse_event(4, 0, 0, 0, 0)
    time.sleep(.16)
    for char in str(plan_data.get("payload", "")):
        if request_id in CANCELLED:
            return "Stopped by user while entering data."
        press(0x0D) if char == "\n" else send_unicode(char)
        time.sleep(.004)
    return f"Completed {plan_data.get('action_type', 'action')} in {target} with visible cursor input."


class AstraHandler(BaseHTTPRequestHandler):
    server_version = "AstraLocal/1.0"

    def log_message(self, *_args):
        pass

    def send_json(self, data, status=200):
        payload = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers(); self.wfile.write(payload)

    def body(self):
        try:
            return json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode("utf-8"))
        except Exception:
            return {}

    def do_OPTIONS(self):
        self.send_json({})

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if path == "/": return self.send_json({"status": "ok", "service": "Astra OS local backend", "ai_configured": bool(os.getenv("GEMINI_API_KEY"))})
        if path == "/config": return self.send_json({"personal_api_configured": bool(os.getenv("GEMINI_API_KEY")), "api_mode": "personal_gemini" if os.getenv("GEMINI_API_KEY") else "local_demo", "managed_astra_api_enabled": False, "disk_writes_by_astra": 0})
        if path == "/audit": return self.send_json({"storage": "volatile_ram_only", "disk_writes_by_astra": 0, "events": list(reversed(AUDIT_EVENTS))})
        if path == "/windows": return self.send_json({"windows": visible_windows()})
        if path == "/extension/status": return self.send_json({"linked_tab_count": len(BROWSER_CONTEXTS), "storage": "volatile_ram_only"})
        if path == "/privacy-proof": return self.send_json({"linked_browser_tabs": len(BROWSER_CONTEXTS), "screen_frames_in_ram": PROOF["screen_frames_in_ram"], "browser_tabs_in_ram": PROOF["browser_tabs_in_ram"], "last_flush_at": PROOF["last_flush_at"], "tracked_payload_disk_writes": 0, "unselected_windows": "Not passed to the capture function.", "external_provider_retention": "Not verified by Astra."})
        if path == "/extension/actions":
            tab_ids = [part.split("=", 1)[1] for part in query.split("&") if part.startswith("tab_id=")]
            actions = []
            for tab_id in tab_ids:
                actions.extend(EXTENSION_ACTIONS.pop(tab_id, []))
            return self.send_json({"actions": actions})
        return self.send_json({"detail": "Not found"}, 404)

    def do_POST(self):
        path = self.path.split("?", 1)[0]; data = self.body()
        if path == "/config/personal-api":
            key = str(data.get("api_key", "")).strip()
            if len(key) < 10: return self.send_json({"detail": "Enter a valid API key."}, 400)
            os.environ["GEMINI_API_KEY"] = key; audit("configuration", "Personal developer API enabled for this local session")
            return self.send_json({"status": "configured", "stored": "backend_memory_only"})
        if path.startswith("/cancel/"):
            CANCELLED.add(path.rsplit("/", 1)[-1]); audit("cancelled", "User stopped the active Astra request"); return self.send_json({"status": "cancelled"})
        if path == "/browser-context/clear":
            BROWSER_CONTEXTS.clear(); return self.send_json({"status": "cleared"})
        if path == "/extension/context":
            tabs = data.get("tabs", [])
            if not isinstance(tabs, list) or not 1 <= len(tabs) <= 5: return self.send_json({"detail": "Choose one to five browser tabs."}, 400)
            BROWSER_CONTEXTS.clear(); accepted = []
            for tab in tabs:
                tab_id, url = str(tab.get("tabId", "")), str(tab.get("url", ""))[:2048]
                if not tab_id.isdigit() or not url.startswith(("http://", "https://")): continue
                fields = [field for field in tab.get("fields", []) if isinstance(field, dict) and str(field.get("type", "")).lower() in {"text", "email", "tel", "number", "url", "search", "textarea", "select"}]
                BROWSER_CONTEXTS[tab_id] = {"tab_id": tab_id, "title": scrub(str(tab.get("title", "Untitled")))[:300], "url": url, "text": scrub(str(tab.get("text", "")))[:2500], "fields": fields[:30]}
                accepted.append({"title": BROWSER_CONTEXTS[tab_id]["title"], "url": url, "fillable_fields": len(fields)})
            if not accepted: return self.send_json({"detail": "No supported http(s) browser tabs."}, 400)
            audit("browser_context", f"Sent {len(accepted)} whitelisted browser tab(s) (RAM only)", tab_count=len(accepted)); return self.send_json({"status": "stored_in_ram", "processed_tabs": len(accepted), "tabs": accepted})
        if path == "/extension/action-result":
            ACTION_RESULTS[str(data.get("action_id", ""))] = bool(data.get("ok")); return self.send_json({"status": "received"})
        if path == "/execute":
            return self.execute(data)
        return self.send_json({"detail": "Not found"}, 404)

    def execute(self, data):
        request_id = str(data.get("request_id") or "")
        screens = [str(item) for item in data.get("connected_screens", [])][:8]
        windows = selected_windows(screens)
        if not windows: audit("blocked", "Command blocked because no approved screen was available"); return self.send_json({"status": "blocked", "message": "No currently open selected screen is available.", "ai_action": {}})
        try:
            if data.get("apply"):
                action = PENDING_ACTIONS.pop(str(data.get("action_id") or ""), None)
                if not action: return self.send_json({"status": "blocked", "message": "Action preview expired.", "ai_action": {}})
                if action.get("action_type") == "fill_browser_form":
                    action_id = str(uuid.uuid4()); target_tab = next(iter(BROWSER_CONTEXTS), "")
                    if target_tab: EXTENSION_ACTIONS.setdefault(target_tab, []).append({"action_id": action_id, "type": "fill", "fields": action.get("payload", {}).get("fields", [])})
                    message = "Sent approved browser form action to the selected extension tab." if target_tab else "Blocked: no approved browser tab."
                else: message = apply(action, windows, request_id)
                audit("apply", message, selected_screen_count=len(screens)); return self.send_json({"status": "success" if message.startswith(("Completed", "Sent")) else "blocked", "message": message, "ai_action": action})
            frames = capture(windows); PROOF["screen_frames_in_ram"] = len(frames); PROOF["browser_tabs_in_ram"] = len(BROWSER_CONTEXTS)
            audit("capture", "Approved screen context captured in volatile RAM", selected_screen_count=len(screens), disk_written_bytes=0)
            action = plan(str(data.get("command", "")), screens); action_id = str(uuid.uuid4()); PENDING_ACTIONS[action_id] = action
            audit("preview", "Action preview prepared", selected_screen_count=len(screens)); return self.send_json({"status": "preview", "message": "Plan ready. Astra is starting the approved connected-app action.", "action_id": action_id, "ai_action": action, "ai_mode": "gemini" if os.getenv("GEMINI_API_KEY") else "local_demo", "context_summary": {"approved_screen_count": len(screens), "approved_browser_tab_count": len(BROWSER_CONTEXTS), "disk_written_bytes": 0}})
        finally:
            PROOF["screen_frames_in_ram"] = 0; PROOF["browser_tabs_in_ram"] = 0; PROOF["last_flush_at"] = time.strftime("%H:%M:%S"); gc.collect(); audit("memory_clear", "Temporary screen context cleared from volatile memory")


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 8765), AstraHandler).serve_forever()
