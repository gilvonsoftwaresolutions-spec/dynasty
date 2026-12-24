DROP TRIGGER service_requests_record_change ON service_requests;
DROP TRIGGER service_requests_record_creation ON service_requests;
DROP FUNCTION service_requests_record_status();
DROP TABLE service_request_status_history;
DROP FUNCTION service_request_status_history_refuse();
