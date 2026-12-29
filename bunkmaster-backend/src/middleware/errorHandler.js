/** Turns thrown errors into a consistent JSON shape without leaking internals. */
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err.code === "P2002") return res.status(409).json({ error: "That already exists.", fields: err.meta?.target });
  if (err.code === "P2025") return res.status(404).json({ error: "Not found. It may have been deleted." });
  if (err.code === "P2003") return res.status(409).json({ error: "Something else still depends on this, so it can't be changed." });
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: `That file is too big. The limit is ${process.env.MAX_UPLOAD_MB || 25} MB.` });
  }
  if (err.name === "MulterError") return res.status(400).json({ error: "The upload wasn't understood. Send one file at a time." });

  const status = err.statusCode || err.status || 500;
  if (status >= 500) {
    console.error(err);
    return res.status(status).json({ error: "Something went wrong on the server. Try again in a moment." });
  }
  res.status(status).json({ error: err.message });
}

function notFoundHandler(req, res) {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
}
module.exports = { errorHandler, notFoundHandler };
