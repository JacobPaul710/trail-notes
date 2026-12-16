"use strict";
// Google sign-in for Drive sync. The Client ID is public by design (it is not a password).
(self.TN = self.TN || {}).config = {
  CLIENT_ID: "109108295301-jt7ss428tifgbt3dlokr22l5og2va1tg.apps.googleusercontent.com",
  SCOPE: "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets openid email",
  FOLDER: "Trail Notes",
  FIREBASE: { apiKey: "AIzaSyDdtEiJuWkG3smJSDR5j6f-IvOUVVTrF70", projectId: "trail-notes-acd6d" },   // Hall of Scouts: paste these two from the Firebase project (see firebase/SETUP.md)
  MANAGERS: ["trailnotes.admin@gmail.com", "trailnotes.ops@gmail.com"],   // accounts that get the Zone planner screen (the Firebase rules enforce it for real)
  SUPPORT_KEY: "",   // the relay's secret code (support-relay-v4.gs); leave empty until you set one there
  SUPPORT_URL: "https://script.google.com/macros/s/AKfycbxMRDwKhlGqGo_9KpD1XNHpjVzoH51o9RfqE_uqC4aL-wSt8VZcgO-5q9v50CTVJoGTkg/exec",   // the support relay (web app address from support-relay.gs); empty until it is deployed. Error logs go here after each sync.
  ACCOUNTS_REQUIRED: true,   // everyone must create an account (name + terms) before using the app. Deploy firebase/firestore.rules FIRST or nobody can register.
  BILLING: {
    WORKER_URL: "https://pay.scoutsmarter.app",     // set this and PUBLIC_KEY once the Cloudflare Worker (worker/) and Stripe are set up; until then nobody is blocked. The Worker's address, e.g. https://trail-notes-pay.<name>.workers.dev
    PUBLIC_KEY: {"crv":"P-256","ext":true,"key_ops":["verify"],"kty":"EC","x":"HFjjsNM3XFZpVH622ShLT2nfsLMZWCwgOlMYucuSw-M","y":"bFTvj81aKNcrV7bUuXY_VlTAqAyIqXGL_kMHRsbXHGk"},   // the Worker's public signing key (JWK), printed by worker/README.md step 4
    FREE: 10,           // trails that cost nothing
    MIN_CENTS: 1000,    // smallest order: $10 (5 trails), so card fees stay small. The Worker enforces it too
    GRACE: 3,           // trails a scout can finish past zero credits (billed on the next pack)
    PACKS: [            // prices are placeholders: set the real ones here AND in the Worker's PACKS (cents must match)
      { id: "p1", trails: 1, price: "$3", cents: 300 },
      { id: "p10", trails: 10, price: "$30", cents: 3000 },
      { id: "p50", trails: 50, price: "$150", cents: 15000 },
      { id: "p100", trails: 100, price: "$300", cents: 30000 },
    ],

  },
  REPORT_TO: "",   // where "Report a problem" emails go; empty = the person types the address
};
