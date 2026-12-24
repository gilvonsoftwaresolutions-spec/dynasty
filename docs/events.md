# Events, queues and cache (task 220)

## Send an event

```ts
await inTransaction(pool, async (tx) => {
  // ...save your change with tx.query(...)
  await publishEvent(tx, createEnvelope({ id: randomUUID(), type: 'user.registered', occurredAt: new Date().toISOString(), payload: { userId } }));
});
```

## Receive an event

Add an `EventConsumer` to `apps/worker/src/consumers.ts` and write through the `tx` you are given.
Add consumers before their events start being sent: finished events are not replayed to new ones.

## Rules

- Delivery is "at least once". Database changes through `tx` happen once. Outside calls (SMS,
  M-Pesa) need their own repeat protection.
- Order is not guaranteed.
- A failing event is tried 10 times with growing waits (about 8.5 minutes in total), then stays in
  the queue's failed list. An invalid event goes there at once.
- **Staging and production Redis** must use `appendonly yes` and `maxmemory-policy noeviction`,
  with `appendfsync always` so that a Redis crash does not lose queued events.
- Old rows in `outbox_events` and `consumed_events` are not deleted yet.
