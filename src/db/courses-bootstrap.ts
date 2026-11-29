import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";

// Runtime bootstrap is additive; it never changes existing cards or Résidanat records.
const DDL = `
CREATE TABLE IF NOT EXISTS course_specialties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year integer NOT NULL CONSTRAINT course_specialties_year_check CHECK (year BETWEEN 1 AND 6),
  name text NOT NULL,
  emoji text NOT NULL DEFAULT '📚',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS course_specialties_owner_year_name_uq ON course_specialties(user_id, year, lower(name));
CREATE INDEX IF NOT EXISTS course_specialties_owner_year_idx ON course_specialties(user_id, year);
CREATE TABLE IF NOT EXISTS course_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  specialty_id uuid NOT NULL REFERENCES course_specialties(id) ON DELETE CASCADE,
  title text NOT NULL,
  pdf_name text NOT NULL DEFAULT '',
  pdf_size integer NOT NULL DEFAULT 0,
  pdf_sha256 text NOT NULL DEFAULT '',
  pdf_chunks integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS course_lessons_owner_specialty_idx ON course_lessons(user_id, specialty_id);
CREATE TABLE IF NOT EXISTS course_pdf_chunks (
  lesson_id uuid NOT NULL REFERENCES course_lessons(id) ON DELETE CASCADE,
  position integer NOT NULL,
  bytes bytea NOT NULL,
  PRIMARY KEY (lesson_id, position)
);
CREATE TABLE IF NOT EXISTS course_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  specialty_id uuid NOT NULL REFERENCES course_specialties(id) ON DELETE CASCADE,
  lesson_id uuid REFERENCES course_lessons(id) ON DELETE CASCADE,
  title text NOT NULL,
  file_name text NOT NULL,
  file_size integer NOT NULL,
  file_sha256 text NOT NULL,
  chunk_count integer NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS course_uploads_owner_expiry_idx ON course_uploads(user_id, expires_at);
CREATE TABLE IF NOT EXISTS course_upload_chunks (
  upload_id uuid NOT NULL REFERENCES course_uploads(id) ON DELETE CASCADE,
  position integer NOT NULL,
  bytes bytea NOT NULL,
  PRIMARY KEY (upload_id, position)
);
`;

let ready: Promise<void> | null = null;
export function ensureCourseSchema(): Promise<void> {
  if (!ready) ready = db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(81420934)`);
    await tx.execute(sql.raw(DDL));
  }).catch(error => { ready = null; throw error; });
  return ready;
}
