import type { PageSize } from "@pdf-editor/shared";

const pdfNumber = new Intl.NumberFormat("en-US", { useGrouping: false, maximumSignificantDigits: 21 });

/**
 * Builds an ASCII PDF with one empty page.
 * @param size Page dimensions in points.
 * @returns PDF bytes.
 */
export function blankPagePdf(size: PageSize): ArrayBuffer {
  const { width, height } = size;
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
    throw new RangeError("Invalid blank page size");
  }

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNumber.format(width)} ${pdfNumber.format(height)}] /Resources << >> >>`,
  ];
  let pdf = "%PDF-1.4\n";
  let xref = "xref\n0 4\n0000000000 65535 f \n";
  for (const [index, object] of objects.entries()) {
    xref += `${String(pdf.length).padStart(10, "0")} 00000 n \n`;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  return new TextEncoder().encode(`${pdf}${xref}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`)
    .buffer;
}
