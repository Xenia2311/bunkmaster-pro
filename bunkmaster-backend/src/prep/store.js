/**
 * Uploaded files are stored in 1 MB pieces. Sending 20+ MB through the database
 * library in one go needs several times that in memory, which small servers lack.
 * owner: { documentId } or { combinedId }
 */
const prisma = require("../utils/prisma");
const fs = require("fs/promises");
const { detectType } = require("./fileType");
const PIECE = 1024 * 1024;
const EMPTY = Buffer.alloc(0);

async function saveBytes(owner, bytes, db = prisma) {
  for (let i = 0; i * PIECE < bytes.length; i++) {
    await db.fileChunk.create({ data: { ...owner, position: i, bytes: Buffer.from(bytes.subarray(i * PIECE, (i + 1) * PIECE)) }, select: { id: true } });
  }
}
async function* pieces(owner) {
  const list = await prisma.fileChunk.findMany({ where: owner, select: { id: true }, orderBy: { position: "asc" } });
  if (!list.length) { // saved before files were stored in pieces
    const old = owner.documentId
      ? await prisma.studyDocumentFile.findUnique({ where: { documentId: owner.documentId }, select: { bytes: true } })
      : await prisma.combinedFile.findUnique({ where: { id: owner.combinedId }, select: { bytes: true } });
    if (old?.bytes.length) yield Buffer.from(old.bytes);
    return;
  }
  for (const { id } of list) yield Buffer.from((await prisma.fileChunk.findUniqueOrThrow({ where: { id }, select: { bytes: true } })).bytes);
}
async function loadBytes(owner) {
  const all = [];
  for await (const p of pieces(owner)) all.push(p);
  return Buffer.concat(all);
}
/** Copy a stored file to disk piece by piece, and say what type it is */
async function saveTo(owner, file, fileName) {
  const handle = await fs.open(file, "w");
  try { for await (const p of pieces(owner)) await handle.write(p); } finally { await handle.close(); }
  return detectType(await fs.readFile(file), fileName);
}
module.exports = { saveTo, saveBytes, loadBytes, pieces, EMPTY };
