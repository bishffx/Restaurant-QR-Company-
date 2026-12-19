CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK (id=1), owner_id TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS restaurants (slug TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, restaurant_slug TEXT NOT NULL, table_number TEXT NOT NULL, items TEXT NOT NULL, total INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'New', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (restaurant_slug) REFERENCES restaurants(slug));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS scans (restaurant_slug TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
