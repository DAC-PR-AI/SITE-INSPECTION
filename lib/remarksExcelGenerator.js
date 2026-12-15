import writeXlsxFile from "write-excel-file/node";

const BORDER_COLOR = "#CBD5E1";

/**
 * Prevents Excel formula injection by prefixing dangerous leading characters with a single quote.
 */
export function sanitizeExcelCellValue(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function normalizeResolutionStatus(rawStatus) {
  const s = String(rawStatus || "").trim().toUpperCase().replace(/\s+/g, "_");
  if (s === "RESOLVED") return "RESOLVED";
  if (s === "IN_PROGRESS") return "IN_PROGRESS";
  return "OPEN";
}

function formatDateTimeLabel(isoStr) {
  if (!isoStr) return "";
  const s = String(isoStr).trim();
  if (s.includes("T")) {
    return s.slice(0, 16).replace("T", " ");
  }
  return s.slice(0, 16);
}

function getWorkflowStatusStyle(status, fallbackBg) {
  const s = String(status || "").toUpperCase();
  if (s === "COMPLETED") return { backgroundColor: "#DCFCE7", textColor: "#166534" };
  if (s === "REJECTED" || s === "RECHECK_REQUIRED") return { backgroundColor: "#FEE2E2", textColor: "#991B1B" };
  if (s.includes("PENDING")) return { backgroundColor: "#FEF3C7", textColor: "#92400E" };
  return { backgroundColor: fallbackBg, textColor: "#334155" };
}

function getResolutionStatusStyle(status) {
  if (status === "RESOLVED") return { backgroundColor: "#DCFCE7", textColor: "#166534" };
  if (status === "IN_PROGRESS") return { backgroundColor: "#FEF3C7", textColor: "#92400E" };
  return { backgroundColor: "#FEE2E2", textColor: "#991B1B" };
}

/**
 * Extracts strictly Row 12 ("REMARKS IF ANY" / generalRemarks) and its resolution tracking state
 * for inspections where a remark was entered.
 */
export function extractEnteredRemarks(inspections = []) {
  const rows = [];
  if (!Array.isArray(inspections)) return rows;

  for (const insp of inspections) {
    if (!insp) continue;

    const remarkText =
      insp.generalRemarks !== undefined && insp.generalRemarks !== null
        ? String(insp.generalRemarks).trim()
        : "";
    if (!remarkText) continue;

    const resolution = insp.remarkResolution && typeof insp.remarkResolution === "object"
      ? insp.remarkResolution
      : {};
    const resolutionStatus = normalizeResolutionStatus(resolution.status);

    rows.push({
      inspectionId: insp.inspectionId || "",
      projectName: insp.projectName || "",
      unitNumber: insp.unitNumber || "",
      inspectionType: insp.inspectionType || "INTERIOR JOINT INSPECTION",
      customerName: insp.customerName || "",
      date: insp.date || (insp.createdAt ? String(insp.createdAt).split("T")[0] : ""),
      workflowStatus: insp.workflowStatus || insp.status || "DRAFT",
      remark: remarkText,
      resolutionStatus,
      resolvedBy: resolutionStatus === "RESOLVED" ? String(resolution.resolvedBy || "").trim() : "",
      resolvedAt: resolutionStatus === "RESOLVED" ? formatDateTimeLabel(resolution.resolvedAt) : "",
      resolutionNote: String(resolution.resolutionNote || "").trim(),
    });
  }

  return rows;
}

function styledCell(value, options = {}) {
  const isNumber = typeof value === "number" && Number.isFinite(value);
  return {
    type: isNumber ? Number : String,
    value: isNumber ? value : sanitizeExcelCellValue(value),
    borderColor: BORDER_COLOR,
    borderStyle: "thin",
    alignVertical: "center",
    ...options,
  };
}

function computeColumnWidths(dataRows, headers, maxWidths) {
  return headers.map((header, colIdx) => {
    let maxLen = String(header).length;
    for (const row of dataRows) {
      const cell = row[colIdx];
      const text = cell && typeof cell === "object" ? String(cell.value ?? "") : String(cell ?? "");
      const longestLine = text.split(/\r?\n/).reduce((m, line) => Math.max(m, line.length), 0);
      if (longestLine > maxLen) maxLen = longestLine;
    }
    const minW = colIdx === 0 ? 6 : 12;
    const capW = maxWidths[colIdx] || 36;
    return { width: Math.min(capW, Math.max(minW, maxLen + 3)) };
  });
}

/**
 * Generates a styled 2-sheet .xlsx Buffer containing only inspections with entered Row 12 (REMARKS IF ANY) text
 * and their resolution tracking status.
 */
export async function generateRemarksExcelBuffer(inspections = [], options = {}) {
  const validInspections = Array.isArray(inspections) ? inspections.filter(Boolean) : [];
  const extracted = extractEnteredRemarks(validInspections);

  const scope = options.scope || "All Inspections";
  const now = new Date();
  const generatedLabel = `${now.toISOString().slice(0, 16).replace("T", " ")} UTC`;

  const headers = [
    "#",
    "Inspection ID",
    "Project",
    "Unit",
    "Inspection Type",
    "Customer Name",
    "Date",
    "Workflow Status",
    "Remarks If Any",
    "Resolution Status",
    "Resolved By",
    "Resolved Date",
    "Resolution Note",
  ];
  const totalCols = headers.length;

  const titleRow = [
    {
      type: String,
      value: "DAC DEVELOPERS — REMARKS IF ANY (ROW 12) REPORT",
      columnSpan: totalCols,
      backgroundColor: "#0B234A",
      textColor: "#FFFFFF",
      fontWeight: "bold",
      fontSize: 13,
      height: 28,
      align: "left",
      alignVertical: "center",
    },
  ];

  const metaRow = [
    {
      type: String,
      value: sanitizeExcelCellValue(
        `Generated: ${generatedLabel}  |  Scope: ${scope}  |  Total Inspections With Remarks: ${extracted.length}`
      ),
      columnSpan: totalCols,
      backgroundColor: "#F1F5F9",
      textColor: "#334155",
      fontStyle: "italic",
      fontSize: 10,
      height: 20,
      align: "left",
      alignVertical: "center",
    },
  ];

  const spacerRow = [null];

  const headerRow = headers.map((label) => ({
    type: String,
    value: label,
    backgroundColor: "#1E3A5F",
    textColor: "#FFFFFF",
    fontWeight: "bold",
    fontSize: 10,
    height: 24,
    align: "center",
    alignVertical: "center",
    borderColor: "#334155",
    borderStyle: "thin",
  }));

  const bodyRows = extracted.map((item, idx) => {
    const rowBg = idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
    const statusStyle = getWorkflowStatusStyle(item.workflowStatus, rowBg);
    const resStyle = getResolutionStatusStyle(item.resolutionStatus);

    return [
      styledCell(idx + 1, { backgroundColor: rowBg, align: "center", textColor: "#475569" }),
      styledCell(item.inspectionId, { backgroundColor: rowBg, fontWeight: "bold", textColor: "#0F172A" }),
      styledCell(item.projectName, { backgroundColor: rowBg }),
      styledCell(item.unitNumber, { backgroundColor: rowBg, align: "center" }),
      styledCell(item.inspectionType, { backgroundColor: rowBg }),
      styledCell(item.customerName, { backgroundColor: rowBg }),
      styledCell(item.date, { backgroundColor: rowBg, align: "center" }),
      styledCell(item.workflowStatus, {
        backgroundColor: statusStyle.backgroundColor,
        textColor: statusStyle.textColor,
        fontWeight: "bold",
        align: "center",
      }),
      styledCell(item.remark, {
        backgroundColor: "#FFFBEB",
        textColor: "#1E293B",
        wrap: true,
      }),
      styledCell(item.resolutionStatus, {
        backgroundColor: resStyle.backgroundColor,
        textColor: resStyle.textColor,
        fontWeight: "bold",
        align: "center",
      }),
      styledCell(item.resolvedBy, { backgroundColor: rowBg }),
      styledCell(item.resolvedAt, { backgroundColor: rowBg, align: "center" }),
      styledCell(item.resolutionNote, { backgroundColor: rowBg, wrap: true }),
    ];
  });

  const emptyInfoRow = [
    {
      type: String,
      value: "No inspections with entered Row 12 remarks found for the selected filter.",
      columnSpan: totalCols,
      backgroundColor: "#F8FAFC",
      textColor: "#64748B",
      fontStyle: "italic",
      height: 24,
      align: "center",
      alignVertical: "center",
      borderColor: BORDER_COLOR,
      borderStyle: "thin",
    },
  ];

  const sheet1Data = [
    titleRow,
    metaRow,
    spacerRow,
    headerRow,
    ...(bodyRows.length > 0 ? bodyRows : [emptyInfoRow]),
  ];

  const sheet1Columns = computeColumnWidths(
    bodyRows,
    headers,
    [7, 26, 24, 12, 26, 24, 14, 24, 52, 18, 20, 18, 40]
  );

  // Sheet 2: Summary
  const withRemarksCount = extracted.length;
  const openCount = extracted.filter((r) => r.resolutionStatus === "OPEN").length;
  const inProgressCount = extracted.filter((r) => r.resolutionStatus === "IN_PROGRESS").length;
  const resolvedCount = extracted.filter((r) => r.resolutionStatus === "RESOLVED").length;
  const withoutRemarksCount = Math.max(0, validInspections.length - withRemarksCount);

  const summaryRows = [
    [
      {
        type: String,
        value: "REMARKS IF ANY (ROW 12) — SUMMARY",
        columnSpan: 2,
        backgroundColor: "#0B234A",
        textColor: "#FFFFFF",
        fontWeight: "bold",
        fontSize: 12,
        height: 26,
        align: "left",
        alignVertical: "center",
      },
    ],
    [null],
    [
      {
        type: String,
        value: "Metric",
        backgroundColor: "#1E3A5F",
        textColor: "#FFFFFF",
        fontWeight: "bold",
        height: 22,
        borderColor: "#334155",
        borderStyle: "thin",
        alignVertical: "center",
      },
      {
        type: String,
        value: "Value",
        backgroundColor: "#1E3A5F",
        textColor: "#FFFFFF",
        fontWeight: "bold",
        height: 22,
        borderColor: "#334155",
        borderStyle: "thin",
        align: "center",
        alignVertical: "center",
      },
    ],
    ...[
      ["Filter Scope", scope],
      ["Generated At", generatedLabel],
      ["Total Inspections Scanned", validInspections.length],
      ["Inspections With Remarks (Row 12)", withRemarksCount],
      ["Open (Unresolved)", openCount],
      ["In Progress", inProgressCount],
      ["Resolved", resolvedCount],
      ["Inspections Without Remarks", withoutRemarksCount],
    ].map(([label, val], idx) => {
      const bg = idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
      const isHighlight = label === "Inspections With Remarks (Row 12)";
      const isOpen = label === "Open (Unresolved)";
      const isResolved = label === "Resolved";
      return [
        styledCell(label, {
          backgroundColor: isHighlight ? "#EFF6FF" : bg,
          fontWeight: isHighlight || isOpen || isResolved ? "bold" : undefined,
          textColor: "#0F172A",
        }),
        styledCell(val, {
          backgroundColor: isHighlight
            ? "#EFF6FF"
            : isOpen
            ? "#FEF2F2"
            : isResolved
            ? "#F0FDF4"
            : bg,
          fontWeight: "bold",
          align: typeof val === "number" ? "center" : "left",
          textColor: isHighlight
            ? "#1E40AF"
            : isOpen
            ? "#991B1B"
            : isResolved
            ? "#166534"
            : "#1E293B",
        }),
      ];
    }),
  ];

  const buffer = await writeXlsxFile(
    [
      {
        sheet: "Remarks If Any",
        data: sheet1Data,
        columns: sheet1Columns,
        stickyRowsCount: 4,
      },
      {
        sheet: "Summary",
        data: summaryRows,
        columns: [{ width: 36 }, { width: 38 }],
      },
    ],
    {
      fontFamily: "Calibri",
      fontSize: 10,
    }
  ).toBuffer();

  return Buffer.from(buffer);
}
