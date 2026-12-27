import json
import re
import sqlite3
from contextlib import closing
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

try:  # package mode: python -m backend.server
    from .config import (
        PORT,
        MAX_RENEWALS,
        FRONTEND_DIR,
        PROJECT_ROOT,
    )
    from .database import initialize_database, read_state
    from .db_layer import connect_db, loan_fine, log_activity
except ImportError:  # script mode: python backend/server.py  (documented / run.bat)
    from config import (
        PORT,
        MAX_RENEWALS,
        FRONTEND_DIR,
        PROJECT_ROOT,
    )
    from database import initialize_database, read_state
    from db_layer import connect_db, loan_fine, log_activity


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def required_text(payload, key, label, limit):
    value = payload.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ApiError(400, f"{label} is required.")
    value = value.strip()
    if len(value) > limit:
        raise ApiError(400, f"{label} must be {limit} characters or fewer.")
    return value


def optional_text(payload, key, label, limit):
    value = payload.get(key, "")
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ApiError(400, f"{label} must be text.")
    value = value.strip()
    if len(value) > limit:
        raise ApiError(400, f"{label} must be {limit} characters or fewer.")
    return value


class LibraryHandler(BaseHTTPRequestHandler):
    server_version = "LibraryDesk/1.0"

    def allowed_origin(self):
        origin = self.headers.get("Origin", "")
        # Allow the page served by VS Code Live Server (Go Live), including
        # its configured port 5501.
        if re.fullmatch(r"http://(?:localhost|127\.0\.0\.1):(?:5500|5501)", origin):
            return origin
        return None

    def add_cors_headers(self):
        origin = self.allowed_origin()
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Vary", "Origin")

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.add_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        if not urlsplit(self.path).path.startswith("/api/"):
            self.send_json(404, {"error": "Not found."})
            return
        if self.headers.get("Origin") and not self.allowed_origin():
            self.send_json(403, {"error": "Origin not allowed."})
            return
        self.send_response(204)
        self.add_cors_headers()
        self.end_headers()
    def do_PUT(self):
        path = urlsplit(self.path).path
        try:
            payload = self.read_json()
            book_match = re.fullmatch(r"/api/books/(\d+)", path)
            member_match = re.fullmatch(r"/api/members/(\d+)", path)
            if book_match:
                self.update_book(int(book_match.group(1)), payload)
            elif member_match:
                self.update_member(int(member_match.group(1)), payload)
            else:
                raise ApiError(404, "Not found.")
        except ApiError as error:
            self.send_json(error.status, {"error": str(error)})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:  # noqa: BLE001 - keep stdlib server from dropping connections
            self.send_json(500, {"error": "The request could not be completed."})

    def do_DELETE(self):
        path = urlsplit(self.path).path
        try:
            book_match = re.fullmatch(r"/api/books/(\d+)", path)
            member_match = re.fullmatch(r"/api/members/(\d+)", path)
            hold_match = re.fullmatch(r"/api/holds/(\d+)", path)
            review_match = re.fullmatch(r"/api/reviews/(\d+)", path)
            if book_match:
                self.delete_book(int(book_match.group(1)))
            elif member_match:
                self.delete_member(int(member_match.group(1)))
            elif hold_match:
                self.delete_hold(int(hold_match.group(1)))
            elif review_match:
                self.delete_review(int(review_match.group(1)))
            else:
                raise ApiError(404, "Not found.")
        except ApiError as error:
            self.send_json(error.status, {"error": str(error)})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:  # noqa: BLE001 - keep stdlib server from dropping connections
            self.send_json(500, {"error": "The request could not be completed."})


    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 65536:
                raise ApiError(413, "Request body is too large.")
            payload = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, json.JSONDecodeError):
            raise ApiError(400, "Request body must be valid JSON.") from None
        if not isinstance(payload, dict):
            raise ApiError(400, "Request body must be a JSON object.")
        return payload

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/state":
            self.send_json(200, read_state())
            return
        if path == "/api/health":
            self.send_json(200, {"status": "ok"})
            return
        if path in ("/", "/index.html", "/poe-preview.html"):
            page_file = FRONTEND_DIR / "index.html"
            if not page_file.exists():  # legacy flat layout fallback
                page_file = PROJECT_ROOT / "poe-preview.html"
            page = page_file.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            self.wfile.write(page)
            return
        if path in ("/styles.css", "/app.js"):
            asset = FRONTEND_DIR / path.lstrip("/")
            if not asset.exists():
                self.send_json(404, {"error": "Not found."})
                return
            body = asset.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/css; charset=utf-8" if path.endswith(".css") else "application/javascript; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_json(404, {"error": "Not found."})

    def do_POST(self):
        path = urlsplit(self.path).path
        try:
            payload = self.read_json()
            if path == "/api/books":
                self.create_book(payload)
            elif path == "/api/members":
                self.create_member(payload)
            elif path == "/api/loans":
                self.create_loan(payload)
            elif path == "/api/holds":
                self.create_hold(payload)
            elif path == "/api/reviews":
                self.create_review(payload)
            else:
                return_match = re.fullmatch(r"/api/loans/(\d+)/return", path)
                renew_match = re.fullmatch(r"/api/loans/(\d+)/renew", path)
                if return_match:
                    self.return_loan(int(return_match.group(1)))
                elif renew_match:
                    self.renew_loan(int(renew_match.group(1)))
                else:
                    raise ApiError(404, "Not found.")
        except ApiError as error:
            self.send_json(error.status, {"error": str(error)})
        except sqlite3.IntegrityError as error:
            message = "That record conflicts with existing data or references a missing record."
            if "members.name" in str(error):
                message = "A member with this name is already registered."
            self.send_json(409, {"error": message})

    def create_book(self, payload):
        title = required_text(payload, "title", "Title", 200)
        author = required_text(payload, "author", "Author", 120)
        category = required_text(payload, "category", "Category", 100)
        copies = payload.get("copies")
        if isinstance(copies, bool) or not isinstance(copies, int) or copies < 1 or copies > 100000:
            raise ApiError(400, "Copies must be a positive whole number.")
        shelf = optional_text(payload, "shelf", "Shelf", 40)
        isbn = optional_text(payload, "isbn", "ISBN", 30)
        cover = optional_text(payload, "cover", "Cover URL", 500)
        url = optional_text(payload, "url", "Reference link", 500)
        description = optional_text(payload, "description", "Description", 2000)
        with closing(connect_db()) as connection:
            with connection:
                cursor = connection.execute(
                    "INSERT INTO books (title, author, category, copies, shelf, isbn, cover, url, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (title, author, category, copies, shelf, isbn, cover, url, description),
                )
                book_id = cursor.lastrowid
                log_activity(connection, "book_added", f"{title} by {author}")
        self.send_json(201, {"id": book_id, "title": title, "author": author, "category": category, "copies": copies, "shelf": shelf, "isbn": isbn, "cover": cover, "url": url, "description": description})

    def update_book(self, book_id, payload):
        title = required_text(payload, "title", "Title", 200)
        author = required_text(payload, "author", "Author", 120)
        category = required_text(payload, "category", "Category", 100)
        copies = payload.get("copies")
        if isinstance(copies, bool) or not isinstance(copies, int) or copies < 1 or copies > 100000:
            raise ApiError(400, "Copies must be a positive whole number.")
        shelf = optional_text(payload, "shelf", "Shelf", 40)
        isbn = optional_text(payload, "isbn", "ISBN", 30)
        cover = optional_text(payload, "cover", "Cover URL", 500)
        url = optional_text(payload, "url", "Reference link", 500)
        description = optional_text(payload, "description", "Description", 2000)
        with closing(connect_db()) as connection:
            with connection:
                book = connection.execute("SELECT id FROM books WHERE id = ?", (book_id,)).fetchone()
                if not book:
                    raise ApiError(404, "Book not found.")
                borrowed = connection.execute(
                    "SELECT COUNT(*) FROM loans WHERE book_id = ? AND returned IS NULL", (book_id,)
                ).fetchone()[0]
                if copies < borrowed:
                    raise ApiError(409, f"Cannot set copies below {borrowed} — that many are currently borrowed.")
                connection.execute(
                    "UPDATE books SET title=?, author=?, category=?, copies=?, shelf=?, isbn=?, cover=?, url=?, description=? WHERE id=?",
                    (title, author, category, copies, shelf, isbn, cover, url, description, book_id),
                )
                log_activity(connection, "book_updated", title)
        self.send_json(200, {"id": book_id, "title": title, "author": author, "category": category, "copies": copies, "shelf": shelf, "isbn": isbn, "cover": cover, "url": url, "description": description})

    def delete_book(self, book_id):
        with closing(connect_db()) as connection:
            with connection:
                book = connection.execute("SELECT title FROM books WHERE id = ?", (book_id,)).fetchone()
                if not book:
                    raise ApiError(404, "Book not found.")
                active = connection.execute(
                    "SELECT COUNT(*) FROM loans WHERE book_id = ? AND returned IS NULL", (book_id,)
                ).fetchone()[0]
                if active:
                    raise ApiError(409, "Cannot delete a book with active loans. Return all copies first.")
                connection.execute("DELETE FROM loans WHERE book_id = ? AND returned IS NOT NULL", (book_id,))
                connection.execute("DELETE FROM books WHERE id = ?", (book_id,))
                log_activity(connection, "book_deleted", book["title"])
        self.send_json(200, {"id": book_id})

    def create_member(self, payload):
        name = required_text(payload, "name", "Name", 100)
        email = payload.get("email", "")
        if not isinstance(email, str) or len(email.strip()) > 254:
            raise ApiError(400, "Email must be 254 characters or fewer.")
        email = email.strip()
        if email and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise ApiError(400, "Enter a valid email address.")
        with closing(connect_db()) as connection:
            with connection:
                cursor = connection.execute(
                    "INSERT INTO members (name, email) VALUES (?, ?)", (name, email)
                )
                member_id = cursor.lastrowid
                log_activity(connection, "member_added", name)
        self.send_json(201, {"id": member_id, "name": name, "email": email})

    def update_member(self, member_id, payload):
        name = required_text(payload, "name", "Name", 100)
        email = payload.get("email", "")
        if not isinstance(email, str) or len(email.strip()) > 254:
            raise ApiError(400, "Email must be 254 characters or fewer.")
        email = email.strip()
        if email and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise ApiError(400, "Enter a valid email address.")
        with closing(connect_db()) as connection:
            with connection:
                member = connection.execute("SELECT id FROM members WHERE id = ?", (member_id,)).fetchone()
                if not member:
                    raise ApiError(404, "Member not found.")
                connection.execute("UPDATE members SET name=?, email=? WHERE id=?", (name, email, member_id))
                log_activity(connection, "member_updated", name)
        self.send_json(200, {"id": member_id, "name": name, "email": email})

    def delete_member(self, member_id):
        with closing(connect_db()) as connection:
            with connection:
                member = connection.execute("SELECT name FROM members WHERE id = ?", (member_id,)).fetchone()
                if not member:
                    raise ApiError(404, "Member not found.")
                active = connection.execute(
                    "SELECT COUNT(*) FROM loans WHERE member_id = ? AND returned IS NULL", (member_id,)
                ).fetchone()[0]
                if active:
                    raise ApiError(409, "Cannot delete a member with active loans.")
                connection.execute("DELETE FROM loans WHERE member_id = ? AND returned IS NOT NULL", (member_id,))
                connection.execute("DELETE FROM members WHERE id = ?", (member_id,))
                log_activity(connection, "member_deleted", member["name"])
        self.send_json(200, {"id": member_id})

    def create_loan(self, payload):
        book_id = payload.get("bookId")
        member_id = payload.get("memberId")
        days = payload.get("days", 14)
        for value, label in ((book_id, "Book"), (member_id, "Member")):
            if isinstance(value, bool) or not isinstance(value, int) or value < 1:
                raise ApiError(400, f"{label} selection is invalid.")
        if isinstance(days, bool) or not isinstance(days, int) or not 1 <= days <= 365:
            raise ApiError(400, "Loan period must be between 1 and 365 days.")
        borrowed = date.today()
        due = borrowed + timedelta(days=days)
        with closing(connect_db()) as connection:
            try:
                connection.execute("BEGIN IMMEDIATE")
                book = connection.execute(
                    "SELECT title, copies FROM books WHERE id = ?", (book_id,)
                ).fetchone()
                member = connection.execute(
                    "SELECT name FROM members WHERE id = ?", (member_id,)
                ).fetchone()
                if not book:
                    raise ApiError(404, "Book not found.")
                if not member:
                    raise ApiError(404, "Member not found.")
                borrowed_count = connection.execute(
                    "SELECT COUNT(*) FROM loans WHERE book_id = ? AND returned IS NULL",
                    (book_id,),
                ).fetchone()[0]
                if borrowed_count >= book["copies"]:
                    raise ApiError(409, "No copies of this book are currently available.")
                cursor = connection.execute(
                    """
                    INSERT INTO loans (book_id, member_id, borrowed, due)
                    VALUES (?, ?, ?, ?)
                    """,
                    (book_id, member_id, borrowed.isoformat(), due.isoformat()),
                )
                loan_id = cursor.lastrowid
                oldest = connection.execute(
                    "SELECT id, member_id FROM holds WHERE book_id = ? AND fulfilled = 0 ORDER BY placed LIMIT 1",
                    (book_id,),
                ).fetchone()
                if oldest and oldest["member_id"] == member_id:
                    connection.execute("UPDATE holds SET fulfilled = 1 WHERE id = ?", (oldest["id"],))
                log_activity(connection, "loan_created", member["name"] + " borrowed " + book["title"])
                connection.commit()
            except Exception:
                connection.rollback()
                raise
        self.send_json(201, {
            "id": loan_id,
            "bookId": book_id,
            "member": member["name"],
            "borrowed": borrowed.isoformat(),
            "due": due.isoformat(),
            "returned": "",
        })

    def return_loan(self, loan_id):
        returned = date.today().isoformat()
        with closing(connect_db()) as connection:
            with connection:
                result = connection.execute(
                    "UPDATE loans SET returned = ? WHERE id = ? AND returned IS NULL",
                    (returned, loan_id),
                )
                loan = connection.execute(
                    """
                    SELECT loans.id, loans.book_id AS bookId, loans.member_id AS memberId, members.name AS member,
                           loans.borrowed, loans.due, COALESCE(loans.returned, '') AS returned,
                           COALESCE(loans.renewals, 0) AS renewals
                    FROM loans JOIN members ON members.id = loans.member_id
                    WHERE loans.id = ?
                    """,
                    (loan_id,),
                ).fetchone()
                if loan and result.rowcount:
                    book = connection.execute("SELECT title FROM books WHERE id = ?", (loan["bookId"],)).fetchone()
                    log_activity(connection, "loan_returned", loan["member"] + " returned " + (book["title"] if book else "a book"))
        if not loan:
            raise ApiError(404, "Loan not found.")
        result = dict(loan)
        result["fine"] = loan_fine({"due": result["due"], "returned": result["returned"] or None})
        self.send_json(200, result)

    def renew_loan(self, loan_id):
        with closing(connect_db()) as connection:
            with connection:
                loan = connection.execute(
                    "SELECT id, book_id, member_id, borrowed, due, returned, COALESCE(renewals,0) AS renewals FROM loans WHERE id = ?",
                    (loan_id,),
                ).fetchone()
                if not loan or loan["returned"]:
                    raise ApiError(404, "Active loan not found.")
                if loan["renewals"] >= MAX_RENEWALS:
                    raise ApiError(409, "This loan has reached the renewal limit.")
                period = (date.fromisoformat(loan["due"]) - date.fromisoformat(loan["borrowed"])).days or 14
                new_due = date.fromisoformat(loan["due"]) + timedelta(days=period)
                connection.execute(
                    "UPDATE loans SET due = ?, renewals = renewals + 1 WHERE id = ?",
                    (new_due.isoformat(), loan_id),
                )
                book = connection.execute("SELECT title FROM books WHERE id = ?", (loan["book_id"],)).fetchone()
                member = connection.execute("SELECT name FROM members WHERE id = ?", (loan["member_id"],)).fetchone()
                log_activity(connection, "loan_renewed", member["name"] + " renewed " + book["title"])
        self.send_json(200, {"id": loan_id, "due": new_due.isoformat(), "renewals": loan["renewals"] + 1})

    def create_hold(self, payload):
        book_id = payload.get("bookId")
        member_id = payload.get("memberId")
        for value, label in ((book_id, "Book"), (member_id, "Member")):
            if isinstance(value, bool) or not isinstance(value, int) or value < 1:
                raise ApiError(400, f"{label} selection is invalid.")
        with closing(connect_db()) as connection:
            with connection:
                book = connection.execute("SELECT title FROM books WHERE id = ?", (book_id,)).fetchone()
                member = connection.execute("SELECT name FROM members WHERE id = ?", (member_id,)).fetchone()
                if not book:
                    raise ApiError(404, "Book not found.")
                if not member:
                    raise ApiError(404, "Member not found.")
                existing = connection.execute(
                    "SELECT id FROM holds WHERE book_id = ? AND member_id = ? AND fulfilled = 0",
                    (book_id, member_id),
                ).fetchone()
                if existing:
                    raise ApiError(409, "This member already has an active hold on this book.")
                cursor = connection.execute(
                    "INSERT INTO holds (book_id, member_id, placed, fulfilled) VALUES (?, ?, ?, 0)",
                    (book_id, member_id, date.today().isoformat()),
                )
                hold_id = cursor.lastrowid
                position = connection.execute(
                    "SELECT COUNT(*) FROM holds WHERE book_id = ? AND fulfilled = 0", (book_id,)
                ).fetchone()[0]
                log_activity(connection, "hold_placed", member["name"] + " queued for " + book["title"])
        self.send_json(201, {"id": hold_id, "position": position})
    def delete_hold(self, hold_id):
        with closing(connect_db()) as connection:
            with connection:
                hold = connection.execute("SELECT id FROM holds WHERE id = ?", (hold_id,)).fetchone()
                if not hold:
                    raise ApiError(404, "Hold not found.")
                connection.execute("DELETE FROM holds WHERE id = ?", (hold_id,))
                log_activity(connection, "hold_removed", "Hold cancelled")
        self.send_json(200, {"id": hold_id})

    def create_review(self, payload):
        book_id = payload.get("bookId")
        member_id = payload.get("memberId")
        stars = payload.get("stars")
        comment = optional_text(payload, "comment", "Review", 1000)
        for value, label in ((book_id, "Book"), (member_id, "Member")):
            if isinstance(value, bool) or not isinstance(value, int) or value < 1:
                raise ApiError(400, f"{label} selection is invalid.")
        if isinstance(stars, bool) or not isinstance(stars, int) or not 1 <= stars <= 5:
            raise ApiError(400, "Rating must be between 1 and 5 stars.")
        with closing(connect_db()) as connection:
            with connection:
                book = connection.execute("SELECT title FROM books WHERE id = ?", (book_id,)).fetchone()
                member = connection.execute("SELECT name FROM members WHERE id = ?", (member_id,)).fetchone()
                if not book:
                    raise ApiError(404, "Book not found.")
                if not member:
                    raise ApiError(404, "Member not found.")
                cursor = connection.execute(
                    "INSERT INTO reviews (book_id, member_id, stars, comment, created) VALUES (?, ?, ?, ?, ?)",
                    (book_id, member_id, stars, comment, date.today().isoformat()),
                )
                review_id = cursor.lastrowid
                log_activity(connection, "review_added", member["name"] + " rated " + book["title"])
        self.send_json(201, {"id": review_id, "bookId": book_id, "stars": stars})

    def delete_review(self, review_id):
        with closing(connect_db()) as connection:
            with connection:
                review = connection.execute("SELECT id FROM reviews WHERE id = ?", (review_id,)).fetchone()
                if not review:
                    raise ApiError(404, "Review not found.")
                connection.execute("DELETE FROM reviews WHERE id = ?", (review_id,))
        self.send_json(200, {"id": review_id})


def main():
    initialize_database()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), LibraryHandler)
    print(f"Library Desk running at http://127.0.0.1:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Library Desk.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
