// EDUNEXA public health identity for OMNIADMIN.
// This endpoint proves availability and website identity only. It grants no data access.
export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  return res.status(200).json({
    ok: true,
    service: "edunexa-omniadmin-health",
    websiteId: "745mMSyqM5G5F9l7bMjO",
    websiteName: "EDUNEXA",
    connectorVersion: "0.1.0",
    status: "online",
    accessMode: "none",
    capabilities: ["health:read"],
    administrativeActionsEnabled: false,
    checkedAt: new Date().toISOString()
  });
}
