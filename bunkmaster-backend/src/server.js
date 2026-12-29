const app = require("./app");
const { resumeProcessing } = require("./prep/processor");

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`BunkMaster backend listening on port ${PORT}`);
  resumeProcessing().catch((err) => console.error("Could not resume document processing:", err.message));
});
