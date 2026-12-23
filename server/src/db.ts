import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

fs.mkdirSync(config.dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, "intersphere.db"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

/**
 * Keeps prepared statements instead of compiling the same SQL on every call. Lists with a varying number of
 * placeholders create many variants, so the oldest ones make room.
 */
const compile = db.prepare.bind(db);
const statements = new Map<string, ReturnType<typeof compile>>();
db.prepare = ((sql: string) => {
  let st = statements.get(sql);
  if (!st) {
    st = compile(sql);
    if (statements.size >= 300) statements.delete(statements.keys().next().value!);
    statements.set(sql, st);
  }
  return st;
}) as typeof db.prepare;

/** Append-only list of migrations. Never edit an existing entry. */
const migrations: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    theme TEXT NOT NULL DEFAULT 'system',
    locale TEXT NOT NULL DEFAULT 'de',
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_agent TEXT,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE connections (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    service TEXT NOT NULL,
    account TEXT NOT NULL,
    data_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, service)
  );
  CREATE TABLE login_flows (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  // 2: two-factor authentication (TOTP + recovery codes)
  `
  ALTER TABLE users ADD COLUMN totp_enc TEXT;
  ALTER TABLE users ADD COLUMN totp_pending_enc TEXT;
  ALTER TABLE users ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE recovery_codes (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at INTEGER,
    PRIMARY KEY (user_id, code_hash)
  );
  CREATE TABLE login_challenges (
    id_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );
  `,
  // 3: areas ("Bereiche") – one place that bundles a folder, a Paperless tag and a photo album
  `
  CREATE TABLE areas (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    nc_path TEXT,
    paperless_tag INTEGER,
    immich_album TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX areas_user ON areas(user_id, position);
  `,
  // 4: per-user preferences (Today layout, table columns, …) as one JSON object
  `
  ALTER TABLE users ADD COLUMN prefs TEXT NOT NULL DEFAULT '{}';
  `,
  // 5: profile pictures (kept out of users so sessions don't load the image) and external drives
  `
  ALTER TABLE users ADD COLUMN avatar_version INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE avatars (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE drives (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    data_enc TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX drives_user ON drives(user_id, position);
  `,
  // 6: passkeys (WebAuthn) for signing in with Face ID / Touch ID / security keys
  `
  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX passkeys_user ON passkeys(user_id);
  `,
  // 7: photos the user marked as "not a document" (document detection in Immich)
  `
  CREATE TABLE photo_not_document (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    asset_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, asset_id)
  );
  `,
  // 8: folder chosen for a new album before it has photos (afterwards its photos' tags decide)
  `
  CREATE TABLE photo_album_folders (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    album_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, album_id)
  );
  `,
  // 9: photos the user decided to keep while sorting out (month = "YYYY-MM" of the photo, for the progress)
  `
  CREATE TABLE photo_kept (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    asset_id TEXT NOT NULL,
    month TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, asset_id)
  );
  CREATE INDEX photo_kept_month ON photo_kept (user_id, month);
  `,
  // 10: trips and people found in the photos (services/photoReviews.ts); a cache that can be worked out again
  `
  CREATE TABLE photo_reviews (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
];

function migrate() {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  let version = row.user_version;
  while (version < migrations.length) {
    db.exec("BEGIN");
    try {
      db.exec(migrations[version]);
      version += 1;
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}

migrate();

export function now() {
  return Date.now();
}
