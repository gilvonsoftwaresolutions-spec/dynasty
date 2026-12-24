-- Task 5, Module 01. Every signed-in request and every renewal looks a session up by its family.
CREATE INDEX refresh_tokens_family_id ON refresh_tokens (family_id);
