import admin from "firebase-admin";
import crypto from "node:crypto";

export const OWNER_UID = "Dh3c7nXrmlVrZ9livLIgHNIGHYq2";
export const OWNER_EMAIL = "olohunwaabdulsalam47@gmail.com";

export function firebaseAdmin() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.EDUNEXA_FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("EDUNEXA_FIREBASE_SERVICE_ACCOUNT is missing.");
  const serviceAccount = JSON.parse(raw);
  if (serviceAccount.project_id !== "edunexa-35d82") throw new Error("Firebase project mismatch.");
  return admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId: "edunexa-35d82"
  });
}
export function passkeyConfig(req) {
  const origin = process.env.EDUNEXA_PASSKEY_ORIGIN;
  const rpID = process.env.EDUNEXA_PASSKEY_RP_ID;
  if (!origin || !rpID) throw new Error("Passkey origin configuration is missing.");
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.hostname !== rpID) throw new Error("Passkey origin and RP ID do not match.");
  return { origin: url.origin, rpID, rpName: "EDUNEXA SuperAdmin" };
}
export async function requireOwnerBearer(req, app) {
  const header = String(req.headers.authorization || "");
  if (!header.startsWith("Bearer ")) throw new Error("Owner sign-in required.");
  const decoded = await app.auth().verifyIdToken(header.slice(7), true);
  if (decoded.uid !== OWNER_UID || String(decoded.email || "").toLowerCase() !== OWNER_EMAIL || decoded.email_verified !== true) {
    throw new Error("Verified EDUNEXA owner account required.");
  }
  await assertActiveOwner(app);
  return decoded;
}
export async function assertActiveOwner(app) {
  const [record, user] = await Promise.all([
    app.firestore().doc("admins/" + OWNER_UID).get(),
    app.auth().getUser(OWNER_UID)
  ]);
  const data = record.exists ? record.data() : null;
  if (!data || data.role !== "super_admin" || data.active !== true || user.disabled || user.email !== OWNER_EMAIL || user.emailVerified !== true) {
    throw new Error("EDUNEXA SuperAdmin owner is not active.");
  }
}
export function challengeId() { return crypto.randomBytes(24).toString("base64url"); }
export function credentialDocId(id) { return crypto.createHash("sha256").update(id).digest("hex"); }
export async function saveChallenge(app, id, challenge, purpose) {
  await app.firestore().doc("superAdminPasskeyChallenges/" + id).create({
    challenge, purpose, ownerUid: OWNER_UID,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    consumed: false
  });
}
export async function readChallenge(app, id, purpose) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{30,50}$/.test(id)) throw new Error("Invalid challenge reference.");
  const ref = app.firestore().doc("superAdminPasskeyChallenges/" + id);
  const snap = await ref.get();
  const data = snap.exists ? snap.data() : null;
  if (!data || data.ownerUid !== OWNER_UID || data.purpose !== purpose || data.consumed || !data.expiresAt || data.expiresAt.toDate().getTime() < Date.now()) {
    throw new Error("Challenge expired or already used.");
  }
  return { ref, data };
}
export async function consumeChallenge(app, ref) {
  await app.firestore().runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().consumed || snap.data().expiresAt.toDate().getTime() < Date.now()) throw new Error("Challenge already used.");
    tx.update(ref, { consumed: true, consumedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
}
export function noStore(res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
}
export function methodOnly(req, res) {
  if (req.method === "POST") return true;
  res.setHeader("Allow", "POST");
  res.status(405).json({ ok: false, error: "Method not allowed." });
  return false;
}
