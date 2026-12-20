import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { firebaseAdmin, passkeyConfig, requireOwnerBearer, readChallenge, consumeChallenge, credentialDocId, noStore, methodOnly, OWNER_UID } from "../../lib/passkeys.js";

export default async function handler(req, res) {
  noStore(res);
  if (!methodOnly(req, res)) return;
  try {
    const app = firebaseAdmin();
    await requireOwnerBearer(req, app);
    const { origin, rpID } = passkeyConfig(req);
    const { challengeId, response } = req.body || {};
    const { ref, data } = await readChallenge(app, challengeId, "registration");
    const verification = await verifyRegistrationResponse({
      response, expectedChallenge: data.challenge, expectedOrigin: origin, expectedRPID: rpID,
      requireUserVerification: true
    });
    if (!verification.verified || !verification.registrationInfo) throw new Error("Passkey verification failed.");
    const info = verification.registrationInfo;
    const credential = info.credential;
    const id = credential.id;
    const docId = credentialDocId(id);
    const refDoc = app.firestore().doc("superAdminPasskeys/" + docId);
    await app.firestore().runTransaction(async tx => {
      const challengeSnap = await tx.get(ref);
      const credentialSnap = await tx.get(refDoc);
      if (!challengeSnap.exists || challengeSnap.data().consumed || credentialSnap.exists) throw new Error("Challenge used or credential already enrolled.");
      tx.create(refDoc, {
        ownerUid: OWNER_UID, credentialId: id,
        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter, transports: response.response?.transports || [],
        deviceType: info.credentialDeviceType, backedUp: info.credentialBackedUp,
        createdAt: new Date(), lastUsedAt: null
      });
      tx.update(ref, { consumed: true, consumedAt: new Date() });
    });
    return res.status(200).json({ ok: true, message: "This phone passkey is enrolled." });
  } catch (error) {
    console.error("Passkey registration verification failed:", error.message);
    return res.status(400).json({ ok: false, error: "Passkey enrolment could not be verified. Please try again." });
  }
}
