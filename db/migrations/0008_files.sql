-- Task 219, Module 22 (the only module that may write this table). The bytes are on disk, named
-- by the id, in the folder that is backed up.
CREATE TABLE files (
  id           uuid PRIMARY KEY,
  -- The user who uploaded it. No foreign key: the users table belongs to another module.
  owner_id     uuid NOT NULL,
  content_type text NOT NULL,
  size_bytes   integer NOT NULL CHECK (size_bytes > 0),
  sha256       text NOT NULL CHECK (length(sha256) = 64),
  created_at   timestamptz NOT NULL DEFAULT now(),
  -- The same user sending the same file again gets the first one back.
  UNIQUE (owner_id, sha256)
);
