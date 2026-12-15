import http from "http";
import { unzipSync, strFromU8 } from "fflate";
import {
  extractEnteredRemarks,
  generateRemarksExcelBuffer,
  sanitizeExcelCellValue,
} from "../lib/remarksExcelGenerator.js";

const BASE_URL = process.env.TEST_URL || "http://localhost:3000";

let passed = 0;
let failed = 0;

function assert(description, condition, details = "") {
  if (condition) {
    passed++;
    console.log(`  PASS: ${description}${details ? " -> " + details : ""}`);
  } else {
    failed++;
    console.error(`  FAIL: ${description}${details ? " -> " + details : ""}`);
  }
}

function req(method, path, body = null, cookie = null) {
  return new Promise((resolve) => {
    const url = new URL(path, BASE_URL);
    const postData = body ? JSON.stringify(body) : null;
    const headers = {};
    if (postData) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(postData);
    }
    if (cookie) headers["Cookie"] = cookie;

    const request = http.request(url, { method, headers, timeout: 10000 }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const raw = buffer.toString("utf8");
        let json = null;
        try {
          json = JSON.parse(raw);
        } catch {}
        const setCookie = res.headers["set-cookie"];
        const sessionCookie = setCookie ? setCookie.find((c) => c.startsWith("dac_session=")) : null;
        resolve({ status: res.statusCode, headers: res.headers, buffer, raw, json, sessionCookie });
      });
    });

    request.on("error", (e) => resolve({ status: 0, error: e.message, buffer: Buffer.alloc(0) }));
    if (postData) request.write(postData);
    request.end();
  });
}

async function runUnitTests() {
  console.log("\n== 1. UNIT TESTS: ROW 12 REMARKS, RESOLUTION TRACKING & XLSX ==");

  assert("Neutralizes '=' formula prefix", sanitizeExcelCellValue("=CMD|'/C calc'!A0") === "'=CMD|'/C calc'!A0");
  assert("Neutralizes '+' formula prefix", sanitizeExcelCellValue("+1+1") === "'+1+1");
  assert("Neutralizes '-' formula prefix", sanitizeExcelCellValue("-100") === "'-100");
  assert("Neutralizes '@' formula prefix", sanitizeExcelCellValue("@SUM(A1:A5)") === "'@SUM(A1:A5)");
  assert("Leaves normal remark text untouched", sanitizeExcelCellValue("Balcony railing touch-up needed") === "Balcony railing touch-up needed");

  const sampleInspections = [
    {
      inspectionId: "DAC-JIC-UNIT-001",
      projectName: "DAC Aspire Heights",
      unitNumber: "A-101",
      inspectionType: "INTERIOR JOINT INSPECTION",
      customerName: "Test Customer",
      date: "2026-12-14",
      workflowStatus: "QA_QC_PENDING",
      generalRemarks: "   ", // whitespace only -> excluded
      cells: {
        "2__living": { status: "fail", remarks: "CHECKLIST_REMARK_SHOULD_NOT_EXPORT" },
      },
      approvalHistory: [
        { role: "Site Engineer", userName: "Arun", action: "approved", comments: "APPROVAL_COMMENT_SHOULD_NOT_EXPORT" },
      ],
    },
    {
      inspectionId: "DAC-JIC-UNIT-002",
      projectName: "DAC Serene County",
      unitNumber: "B-204",
      inspectionType: "INTERIOR JOINT INSPECTION",
      customerName: "Another Customer",
      date: "2026-12-14",
      workflowStatus: "COMPLETED",
      generalRemarks: "Please polish main door threshold before handover.",
      remarkResolution: {
        status: "RESOLVED",
        resolvedBy: "Administrator",
        resolvedAt: "2026-12-14T11:30:00.000Z",
        resolutionNote: "Threshold polished and verified on site",
      },
    },
    {
      inspectionId: "DAC-JIC-UNIT-003",
      projectName: "DAC Elan Grande",
      unitNumber: "C-301",
      customerName: "Third Customer",
      date: "2026-12-14",
      workflowStatus: "SITE_ENGINEER_PENDING",
      generalRemarks: "=HYPERLINK(\"http://evil.example\",\"Click\")",
    },
  ];

  const extracted = extractEnteredRemarks(sampleInspections);
  assert("Extracts strictly inspections with non-empty Row 12 generalRemarks (count === 2)", extracted.length === 2, `count: ${extracted.length}`);
  assert(
    "Preserves RESOLVED metadata when present",
    extracted[0]?.resolutionStatus === "RESOLVED" &&
      extracted[0]?.resolvedBy === "Administrator" &&
      extracted[0]?.resolutionNote === "Threshold polished and verified on site"
  );
  assert("Defaults missing resolution status to OPEN", extracted[1]?.resolutionStatus === "OPEN");

  const buf = await generateRemarksExcelBuffer(sampleInspections, { scope: "Unit Test Scope" });
  assert("Generated Excel buffer starts with ZIP PK signature", buf[0] === 0x50 && buf[1] === 0x4b, `bytes: ${buf.length}`);

  const files = unzipSync(new Uint8Array(buf));
  assert("XLSX contains xl/workbook.xml", Boolean(files["xl/workbook.xml"]));
  assert("XLSX contains sheet1 and sheet2 XML", Boolean(files["xl/worksheets/sheet1.xml"]) && Boolean(files["xl/worksheets/sheet2.xml"]));

  const workbookXml = strFromU8(files["xl/workbook.xml"]);
  assert(
    "Workbook defines 'Remarks If Any' and 'Summary' sheets",
    workbookXml.includes("Remarks If Any") && workbookXml.includes("Summary")
  );

  const sharedStringsXml = files["xl/sharedStrings.xml"] ? strFromU8(files["xl/sharedStrings.xml"]) : "";
  const sheet1Xml = strFromU8(files["xl/worksheets/sheet1.xml"]);
  const combinedSheetContent = `${sharedStringsXml}\n${sheet1Xml}`;
  assert(
    "Workbook contains Row 12 remarks, resolution info, formula escape, and excludes checklist/approval comments",
    combinedSheetContent.includes("Please polish main door threshold before handover.") &&
      combinedSheetContent.includes("Threshold polished and verified on site") &&
      combinedSheetContent.includes("RESOLVED") &&
      combinedSheetContent.includes("'=HYPERLINK") &&
      !combinedSheetContent.includes("CHECKLIST_REMARK_SHOULD_NOT_EXPORT") &&
      !combinedSheetContent.includes("APPROVAL_COMMENT_SHOULD_NOT_EXPORT")
  );

  const emptyBuf = await generateRemarksExcelBuffer([], { scope: "Empty Test" });
  assert("Handles empty inspection array cleanly", emptyBuf[0] === 0x50 && emptyBuf[1] === 0x4b);
}

async function runApiTests() {
  console.log(`\n== 2. API RBAC, DATE FILENAME & RESOLUTION TRACKING TESTS (${BASE_URL}) ==`);

  const unauthGet = await req("GET", "/api/export/remarks");
  assert("Unauthenticated GET /api/export/remarks rejected -> 401", unauthGet.status === 401, `status: ${unauthGet.status}`);

  const unauthPatch = await req("PATCH", "/api/export/remarks", { inspectionId: "X", status: "RESOLVED" });
  assert("Unauthenticated PATCH /api/export/remarks rejected -> 401", unauthPatch.status === 401, `status: ${unauthPatch.status}`);

  const teAuth = await req("POST", "/api/auth", { userName: "Raj", password: "TechExec@1001" });
  assert("Technical Executive login succeeds", teAuth.status === 200 && Boolean(teAuth.sessionCookie));

  const teExport = await req("GET", "/api/export/remarks", null, teAuth.sessionCookie);
  assert("Technical Executive forbidden from GET /api/export/remarks -> 403", teExport.status === 403, `status: ${teExport.status}`);

  const tePatch = await req("PATCH", "/api/export/remarks", { inspectionId: "X", status: "RESOLVED" }, teAuth.sessionCookie);
  assert("Technical Executive forbidden from PATCH /api/export/remarks -> 403", tePatch.status === 403, `status: ${tePatch.status}`);

  const adminAuth = await req("POST", "/api/auth", { userName: "Administrator", password: "Admin@9990" });
  assert("Admin login succeeds", adminAuth.status === 200 && Boolean(adminAuth.sessionCookie));

  const adminExport = await req("GET", "/api/export/remarks?clientDate=2026-12-14", null, adminAuth.sessionCookie);
  assert(
    "Admin GET returns 200 XLSX with exact date filename '2026-12-14_Inspection_Remarks.xlsx'",
    adminExport.status === 200 &&
      String(adminExport.headers["content-type"] || "").includes("spreadsheetml.sheet") &&
      String(adminExport.headers["content-disposition"] || "") === 'attachment; filename="2026-12-14_Inspection_Remarks.xlsx"',
    `disposition: ${adminExport.headers["content-disposition"]}`
  );

  // Create an inspection with Row 12 remark and test PATCH -> RESOLVED + filtered export
  const testInspId = `DAC-REMARK-RES-${Date.now()}`;
  const createRes = await req(
    "POST",
    "/api/submit",
    {
      inspectionId: testInspId,
      projectName: "DAC Aspire Heights",
      unitNumber: "A-101",
      inspectionType: "INTERIOR JOINT INSPECTION",
      customerName: "Resolution Test User",
      generalRemarks: "Touch up kitchen cabinet hinge alignment",
      customerVerificationPhoto: "data:image/png;base64,iVBORw0KGgo=",
    },
    teAuth.sessionCookie
  );
  assert("Created test inspection with Row 12 remark", createRes.status === 200);

  const patchRes = await req(
    "PATCH",
    "/api/export/remarks",
    {
      inspectionId: testInspId,
      status: "RESOLVED",
      resolutionNote: "Hinge tightened and checked by carpenter",
    },
    adminAuth.sessionCookie
  );
  assert(
    "Admin PATCH marks Row 12 remark RESOLVED -> 200",
    patchRes.status === 200 &&
      patchRes.json?.ok === true &&
      patchRes.json?.remarkResolution?.status === "RESOLVED" &&
      patchRes.json?.remarkResolution?.resolvedBy === "Administrator",
    `status: ${patchRes.status}`
  );

  const resolvedExport = await req(
    "GET",
    "/api/export/remarks?resolutionStatus=RESOLVED&clientDate=2026-12-14",
    null,
    adminAuth.sessionCookie
  );
  const resolvedFiles = unzipSync(new Uint8Array(resolvedExport.buffer));
  const resolvedXml = `${resolvedFiles["xl/sharedStrings.xml"] ? strFromU8(resolvedFiles["xl/sharedStrings.xml"]) : ""}\n${strFromU8(resolvedFiles["xl/worksheets/sheet1.xml"])}`;
  assert(
    "Filtered RESOLVED export includes updated inspection & closure note",
    resolvedExport.status === 200 &&
      resolvedXml.includes(testInspId) &&
      resolvedXml.includes("Hinge tightened and checked by carpenter") &&
      resolvedXml.includes("RESOLVED")
  );

  const missingInsp = await req(
    "GET",
    "/api/export/remarks?inspectionId=NON_EXISTENT_ID_999",
    null,
    adminAuth.sessionCookie
  );
  assert("Non-existent inspectionId returns 404", missingInsp.status === 404, `status: ${missingInsp.status}`);
}

async function main() {
  await runUnitTests();
  await runApiTests();

  console.log("\n============================================================");
  console.log(`  REMARKS EXCEL TEST SUMMARY: ${passed} PASSED | ${failed} FAILED`);
  console.log("============================================================");
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Unhandled test error:", err);
  process.exit(1);
});
