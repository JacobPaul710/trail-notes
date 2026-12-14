# Trail Notes payments Worker

Cloudflare Workers free plan. Do these once, in order. Use Stripe **test mode** first.

1. `npm install -g wrangler`, then `wrangler login`.
2. `wrangler kv namespace create CREDITS` and paste the id into `wrangler.toml`. Also fill in `FIREBASE_API_KEY` and `ALLOWED_ORIGIN`.
3. In Stripe (test mode): copy the secret key. Then `wrangler secret put STRIPE_SECRET_KEY`.
4. `node worker/make-keys.js`. Put the PRIVATE line in with `wrangler secret put SIGNING_KEY`. Paste the PUBLIC line into `BILLING.PUBLIC_KEY` in `js/config.js`.
5. `wrangler deploy`. Copy the address it prints into `BILLING.WORKER_URL` in `js/config.js`.
6. In Stripe, add a webhook to `<worker address>/webhook` for the event `checkout.session.completed`. Copy its signing secret, then `wrangler secret put STRIPE_WEBHOOK_SECRET`.
7. Deploy the new `firebase/firestore.rules` (Firebase console, Firestore, Rules).
8. Set `BILLING.ON` to `true` in `js/config.js` and push.
9. Test: buy a pack with Stripe's test card 4242 4242 4242 4242, then open the app online and check the chip.

Prices live in two places: `PACKS` in `index.js` (the real charge) and `BILLING.PACKS` in `js/config.js` (what the screen shows). Keep them the same.
