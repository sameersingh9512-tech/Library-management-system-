# Library Desk

A small Python and SQLite library-management app. It uses only the Python standard library.

## Project layout

- `frontend/` — the web UI (`index.html`, `styles.css`, `app.js`). Open with Go Live or served by the backend.
- `backend/` — the Python API (`server.py`, `config.py`). Run `python backend/server.py`.
- `database/` — the SQLite database (`library.db`, auto-created + seeded on first run).

## Run it

From this folder, start the Python API and database:

```powershell
python backend/server.py
```

Keep the terminal running while using the app; stop it with `Ctrl+C`.

### Option A — Python only (simplest)

Just open [http://127.0.0.1:5500](http://127.0.0.1:5500) directly. The server serves both the page and the API from one port, so nothing else is needed.

### Option B — With VS Code Go Live

**The API starts itself.** The task `"API: start backend (auto)"` in
`.vscode/tasks.json` runs `python backend/ensure_api.py` every time you open
this folder in VS Code (`"runOn": "folderOpen"`), enabled by
`"task.allowAutomaticTasks": "on"` in `.vscode/settings.json`. The helper checks
`/api/health` first, so it never starts a duplicate server or clashes on port 5500.

1. Open the project **folder** in VS Code (trust it if asked — automatic tasks only run in trusted workspaces).
2. Open `frontend/index.html`, then click **Go Live** (bottom-right status bar). It opens at `http://127.0.0.1:5501/frontend/index.html` (root pinned in `.vscode/settings.json`).

You need two servers at the same time:

1. **Backend (auto-started):** `python backend/ensure_api.py` → API at `http://127.0.0.1:5500` (VS Code task panel shows `Library Desk running at http://127.0.0.1:5500`). To start it by hand: **Terminal → Run Task → "API: start backend (auto)"**, or `python backend/server.py`.
2. **Frontend:** the **Go Live** button as above.

The page auto-detects the API at `http://127.0.0.1:5500` and shows a status pill in the top bar: 🟢 **Connected** / 🟡 Connecting… / 🔴 **API offline**. If the page loads before the backend finishes starting, it keeps retrying `/api/health` every 2 seconds and flips to 🟢 **Connected** by itself — no reload needed. If your API runs elsewhere, override with `?api=http://127.0.0.1:5500`.

Do not open the HTML as a `file://` URL.

The server creates `database/library.db` on first run and seeds it with sample books, members, and loans. SQLite saves changes between restarts. Set `LIBRARY_DB_PATH` to choose another database location, or `PORT` to use a different port.

## Features

- **Books** — 24 seeded titles across 13 categories (Action, Sci-Fi, Romance, Manga, …) with category pills + dropdown, availability filter, table/grid views, sortable columns, shelf/ISBN/cover/description, edit/delete, per-book history, CSV import/export.
- **Members** — add/edit/delete, fines due, borrowing history.
- **Loans** — checkout, renew (limit 2), returns, overdue fines ($1/day), due-soon filter.
- **Holds** — waitlist queue per book, auto-fulfills on checkout.
- **Reviews** — 1–5 star ratings + comments, averages shown on books.
- **My loans** — borrower portal (pick a name, see dues, renew).
- **Dashboard** — due-soon/overdue table, top defaulters, popular categories, recent activity feed.
- **Reports** — date-range loan report with fines + CSV export.

## API

- `GET /api/state` returns books, members, loans, holds, reviews, activity, and settings.
- `POST /api/books` adds a book · `PUT /api/books/{id}` edits · `DELETE /api/books/{id}` removes.
- `POST /api/members` adds a member · `PUT /api/members/{id}` edits · `DELETE /api/members/{id}` removes.
- `POST /api/loans` checks out an available copy.
- `POST /api/loans/{id}/return` records a return.
- `POST /api/loans/{id}/renew` extends the due date (max 2 renewals).
- `POST /api/holds` places a hold · `DELETE /api/holds/{id}` cancels.
- `POST /api/reviews` adds a review · `DELETE /api/reviews/{id}` removes.
- `GET /api/health` checks server availability.

This is a local development prototype, not a production service. It has no authentication, authorization, or encrypted transport; keep it bound to localhost and do not use real patron data.

