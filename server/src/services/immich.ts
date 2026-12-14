import { callJson, type Target } from "./http.js";
import type { ImmichCreds } from "./connections.js";

const S = "immich";

function headers(creds: ImmichCreds) {
  return { "x-api-key": creds.apiKey, accept: "application/json" };
}

export async function getMe(target: Target, creds: ImmichCreds) {
  const me = await callJson<{ id: string; email: string; name: string }>(S, target, "/api/users/me", {
    headers: headers(creds),
  });
  return { account: me.name || me.email };
}

/** Log in with email/password once and create a long-lived API key for NexDesk. */
export async function createApiKey(target: Target, email: string, password: string) {
  const login = await callJson<{ accessToken: string }>(S, target, "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const auth = { authorization: `Bearer ${login.accessToken}` };
  try {
    const key = await callJson<{ secret: string }>(S, target, "/api/api-keys", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ name: "NexDesk", permissions: ["all"] }),
    });
    return key.secret;
  } finally {
    // End the temporary session again.
    await callJson(S, target, "/api/auth/logout", { method: "POST", headers: auth }).catch(() => undefined);
  }
}

export async function stats(target: Target, creds: ImmichCreds) {
  const s = await callJson<{ images: number; videos: number; total: number }>(S, target, "/api/assets/statistics", {
    headers: headers(creds),
  });
  return { images: s.images, videos: s.videos, total: s.total };
}
