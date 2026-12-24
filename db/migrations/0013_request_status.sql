-- Task 43, Module 06. The statuses the state machine knows.
ALTER TABLE service_requests ADD CONSTRAINT service_requests_status_check CHECK (status IN
  ('pending_payment', 'confirmed', 'assigned', 'in_progress',
   'completed', 'cancelled', 'expired', 'failed'));

-- For the worker's search for unpaid requests that are too old.
CREATE INDEX service_requests_unpaid ON service_requests (service_type, created_at)
  WHERE status = 'pending_payment';
