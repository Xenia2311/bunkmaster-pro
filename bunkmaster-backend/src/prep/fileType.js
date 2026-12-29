/** Identify a file by its contents, not by its name or claimed type. */
async function detectType(buffer, fileName = "") {
  const head = buffer.subarray(0, 8);
  if (buffer.subarray(0, 1024).includes("%PDF-")) return "pdf";
  if (head[0] === 0x89 && head.subarray(1, 4).toString() === "PNG") return "image";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image";
  if (head.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP") return "image";
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const JSZip = require("jszip");
    try {
      const zip = await JSZip.loadAsync(buffer);
      if (zip.file("word/document.xml")) return "docx";
      if (zip.file("ppt/presentation.xml")) return "pptx";
    } catch { /* not a readable zip */ }
    return null;
  }
  if (/\.(txt|md)$/i.test(fileName) && !buffer.subarray(0, 4096).includes(0)) return "text";
  return null;
}
const MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  text: "text/plain; charset=utf-8",
};
function mimeFor(type, buffer) {
  if (type !== "image") return MIME[type];
  if (buffer[0] === 0x89) return "image/png";
  return buffer[0] === 0xff ? "image/jpeg" : "image/webp";
}
module.exports = { detectType, mimeFor };
