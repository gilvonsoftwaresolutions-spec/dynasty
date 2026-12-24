# Logging, monitoring and alerts (task 223)

## Logs

The API and worker write one JSON line per entry to standard output. The host collects them.
Write a fixed message and put values in an object: `logger.log('Order saved', { orderId })`.

Private field names (password, token, phone, email, name, address, location and similar) and
private-looking text (email, phone number, sign-in token, password in an address) become
`[masked]`. **A person's name written inside a sentence cannot be detected**, so never do that.
`console.log` skips masking: do not use it.

## Request id

Every answer has `X-Request-Id`. The same id is on the log lines of that request and on the events
it publishes, so the worker's lines carry it too. Apps may send their own UUID in that header.

## Alerts

Set `ALERT_WEBHOOK_URL` to a Slack or Google Chat incoming webhook. The same alert is sent at most
once in 15 minutes by each process. An alert is sent for:

- a server error (500) in the API, or a crash of the API or worker;
- every minute, the worker checks: database, Redis, events waiting over 5 minutes, newly failed
  events, and the API (only if `API_HEALTH_URL` is set).

**A stopped worker cannot report itself.** Use the hosting provider's restart and process alerts, or
an outside uptime service, to watch it.
