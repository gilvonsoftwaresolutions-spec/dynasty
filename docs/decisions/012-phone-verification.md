# 012: Phone verification (task 3)

Status: **proposed**. The team must confirm the numbers.

`POST /auth/phone/otp` sends a code by SMS; `POST /auth/phone/verify` checks it. It uses the same
code, table and rules as email (011): 8 digits, 30 minutes, 5 wrong tries, one SMS per 60 seconds
and 5 per hour for one account, 20 requests per hour per network address.

- Email and phone are counted apart, and a code for one never confirms the other.
- Only a salted scrypt hash is stored. The code and number are never logged.
- Each SMS costs money. There is no limit on the total for all accounts, and anyone can register
  any number, so watch the Africa's Talking balance.
- A task that changes `users.phone` (task 11) must also clear `users.phone_verified_at`.
- Without `SMS_USERNAME` and `SMS_API_KEY` the API starts, warns, and sends nothing.
