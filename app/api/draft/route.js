import { NextResponse } from "next/server";
import { upsertInspection, getInspection, backendName } from "../../../lib/store";
import { getSessionUser } from "../../../lib/session";
import { checkRateLimit, recordFailedAttempt, clearRateLimit, getClientIp } from "../../../lib/rateLimit";
import { sanitizeInspectionPayload } from "../../../lib/security";
import { WORKFLOW_STATES } from "../../../lib/workflow";

export const dynamic = "force-dynamic";

/**
 * /api/draft — Save an in-progress inspection (autosave / partial).
 *
 * Security: Requires an active session cookie (dac_session).
 */

export async function POST(request) {
  try {
    const ip = getClientIp(request);

    // Rate limit check for draft saves (1000 requests per 15 min window)
    const { limited, resetInMs } = await checkRateLimit(ip, "DRAFT_WRITE", 1000);
    if (limited) {
      const minutes = Math.ceil(resetInMs / 60000);
      return NextResponse.json(
        { error: `Too many draft save attempts. Try again in ${minutes} minute(s).` },
        { status: 429 }
      );
    }

    // Verify session
    const sessionUser = getSessionUser(request);
    if (!sessionUser) {
      await recordFailedAttempt(ip, "DRAFT_WRITE");
      return NextResponse.json(
        { error: "Authentication required to save draft." },
        { status: 401 }
      );
    }

    let data;
    try {
      data = await request.json();
      data = sanitizeInspectionPayload(data);
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    if (!data || !data.inspectionId) {
      return NextResponse.json({ error: "inspectionId is required" }, { status: 400 });
    }

    await clearRateLimit(ip, "DRAFT_WRITE");

    // Guard against overwriting completed inspections or forging workflow state/signatures/audit logs
    const existingRecord = await getInspection(data.inspectionId).catch(() => null);
    if (existingRecord && existingRecord.workflowStatus === WORKFLOW_STATES.COMPLETED) {
      return NextResponse.json(
        { error: "Cannot modify a completed inspection via draft save." },
        { status: 403 }
      );
    }

    const SPOT_SIGNATURE_KEYS = ["technicalExecutive", "customer"];
    const trustedSignatures = {};
    for (const [key, value] of Object.entries(existingRecord?.signatures || {})) {
      if (!SPOT_SIGNATURE_KEYS.includes(key)) trustedSignatures[key] = value;
    }
    for (const key of SPOT_SIGNATURE_KEYS) {
      if (data.signatures?.[key]) trustedSignatures[key] = data.signatures[key];
      else if (existingRecord?.signatures?.[key]) trustedSignatures[key] = existingRecord.signatures[key];
    }

    // Strip passcode and server-authoritative workflow/audit fields from client payload
    const {
      passcode: _p,
      workflowStatus: _ws,
      approvalHistory: _ah,
      latestAuditRecord: _lar,
      ...cleanData
    } = data;

    const safeDraftData = {
      ...cleanData,
      signatures: trustedSignatures,
      workflowStatus: existingRecord?.workflowStatus || WORKFLOW_STATES.DRAFT,
      approvalHistory: Array.isArray(existingRecord?.approvalHistory) ? existingRecord.approvalHistory : [],
      ...(existingRecord?.latestAuditRecord ? { latestAuditRecord: existingRecord.latestAuditRecord } : {}),
    };

    const result = await upsertInspection(safeDraftData, { submitting: false });
    return NextResponse.json({ ...result, backend: backendName });
  } catch (err) {
    console.error("[draft] POST error:", err);
    const status = err.code === "PAYLOAD_TOO_LARGE" ? 413 : 500;
    return NextResponse.json({ error: "Failed to save draft." }, { status });
  }
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const inspectionId = searchParams.get("inspectionId");

    if (!inspectionId || typeof inspectionId !== "string") {
      return NextResponse.json({ error: "inspectionId is required" }, { status: 400 });
    }

    const data = await getInspection(inspectionId.trim());
    if (!data) return NextResponse.json({ error: "Inspection draft not found" }, { status: 404 });

    const sessionUser = getSessionUser(request);
    if (!sessionUser) {
      // Redact signature image data (keep keys and a "signed" marker, drop dataUrl strings)
      const redactedSignatures = {};
      for (const [key, value] of Object.entries(data.signatures || {})) {
        if (!value) continue;
        if (typeof value === "object") {
          const { dataUrl: _d, signature: _s, sigData: _sd, ...rest } = value;
          redactedSignatures[key] = {
            ...rest,
            status: rest.status || "signed",
            signed: true,
          };
        } else {
          redactedSignatures[key] = {
            status: "signed",
            signed: true,
          };
        }
      }

      // Drop approvalHistory user identifiers (userId, userNumber, userName, actorName, actor, email)
      const redactedHistory = (data.approvalHistory || []).map((entry) => {
        const {
          userId: _u,
          userNumber: _un,
          userName: _unm,
          actorName: _an,
          actor: _act,
          email: _em,
          ...rest
        } = entry;
        return {
          ...rest,
          userId: "",
          userNumber: "",
          userName: "",
          actorName: "",
        };
      });

      const redactedLatest = data.latestAuditRecord
        ? {
            ...data.latestAuditRecord,
            userId: "",
            userNumber: "",
            userName: "",
            actorName: "",
            email: "",
          }
        : undefined;

      const redactedData = {
        ...data,
        signatures: redactedSignatures,
        approvalHistory: redactedHistory,
        ...(redactedLatest ? { latestAuditRecord: redactedLatest } : {}),
      };

      return NextResponse.json({ data: redactedData, backend: backendName });
    }

    return NextResponse.json({ data, backend: backendName });
  } catch (err) {
    console.error("[draft] GET error:", err);
    return NextResponse.json({ error: "Failed to retrieve draft." }, { status: 500 });
  }
}
