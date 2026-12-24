# 016: Service extensions (task 47)

Status: **proposed**.

Modules 07, 08 and 09 each implement `ServiceExtension` and register it once, for example:

```ts
onModuleInit() {
  this.extensions.register(this); // inject ServiceExtensions from Module 06
}
```

| Hook | When | Same transaction as the request |
| --- | --- | --- |
| `onCreate` | a new request is saved; not for a repeat | yes, through `tx` |
| `onRead` | `RequestsService.read` | no |
| `onCancel` | the status becomes `cancelled`, whoever asked | yes, through `tx` |

- A hook that throws stops the create or the cancellation. Save only through `tx`, and do not call
  outside services from a hook.
- `input` is checked by the module that calls `RequestsService.create`. `POST /requests` sends none,
  so an extension that needs input must refuse it there.
- `read` gives a request to its own customer only. Who else may see one belongs to the tasks that
  add those screens.
- `expired` and `failed` run no hook: the guide asks for create, read and cancel. A module that
  must react to them listens to `request.expired` or `request.failed`.
