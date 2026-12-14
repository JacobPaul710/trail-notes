// Run once:  node worker/make-keys.js
// Prints the PRIVATE key (give it to the Worker as the SIGNING_KEY secret, never commit it) and the PUBLIC key (paste into BILLING.PUBLIC_KEY in js/config.js).
const { subtle } = globalThis.crypto;
(async () => {
  const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  console.log("PRIVATE (secret):\n" + JSON.stringify(await subtle.exportKey("jwk", kp.privateKey)));
  console.log("\nPUBLIC (config.js):\n" + JSON.stringify(await subtle.exportKey("jwk", kp.publicKey)));
})();
