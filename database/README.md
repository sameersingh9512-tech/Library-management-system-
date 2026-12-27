# database/

`library.db` is the SQLite database. It is created and seeded automatically
on first run of `python backend/server.py` — you don't need to create it.

Tables: `books`, `members`, `loans`, `holds`, `reviews`, `activity`.

To inspect it:

```powershell
python -c "import sqlite3; c=sqlite3.connect('database/library.db'); print([r[0] for r in c.execute(\"SELECT name FROM sqlite_master WHERE type='table'\")])"
```
