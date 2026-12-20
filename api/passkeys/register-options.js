import { generateRegistrationOptions } from "@simplewebauthn/server";
import { firebaseAdmin, passkeyConfig, requireOwnerBearer, challengeId, saveChallenge, noStore, methodOnly, OWNER_UID, OWNER_EMAIL } from "../../lib/passkeys.js";

export default async function handler(req, res) {
  noStore(res);
  if (!methodOnly(req, res)) return;
  try {
    const app = firebaseAdmin();
    await requireOwnerBearer(req, app);
    const { rpID, rpName } = passkeyConfig(req);
    const existing = await app.firestore().collection("superAdminPasskeys").where("ownerUid", "==", OWNER_UID).get();
    const options = await generateRegistrationOptions({
      rpName, rpID, userName: OWNER_EMAIL, userDisplayName: "EDUNEXA Super Administrator",
      userID: Buffer.from(OWNER_UID),
      attestationType: "none",
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      excludeCredentials: existing.docs.map(d => ({
        id: d.data().credentialId,
        transports: d.data().transports || []
      })),
      timeout: 60000
    });
    const id = challengeId();
    await saveChallenge(app, id, options.challenge, "registration");
    return res.status(200).json({ ok: true, challengeId: id, options });
  } catch (error) {
    console.error("Passkey registration options denied:", error.message);
    return res.status(403).json({ ok: false, error: "Unable to start secure passkey enrolment. Verify the owner account and passkey configuration." });
  }
}
