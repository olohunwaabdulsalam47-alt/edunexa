import { createHash } from "node:crypto";

const allowed = new Set(["overview:read", "health:read"]);
const clean = (value, max = 160) => typeof value === "string" ? value.trim().slice(0, max) : "";

function config() {
  const base = clean(process.env.DAUD_BASE_URL, 500).replace(/\/$/, "");
  const siteId = clean(process.env.DAUD_SITE_ID, 128);
  const keyId = clean(process.env.DAUD_CONNECTOR_KEY_ID, 128);
  if (!/^https:\/\//i.test(base) || !siteId || !keyId) {
    const error = new Error("DAUD connector environment is not configured.");
    error.status = 503;
    throw error;
  }
  return { base, siteId, keyId };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }
  try {
    const { base, siteId, keyId } = config();
    const capability = clean(req.body?.capability, 64);
    if (!allowed.has(capability)) return res.status(403).json({ error: "This adapter only supports overview:read and health:read." });
    const headers = req.headers || {};
    const headerCheck = {
      keyIdPresent: !!clean(headers["x-daud-key-id"], 128),
      keyIdMatches: clean(headers["x-daud-key-id"], 128) === keyId,
      timestampValid: /^\\d{10}$/.test(String(headers["x-daud-timestamp"] || "")),
      nonceValid: /^[A-Za-z0-9_-]{16,128}$/.test(String(headers["x-daud-nonce"] || "")),
      signatureValid: /^[a-f0-9]{64}$/.test(String(headers["x-daud-signature"] || ""))
    };
    if (!headerCheck.keyIdMatches || !headerCheck.timestampValid || !headerCheck.nonceValid || !headerCheck.signatureValid) {
      console.error("DAUD connector header validation failed", headerCheck);
      return res.status(401).json({ error: "Signed DAUD connector headers failed validation: " + Object.entries(headerCheck).map(([key, value]) => key + "=" + value).join(", ") });
    }
    const body = { capability };
    const response = await fetch(base + "/api/connector/" + encodeURIComponent(siteId) + "/authorize", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-daud-key-id": headers["x-daud-key-id"],
        "x-daud-timestamp": headers["x-daud-timestamp"],
        "x-daud-nonce": headers["x-daud-nonce"],
        "x-daud-signature": headers["x-daud-signature"]
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000)
    });
    const decision = await response.json().catch(() => ({}));
    if (!response.ok || decision.authorized !== true || decision.siteId !== siteId || decision.capability !== capability || typeof decision.permitted !== "boolean") {
      return res.status(response.status === 409 ? 409 : 403).json({ error: "DAUD did not authorise this capability." });
    }
    if (decision.permitted !== true) {
      return res.status(200).json({ authorized: true, permitted: false, capability, siteId, data: null });
    }
    const generatedAt = new Date().toISOString();
    const data = capability === "health:read"
      ? { service: "EDUNEXA", status: "online", generatedAt }
      : { service: "EDUNEXA", platform: "school workspace", status: "online", generatedAt };
    return res.status(200).json({ authorized: true, permitted: true, capability, siteId, data });
  } catch (error) {
    const status = Number(error.status) || 502;
    return res.status(status).json({ error: status === 503 ? error.message : "EDUNEXA connector could not complete the signed DAUD check." });
  }
}
