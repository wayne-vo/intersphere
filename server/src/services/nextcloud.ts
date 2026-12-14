import { serverUrl } from "../settings.js";
import { call, callJson, ServiceError, type Target } from "./http.js";
import type { NextcloudCreds } from "./connections.js";

const S = "nextcloud";

export function basicAuth(loginName: string, password: string) {
  return "Basic " + Buffer.from(`${loginName}:${password}`).toString("base64");
}

function ocsHeaders(creds: { loginName: string; appPassword: string }) {
  return {
    authorization: basicAuth(creds.loginName, creds.appPassword),
    "ocs-apirequest": "true",
    accept: "application/json",
  };
}

interface OcsEnvelope<T> {
  ocs: { meta: { status: string; statuscode: number; message?: string }; data: T };
}

export interface NextcloudUser {
  id: string;
  displayname: string;
  email: string | null;
  quota: { free?: number; used: number; total?: number; relative?: number; quota?: number };
}

export async function getUser(target: Target, creds: { loginName: string; appPassword: string }) {
  const res = await callJson<OcsEnvelope<NextcloudUser>>(S, target, "/ocs/v2.php/cloud/user?format=json", {
    headers: ocsHeaders(creds),
  });
  return res.ocs.data;
}

/** Login Flow v2: https://docs.nextcloud.com/server/latest/developer_manual/client_apis/LoginFlow/ */
export async function startLoginFlow(target: Target) {
  const res = await callJson<{ poll: { token: string; endpoint: string }; login: string }>(
    S,
    target,
    "/index.php/login/v2",
    { method: "POST" },
  );
  // Nextcloud builds these URLs from its own idea of the host. Re-anchor them on our configured
  // addresses so the browser gets the public URL and the server polls the internal one.
  const match = /\/(index\.php\/)?login\/v2\/flow\/.*/.exec(res.login);
  const loginUrl = match ? `${target.url}${match[0]}` : res.login;
  return { loginUrl, pollToken: res.poll.token, pollEndpoint: `${serverUrl(target)}/index.php/login/v2/poll` };
}

export async function pollLoginFlow(target: Target, pollEndpoint: string, pollToken: string) {
  const res = await call(S, target, pollEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ token: pollToken }).toString(),
    raw: true,
  });
  if (res.status === 404) return null; // not yet granted
  if (!res.ok) throw new ServiceError("bad_response", S, `HTTP ${res.status}`, res.status);
  const data = (await res.json()) as { server: string; loginName: string; appPassword: string };
  return { loginName: data.loginName, appPassword: data.appPassword };
}

/** Exchange a regular password for a dedicated app password (fails for accounts with 2FA). */
export async function exchangeAppPassword(target: Target, loginName: string, password: string) {
  const res = await callJson<OcsEnvelope<{ apppassword: string }>>(S, target, "/ocs/v2.php/core/getapppassword?format=json", {
    headers: { authorization: basicAuth(loginName, password), "ocs-apirequest": "true" },
  });
  return res.ocs.data.apppassword;
}

export async function revokeAppPassword(target: Target, creds: NextcloudCreds) {
  try {
    await call(S, target, "/ocs/v2.php/core/apppassword", { method: "DELETE", headers: ocsHeaders(creds), raw: true });
  } catch {
    // Best effort.
  }
}

export async function stats(target: Target, creds: NextcloudCreds) {
  const user = await getUser(target, creds);
  return {
    account: user.displayname || user.id,
    used: user.quota.used ?? 0,
    total: user.quota.total ?? null,
    free: user.quota.free ?? null,
    relative: user.quota.relative ?? null,
  };
}
