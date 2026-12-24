# Dynasty Metro customer app

## Run

```bash
flutter pub get
flutter run --dart-define-from-file=config/development.json
```

`config/staging.json` and `config/production.json` still hold placeholder
addresses (`*.example.invalid`). Until real ones are put in, the app shows
"The app is not set up" with those files.

## Sign-in screens

Log in, create an account, confirm email or phone, forgot and reset password,
and log out (Account tab). The server sends codes only when email (SMTP) and SMS
are set up in its `.env`.

## Check

```bash
dart format --output=none --set-exit-if-changed lib test tool
flutter analyze
flutter test
```

Against a real server:

```bash
flutter test test/staging_smoke_test.dart \
  --dart-define-from-file=config/staging.json --dart-define=SMOKE=true
```

## API client

`lib/core/api/generated/` is written from `packages/contracts/openapi.json`. Do
not edit it. After the contract changes:

```bash
dart run tool/generate_api.dart
```

A test fails when the client and the contract differ.

## Layout

| Folder | Contents |
| --- | --- |
| `lib/core/api` | Generated client, sending requests, errors |
| `lib/core/session` | Secure token storage, renewing, who may enter |
| `lib/core/router`, `theme`, `widgets` | Navigation, look, loading, offline and error views |
| `lib/features` | One folder per screen |

A screen that loads something from the server uses `AsyncView`, which shows the
loading, offline and error states.

## Bodies the contract leaves open

The server sends these; `openapi.json` does not describe them yet:

| Call | Body |
| --- | --- |
| `POST /auth/refresh` sends | `{"refreshToken": "..."}` |
| and receives | `{"accessToken": "...", "refreshToken": "..."}` |
| refusal | status 400, 401 or 403 |
| `GET /me` receives | `{"roles": ["customer"]}` |
