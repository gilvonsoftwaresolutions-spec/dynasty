# 010: File storage (task 219)

Status: **proposed**. Confirm against the Functional Requirements.

- Bytes are kept on the server's disk, in the folder that is already backed up. Records are in the
  `files` table.
- Accepted: JPEG, PNG and PDF, up to 10 MB. The first bytes must match the type. There is no virus
  scan.
- Links last 5 minutes. They are signed, so they work without signing in.
  `GET /files/{id}/content` serves them.
- Over the API only the uploader can ask for a link. A module that lets a reviewer see a file checks
  the permission itself, then calls `FileStorage.signedLink`.
- A user who sends the same bytes again gets the first file back.
- A server set up before this task needs `server-setup.sh` run once more, to add `FILE_URL_SECRET`.
