"use client";

import React from "react";

export const CHECKLIST_ROWS = [
  { id: 1, label: "DOORS & WINDOWS" },
  { id: 2, label: "LOCKS AND LATCHES" },
  { id: 3, label: "WALL PAINTING" },
  { id: 4, label: "DOORS & WINDOWS PAINTING" },
  { id: 5, label: "TILES – HALL / TOILETS/ BEDROOMS / KITCHENS & BALCONY" },
  { id: 6, label: "ELECTRICAL FITTINGS" },
  { id: 7, label: "MAIN DOOR" },
  { id: 8, label: "TOILET FITTINGS" },
  { id: 9, label: "KITCHEN – GRANITE SLAB / SHELF" },
  { id: 10, label: "PLUMBING LINES ALL PLACES" },
  { id: 11, label: "CLEANING" },
];

export const CHECKLIST_COLS = [
  { key: "living", label: "LIVING" },
  { key: "dining", label: "DINING" },
  { key: "kitchen", label: "KITCHEN" },
  { key: "utility", label: "UTILITY AREA /\nWASH AREA" },
  { key: "mbed", label: "M.BED\nROOM 1 &\nATT.\nTOILET" },
  { key: "bed2", label: "BED\nROOM 2" },
  { key: "bed3", label: "BED\nROOM 3" },
  { key: "toilets", label: "TOILETS" },
  { key: "balcony", label: "BLCNY" },
  { key: "addl", label: "ADDL.\n(IF ANY)" },
];

export const SIGNATURE_ROWS = [
  [
    { key: "customer", label: "CUSTOMER SIGN" },
    { key: "siteEngineer", label: "SITE ENGINEER" },
    { key: "qaqc", label: "QA/QC IN-CHARGE" },
    { key: "projectManager", label: "PROJECT MANAGER" },
  ],
  [
    { key: "technicalExecutive", label: "TECHNICAL EXECUTIVE" },
    { key: "managerTechnical", label: "MANAGER TECHNICAL" },
    { key: "gmHug", label: "GM -HUG", subtitle: "(Mr.VIJAYACHANDAR)" },
    { key: "vpHug", label: "VP-HUG", subtitle: "(Mrs.SONY DHIRAJ)" },
  ],
];

export function resolveSignature(signatures, colKey) {
  if (!signatures || typeof signatures !== "object") return null;

  const candidateKeys = [colKey];
  const aliasMap = {
    customer: ["Customer", "CUSTOMER", "customerSign", "customerSignature", "cust"],
    siteEngineer: ["Site Engineer", "SITE_ENGINEER", "site_engineer", "SiteEngineer", "siteEng", "siteEngineerSign"],
    qaqc: ["QA/QC In-Charge", "QA/QC", "QA_QC", "QAQC", "qaqcSign", "qaqc_in_charge", "qa_qc_in_charge"],
    projectManager: ["Project Manager", "PROJECT_MANAGER", "project_manager", "ProjectManager", "pm", "pmSign"],
    technicalExecutive: ["Technical Executive", "TECHNICAL_EXECUTIVE", "technical_executive", "TechnicalExecutive", "techExec", "techExecSign"],
    managerTechnical: ["Manager Technical", "Manager – Technical", "Manager - Technical", "MANAGER_TECHNICAL", "manager_technical", "mantech", "manTechSign"],
    gmHug: ["GM – HUG", "GM - HUG", "GM -HUG", "GM_HUG", "gm_hug", "gm", "gmHugSign", "GM – HUG (Mr. Vijayachandar)"],
    vpHug: ["VP – HUG", "VP - HUG", "VP-HUG", "VP_HUG", "vp_hug", "vp", "vpHugSign", "VP – HUG (Mrs. Sony Dhiraj)"],
  };

  if (aliasMap[colKey]) {
    candidateKeys.push(...aliasMap[colKey]);
  }

  let rawSig = null;
  for (const k of candidateKeys) {
    if (signatures[k] !== undefined && signatures[k] !== null && signatures[k] !== "") {
      rawSig = signatures[k];
      break;
    }
  }

  if (!rawSig) {
    const cleanTarget = colKey.replace(/[\s\-_–]/g, "").toLowerCase();
    for (const [k, val] of Object.entries(signatures)) {
      if (k.replace(/[\s\-_–]/g, "").toLowerCase() === cleanTarget && val) {
        rawSig = val;
        break;
      }
    }
  }

  if (!rawSig) return null;

  if (typeof rawSig === "string") {
    const trimmed = rawSig.trim();
    if (trimmed.startsWith("data:image/") || trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return { type: "image", src: trimmed };
    }
    if (trimmed === "SIGNED" || trimmed.toLowerCase() === "signed") {
      return { type: "badge", label: "✓ Digitally Signed" };
    }
    if (trimmed.length > 50 && !trimmed.startsWith("data:")) {
      return { type: "image", src: `data:image/png;base64,${trimmed}` };
    }
  }

  if (typeof rawSig === "object" && rawSig !== null) {
    const candidateUrls = [rawSig.dataUrl, rawSig.signature, rawSig.sigData, rawSig.url, rawSig.image];
    for (const u of candidateUrls) {
      if (typeof u === "string" && u.trim().length > 0) {
        const tr = u.trim();
        if (tr.startsWith("data:image/") || tr.startsWith("http://") || tr.startsWith("https://")) {
          return { type: "image", src: tr };
        }
        if (tr.length > 50 && !tr.startsWith("data:")) {
          return { type: "image", src: `data:image/png;base64,${tr}` };
        }
      }
    }
    if (rawSig.status === "signed" || rawSig.signer || rawSig.userId) {
      return { type: "badge", label: "✓ Digitally Signed", signer: rawSig.signer };
    }
  }

  return null;
}

function formatDate(dateStr) {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  } catch {
    return dateStr;
  }
}

export default function JointInspectionPrintDoc({ data, inspection }) {
  const docData = data || inspection;
  if (!docData) return null;

  const cells = docData.cells || {};
  const signatures = docData.signatures || {};

  const getCellMark = (itemId, colKey) => {
    const cell = cells[`${itemId}__${colKey}`];
    if (!cell || !cell.status) return "";
    const status = cell.status.toLowerCase();
    if (status === "pass" || status === "passed" || status === "ok") return "✓";
    if (status === "fail" || status === "failed") return "✗";
    if (status === "na" || status === "n/a") return "—";
    return "";
  };

  const formattedProjectName = docData.projectName
    ? docData.projectName.replace(/^DAC\s+/i, "").toUpperCase()
    : "";

  const inspectionTypeStr = docData.inspectionType
    ? docData.inspectionType.toUpperCase()
    : ".............................";

  const dateStr = formatDate(docData.inspectionDate) || "..................";
  const customerNameStr = docData.customerName
    ? docData.customerName.toUpperCase()
    : "....................................................................";
  const unitNoStr = docData.unitNumber
    ? docData.unitNumber.toUpperCase()
    : "......................";

  const rawDays =
    docData.interiorDays !== undefined && docData.interiorDays !== null && String(docData.interiorDays).trim() !== ""
      ? String(docData.interiorDays).trim()
      : (docData.days !== undefined && docData.days !== null && String(docData.days).trim() !== ""
          ? String(docData.days).trim()
          : (docData.interiorWorkDays !== undefined && docData.interiorWorkDays !== null && String(docData.interiorWorkDays).trim() !== ""
              ? String(docData.interiorWorkDays).trim()
              : ""));
  const interiorDaysStr = rawDays || "............";

  const verificationPhotoUrl =
    docData.customerVerificationPhoto ||
    docData.verificationPhoto ||
    docData.handoverPhoto ||
    (typeof docData.photos === "object" ? docData.photos?.customerVerification : "") ||
    "";
  const hasPhoto = Boolean(verificationPhotoUrl);
  const gapClass = hasPhoto ? "mb-1.5" : "mb-2";
  const cellPadClass = hasPhoto ? "py-0.5 px-1" : "p-1";

  return (
    <div className="dac-paper-form bg-white text-black font-sans box-border w-full max-w-[820px] mx-auto p-4 sm:p-6 print:p-0 print:max-w-none flex flex-col">
      {/* Top Header Section with Logo */}
      <div className={`flex items-center justify-between ${gapClass}`}>
        <div className="flex-1" />
        <div className="text-right">
          <div className="flex flex-col items-end">
            <img
              src="/dac-logo.png"
              alt="DAC Developers Logo"
              className={`${hasPhoto ? "h-9 sm:h-10 print:h-9" : "h-10 sm:h-12"} object-contain`}
            />
          </div>
        </div>
      </div>

      {/* Main Title Box */}
      <div className={`border-2 border-black py-1 px-3 ${gapClass} text-center`}>
        <h1 className="text-[13px] sm:text-[15px] font-bold tracking-tight uppercase">
          JOINT INSPECTION CHECKLIST FOR KEY HANDOVER ( {inspectionTypeStr} )
        </h1>
      </div>

      {/* Date & Project info */}
      <div className="flex justify-end mb-1 text-[11px] sm:text-[12px] font-semibold">
        <span>Date: {dateStr}</span>
      </div>

      <div className={`${gapClass} text-[11px] sm:text-[12px] font-bold`}>
        <span>DAC {formattedProjectName || "…………………………………………………………………….."}</span>
      </div>

      <div className={`flex justify-between items-center ${gapClass} text-[11px] sm:text-[12px] font-bold`}>
        <div>
          <span>CUSTOMER NAME: </span>
          <span className="font-semibold">{customerNameStr}</span>
        </div>
        <div className="text-right">
          <span>UNIT NO: </span>
          <span className="font-semibold">{unitNoStr}</span>
        </div>
      </div>

      {/* Checklist Table with Background Watermark */}
      <div className={`relative border-2 border-black ${gapClass} break-inside-avoid`}>
        {/* Faint Watermark behind table */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none select-none z-0 opacity-15 overflow-hidden">
          <span className="font-black text-[100px] sm:text-[140px] tracking-widest text-[#2563eb]">
            DAC
          </span>
        </div>

        <table className="w-full border-collapse text-[9.5px] sm:text-[10.5px] relative z-10">
          <thead>
            <tr className="border-b-2 border-black bg-white/70">
              <th className={`border-r border-black ${cellPadClass} text-center font-bold w-[32px] sm:w-[36px]`}>
                S.NO
              </th>
              <th className={`border-r border-black ${cellPadClass} text-center font-bold min-w-[150px] sm:min-w-[170px]`}>
                PARTICULARS
              </th>
              {CHECKLIST_COLS.map((col) => (
                <th
                  key={col.key}
                  className="border-r border-black last:border-r-0 p-0.5 sm:p-1 text-center font-bold text-[8.5px] sm:text-[9.5px] leading-tight whitespace-pre-line"
                  style={{ width: "6.5%" }}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CHECKLIST_ROWS.map((row) => (
              <tr key={row.id} className="border-b border-black">
                <td className={`border-r border-black ${cellPadClass} text-center font-bold`}>
                  {row.id}
                </td>
                <td className={`border-r border-black ${cellPadClass} font-bold text-[9px] sm:text-[10px] leading-tight`}>
                  {row.label}
                </td>
                {CHECKLIST_COLS.map((col) => {
                  const mark = getCellMark(row.id, col.key);
                  const isPass = mark === "✓";
                  const isFail = mark === "✗";
                  return (
                    <td
                      key={col.key}
                      className={`border-r border-black last:border-r-0 p-0.5 text-center font-bold text-[12px] sm:text-[13px] leading-none ${
                        isPass
                          ? "text-black"
                          : isFail
                          ? "text-black"
                          : "text-black"
                      }`}
                    >
                      {mark}
                    </td>
                  );
                })}
              </tr>
            ))}

            {/* Row 12: Remarks (Spanning across row) */}
            <tr className="border-b-0">
              <td className={`border-r border-black ${cellPadClass} text-center font-bold`}>
                12
              </td>
              <td className={`border-r border-black ${cellPadClass} font-bold text-[9px] sm:text-[10px] leading-tight`}>
                REMARKS IF ANY
              </td>
              <td
                colSpan={CHECKLIST_COLS.length}
                className={`${cellPadClass} text-left font-medium text-[9px] sm:text-[10px] leading-tight`}
              >
                {docData.generalRemarks ? (
                  <span className="text-black font-semibold">{docData.generalRemarks}</span>
                ) : (
                  <span className="text-gray-400 italic">Nil</span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Declaration Paragraph */}
      <div className={`border-2 border-black ${hasPhoto ? "p-1.5" : "p-2"} ${gapClass} text-[9px] sm:text-[10px] leading-tight break-inside-avoid`}>
        <p className="font-bold mb-1 uppercase">
          I/WE HEREBY DONE{" "}
          <span className="underline font-black px-1">
            {docData.inspectionType ? docData.inspectionType.toUpperCase() : "__________"}
          </span>{" "}
          JOINT INSPECTION ON THIS DAY IN MY FLAT/VILLA AND I/WE ARE FULLY
          SATISFIED. TO TAKE OVER THE FLAT/VILLA AND THE HANDOVER IS SUBJECT TO
          OBTAINMENT OF FINANCE NOC FROM CRM TEAM.
        </p>
        <div className="text-[8.5px] sm:text-[9.5px] font-bold">
          <p className="mb-0.5">Note:</p>
          <p className="mb-0.5">
            1. I/We know that we need to completed the interior works in{" "}
            <span className="underline font-black px-1">{interiorDaysStr}</span>
            days and interior works to be carried out during 9 AM to 5 PM on any
            day.
          </p>
          <p>
            2. I/We know the I/We will not stay at nights during this interior
            work completion time which we adhere strictly.
          </p>
        </div>
      </div>

      {/* Customer Verification Photo */}
      {hasPhoto && (
        <div className={`border-2 border-black p-1.5 sm:p-2 ${gapClass} flex items-center justify-between gap-4 text-[9px] sm:text-[10px] break-inside-avoid overflow-hidden`}>
          <div className="flex-1 min-w-0">
            <p className="font-bold uppercase mb-0.5">CUSTOMER VERIFICATION PHOTO</p>
            <p className="text-[8.5px] sm:text-[9px] text-gray-700 leading-snug">Verified proof of executive & customer presence on-site.</p>
          </div>
          <div className="border border-black flex items-center justify-center bg-white shrink-0 p-0.5">
            <img
              src={verificationPhotoUrl}
              alt="Customer Verification"
              className="max-h-[88px] sm:max-h-[96px] print:max-h-[90px] max-w-[160px] sm:max-w-[175px] w-auto h-auto object-contain block"
            />
          </div>
        </div>
      )}

      {/* Signature Grid (2 rows x 4 columns) */}
      <div className="border-2 border-black break-inside-avoid">
        {SIGNATURE_ROWS.map((row, rIdx) => (
          <div
            key={rIdx}
            className={`grid grid-cols-4 ${
              rIdx === 0 ? "border-b border-black" : ""
            }`}
          >
            {row.map((col, cIdx) => {
              const sigInfo = resolveSignature(signatures, col.key);
              return (
                <div
                  key={col.key}
                  className={`p-1.5 flex flex-col justify-between items-center text-center ${
                    hasPhoto ? "min-h-[54px] sm:min-h-[62px] print:min-h-[54px]" : "min-h-[60px] sm:min-h-[72px]"
                  } ${
                    cIdx < 3 ? "border-r border-black" : ""
                  }`}
                >
                  {/* Signature graphic or blank space */}
                  <div className={`flex-1 w-full flex items-center justify-center ${hasPhoto ? "min-h-[28px] sm:min-h-[34px]" : "min-h-[34px] sm:min-h-[42px]"}`}>
                    {sigInfo?.type === "image" && sigInfo.src ? (
                      <img
                        src={sigInfo.src}
                        alt=""
                        className="max-h-[30px] sm:max-h-[36px] max-w-[92%] object-contain"
                      />
                    ) : sigInfo?.type === "badge" ? (
                      <span className="text-[9px] sm:text-[9.5px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-300">
                        ✓ Digitally Signed
                      </span>
                    ) : (
                      <div className="h-6" />
                    )}
                  </div>

                  {/* Signatory Label */}
                  <div className="mt-1 pt-0.5 border-t border-dotted border-gray-400 w-full">
                    <p className="text-[8.5px] sm:text-[9.5px] font-bold uppercase leading-tight">
                      {col.label}
                    </p>
                    {col.subtitle && (
                      <p className="text-[7.5px] sm:text-[8.5px] font-bold text-gray-800 leading-none mt-0.5">
                        {col.subtitle}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
