require("dotenv").config();

const crypto = require("crypto");
const express = require("express");

const app = express();
const port = Number(process.env.PORT || 5050);
const issuerBaseUrl = process.env.ISSUER_BASE_URL || `http://localhost:${port}`;
const allowedRedirectUri = process.env.ALLOWED_REDIRECT_URI;
const oauthClientId = process.env.OAUTH_CLIENT_ID;
const oauthClientSecret = process.env.OAUTH_CLIENT_SECRET;

if (!allowedRedirectUri || !oauthClientId || !oauthClientSecret) {
  console.error("Missing required env vars. Copy .env.example to .env and fill values.");
  process.exit(1);
}

app.use(express.urlencoded({ extended: false }));
app.use(express.json());

const users = new Map([
  [
    "demo",
    {
      sub: "user-demo-123",
      name: "Demo User",
      email: "demo@example.com",
      password: "password123"
    }
  ]
]);

const authCodes = new Map();
const accessTokens = new Map();

function base64UrlEncode(buffer) {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function sha256Base64Url(input) {
  return base64UrlEncode(crypto.createHash("sha256").update(input).digest());
}

function randomToken(bytes = 32) {
  return base64UrlEncode(crypto.randomBytes(bytes));
}

function parseBasicAuth(req) {
  const header = req.get("authorization") || "";
  if (!header.startsWith("Basic ")) return null;

  const encoded = header.slice("Basic ".length);
  try {
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    const index = decoded.indexOf(":");
    if (index === -1) return null;
    return {
      clientId: decoded.slice(0, index),
      clientSecret: decoded.slice(index + 1)
    };
  } catch {
    return null;
  }
}

function validateClient(clientId, clientSecret) {
  return clientId === oauthClientId && clientSecret === oauthClientSecret;
}

function oauthError(res, status, error, errorDescription) {
  return res.status(status).json({ error, error_description: errorDescription });
}

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/.well-known/oauth-authorization-server", (_req, res) => {
  res.json({
    issuer: issuerBaseUrl,
    authorization_endpoint: `${issuerBaseUrl}/authorize`,
    token_endpoint: `${issuerBaseUrl}/token`,
    userinfo_endpoint: `${issuerBaseUrl}/userinfo`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
    code_challenge_methods_supported: ["S256"]
  });
});

app.get("/authorize", (req, res) => {
  const {
    response_type,
    client_id,
    redirect_uri,
    state,
    scope,
    code_challenge,
    code_challenge_method
  } = req.query;

  if (response_type !== "code") {
    return oauthError(res, 400, "unsupported_response_type", "Only response_type=code is supported.");
  }

  if (client_id !== oauthClientId) {
    return oauthError(res, 401, "unauthorized_client", "Unknown client_id.");
  }

  if (redirect_uri !== allowedRedirectUri) {
    return oauthError(res, 400, "invalid_request", "redirect_uri mismatch.");
  }

  if (!code_challenge || code_challenge_method !== "S256") {
    return oauthError(res, 400, "invalid_request", "PKCE with S256 is required.");
  }

  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Authorize App</title>
    <style>
      body { font-family: Arial, sans-serif; margin: 2rem; max-width: 640px; }
      .card { border: 1px solid #ddd; border-radius: 8px; padding: 1rem 1.25rem; }
      input { width: 100%; margin: 0.5rem 0 1rem; padding: 0.5rem; }
      button { padding: 0.65rem 1rem; border: 0; border-radius: 6px; background: #0d6efd; color: #fff; cursor: pointer; }
      code { background: #f5f5f5; padding: 0.1rem 0.25rem; }
      .muted { color: #666; font-size: 0.95rem; }
    </style>
  </head>
  <body>
    <div class="card">
      <h2>Sign in and Authorize</h2>
      <p class="muted">Demo account: <code>demo / password123</code></p>
      <form method="post" action="/authorize">
        <input type="hidden" name="client_id" value="${client_id}" />
        <input type="hidden" name="redirect_uri" value="${redirect_uri}" />
        <input type="hidden" name="state" value="${state || ""}" />
        <input type="hidden" name="scope" value="${scope || ""}" />
        <input type="hidden" name="code_challenge" value="${code_challenge}" />
        <input type="hidden" name="code_challenge_method" value="${code_challenge_method}" />

        <label>Username</label>
        <input type="text" name="username" value="demo" required />

        <label>Password</label>
        <input type="password" name="password" value="password123" required />

        <button type="submit">Authorize</button>
      </form>
    </div>
  </body>
</html>`;

  res.status(200).send(html);
});

app.post("/authorize", (req, res) => {
  const {
    client_id,
    redirect_uri,
    state,
    scope,
    code_challenge,
    code_challenge_method,
    username,
    password
  } = req.body;

  if (client_id !== oauthClientId || redirect_uri !== allowedRedirectUri) {
    return oauthError(res, 400, "invalid_request", "client_id or redirect_uri invalid.");
  }

  if (!code_challenge || code_challenge_method !== "S256") {
    return oauthError(res, 400, "invalid_request", "PKCE with S256 is required.");
  }

  const user = users.get(username);
  if (!user || user.password !== password) {
    return oauthError(res, 401, "access_denied", "Invalid username or password.");
  }

  const code = randomToken(24);
  authCodes.set(code, {
    clientId: client_id,
    redirectUri: redirect_uri,
    scope: scope || "",
    state: state || "",
    codeChallenge: code_challenge,
    userSub: user.sub,
    createdAt: Date.now()
  });

  const redirectUrl = new URL(redirect_uri);
  redirectUrl.searchParams.set("code", code);
  if (state) {
    redirectUrl.searchParams.set("state", state);
  }

  res.redirect(302, redirectUrl.toString());
});

app.post("/token", (req, res) => {
  const basic = parseBasicAuth(req);
  const clientId = req.body.client_id || basic?.clientId;
  const clientSecret = req.body.client_secret || basic?.clientSecret;

  if (!validateClient(clientId, clientSecret)) {
    return oauthError(res, 401, "invalid_client", "Client authentication failed.");
  }

  const { grant_type, code, redirect_uri, code_verifier } = req.body;

  if (grant_type !== "authorization_code") {
    return oauthError(res, 400, "unsupported_grant_type", "Only authorization_code is supported.");
  }

  const authCode = authCodes.get(code);
  if (!authCode) {
    return oauthError(res, 400, "invalid_grant", "Authorization code is invalid.");
  }

  if (authCode.redirectUri !== redirect_uri) {
    return oauthError(res, 400, "invalid_grant", "redirect_uri mismatch.");
  }

  if (!code_verifier || sha256Base64Url(code_verifier) !== authCode.codeChallenge) {
    return oauthError(res, 400, "invalid_grant", "PKCE validation failed.");
  }

  authCodes.delete(code);

  const token = randomToken(32);
  accessTokens.set(token, {
    userSub: authCode.userSub,
    scope: authCode.scope,
    createdAt: Date.now()
  });

  res.json({
    access_token: token,
    token_type: "Bearer",
    expires_in: 3600,
    scope: authCode.scope
  });
});

app.get("/userinfo", (req, res) => {
  const header = req.get("authorization") || "";
  if (!header.startsWith("Bearer ")) {
    return oauthError(res, 401, "invalid_token", "Missing bearer token.");
  }

  const token = header.slice("Bearer ".length).trim();
  const tokenInfo = accessTokens.get(token);
  if (!tokenInfo) {
    return oauthError(res, 401, "invalid_token", "Token not found.");
  }

  const user = Array.from(users.values()).find((u) => u.sub === tokenInfo.userSub);
  if (!user) {
    return oauthError(res, 401, "invalid_token", "Token user not found.");
  }

  res.json({
    sub: user.sub,
    name: user.name,
    email: user.email
  });
});

app.listen(port, () => {
  console.log(`OAuth server listening on ${issuerBaseUrl}`);
});