import admin from "firebase-admin";
import crypto from "node:crypto";

const OMNIADMIN_OWNER_UID = "EdykZabR7XPKm0fIXIZHTONkJT22";
const OMNIADMIN_EMAIL = "olohunwaabdulsalam47@gmail.com";
const EDUNEXA_ADMIN_UID = "Dh3c7nXrmlVrZ9livLIgHNIGHYq2";
const EDUNEXA_ADMIN_EMAIL = "olohunwaabdulsalam47@gmail.com";
const SITE_ID = "745mMSyqM5G5F9l7bMjO";
function getAdmin() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.EDUNEXA_FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("EDUNEXA_FIREBASE_SERVICE_ACCOUNT is missing.");
  const serviceAccount = JSON.parse(raw);
  if (serviceAccount.project_id !== "edunexa-35d82") throw new Error("EDUNEXA service account project mismatch.");
  return admin.initializeApp({ credential: admin.credential.cert(serviceAccount), projectId:"edunexa-35d82" });
}
function decodeAndVerify(token, secret) {
  if (typeof token !== "string" || token.length > 5000) throw new Error("Invalid ticket.");
  const parts = token.split("."); if (parts.length !== 3) throw new Error("Malformed ticket.");
  const unsigned = `${parts[0]}.${parts[1]}`;
  const expected = crypto.createHmac("sha256",secret).update(unsigned).digest();
  const supplied = Buffer.from(parts[2],"base64url");
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected,supplied)) throw new Error("Invalid ticket signature.");
  const header = JSON.parse(Buffer.from(parts[0],"base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(parts[1],"base64url").toString("utf8"));
  if (header.alg !== "HS256" || header.typ !== "JWT") throw new Error("Unsupported ticket format.");
  const now = Math.floor(Date.now()/1000);
  if (payload.iss !== "omniadmin-22cfa" || payload.aud !== "edunexa-35d82" || payload.siteId !== SITE_ID || payload.sub !== OMNIADMIN_OWNER_UID || payload.email !== OMNIADMIN_EMAIL || !Number.isInteger(payload.exp) || payload.exp < now || payload.exp > now+65 || !Number.isInteger(payload.iat) || payload.iat > now+5 || !payload.jti) throw new Error("Ticket expired or claims not authorised.");
  return payload;
}
export default async function handler(req,res) {
  res.setHeader("Cache-Control","no-store, max-age=0"); res.setHeader("Pragma","no-cache");
  if (req.method !== "POST") { res.setHeader("Allow","POST"); return res.status(405).json({ok:false,error:"Method not allowed"}); }
  try {
    const secret=process.env.OMNIADMIN_EDUNEXA_SSO_SECRET;
    if (!secret || secret.length<48) return res.status(503).json({ok:false,error:"SSO secret is not configured."});
    const ticket=String(req.body?.ticket || "");
    const claims=decodeAndVerify(ticket,secret);
    const app=getAdmin();
    const adminRef=app.firestore().doc(`admins/${EDUNEXA_ADMIN_UID}`);
    const adminSnap=await adminRef.get();
    const adminData=adminSnap.exists?adminSnap.data():null;
    if (!adminData || adminData.role!=="super_admin" || adminData.active!==true) return res.status(403).json({ok:false,error:"EDUNEXA SuperAdmin account is not active."});
    const user=await app.auth().getUser(EDUNEXA_ADMIN_UID);
    if (user.disabled || user.email!==EDUNEXA_ADMIN_EMAIL || user.email!==claims.email) return res.status(403).json({ok:false,error:"EDUNEXA administrator identity did not match."});
    // Atomic create prevents a ticket from being exchanged more than once.
    await app.firestore().doc(`omniadminSsoTickets/${claims.jti}`).create({ issuer:claims.iss, subject:claims.sub, usedAt:admin.firestore.FieldValue.serverTimestamp(), expiresAt:new Date(claims.exp*1000) });
    const customToken=await app.auth().createCustomToken(EDUNEXA_ADMIN_UID,{omniadminSso:true,omniadminIssuer:claims.iss});
    return res.status(200).json({ok:true,customToken,expiresIn:300});
  } catch(error) {
    if (error.code === 6 || error.code === "already-exists") return res.status(409).json({ok:false,error:"This SSO ticket has already been used."});
    console.error("EDUNEXA SSO exchange failed:",error.message);
    return res.status(401).json({ok:false,error:"The SSO ticket is invalid, expired, or not authorised."});
  }
}
