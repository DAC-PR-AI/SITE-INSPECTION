import { NextResponse } from "next/server";
import { getInspection, getAllInspections, upsertInspection } from "../../../lib/store";
import { getRoleConfig, verifyRolePassword } from "../../../lib/auth";
import { getSessionUser } from "../../../lib/session";
import { checkRateLimit, recordFailedAttempt, clearRateLimit, getClientIp } from "../../../lib/rateLimit";
import {
  WORKFLOW_STATES,
  getSpotSignatureState,
  getNextWorkflowState,
  canUserPerformAction,
  createAuditRecord,
} from "../../../lib/workflow";

export const dynamic = "force-dynamic";

// Max allowed signature payload size (~500 KB as base64)
const MAX_SIGNATURE_BYTES = 512 * 1024;

export async function GET(req) {
  try {
    // Reads require a valid session (any role); the portal always logs in first.
    if (!getSessionUser(req)) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const roleParam = searchParams.get("role") || "";
    const inspectionId = searchParams.get("inspectionId");

    if (inspectionId) {
      const item = await getInspection(inspectionId);
      if (!item) return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
      return NextResponse.json({ inspection: item });
    }

    const all = (await getAllInspections()) || [];
    const roleConfig = getRoleConfig(roleParam);
    const normalizedRole = roleConfig ? roleConfig.id : roleParam;

    let filtered = Array.isArray(all) ? all.filter(Boolean) : [];

    if (roleParam === "all_for_unit") {
      const projectFilter = searchParams.get("project") || "";
      const unitFilter = searchParams.get("unit") || "";
      filtered = filtered.filter((i) =>
        Boolean(i) &&
        (!projectFilter || i.projectName === projectFilter) &&
        (!unitFilter || i.unitNumber === unitFilter)
      );
    }

    return NextResponse.json({ inspections: filtered });
  } catch (e) {
    console.error("[approval] GET error:", e?.message || "Unknown error");
    return NextResponse.json({ inspections: [] });
  }
}

export async function POST(req) {
  try {
    const ip = getClientIp(req);

    // Rate limit check on approval/override attempts
    const { limited, resetInMs } = await checkRateLimit(ip, "APPROVAL_POST", 200);
    if (limited) {
      const minutes = Math.ceil(resetInMs / 60000);
      return NextResponse.json(
        { error: `Too many approval attempts. Try again in ${minutes} minute(s).` },
        { status: 429 }
      );
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }
    const { inspectionId, action, comments = "", signature = "", targetStatus, role: bodyRole, userName: bodyUserName, passcode, pin } = body || {};

    if (!inspectionId || !action) {
      return NextResponse.json(
        { error: "Missing required parameters: inspectionId and action are required." },
        { status: 400 }
      );
    }

    if (signature && signature.length > MAX_SIGNATURE_BYTES) {
      return NextResponse.json({ error: "Signature payload exceeds maximum allowed size." }, { status: 413 });
    }

    if (signature && typeof signature === "string" && signature.startsWith("data:")) {
      const allowedSigPrefix = /^data:image\/(png|jpeg|jpg|webp);base64,/i;
      if (!allowedSigPrefix.test(signature)) {
        return NextResponse.json({ error: "Invalid signature image format. Only PNG, JPEG, or WEBP allowed." }, { status: 400 });
      }
    }

    // ── Authentication (Session or Role Passcode fallback) ───────────────
    let sessionUser = getSessionUser(req);
    const effectivePasscode = passcode || pin;

    if (!sessionUser && bodyRole && effectivePasscode) {
      const isPinValid = verifyRolePassword(bodyRole, String(effectivePasscode).trim());
      if (isPinValid) {
        const rc = getRoleConfig(bodyRole);
        sessionUser = {
          user_id: `ROLE-${rc?.id || "USER"}`,
          name: bodyUserName || bodyRole,
          number: "",
          email: "",
          role: rc?.label || bodyRole,
          status: "Active",
        };
      }
    }

    if (!sessionUser) {
      await recordFailedAttempt(ip, "APPROVAL_POST");
      return NextResponse.json(
        { error: "Authentication required. Please log in to the portal." },
        { status: 401 }
      );
    }

    const role = sessionUser.role;
    const userName = sessionUser.name || role;
    const roleConfig = getRoleConfig(role);

    if (!roleConfig) {
      return NextResponse.json({ error: "Your role is not recognised. Please contact the administrator." }, { status: 403 });
    }

    const inspection = await getInspection(inspectionId);
    if (!inspection) {
      return NextResponse.json({ error: "Inspection not found" }, { status: 404 });
    }

    const currentStatus = inspection.workflowStatus || WORKFLOW_STATES.DRAFT;

    // ── Handle Admin Override / Reconciliation Action ─────────────────────
    const isAdminOverride =
      roleConfig.id === "ADMIN" &&
      (action === "admin_override" ||
        action === "override" ||
        targetStatus ||
        comments.includes("[ADMIN OVERRIDE") ||
        comments.includes("Reconciliation"));

    if (roleConfig.id === "ADMIN" && !isAdminOverride) {
      return NextResponse.json({ error: "Admin role cannot sign individual inspection boxes." }, { status: 403 });
    }

    if (isAdminOverride) {
      const parsedFromComment =
        typeof comments === "string" && comments.includes("to ")
          ? (comments.split("to ")[1] || "").split("]")[0].trim()
          : "";
      const overrideTarget = targetStatus || parsedFromComment || currentStatus;
      const validWorkflowStates = Object.values(WORKFLOW_STATES);
      if (!validWorkflowStates.includes(overrideTarget)) {
        return NextResponse.json(
          { error: `Invalid targetStatus for admin override: "${overrideTarget}".` },
          { status: 400 }
        );
      }

      const auditRecord = createAuditRecord({
        inspectionId,
        projectName: inspection.projectName || "",
        unitNumber: inspection.unitNumber || "",
        inspectionType: inspection.inspectionType || "INTERIOR JOINT INSPECTION",
        userId: sessionUser.user_id || "ADMIN",
        userNumber: sessionUser.number || "",
        role: "Admin",
        userName,
        action: "ADMIN_OVERRIDE",
        status: overrideTarget,
        comments: comments || "Administrative workflow override applied.",
        signature: null,
      });

      if (!inspection.approvalHistory) inspection.approvalHistory = [];
      inspection.approvalHistory.push(auditRecord);

      inspection.workflowStatus = overrideTarget;
      inspection.status = overrideTarget;
      inspection.latestAuditRecord = auditRecord;

      await upsertInspection(inspection, { submitting: overrideTarget !== WORKFLOW_STATES.DRAFT });

      return NextResponse.json({
        ok: true,
        workflowStatus: overrideTarget,
        inspection,
      });
    }

    if (currentStatus === WORKFLOW_STATES.COMPLETED) {
      return NextResponse.json({ error: "This inspection has already been fully approved and completed." }, { status: 400 });
    }

    // Validate Level 1 signature gate (Technical Executive + Customer)
    const { isLevel1Complete } = getSpotSignatureState(inspection);
    const normalizedRole = roleConfig.id;

    if (normalizedRole === "SITE_ENGINEER") {
      if (!isLevel1Complete) {
        return NextResponse.json(
          { error: "Level 1 signatures incomplete. Both Technical Executive and Customer must sign before Site Engineer can sign." },
          { status: 400 }
        );
      }
    }

    if (["QA_QC", "PROJECT_MANAGER", "MANAGER_TECHNICAL", "GM_HUG", "VP_HUG"].includes(normalizedRole)) {
      if (!isLevel1Complete) {
        return NextResponse.json(
          { error: "Level 1 signatures incomplete. Both Technical Executive and Customer must sign before approval." },
          { status: 400 }
        );
      }

      const hasSiteEngineerSigned =
        !!inspection?.signatures?.siteEngineer ||
        [
          WORKFLOW_STATES.SITE_ENGINEER_APPROVED,
          WORKFLOW_STATES.QA_QC_PENDING,
          WORKFLOW_STATES.QA_QC_APPROVED,
          WORKFLOW_STATES.PROJECT_MANAGER_PENDING,
          WORKFLOW_STATES.PROJECT_MANAGER_APPROVED,
          WORKFLOW_STATES.MANAGER_TECHNICAL_PENDING,
          WORKFLOW_STATES.MANAGER_TECHNICAL_APPROVED,
          WORKFLOW_STATES.GM_HUG_PENDING,
          WORKFLOW_STATES.GM_HUG_APPROVED,
          WORKFLOW_STATES.VP_HUG_PENDING,
          WORKFLOW_STATES.COMPLETED,
        ].includes(currentStatus);

      if (!hasSiteEngineerSigned) {
        return NextResponse.json(
          { error: `Level 2 signature incomplete. Site Engineer must sign off before ${roleConfig.label} can approve.` },
          { status: 403 }
        );
      }
    }

    const rawAction = String(action || "").trim().toLowerCase();
    const actionNormalized =
      rawAction === "approved" || rawAction === "approve"
        ? "approve"
        : rawAction === "rejected" || rawAction === "reject"
          ? "reject"
          : rawAction === "rechecked" || rawAction === "recheck"
            ? "recheck"
            : rawAction;

    const effectiveAction =
      normalizedRole === "CUSTOMER" || normalizedRole === "TECHNICAL_EXECUTIVE"
        ? "spot_sign"
        : actionNormalized;

    if (!canUserPerformAction(roleConfig.label, effectiveAction, inspection)) {
      return NextResponse.json(
        { error: `Out-of-order action forbidden. Role ${roleConfig.label} cannot process inspection at status ${currentStatus}.` },
        { status: 403 }
      );
    }

    // Rejection reason check
    if (actionNormalized === "reject" && !comments.trim()) {
      return NextResponse.json({ error: "Rejection reason is mandatory." }, { status: 400 });
    }

    // Assign signature to signatures map if provided
    const sigKey = roleConfig.sigKey;
    if (sigKey && signature) {
      if (!inspection.signatures) inspection.signatures = {};
      inspection.signatures[sigKey] = {
        role: roleConfig.label,
        signer: userName,
        // Include individual identity in signature record
        userId:   sessionUser.user_id || "",
        userNumber: sessionUser.number || "",
        status: "signed",
        dataUrl: signature,
        date: new Date().toLocaleDateString("en-GB"),
        time: new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }),
        timestamp: new Date().toISOString(),
      };
    }

    const newStatus = getNextWorkflowState(currentStatus, effectiveAction, roleConfig.label, inspection);

    // Create Audit Entry — including individual identity from session
    const auditRecord = createAuditRecord({
      inspectionId,
      projectName: inspection.projectName || inspection.project || "",
      unitNumber: inspection.unitNumber || inspection.unit || "",
      inspectionType: inspection.inspectionType || "INTERIOR JOINT INSPECTION",
      userId: sessionUser.user_id || "",
      userNumber: sessionUser.number || "",
      role: roleConfig.label,
      userName,
      action: action.toUpperCase(),
      status: newStatus,
      comments,
      signature: signature || null,
    });

    if (!inspection.approvalHistory) inspection.approvalHistory = [];
    inspection.approvalHistory.push(auditRecord);

    inspection.workflowStatus = newStatus;
    inspection.status = newStatus;
    inspection.latestAuditRecord = auditRecord;

    await upsertInspection(inspection, { submitting: false });

    return NextResponse.json({
      ok: true,
      workflowStatus: newStatus,
      inspection,
    });
  } catch (e) {
    console.error("[approval] POST error:", e?.message || "Unknown error");
    if (e?.code === "PAYLOAD_TOO_LARGE") {
      return NextResponse.json({ error: e.message }, { status: 413 });
    }
    return NextResponse.json({ error: "Failed to process approval" }, { status: 500 });
  }
}
