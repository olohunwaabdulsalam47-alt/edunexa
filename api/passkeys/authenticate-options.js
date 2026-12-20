import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { firebaseAdmin, passkeyConfig, requireOwnerBearer, challengeId, saveChallenge, noStore, methodOnly, OWNER_UID } from "../../lib/passkeys.js";

export default async function handler(req, res) {
  noStore(res);
  if (!methodOnly(req, res)) return;
  try {
    const app = firebaseAdmin();
    await requireOwnerBearer(req, app);
    const { rpID } = passkeyConfig(req);
    const saved = await app.firestore().collection("superAdminPasskeys").where("ownerUid", "==", OWNER_UID).get();
    if (saved.empty) return res.status(404).json({ ok: false, error: "No owner passkey is enrolled yet. Use the existing owner sign-in to enrol this phone." });
    const options = await generateAuthenticationOptions({
      rpID, allowCredentials: saved.docs.map(d => ({
        id: d.data().credentialId, transports: d.data().transports || []
      })),
      userVerification: "required", timeout: 60000
    });
    const id = challengeId();
    await saveChallenge(app, id, options.challenge, "authentication");
    return res.status(200).json({ ok: true, challengeId: id, options });
  } catch (error) {
    console.error("Passkey authentication options failed:", error.message);
    return res.status(503).json({ ok: false, error: "Phone passkey sign-in is temporarily unavailable." });
  }
}
