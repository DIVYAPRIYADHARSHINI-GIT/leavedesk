-- Additive and used only by the isolated localhost runner. Never runs in the public Vercel API.
CREATE SCHEMA IF NOT EXISTS recruitment_local;

CREATE TABLE recruitment_local.interviews (
  id uuid PRIMARY KEY,
  version integer NOT NULL CHECK (version >= 1),
  generation integer NOT NULL CHECK (generation BETWEEN 1 AND version),
  status text NOT NULL CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  candidate_name text NOT NULL CHECK (char_length(candidate_name) BETWEEN 1 AND 100),
  candidate_email text NOT NULL CHECK (char_length(candidate_email) <= 254 AND candidate_email = lower(candidate_email)),
  position text NOT NULL CHECK (char_length(position) BETWEEN 1 AND 100),
  round text NOT NULL CHECK (char_length(round) BETWEEN 1 AND 70),
  local_date text NOT NULL,
  local_time text NOT NULL,
  time_zone text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 480),
  location_type text NOT NULL CHECK (location_type IN ('online', 'office')),
  location text NOT NULL CHECK (char_length(location) BETWEEN 1 AND 512),
  notes text NOT NULL CHECK (char_length(notes) <= 2000),
  reminder boolean NOT NULL,
  changed_at timestamptz NOT NULL
);
CREATE INDEX recruitment_interviews_time ON recruitment_local.interviews (starts_at, ends_at);
CREATE UNIQUE INDEX recruitment_unique_booking ON recruitment_local.interviews
  (candidate_email, lower(position), lower(round), starts_at) WHERE status <> 'cancelled';

CREATE TABLE recruitment_local.panel (
  interview_id uuid NOT NULL REFERENCES recruitment_local.interviews(id) ON DELETE CASCADE,
  staff_id text NOT NULL,
  PRIMARY KEY (interview_id, staff_id)
);
CREATE INDEX recruitment_panel_staff ON recruitment_local.panel (staff_id, interview_id);

CREATE TABLE recruitment_local.audit (
  interview_id uuid NOT NULL REFERENCES recruitment_local.interviews(id) ON DELETE CASCADE,
  version integer NOT NULL,
  action text NOT NULL CHECK (action IN ('scheduled', 'edited', 'rescheduled', 'completed', 'cancelled')),
  actor_id text NOT NULL,
  at timestamptz NOT NULL,
  previous_start timestamptz,
  previous_zone text,
  new_start timestamptz,
  new_zone text,
  PRIMARY KEY (interview_id, version)
);

CREATE TABLE recruitment_local.commands (
  actor_id text NOT NULL,
  key text NOT NULL,
  fingerprint text NOT NULL,
  interview_id uuid NOT NULL REFERENCES recruitment_local.interviews(id) ON DELETE CASCADE,
  PRIMARY KEY (actor_id, key)
);

CREATE TABLE recruitment_local.jobs (
  id text PRIMARY KEY,
  interview_id uuid REFERENCES recruitment_local.interviews(id) ON DELETE CASCADE,
  generation integer,
  kind text NOT NULL CHECK (kind IN ('invite', 'update', 'cancel', 'reminder', 'calendar_upsert', 'calendar_cancel', 'first_login')),
  recipient text,
  payload jsonb NOT NULL,
  due_at timestamptz NOT NULL,
  ready_at timestamptz NOT NULL,
  changed_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'accepted', 'failed', 'suppressed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  reason text,
  CHECK ((kind = 'first_login') = (interview_id IS NULL AND generation IS NULL)),
  CHECK ((recipient IS NULL) = (kind IN ('calendar_upsert', 'calendar_cancel')))
);
CREATE INDEX recruitment_due_jobs ON recruitment_local.jobs (ready_at, id) WHERE status = 'pending';
CREATE INDEX recruitment_interview_jobs ON recruitment_local.jobs (interview_id, generation);

-- Local receipts stand in for an idempotent provider's acceptance, not for actual inbox arrival.
CREATE TABLE recruitment_local.fake_mail_receipts (
  job_id text PRIMARY KEY REFERENCES recruitment_local.jobs(id) ON DELETE CASCADE,
  accepted_at timestamptz NOT NULL
);
CREATE TABLE recruitment_local.calendar_links (
  interview_id uuid PRIMARY KEY REFERENCES recruitment_local.interviews(id) ON DELETE CASCADE,
  event_id text NOT NULL UNIQUE,
  generation integer NOT NULL,
  status text NOT NULL CHECK (status IN ('scheduled', 'cancelled')),
  changed_at timestamptz NOT NULL
);
