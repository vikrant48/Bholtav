# @bholtav/payments

Razorpay for Secure Pay (escrow via Razorpay Route), shared by the API and the worker.
Backend only: frontends get the public key ID from the API and never see a secret.

- `RazorpayClient` (implements `PaymentGateway`): `fetch` + Basic auth (key ID + secret), JSON,
  15 s timeout, answers validated with Zod (only the fields we use are kept, so instrument,
  contact, KYC and settlement bank details in Razorpay's answers are dropped), failures as
  `RazorpayError { statusCode, code, description, field, reason, retryable }` (`statusCode` 0 =
  network error/timeout; `retryable` for 5xx, 429 and network errors). Request bodies are never
  logged.
  - Orders: `createOrder` (amount = price + buyer protection fee, receipt = our order ID, one
    Route transfer to the seller's linked account with `on_hold`, created by Razorpay on capture),
    `fetchOrder`.
  - Payments: `fetchPayment`, `capturePayment`, `fetchPaymentTransfers`.
  - Refunds: `refundPayment` (`reverseAll` also reverses the held transfer), `fetchRefund`.
  - Escrow release: `releaseTransfer` (`on_hold` off).
  - Route linked accounts (v2): `createLinkedAccount`, `fetchLinkedAccount`, `createStakeholder`
    (PAN), `requestRouteProduct`, `updateRouteProductSettlement` (bank account), `fetchRouteProduct`.
    PAN and bank account numbers are passed through to Razorpay only.
- `PaymentGateway`: the interface the API/worker depend on; tests inject their own
  implementation (test code only).
- Signatures (timing-safe): `verifyCheckoutSignature` (HMAC-SHA256 of `order_id|payment_id` with
  the key secret), `verifyWebhookSignature` (HMAC-SHA256 of the RAW body with the webhook secret);
  `checkoutSignature` / `webhookSignature` compute them (used by tests).
- `parseRazorpayWebhook(rawBody)` – the event name plus the payment/order/refund/transfer/account/
  Route product entities, parsed (call only after the signature check). `RAZORPAY_WEBHOOK_EVENTS`
  lists the events to enable in the dashboard.
- `sanitizeRazorpayPayload(obj)` – copy safe for `payment_events.details`: removes card, VPA/UPI,
  email, contact/phone, bank account, PAN/KYC, names, addresses and notes at any depth.
- `payoutStatusFromRazorpay(status)` – Route product/account status → `seller_payout_accounts.status`.
- Env (`razorpayEnvShape` + `refineRazorpayEnv`): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (both
  or neither), `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_API_BASE_URL`. Without keys Secure Pay is
  unavailable. `assertTestModeKey(keyId, NODE_ENV)` refuses `rzp_live_` keys outside production.
