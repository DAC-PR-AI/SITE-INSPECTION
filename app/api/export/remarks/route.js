import { NextResponse } from "next/server";
import { getSessionUser } from "../../../../lib/session";
import { getAllInspections, getInspection, upsertInspection } from "../../../../lib/store";
import { generateRemarksExcelBuffer, normalizeResolutionStatus } from "../../../../lib/remarksExcelGenerator";

export const dynamic = "force-dynamic";

const VALID_RESOLUTION_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED"];

const isAdminSession = (session) =>
  String(session?.role || "").trim().toLowerCase() === "admin";

function stripHtml(text) {
  return String(text || "")
    .replace(/<[^>]*>/g, "")
    .trim()
    .slice(0, 500);
}

/**
 * GET /api/export/remarks
 * Admin-only endpoint returning a styled .xlsx workbook containing Row 12 (REMARKS IF ANY)
 * and its resolution status. Filename strictly matches download date (YYYY-MM-DD.xlsx).
 */
export async function GET(req) {
  try {
    const session = getSessionUser(req);
    if (!session) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isAdminSession(session)) {
      return NextResponse.json(
        { error: "Access denied. Only Admin may export remarks Excel reports." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const inspectionId = (searchParams.get("inspectionId") || "").trim();
    const project = (searchParams.get("project") || "").trim();
    const status = (searchParams.get("status") || "").trim();
    const resolutionStatus = (searchParams.get("resolutionStatus") || "").trim().toUpperCase();
    const clientDate = (searchParams.get("clientDate") || "").trim();

    let records = [];
    const scopeParts = [];

    if (inspectionId) {
      const single = await getInspection(inspectionId);
      if (!single) {
        return NextResponse.json({ error: "Inspection not found." }, { status: 404 });
      }
      records = [single];
      scopeParts.push(`Inspection: ${inspectionId}`);
    } else {
      const all = (await getAllInspections()) || [];
      records = Array.isArray(all) ? all.filter(Boolean) : [];

      if (project && project !== "ALL") {
        records = records.filter((i) => i.projectName === project);
        scopeParts.push(`Project: ${project}`);
      }
      if (status && status !== "ALL") {
        records = records.filter((i) => {
          const wfStatus = i.workflowStatus || i.status || "DRAFT";
          if (status === "IN_PROGRESS") {
            return wfStatus !== "COMPLETED" && wfStatus !== "REJECTED";
          }
          return wfStatus === status;
        });
        scopeParts.push(`Status: ${status}`);
      }
      if (resolutionStatus && resolutionStatus !== "ALL") {
        records = records.filter(
          (i) => normalizeResolutionStatus(i.remarkResolution?.status) === resolutionStatus
        );
        scopeParts.push(`Remark Status: ${resolutionStatus}`);
      }
    }

    const scope = scopeParts.length > 0 ? scopeParts.join(" | ") : "All Inspections";
    const buffer = await generateRemarksExcelBuffer(records, { scope });

    const dateTag = /^\d{4}-\d{2}-\d{2}$/.test(clientDate)
      ? clientDate
      : new Date().toISOString().split("T")[0];
    const filename = `${dateTag}_Inspection_Remarks.xlsx`;

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("Remarks Excel export failed:", err);
    return NextResponse.json({ error: "Failed to generate remarks Excel report." }, { status: 500 });
  }
}

/**
 * PATCH /api/export/remarks
 * Admin-only endpoint to update Row 12 remark resolution tracking (OPEN | IN_PROGRESS | RESOLVED).
 */
export async function PATCH(req) {
  try {
    const session = getSessionUser(req);
    if (!session) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isAdminSession(session)) {
      return NextResponse.json(
        { error: "Access denied. Only Admin may update remark resolution status." },
        { status: 403 }
      );
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const inspectionId = String(body?.inspectionId || "").trim();
    const rawStatus = String(body?.status || "").trim().toUpperCase().replace(/\s+/g, "_");
    const cleanNote = stripHtml(body?.resolutionNote || "");

    if (!inspectionId) {
      return NextResponse.json({ error: "inspectionId is required." }, { status: 400 });
    }
    if (!VALID_RESOLUTION_STATUSES.includes(rawStatus)) {
      return NextResponse.json(
        { error: "status must be one of OPEN, IN_PROGRESS, or RESOLVED." },
        { status: 400 }
      );
    }

    const existing = await getInspection(inspectionId);
    if (!existing) {
      return NextResponse.json({ error: "Inspection not found." }, { status: 404 });
    }
    if (!String(existing.generalRemarks || "").trim()) {
      return NextResponse.json(
        { error: "This inspection does not have an entered Row 12 remark to track." },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const actor = session.name || "Administrator";
    const remarkResolution = {
      status: rawStatus,
      resolutionNote: cleanNote,
      updatedBy: actor,
      updatedAt: nowIso,
      resolvedBy: rawStatus === "RESOLVED" ? actor : "",
      resolvedAt: rawStatus === "RESOLVED" ? nowIso : "",
    };

    const currentWfStatus = existing.workflowStatus || existing.status || "DRAFT";
    await upsertInspection(
      {
        ...existing,
        remarkResolution,
        updatedAt: nowIso,
      },
      currentWfStatus
    );

    return NextResponse.json({
      ok: true,
      inspectionId,
      remarkResolution,
    });
  } catch (err) {
    if (err?.code === "PAYLOAD_TOO_LARGE") {
      return NextResponse.json(
        { error: err.message || "Inspection record exceeds Google Sheets cell size limit." },
        { status: 413 }
      );
    }
    console.error("Failed to update remark resolution:", err);
    return NextResponse.json({ error: "Failed to update remark resolution status." }, { status: 500 });
  }
}
