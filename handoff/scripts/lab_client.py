"""
Spru Bridge client — запасной канал к ноутбуку (работает БЕЗ VPN).
Соединение — обычный HTTPS к lab-bridge.spru.run (443), прокси/VPN не нужны.

Возможности:
  * раз в 10 секунд забирает очередную команду и выполняет её;
  * шлёт heartbeat каждые 60 секунд — по нему видно, что клиент жив;
  * пишет лог в lab_client.log рядом со скриптом;
  * переживает обрыв связи и перезапускается вместе с Windows (install.bat).

Запуск:  python lab_client.py
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

BASE = "https://lab-bridge.spru.run"
KEY = "9f3a7c1d8b5e24607c3b9e15d7a84026"
HERE = os.path.dirname(os.path.abspath(__file__))
LOG = os.path.join(HERE, "lab_client.log")
LAST_ID = ""


def log(msg):
    line = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}"
    print(line, flush=True)
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def http(url, data=None):
    req = urllib.request.Request(
        url,
        data=data.encode("utf-8") if data is not None else None,
        headers={"User-Agent": "Mozilla/5.0 spru-lab-client"},
        method="POST" if data is not None else "GET",
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def run(cmd, timeout=300):
    try:
        p = subprocess.run(cmd, shell=True, capture_output=True, text=True,
                           timeout=timeout, encoding="utf-8", errors="replace")
        out = (p.stdout or "") + (("\nERR: " + p.stderr) if p.stderr else "")
        return (out.strip() or "(пусто)")[:8000] + "\ncode=" + str(p.returncode)
    except subprocess.TimeoutExpired:
        return "ТАЙМАУТ " + str(timeout) + "с"
    except Exception as e:
        return "ОШИБКА: " + str(e)


def post_out(payload):
    return http(f"{BASE}/result?k={KEY}", json.dumps(payload, ensure_ascii=False))


def main():
    global LAST_ID
    log("Spru Lab Bridge запущен (клиент на этом компьютере)")
    last_beat = 0
    while True:
        try:
            raw = http(f"{BASE}/next?k={KEY}")
            obj = json.loads(raw)
            cid = str(obj.get("id") or "")
            cmd = (obj.get("cmd") or "").strip()
            if cid and cid != LAST_ID and cmd:
                LAST_ID = cid
                log(">>> " + cmd[:200])
                res = run(cmd)
                body = {"id": cid, "done": time.strftime("%Y-%m-%d %H:%M:%S"),
                        "cmd": cmd, "result": res, "host": os.environ.get("COMPUTERNAME", "")}
                try:
                    post_out(body)
                    log("результат отправлен")
                except Exception as e:
                    log("отправка не удалась: " + str(e))
            if time.time() - last_beat > 60:
                last_beat = time.time()
                try:
                    post_out({"id": "heartbeat", "done": time.strftime("%Y-%m-%d %H:%M:%S"),
                              "cmd": "heartbeat", "result": "alive",
                              "host": os.environ.get("COMPUTERNAME", ""),
                              "user": os.environ.get("USERNAME", "")})
                except Exception:
                    pass
        except Exception as e:
            log("poll error: " + str(e))
        time.sleep(10)


if __name__ == "__main__":
    main()
