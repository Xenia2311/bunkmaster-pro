const YEAR_LABELS = { First: "1st Year", Second: "2nd Year", Third: "3rd Year", Fourth: "4th Year" };

/** "CS 3rd Year", or "CS 3rd Year B" when the year has divisions */
function sectionDisplayName({ branch, year, division, personal, title }) {
  if (personal) return title || "Just me";
  return [branch, YEAR_LABELS[year] || year, division].filter(Boolean).join(" ");
}
module.exports = { sectionDisplayName };
