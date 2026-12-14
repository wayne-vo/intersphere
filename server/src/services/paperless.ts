import { callJson, type Target } from "./http.js";
import type { PaperlessCreds } from "./connections.js";

const S = "paperless";

function headers(creds: PaperlessCreds) {
  return { authorization: `Token ${creds.token}`, accept: "application/json" };
}

export async function obtainToken(target: Target, username: string, password: string) {
  const res = await callJson<{ token: string }>(S, target, "/api/token/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  return res.token;
}

export async function getProfile(target: Target, creds: PaperlessCreds) {
  const p = await callJson<{ username?: string; first_name?: string; last_name?: string; email?: string }>(
    S,
    target,
    "/api/profile/",
    { headers: headers(creds) },
  );
  const name = [p.first_name, p.last_name].filter(Boolean).join(" ");
  return { account: name || p.username || "Paperless" };
}

export async function stats(target: Target, creds: PaperlessCreds) {
  const s = await callJson<{ documents_total?: number; documents_inbox?: number | null }>(S, target, "/api/statistics/", {
    headers: headers(creds),
  });
  return { documents: s.documents_total ?? 0, inbox: s.documents_inbox ?? 0 };
}
