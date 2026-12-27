"""Library Desk backend: paths, constants, and seed data."""
import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
FRONTEND_DIR = PROJECT_ROOT / "frontend"
DATABASE_DIR = PROJECT_ROOT / "database"

if os.environ.get("LIBRARY_DB_PATH"):
    DB_PATH = Path(os.environ["LIBRARY_DB_PATH"])
elif (DATABASE_DIR / "library.db").exists() or not (PROJECT_ROOT / "library.db").exists():
    DB_PATH = DATABASE_DIR / "library.db"
else:
    DB_PATH = PROJECT_ROOT / "library.db"

PORT = int(os.environ.get("PORT", "5500"))
FINE_PER_DAY = 1.0
MAX_RENEWALS = 2
DUE_SOON_DAYS = 3

BOOK_SEED = [
    ("The Midnight Library", "Matt Haig", "Fiction", 5),
    ("Atomic Habits", "James Clear", "Personal Development", 4),
    ("Educated", "Tara Westover", "Memoir", 3),
    ("The Silent Patient", "Alex Michaelides", "Mystery", 3),
    ("Sapiens", "Yuval Noah Harari", "History", 2),
    ("The Hobbit", "J. R. R. Tolkien", "Fantasy", 4),
    ("The Hunger Games", "Suzanne Collins", "Action", 5),
    ("The Bourne Identity", "Robert Ludlum", "Action", 3),
    ("Jurassic Park", "Michael Crichton", "Action", 4),
    ("Dune", "Frank Herbert", "Sci-Fi", 4),
    ("Project Hail Mary", "Andy Weir", "Sci-Fi", 3),
    ("Ender's Game", "Orson Scott Card", "Sci-Fi", 3),
    ("Pride and Prejudice", "Jane Austen", "Romance", 4),
    ("The Notebook", "Nicholas Sparks", "Romance", 3),
    ("Me Before You", "Jojo Moyes", "Romance", 3),
    ("Naruto, Vol. 1", "Masashi Kishimoto", "Manga", 6),
    ("One Piece, Vol. 1", "Eiichiro Oda", "Manga", 6),
    ("Attack on Titan, Vol. 1", "Hajime Isayama", "Manga", 5),
    ("Death Note, Vol. 1", "Tsugumi Ohba", "Manga", 4),
    ("Treasure Island", "Robert Louis Stevenson", "Adventure", 3),
    ("Life of Pi", "Yann Martel", "Adventure", 3),
    ("Dracula", "Bram Stoker", "Horror", 3),
    ("It", "Stephen King", "Horror", 2),
    ("Charlotte's Web", "E. B. White", "Children's", 4),
]
# External reference link per book title (shown in the UI and stored on books.url).
BOOK_URLS = {
    "The Midnight Library": "https://en.wikipedia.org/wiki/The_Midnight_Library",
    "Atomic Habits": "https://en.wikipedia.org/wiki/Atomic_Habits",
    "Educated": "https://en.wikipedia.org/wiki/Educated_(memoir)",
    "The Silent Patient": "https://en.wikipedia.org/wiki/The_Silent_Patient",
    "Sapiens": "https://en.wikipedia.org/wiki/Sapiens:_A_Brief_History_of_Humankind",
    "The Hobbit": "https://en.wikipedia.org/wiki/The_Hobbit",
    "The Hunger Games": "https://en.wikipedia.org/wiki/The_Hunger_Games",
    "The Bourne Identity": "https://en.wikipedia.org/wiki/The_Bourne_Identity",
    "Jurassic Park": "https://en.wikipedia.org/wiki/Jurassic_Park_(novel)",
    "Dune": "https://en.wikipedia.org/wiki/Dune_(novel)",
    "Project Hail Mary": "https://en.wikipedia.org/wiki/Project_Hail_Mary",
    "Ender's Game": "https://en.wikipedia.org/wiki/Ender%27s_Game",
    "Pride and Prejudice": "https://en.wikipedia.org/wiki/Pride_and_Prejudice",
    "The Notebook": "https://en.wikipedia.org/wiki/The_Notebook",
    "Me Before You": "https://en.wikipedia.org/wiki/Me_Before_You",
    "Naruto, Vol. 1": "https://en.wikipedia.org/wiki/Naruto",
    "One Piece, Vol. 1": "https://en.wikipedia.org/wiki/One_Piece",
    "Attack on Titan, Vol. 1": "https://en.wikipedia.org/wiki/Attack_on_Titan",
    "Death Note, Vol. 1": "https://en.wikipedia.org/wiki/Death_Note",
    "Treasure Island": "https://en.wikipedia.org/wiki/Treasure_Island",
    "Life of Pi": "https://en.wikipedia.org/wiki/Life_of_Pi",
    "Dracula": "https://en.wikipedia.org/wiki/Dracula",
    "It": "https://en.wikipedia.org/wiki/It_(novel)",
    "Charlotte's Web": "https://en.wikipedia.org/wiki/Charlotte%27s_Web",
}
CATEGORY_CHOICES = [
    "Action", "Adventure", "Children's", "Fantasy", "Fiction",
    "History", "Horror", "Manga", "Memoir", "Mystery",
    "Personal Development", "Romance", "Sci-Fi",
]
MEMBER_SEED = [
    ("Avery Morgan", "avery.morgan@example.com"),
    ("Jordan Lee", "jordan.lee@example.com"),
    ("Sam Taylor", "sam.taylor@example.com"),
    ("Casey Brooks", "casey.brooks@example.com"),
    ("Riley Chen", "riley.chen@example.com"),
]
# Seed reviews: (book title, member name, stars, comment, days ago).
REVIEW_SEED = [
    ("The Midnight Library", "Avery Morgan", 5, "A cozy, thought-provoking read about life's infinite possibilities.", 8),
    ("Atomic Habits", "Jordan Lee", 5, "Practical and actionable — I finally kept a morning routine.", 20),
    ("The Silent Patient", "Sam Taylor", 4, "A twisty psychological thriller with a stunning ending.", 15),
    ("Educated", "Casey Brooks", 5, "A remarkable memoir about the transformative power of learning.", 35),
    ("Sapiens", "Riley Chen", 4, "Sweeping and insightful, though it wanders a little in the middle.", 45),
    ("The Hobbit", "Avery Morgan", 5, "The comfort read that started it all for me.", 60),
    ("Dune", "Jordan Lee", 4, "Dense world-building, but utterly rewarding.", 50),
    ("Pride and Prejudice", "Casey Brooks", 5, "Witty and timeless — Elizabeth Bennet is iconic.", 40),
    ("Project Hail Mary", "Sam Taylor", 5, "Couldn't put it down. Funny, clever science fiction.", 12),
    ("Charlotte's Web", "Riley Chen", 5, "Gentle, warm, and perfect for all ages.", 70),
]
# Seed holds: (book title, member name, days ago, fulfilled 0/1).
HOLD_SEED = [
    ("The Midnight Library", "Casey Brooks", 4, 0),
    ("Atomic Habits", "Riley Chen", 6, 0),
    ("The Hobbit", "Sam Taylor", 2, 0),
    ("Sapiens", "Jordan Lee", 10, 1),
    ("Educated", "Riley Chen", 15, 1),
]
