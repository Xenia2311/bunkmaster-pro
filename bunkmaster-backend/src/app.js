require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { errorHandler, notFoundHandler } = require("./middleware/errorHandler");

const app = express();
app.set("trust proxy", Number(process.env.TRUST_PROXY ?? 1)); // correct client IP behind Render/Railway etc.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

const origins = (process.env.CORS_ORIGIN || "*").split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean);
app.use(cors({ origin: origins.includes("*") ? "*" : origins }));
app.use(express.json({ limit: "1mb" }));

app.get("/health", (req, res) => res.json({ status: "ok", timestamp: new Date().toISOString() }));

app.use("/auth", require("./routes/auth"));
app.use("/auth", require("./routes/changePassword"));
app.use("/auth", require("./routes/passwordReset"));
app.use("/sections", require("./routes/sections"));

const nested = {
  subjects: "subjects", timetable: "timetable", holidays: "holidays", attendance: "attendance",
  cancellations: "cancellations", announcements: "announcements", "extra-lectures": "extraLectures",
  "bulk-import": "bulkImport", prep: "prep", "day-changes": "dayChanges", batches: "batches", semesters: "semesters", "timetable-import": "timetableImport", assistant: "assistant",
};
for (const [path, file] of Object.entries(nested)) {
  app.use(`/sections/:sectionId/${path}`, require(`./routes/${file}`));
}

app.use(notFoundHandler);
app.use(errorHandler);
module.exports = app;
