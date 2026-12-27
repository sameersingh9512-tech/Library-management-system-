"""Library Desk backend: DB connection helpers and query utilities."""

import sqlite3
from datetime import date

try:  # package mode: python -m backend.server
    from .config import DB_PATH, FINE_PER_DAY
except ImportError:  # script mode: python backend/server.py  (or db_layer.py)
    from config import DB_PATH, FINE_PER_DAY


def connect_db():
    """Open a new database connection with Row factory enabled."""
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def loan_fine(row, today=None):
    """Fine in dollars for a loan row (dict-like with due/returned)."""
    today = today or date.today()
    end = date.fromisoformat(row["returned"]) if row.get("returned") else today
    overdue_days = (end - date.fromisoformat(row["due"])).days
    return round(max(0, overdue_days) * FINE_PER_DAY, 2)


def log_activity(connection, kind, detail=""):
    """Append an entry to the activity log."""
    connection.execute(
        "INSERT INTO activity (kind, detail, created) VALUES (?, ?, ?)",
        (kind, detail, date.today().isoformat()),
    )
