"""Library Desk backend: database schema, migrations, and seed data."""
import calendar
from contextlib import closing
from datetime import date, timedelta

try:  # package mode: python -m backend.server
    from .config import (
        DB_PATH,
        BOOK_SEED,
        BOOK_URLS,
        MEMBER_SEED,
        REVIEW_SEED,
        HOLD_SEED,
        FINE_PER_DAY,
        MAX_RENEWALS,
        DUE_SOON_DAYS,
    )
    from .db_layer import connect_db, loan_fine
except ImportError:  # script mode: python backend/server.py (or database.py)
    from config import (
        DB_PATH,
        BOOK_SEED,
        BOOK_URLS,
        MEMBER_SEED,
        REVIEW_SEED,
        HOLD_SEED,
        FINE_PER_DAY,
        MAX_RENEWALS,
        DUE_SOON_DAYS,
    )
    from db_layer import connect_db, loan_fine

# ---------------------------------------------------------------------------
# Schema
# ---------------------------------------------------------------------------
SCHEMA = """
CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    category TEXT NOT NULL,
    copies INTEGER NOT NULL CHECK (copies > 0)
);
CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    email TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS loans (
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE RESTRICT,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
    borrowed TEXT NOT NULL,
    due TEXT NOT NULL,
    returned TEXT,
    renewals INTEGER NOT NULL DEFAULT 0,
    CHECK (due >= borrowed)
);
CREATE TABLE IF NOT EXISTS holds (
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    placed TEXT NOT NULL,
    fulfilled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
    comment TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS loans_book_id_idx ON loans(book_id);
CREATE INDEX IF NOT EXISTS loans_member_id_idx ON loans(member_id);
CREATE INDEX IF NOT EXISTS loans_borrowed_idx ON loans(borrowed);
"""

# ---------------------------------------------------------------------------
# Lightweight migrations for existing databases
# ---------------------------------------------------------------------------
MIGRATIONS = (
    ("shelf", "ALTER TABLE books ADD COLUMN shelf TEXT NOT NULL DEFAULT ''"),
    ("isbn", "ALTER TABLE books ADD COLUMN isbn TEXT NOT NULL DEFAULT ''"),
    ("cover", "ALTER TABLE books ADD COLUMN cover TEXT NOT NULL DEFAULT ''"),
    ("description", "ALTER TABLE books ADD COLUMN description TEXT NOT NULL DEFAULT ''"),
    ("url", "ALTER TABLE books ADD COLUMN url TEXT NOT NULL DEFAULT ''"),
)

# ---------------------------------------------------------------------------
# Initialization
# ---------------------------------------------------------------------------
def initialize_database():
    """Create schema, apply migrations, and seed data if the database is empty."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect_db()) as connection:
        with connection:
            connection.executescript(SCHEMA)
            run_migrations(connection)
            seed_if_empty(connection)


def run_migrations(connection):
    """Apply ALTER TABLE migrations for existing databases."""
    book_cols = {row[1] for row in connection.execute("PRAGMA table_info(books)")}
    for column, ddl in MIGRATIONS:
        if column not in book_cols:
            connection.execute(ddl)
    loan_cols = {row[1] for row in connection.execute("PRAGMA table_info(loans)")}
    if "renewals" not in loan_cols:
        connection.execute("ALTER TABLE loans ADD COLUMN renewals INTEGER NOT NULL DEFAULT 0")


def seed_if_empty(connection):
    """Insert seed data when the database has just been created."""
    book_count = connection.execute("SELECT COUNT(*) FROM books").fetchone()[0]
    if book_count == 0:
        connection.executemany(
            "INSERT INTO books (title, author, category, copies) VALUES (?, ?, ?, ?)",
            BOOK_SEED,
        )
    else:
        # Backfill new category books for existing databases (don't duplicate).
        existing_titles = {
            row[0] for row in connection.execute("SELECT title FROM books")
        }
        missing = [b for b in BOOK_SEED if b[0] not in existing_titles]
        if missing:
            connection.executemany(
                "INSERT INTO books (title, author, category, copies) VALUES (?, ?, ?, ?)",
                missing,
            )
    # Backfill reference links for existing books that don't have one yet.
    backfill_urls(connection)
    member_count = connection.execute("SELECT COUNT(*) FROM members").fetchone()[0]
    if member_count == 0:
        connection.executemany(
            "INSERT INTO members (name, email) VALUES (?, ?)",
            MEMBER_SEED,
        )
    else:
        # Backfill emails for existing members that don't have one yet.
        backfill_member_emails(connection)
    if book_count == 0:
        book_ids = {
            row["title"]: row["id"]
            for row in connection.execute("SELECT id, title FROM books")
        }
        member_ids = {
            row["name"]: row["id"]
            for row in connection.execute("SELECT id, name FROM members")
        }
        seed_loans(connection, book_ids, member_ids, date.today())
    # Seed reviews/holds once, only when those tables are still empty.
    review_count = connection.execute("SELECT COUNT(*) FROM reviews").fetchone()[0]
    hold_count = connection.execute("SELECT COUNT(*) FROM holds").fetchone()[0]
    if review_count == 0 and hold_count == 0:
        book_ids = {
            row["title"]: row["id"]
            for row in connection.execute("SELECT id, title FROM books")
        }
        member_ids = {
            row["name"]: row["id"]
            for row in connection.execute("SELECT id, name FROM members")
        }
        seed_reviews(connection, book_ids, member_ids, date.today())
        seed_holds(connection, book_ids, member_ids, date.today())


def backfill_urls(connection):
    """Populate books.url from BOOK_URLS where it is still empty."""
    for title, url in BOOK_URLS.items():
        connection.execute(
            "UPDATE books SET url = ? WHERE title = ? AND (url IS NULL OR url = '')",
            (url, title),
        )


def backfill_member_emails(connection):
    """Populate members.email from MEMBER_SEED where it is still empty."""
    for name, email in MEMBER_SEED:
        connection.execute(
            "UPDATE members SET email = ? WHERE name = ? AND (email IS NULL OR email = '')",
            (email, name),
        )



def seed_loans(connection, book_ids, member_ids, today):
    """Insert seeded loan records for the just-created database."""
    previous_month = add_months(today, -1)
    two_months_ago = add_months(today, -2)
    three_months_ago = add_months(today, -3)
    seed_data = [
        ("The Midnight Library", "Avery Morgan", today - timedelta(days=3), today + timedelta(days=11), None),
        ("Atomic Habits", "Jordan Lee", today - timedelta(days=24), today - timedelta(days=10), None),
        ("The Silent Patient", "Sam Taylor", today - timedelta(days=12), today + timedelta(days=2), None),
        ("Educated", "Casey Brooks", today - timedelta(days=40), today - timedelta(days=26), today - timedelta(days=30)),
        ("The Hobbit", "Riley Chen", previous_month, previous_month + timedelta(days=14), previous_month + timedelta(days=11)),
        ("Sapiens", "Avery Morgan", two_months_ago, two_months_ago + timedelta(days=14), None),
        ("The Midnight Library", "Jordan Lee", three_months_ago, three_months_ago + timedelta(days=14), three_months_ago + timedelta(days=12)),
    ]
    connection.executemany(
        """
        INSERT INTO loans (book_id, member_id, borrowed, due, returned)
        VALUES (?, ?, ?, ?, ?)
        """,
        [
            (book_ids[title], member_ids[name], borrowed.isoformat(), due.isoformat(), returned.isoformat() if returned else None)
            for title, name, borrowed, due, returned in seed_data
        ],
    )


def seed_reviews(connection, book_ids, member_ids, today):
    """Insert seeded book reviews for the just-created database."""
    rows = [
        (book_ids[title], member_ids[name], stars, comment, (today - timedelta(days=days)).isoformat())
        for title, name, stars, comment, days in REVIEW_SEED
        if title in book_ids and name in member_ids
    ]
    if rows:
        connection.executemany(
            "INSERT INTO reviews (book_id, member_id, stars, comment, created) VALUES (?, ?, ?, ?, ?)",
            rows,
        )


def seed_holds(connection, book_ids, member_ids, today):
    """Insert seeded holds (waitlist entries) for the just-created database."""
    rows = [
        (book_ids[title], member_ids[name], (today - timedelta(days=days)).isoformat(), fulfilled)
        for title, name, days, fulfilled in HOLD_SEED
        if title in book_ids and name in member_ids
    ]
    if rows:
        connection.executemany(
            "INSERT INTO holds (book_id, member_id, placed, fulfilled) VALUES (?, ?, ?, ?)",
            rows,
        )


def add_months(value, amount):
    """Add/subtract months from a date, clamping the day."""
    month_index = value.year * 12 + value.month - 1 + amount
    year, month_index = divmod(month_index, 12)
    month = month_index + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return value.replace(year=year, month=month, day=day)


def read_state():
    """Return the current database contents as a JSON-serializable dict."""
    today = date.today()
    with closing(connect_db()) as connection:
        books = [dict(row) for row in connection.execute(
            "SELECT id, title, author, category, copies, shelf, isbn, cover, url, description FROM books ORDER BY id"
        )]
        members = [dict(row) for row in connection.execute(
            "SELECT id, name, email FROM members ORDER BY id"
        )]
        loans = [dict(row) for row in connection.execute(
            """
            SELECT loans.id, loans.book_id AS bookId, loans.member_id AS memberId,
                   members.name AS member,
                   loans.borrowed, loans.due, COALESCE(loans.returned, '') AS returned,
                   COALESCE(loans.renewals, 0) AS renewals
            FROM loans JOIN members ON members.id = loans.member_id
            ORDER BY loans.id
            """
        )]
        holds = [dict(row) for row in connection.execute(
            """
            SELECT holds.id, holds.book_id AS bookId, holds.member_id AS memberId,
                   members.name AS member, holds.placed, holds.fulfilled
            FROM holds JOIN members ON members.id = holds.member_id
                       JOIN books ON books.id = holds.book_id
            ORDER BY holds.placed
            """
        )]
        reviews = [dict(row) for row in connection.execute(
            """
            SELECT reviews.id, reviews.book_id AS bookId, reviews.member_id AS memberId,
                   members.name AS member, reviews.stars, reviews.comment, reviews.created
            FROM reviews JOIN members ON members.id = reviews.member_id
            ORDER BY reviews.created DESC
            """
        )]
        activity = [dict(row) for row in connection.execute(
            "SELECT id, kind, detail, created FROM activity ORDER BY id DESC LIMIT 30"
        )]

    for loan in loans:
        loan["fine"] = loan_fine({"due": loan["due"], "returned": loan["returned"] or None}, today)
    ratings = {}
    for review in reviews:
        entry = ratings.setdefault(review["bookId"], {"total": 0, "count": 0})
        entry["total"] += review["stars"]
        entry["count"] += 1
    for book in books:
        entry = ratings.get(book["id"])
        book["rating"] = round(entry["total"] / entry["count"], 1) if entry else 0
        book["ratingCount"] = entry["count"] if entry else 0

    return {
        "books": books, "members": members, "loans": loans,
        "holds": holds, "reviews": reviews, "activity": activity,
        "settings": {
            "finePerDay": FINE_PER_DAY, "maxRenewals": MAX_RENEWALS,
            "dueSoonDays": DUE_SOON_DAYS,
        },
    }
