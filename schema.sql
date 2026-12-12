-- Lillebrænde booking – database
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,            -- login-id, fx "linelars"
  name TEXT NOT NULL,             -- "Line & Lars"
  category TEXT NOT NULL,         -- farvekategori
  pw_hash TEXT,
  pw_salt TEXT,
  must_change INTEGER NOT NULL DEFAULT 1,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  api_key_hash TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL CHECK (category IN ('linelars','bonnechristina','christiangry','udlejning')),
  start_date TEXT NOT NULL,       -- YYYY-MM-DD (første dag)
  end_date TEXT NOT NULL,         -- YYYY-MM-DD (sidste dag, inklusiv)
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  ext_uid TEXT UNIQUE,            -- UID fra importeret .ics
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS bookings_dates ON bookings(start_date, end_date);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO users (id, name, category) VALUES
  ('linelars', 'Line & Lars', 'linelars'),
  ('bonnechristina', 'Bønne & Christina', 'bonnechristina'),
  ('christiangry', 'Christian & Gry', 'christiangry');
