"""Ensure the Library Desk API is running at http://127.0.0.1:PORT.

Used by the VS Code task in .vscode/tasks.json ("runOn": "folderOpen") so the
API is automatically online whenever this folder is opened in VS Code — i.e.
by the time you click Go Live on the website.

Safe to run at any time:
  * If the API already answers /api/health, it exits immediately (no second
    server, no port conflict).
  * Otherwise it starts the real backend (backend/server.py) in-process and
    keeps running until the task is stopped or VS Code closes.
"""
import sys
import urllib.error
import urllib.request

try:  # package mode: python -m backend.ensure_api
    from .config import PORT
    from . import server
except ImportError:  # script mode: python backend/ensure_api.py (VS Code task)
    from config import PORT
    import server

HEALTH_URL = f"http://127.0.0.1:{PORT}/api/health"


def api_is_online(timeout=1.0):
    """True when a Library Desk backend already answers its health check."""
    try:
        with urllib.request.urlopen(HEALTH_URL, timeout=timeout) as response:
            return response.status == 200
    except (urllib.error.URLError, OSError):
        return False


def main():
    if api_is_online():
        print(f"API already online at {HEALTH_URL} — nothing to start.", flush=True)
        return 0
    print(f"API not reachable at {HEALTH_URL} — starting python backend/server.py ...", flush=True)
    try:
        server.main()
    except OSError as error:
        # Another instance bound the port between our health check and here.
        message = str(error).lower()
        if "address already in use" in message or "only one usage" in message:
            if api_is_online():
                print("API was started by another process — nothing to start.", flush=True)
                return 0
        raise
    return 0


if __name__ == "__main__":
    sys.exit(main())
