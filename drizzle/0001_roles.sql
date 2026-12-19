CREATE TABLE IF NOT EXISTS restaurant_access (
 restaurant_slug TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL,
 review_status TEXT NOT NULL CHECK (review_status IN ('pending','approved','rejected')),
 FOREIGN KEY (restaurant_slug) REFERENCES restaurants(slug)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_restaurant_owner ON restaurant_access(owner_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_orders_restaurant ON orders(restaurant_slug,created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_scans_restaurant ON scans(restaurant_slug);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS rate_limits (
 key TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 hits INTEGER NOT NULL
);
