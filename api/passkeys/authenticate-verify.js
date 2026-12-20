import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import { firebaseAdmin, passkeyConfig, requireOwnerBearer, readChallenge, consumeChallenge, credentialDocId, assertActiveOwner, noStore, methodOnly, OWNER_UID } from "../../lib/passkeys.js";

export default async function handler(req, res) {
  noStore(res);
  if (!methodOnly(req, res)) return;
  try {
    const app = firebaseAdmin();
    await requireOwnerBearer(req, app);
    const { origin, rpID } = passkeyConfig(req);
    const { challengeId, response } = req.body || {};
    const { ref, data } = await readChallenge(app, challengeId, "authentication");
    const rawId = response?.id;
    if (typeof rawId !== "string" || rawId.length > 2048) throw new Error("Invalid credential.");
    const credentialRef = app.firestore().doc("superAdminPasskeys/" + credentialDocId(rawId));
    const credentialSnap = await credentialRef.get();
    if (!credentialSnap.exists || credentialSnap.data().ownerUid !== OWNER_UID) throw new Error("Unknown credential.");
    const saved = credentialSnap.data();
    const verification = await verifyAuthenticationResponse({
      response, expectedChallenge: data.challenge, expectedOrigin: origin, expectedRPID: rpID,
      credential: {
        id: saved.credentialId,
        publicKey: Buffer.from(saved.publicKey, "base64url"),
        counter: saved.counter,
        transports: saved.transports || []
      },
      requireUserVerification: true
    });
    if (!verification.verified) throw new Error("Authentication failed.");
    await assertActiveOwner(app);
    await consumeChallenge(app, ref);
    await credentialRef.update({
      counter: verification.authenticationInfo.newCounter,
      lastUsedAt: new Date()
    });
    const customToken = await app.auth().createCustomToken(OWNER_UID, { passkeyVerified: true });
    return res.status(200).json({ ok: true, customToken });
  } catch (error) {
    console.error("Passkey authentication denied:", error.message);
    return res.status(401).json({ ok: false, error: "Phone passkey verification failed. Use the existing secure owner sign-in or try again." });
  }
}
