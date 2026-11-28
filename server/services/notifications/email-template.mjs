// Every email Ops sends reads like a letter from a colleague: both company logos at the top, then plain writing and
// an ordinary link. No cards, tables, coloured panels or buttons.

const escapeHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

const FONT = "Arial,Helvetica,sans-serif";
// longer pieces of someone's writing are quoted under their own heading
const PASSAGES = new Set(["Brief", "Feedback", "Update", "Explanation", "Summary", "Change"]);
export const DEFAULT_SIGNATURE = "The Operations Team";

export const firstNameOf = (name) => {
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  return first.includes("@") ? "" : first;
};

function letterhead(appUrl) {
  if (!appUrl) return `<p style="margin:0 0 24px;font-weight:bold">Olyxee | Blackroid</p>`;
  const image = (file, width, height, alt) => `<img src="${escapeHtml(appUrl)}/${file}" width="${width}"${height ? ` height="${height}"` : ""} alt="${alt}" style="border:0;vertical-align:middle">`;
  return `<p style="margin:0 0 24px">${image("olyxee-mark.png", 30, 30, "Olyxee")}<span style="font-weight:bold;font-size:17px;vertical-align:middle">&nbsp;Olyxee</span><span style="color:#bbb;vertical-align:middle">&nbsp;&nbsp;|&nbsp;&nbsp;</span>${image("blackroid-logo-dark.png", 92, 0, "Blackroid")}</p>`;
}

export function renderEmail({ recipientName, intro, details = [], closing, signedBy, ctaLabel, ctaUrl, appUrl = "" }) {
  const rows = details.filter((item) => item?.label && item?.value !== undefined && item?.value !== null && item?.value !== "");
  const facts = rows.filter((item) => !PASSAGES.has(item.label));
  const passages = rows.filter((item) => PASSAGES.has(item.label));
  const name = firstNameOf(recipientName);
  const greeting = name ? `Hi ${name},` : "Hello,";
  const paragraphs = String(intro || "").split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const farewell = closing || "Shout if anything is unclear.";
  const signature = signedBy || DEFAULT_SIGNATURE;
  const action = String(ctaLabel || "Open Ops");
  const invitation = `You can ${action.charAt(0).toLowerCase()}${action.slice(1)} here`;
  const footer = "This was sent from Olyxee Ops. Nobody reads replies to this address, so please answer in Ops.";

  const text = [
    greeting, "", ...paragraphs.flatMap((part) => [part, ""]),
    ...(facts.length ? [...facts.map(({ label, value }) => `${label}: ${value}`), ""] : []),
    ...passages.flatMap(({ label, value }) => [`${label}:`, String(value), ""]),
    `${invitation}: ${ctaUrl}`, "", farewell, "", "Kind regards,", signature, "Olyxee | Blackroid", "", footer,
  ].join("\n");

  const p = (content, style = "") => `<p style="margin:0 0 14px;${style}">${content}</p>`;
  const lines = (value) => escapeHtml(value).replaceAll("\n", "<br>");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;padding:20px 16px;background:#ffffff">
    <div style="max-width:620px;font-family:${FONT};font-size:15px;line-height:1.6;color:#222222">
      ${letterhead(appUrl)}
      ${p(escapeHtml(greeting))}
      ${paragraphs.map((part) => p(lines(part))).join("")}
      ${facts.length ? p(facts.map(({ label, value }) => `${escapeHtml(label)}: ${escapeHtml(value)}`).join("<br>")) : ""}
      ${passages.map(({ label, value }) => p(`${escapeHtml(label)}:<br>${lines(value)}`)).join("")}
      ${p(`${escapeHtml(invitation)}: <a href="${escapeHtml(ctaUrl)}" style="color:#1155cc;text-decoration:underline">${escapeHtml(action)}</a>`)}
      ${p(escapeHtml(farewell))}
      ${p(`Kind regards,<br>${escapeHtml(signature)}<br>Olyxee | Blackroid`, "margin-top:22px;")}
      <p style="margin:28px 0 0;font-size:12px;color:#888888">${escapeHtml(footer)}</p>
    </div>
  </body></html>`;
  return { html, text };
}
