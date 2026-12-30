/**
 * Email through Brevo's web API. Render's free plan blocks normal mail (SMTP) ports.
 * Needs BREVO_API_KEY and MAIL_FROM (an address verified as a sender in Brevo).
 */
const enabled = () => Boolean(process.env.BREVO_API_KEY && process.env.MAIL_FROM && appUrl());
const appUrl = () => (process.env.APP_URL || (process.env.CORS_ORIGIN || "").split(",")[0] || "").trim().replace(/\/$/, "").replace(/^\*$/, "");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function sendMail({ to, name, subject, lines, button }) {
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#141414;max-width:480px">${lines.map((l) => `<p>${esc(l)}</p>`).join("")}${button ? `<p><a href="${esc(button.url)}" style="display:inline-block;background:#141414;color:#fff;padding:12px 22px;border-radius:99px;text-decoration:none">${esc(button.label)}</a></p><p style="font-size:13px;color:#55554f">If the button doesn't work, open this link:<br>${esc(button.url)}</p>` : ""}</div>`;
  const res = await fetch(`${process.env.BREVO_BASE_URL || "https://api.brevo.com"}/v3/smtp/email`, {
    method: "POST", signal: AbortSignal.timeout(20_000),
    headers: { "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ sender: { name: "BunkMaster Pro", email: process.env.MAIL_FROM }, to: [{ email: to, name }], subject, htmlContent: html, textContent: [...lines, ...(button ? [button.url] : [])].join("\n\n") }),
  });
  if (!res.ok) throw new Error(`Brevo answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
module.exports = { enabled, appUrl, sendMail };
