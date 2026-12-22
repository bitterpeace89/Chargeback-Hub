var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// backend/billingToken.ts
var billingToken_exports = {};
__export(billingToken_exports, {
  onRequest: () => onRequest,
  refreshToken: () => refreshToken
});
module.exports = __toCommonJS(billingToken_exports);

// shared/cloudEnv.ts
var CLOUD_ENVS = {
  production: { label: "Production", domain: "cribl.cloud" },
  staging: { label: "Staging", domain: "cribl-staging.cloud" }
};
function isCloudEnv(value) {
  return value === "production" || value === "staging";
}
function loginTokenUrl(env) {
  return `https://login.${CLOUD_ENVS[env].domain}/oauth/token`;
}
function apiAudience(env) {
  return `https://api.${CLOUD_ENVS[env].domain}`;
}
function billingKvKeys(env) {
  const suffix = env === "production" ? "" : "Staging";
  return {
    /** ENCRYPTED base64("clientId:clientSecret"); injected on login.<domain>. */
    clientBasic: `billingClientBasic${suffix}`,
    /** ENCRYPTED bearer token; injected on gateway.<domain>. */
    token: `billingToken${suffix}`,
    /** Plain ISO timestamp. */
    tokenExpiresAt: `billingTokenExpiresAt${suffix}`,
    /** Plain ISO timestamp, shown in Settings. */
    clientUpdatedAt: `billingClientUpdatedAt${suffix}`
  };
}

// backend/billingToken.ts
var CONFIG_KEY = "chargeback/config";
var MIN_REMAINING_MS = 60 * 60 * 1e3;
function kvPath(appId, key, encrypted = false) {
  return `/api/v1/a/${encodeURIComponent(appId)}/kvstore/${encodeURIComponent(key)}${encrypted ? "?encrypted=true" : ""}`;
}
function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
async function readExpiry(fetchFn, appId, key) {
  const res = await fetchFn(kvPath(appId, key));
  if (!res.ok)
    return 0;
  const text = (await res.text()).trim().replace(/^"|"$/g, "");
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : 0;
}
async function parseBody(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return { force: false };
  }
  const env = body?.env;
  if (env !== void 0 && !isCloudEnv(env))
    return { force: false, badEnv: true };
  return { force: body?.force === true, env: isCloudEnv(env) ? env : void 0 };
}
async function configuredEnv(fetchFn, appId) {
  try {
    const res = await fetchFn(kvPath(appId, CONFIG_KEY));
    if (!res.ok)
      return "production";
    const config = JSON.parse(await res.text());
    return isCloudEnv(config?.cloudEnv) ? config.cloudEnv : "production";
  } catch {
    return "production";
  }
}
async function refreshToken(request, context, fetchFn = fetch) {
  const parsed = await parseBody(request);
  if (parsed.badEnv)
    return json(400, { ok: false, error: "Unknown Cribl.Cloud environment." });
  const { force } = parsed;
  const env = parsed.env ?? await configuredEnv(fetchFn, context.appId);
  const keys = billingKvKeys(env);
  const label = CLOUD_ENVS[env].label;
  if (!force) {
    const expiresAt2 = await readExpiry(fetchFn, context.appId, keys.tokenExpiresAt);
    if (expiresAt2 - MIN_REMAINING_MS > Date.now()) {
      return json(200, { ok: true, env, refreshed: false, expiresAt: new Date(expiresAt2).toISOString() });
    }
  }
  const tokenRes = await fetchFn(loginTokenUrl(env), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", audience: apiAudience(env) })
  });
  if (!tokenRes.ok) {
    const rejected = tokenRes.status === 401 || tokenRes.status === 403;
    console.error(`billing-token: ${env} token request failed with HTTP ${tokenRes.status}`);
    return json(rejected ? 401 : 502, {
      ok: false,
      env,
      error: rejected ? `Cribl.Cloud ${label} rejected the billing API credential. An administrator needs to re-enter the ${label} credential in Settings.` : `The Cribl.Cloud ${label} token service returned HTTP ${tokenRes.status}. Try again later.`
    });
  }
  const body = await tokenRes.json();
  if (!body.access_token)
    return json(502, { ok: false, env, error: "Token response did not include an access token." });
  const expiresAt = new Date(Date.now() + (body.expires_in ?? 3600) * 1e3).toISOString();
  const put = (key, value, encrypted) => fetchFn(kvPath(context.appId, key, encrypted), {
    method: "PUT",
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    body: value
  });
  const tokenWrite = await put(keys.token, body.access_token, true);
  if (!tokenWrite.ok) {
    console.error(`billing-token: KV write failed with HTTP ${tokenWrite.status}`);
    return json(502, { ok: false, env, error: `Could not save the ${label} token to the app's KV store (HTTP ${tokenWrite.status}).` });
  }
  await put(keys.tokenExpiresAt, JSON.stringify(expiresAt), false);
  console.log(`billing-token: ${env} refreshed; expires ${expiresAt}`);
  return json(200, { ok: true, env, refreshed: true, expiresAt });
}
async function onRequest(request, context) {
  try {
    return await refreshToken(request, context);
  } catch (err) {
    console.error(`billing-token: unexpected error: ${err instanceof Error ? err.message : String(err)}`);
    return json(500, { ok: false, error: "Token refresh failed unexpectedly." });
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  onRequest,
  refreshToken
});
//# sourceMappingURL=billingToken.js.map
