import admin from "firebase-admin";
import crypto from "node:crypto";

const OWNER_UID = "EdykZabR7XPKm0fIXIZHTONkJT22";
const OWNER_EMAIL = "olohunwaabdulsalam47@gmail.com";
const ADMIN_UID = "Dh3c7nXrmlVrZ9livLIgHNIGHYq2";
const ADMIN_EMAIL = "olohunwaabdulsalam47@gmail.com";
const SITE_ID = "745mMSyqM5G5F9l7bMjO";
const PAGE_SIZE = 100;

function getAdmin() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.EDUNEXA_FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("EDUNEXA_FIREBASE_SERVICE_ACCOUNT is missing.");
  const serviceAccount = JSON.parse(raw);
  if (serviceAccount.project_id !== "edunexa-35d82") throw new Error("EDUNEXA service account project mismatch.");
  return admin.initializeApp({ credential: admin.credential.cert(serviceAccount), projectId: "edunexa-35d82" });
}

function verifyToken(token, secret) {
  if (!token || token.length > 5000) throw new Error("Missing or oversized authorisation token.");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed authorisation token.");
  const unsigned = parts[0] + "." + parts[1];
  const expected = crypto.createHmac("sha256", secret).update(unsigned).digest();
  const supplied = Buffer.from(parts[2], "base64url");
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) throw new Error("Invalid signature.");
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== "HS256" || header.typ !== "JWT" ||
      claims.iss !== "omniadmin-22cfa" || claims.aud !== "edunexa-35d82" ||
      claims.sub !== OWNER_UID || claims.email !== OWNER_EMAIL || claims.siteId !== SITE_ID ||
      !Array.isArray(claims.scope) || !claims.scope.includes("students:read") ||
      !Number.isInteger(claims.iat) || claims.iat > now + 5 ||
      !Number.isInteger(claims.exp) || claims.exp < now || claims.exp > now + 65 ||
      typeof claims.jti !== "string" || claims.jti.length < 20) {
    throw new Error("Unauthorised token claims.");
  }
  return claims;
}

function safeText(value, max = 120) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  try {
    const secret = process.env.OMNIADMIN_EDUNEXA_SSO_SECRET;
    if (!secret || secret.length < 48) {
      return res.status(503).json({ ok: false, error: "Secure connector secret is not configured." });
    }
    const authz = String(req.headers.authorization || "");
    const token = authz.startsWith("Bearer ") ? authz.slice(7) : "";
    const claims = verifyToken(token, secret);
    const cursor = typeof req.body?.cursor === "string" ? req.body.cursor : "";
    if (cursor.length > 150 || cursor.includes("/")) {
      return res.status(400).json({ ok: false, error: "Invalid student directory cursor." });
    }

    const app = getAdmin();
    const db = app.firestore();
    const adminSnap = await db.doc("admins/" + ADMIN_UID).get();
    const adminData = adminSnap.exists ? adminSnap.data() : null;
    if (!adminData || adminData.role !== "super_admin" || adminData.active !== true) {
      return res.status(403).json({ ok: false, error: "EDUNEXA SuperAdmin authority is inactive." });
    }
    const adminUser = await app.auth().getUser(ADMIN_UID);
    if (adminUser.disabled || adminUser.email !== ADMIN_EMAIL) {
      return res.status(403).json({ ok: false, error: "EDUNEXA administrator identity is not valid." });
    }

    const nonceRef = db.doc("omniadminApiNonces/" + claims.jti);
    await db.runTransaction(async tx => {
      const existing = await tx.get(nonceRef);
      if (existing.exists) throw new Error("REPLAY");
      tx.create(nonceRef, {
        issuer: claims.iss,
        scope: "students:read",
        usedAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt: new Date(claims.exp * 1000)
      });
    });

    let query = db.collection("students").orderBy(admin.firestore.FieldPath.documentId()).limit(PAGE_SIZE + 1);
    if (cursor) query = query.startAfter(cursor);
    const snapshot = await query.get();
    const pageDocs = snapshot.docs.slice(0, PAGE_SIZE);
    const records = pageDocs.map(item => {
      const data = item.data() || {};
      const createdAt = data.createdAt && typeof data.createdAt.toDate === "function"
        ? data.createdAt.toDate().toISOString()
        : null;
      return {
        id: item.id,
        studentId: safeText(data.studentId, 80),
        firstName: safeText(data.firstName, 60),
        lastName: safeText(data.lastName, 60),
        schoolName: safeText(data.schoolName, 150),
        className: safeText(data.className, 80),
        gender: safeText(data.gender, 40),
        admissionNumber: safeText(data.admissionNumber, 60),
        status: safeText(data.status, 30) || "active",
        createdAt
      };
    });

    await db.collection("platformActivity").add({
      actor: "OMNIADMIN",
      actorUid: claims.sub,
      action: "omniadmin.students.read",
      scope: "students:read",
      targetSite: SITE_ID,
      recordCount: records.length,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

    return res.status(200).json({
      ok: true,
      websiteId: SITE_ID,
      accessMode: "read-only",
      capability: "students:read",
      records,
      hasMore: snapshot.size > PAGE_SIZE,
      nextCursor: snapshot.size > PAGE_SIZE ? pageDocs[pageDocs.length - 1].id : null,
      checkedAt: new Date().toISOString()
    });
  } catch (error) {
    if (error.message === "REPLAY") {
      return res.status(409).json({ ok: false, error: "This signed request has already been used." });
    }
    console.error("EDUNEXA OMNIADMIN student directory denied:", error.message);
    return res.status(401).json({ ok: false, error: "The signed student directory request was invalid, expired, or not authorised." });
  }
}
