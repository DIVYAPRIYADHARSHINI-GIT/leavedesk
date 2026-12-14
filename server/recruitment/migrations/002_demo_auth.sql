-- Fictional account verification only. Nothing in the public leave demo uses these tables.
CREATE TABLE recruitment_local.challenges (
  id uuid PRIMARY KEY,
  staff_id text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
);
CREATE INDEX recruitment_challenges_expiry ON recruitment_local.challenges (expires_at);

CREATE TABLE recruitment_local.sessions (
  token_hash text PRIMARY KEY,
  staff_id text NOT NULL,
  provided_name text NOT NULL CHECK (char_length(provided_name) BETWEEN 1 AND 100),
  expires_at timestamptz NOT NULL
);
CREATE INDEX recruitment_sessions_expiry ON recruitment_local.sessions (expires_at);

-- The first successful sign-in observed here. This is not a claim about anyone's historical login.
CREATE TABLE recruitment_local.first_verified_sign_ins (
  staff_id text PRIMARY KEY,
  observed_at timestamptz NOT NULL
);
