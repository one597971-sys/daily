# TENDE PAY → ALMA with MacroDroid

## Message that is counted
`KES <amount> sent to your TENDE PAYBILL (<account>) from <name> on <30th Nov> at <10:26 AM> (M-PESA Reference <code>)`

Accounts: 19460 Karura, 19461 Kiamumbi. Built from one sample: test with a real small payment to each account and
check Transactions. Any other wording is listed under "Messages not counted" and stays in the phone queue.
The message has no year; the server uses the latest matching date that is not in the future.

## Endpoint
`POST https://YOUR_PROJECT.supabase.co/functions/v1/tendepay-webhook`
Headers: `Content-Type: application/json`, `x-alma-secret: <TENDEPAY_WEBHOOK_SECRET>`

```json
{"source":"tendepay","message":"<original text>","account_number":"19460",
 "payment_datetime":"2026-11-30T09:00:00+03:00","device_id":"ALMA-ANDROID-01"}
```
`reference`, `amount`, `customer_name` are optional cross-checks; the server reads them from the message.

| Response | Meaning | Phone action |
|---|---|---|
| 200 `{"ok":true,"duplicate":false}` | counted | remove from queue |
| 200 `{"ok":true,"duplicate":true}` | already counted | remove from queue |
| 401 / 4xx / 5xx / no network / anything else | not counted | **keep** and retry |

Heartbeat (shows pending/failed on the Transactions screen):
`{"type":"heartbeat","device_id":"ALMA-ANDROID-01","pending":0,"failed":0}`

## Macro design (menu names can differ between MacroDroid versions)
Global variables: `alma_queue` (dictionary: key = ID, value = complete JSON body), `alma_failed` (integer).

**Macro 1 – Capture**
1. Trigger: SMS Received from the TENDE PAY sender (or Notification Received from its app). Use one, not both.
2. Constraint: text contains `sent to your TENDE PAYBILL (`. Also restrict the trigger to the real sender, so a look-alike SMS from another number is ignored.
3. Create an ID from date-time plus a random number.
4. Build the JSON body with a method that escapes quotes and line breaks in the message (for example a JavaScript action using `JSON.stringify`).
5. Set `alma_queue[ID]` = body. Saving happens **before** any upload.
6. Run Macro 2.

**Macro 2 – Upload**
1. Triggers: called by Macro 1, every 5 minutes, internet connected, device boot.
2. Prevent overlapping runs.
3. For each queue entry: HTTP Request (POST, headers above, timeout 30 s), wait for it to finish, save response code and body.
4. If code = 200 **and** body contains `"ok":true` → remove that key. Otherwise keep it and add 1 to `alma_failed`.
5. Finally send the heartbeat with the queue size and `alma_failed`.

Retries cannot double count: the database allows each TENDE PAY reference once.

## Phone settings
Turn off battery optimisation for MacroDroid, grant SMS or notification access, keep the phone charged,
and compare TENDE PAY's own statement with Exports → TENDE PAY reconciliation every day.
Treat the webhook secret like a password; if the phone is lost, set a new secret.
Anyone holding it can submit payments, so also restrict who can open MacroDroid.
