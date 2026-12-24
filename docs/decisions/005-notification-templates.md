# 005: Notification templates (task 156)

Status: **proposed**. Confirm against the Functional Requirements.

- One template for each event, audience and channel in the catalogue. English, plain text.
- A blank is written `{{name}}`. The blanks each event allows are in
  `modules/16-notifications/domain/variables.ts`. Saving any other blank is refused. A template
  does not have to use all of them.
- Publishers have not defined event payloads yet. Task 160 onwards must supply a value for each
  listed blank. `renderTemplate` refuses to build a message when a value is missing.
- Limits: subject 200 characters, body 2,000. SMS has no subject; other channels need one.
- `PUT` creates or replaces one template. Sending the same wording again changes nothing.
- The first wording is inserted by migration `0003`, so every environment has it.
- Sign-in and permissions (tasks 5, 6, 8) are not built. Until they provide a `CallerResolver`
  to `createApp`, both addresses refuse everyone.
- The audit log (Module 21) is not in Module 16's "May call" list. The table keeps only the last
  editor, not a history.
