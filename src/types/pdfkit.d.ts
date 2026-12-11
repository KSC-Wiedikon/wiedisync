// pdfkit ships no types; we use it through casts in qrBillPdf.ts (swissqrbill draws onto
// the pdfkit doc). Ambient-declare the browser entry and the standard-font modules.
declare module 'pdfkit' {
  export const PDFDocument: any // eslint-disable-line @typescript-eslint/no-explicit-any
  export function registerStdFonts(...fonts: unknown[]): void
}
declare module 'pdfkit/standard-fonts/*' {
  const font: unknown
  export default font
}
