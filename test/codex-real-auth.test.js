const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const { CodexTransport } = require(
  path.resolve(__dirname, "..", "dist", "main", "main", "agent", "codex-client.js")
);

function resolveRealCodexHome() {
  return process.env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
}

function getRealAuthPath() {
  return path.join(resolveRealCodexHome(), "auth.json");
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function createCompletedSseResponse(responsePayload) {
  return [
    "event: response.completed",
    `data: ${JSON.stringify({ type: "response.completed", response: responsePayload })}`,
    "",
    ""
  ].join("\n");
}

function collectOutputText(response) {
  const output = Array.isArray(response?.output) ? response.output : [];
  return output
    .filter((item) => item?.type === "message" && Array.isArray(item.content))
    .flatMap((item) =>
      item.content
        .map((part) => (typeof part?.text === "string" ? part.text.trim() : ""))
        .filter(Boolean)
    )
    .join("\n")
    .trim();
}

function withTemporaryCodexHome(tempDir, fn) {
  const previousCodexHome = process.env.CODEX_HOME;
  const previousCodexToken = process.env.CODEX_ACCESS_TOKEN;
  const previousCodexAccountId = process.env.CODEX_ACCOUNT_ID;

  process.env.CODEX_HOME = tempDir;
  delete process.env.CODEX_ACCESS_TOKEN;
  delete process.env.CODEX_ACCOUNT_ID;

  try {
    return fn();
  } finally {
    if (previousCodexHome === undefined) {
      delete process.env.CODEX_HOME;
    } else {
      process.env.CODEX_HOME = previousCodexHome;
    }

    if (previousCodexToken === undefined) {
      delete process.env.CODEX_ACCESS_TOKEN;
    } else {
      process.env.CODEX_ACCESS_TOKEN = previousCodexToken;
    }

    if (previousCodexAccountId === undefined) {
      delete process.env.CODEX_ACCOUNT_ID;
    } else {
      process.env.CODEX_ACCOUNT_ID = previousCodexAccountId;
    }
  }
}

test("real CODEX_HOME auth.json can be resolved without exposing token contents", async (t) => {
  if (process.env.RUN_REAL_CODEX_AUTH_TESTS !== "1") {
    t.skip(
      "Set RUN_REAL_CODEX_AUTH_TESTS=1 to validate the real %CODEX_HOME%\\auth.json in read-only mode."
    );
    return;
  }

  const authPath = getRealAuthPath();
  assert.equal(fs.existsSync(authPath), true, `Expected a real auth file at ${authPath}.`);

  const transport = new CodexTransport();
  const credentials = transport.resolveCredentials();

  assert.equal(credentials.source, authPath);
  assert.equal(credentials.authPath, authPath);
  assert.equal(typeof credentials.accessToken, "string");
  assert.ok(
    credentials.accessToken.length > 0 || (credentials.refreshToken ?? "").length > 0,
    "Expected the real auth file to contain an access token or refresh token."
  );
  assert.equal(typeof credentials.refreshToken, "string");
  assert.equal(typeof credentials.accountId, "string");
});

test("real CODEX_HOME auth.json exposes the fields needed for refresh-token support", async (t) => {
  if (process.env.RUN_REAL_CODEX_AUTH_TESTS !== "1") {
    t.skip(
      "Set RUN_REAL_CODEX_AUTH_TESTS=1 to validate refresh-related fields in the real %CODEX_HOME%\\auth.json."
    );
    return;
  }

  const authPath = getRealAuthPath();
  const auth = readJson(authPath);

  assert.equal(typeof auth.tokens?.access_token, "string");
  assert.ok(auth.tokens.access_token.length > 0);
  assert.equal(typeof auth.tokens?.refresh_token, "string");
  assert.ok(auth.tokens.refresh_token.length > 0);
  assert.equal(typeof auth.tokens?.account_id, "string");
  assert.ok(auth.tokens.account_id.length > 0);
});

test("copied real CODEX_HOME auth.json can drive the 401 recovery path when explicitly enabled", async (t) => {
  if (process.env.RUN_REAL_CODEX_REFRESH_TESTS !== "1") {
    t.skip(
      "Set RUN_REAL_CODEX_REFRESH_TESTS=1 to test real refresh-token recovery. Warning: real refresh tokens may rotate, which can require signing in again."
    );
    return;
  }

  const realAuthPath = getRealAuthPath();
  assert.equal(fs.existsSync(realAuthPath), true, `Expected a real auth file at ${realAuthPath}.`);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-real-auth-"));
  const tempAuthPath = path.join(tempDir, "auth.json");
  const realAuth = readJson(realAuthPath);
  const originalRefreshToken = realAuth.tokens?.refresh_token;

  assert.equal(typeof originalRefreshToken, "string");
  assert.ok(originalRefreshToken.length > 0);

  writeJson(tempAuthPath, {
    ...realAuth,
    tokens: {
      ...realAuth.tokens,
      access_token: "expired-for-test"
    },
    last_refresh: new Date().toISOString()
  });

  let requestCount = 0;
  const authorizationHeaders = [];
  const server = http.createServer((req, res) => {
    if (req.url !== "/responses" || req.method !== "POST") {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }

    requestCount += 1;
    authorizationHeaders.push(req.headers.authorization);

    if (requestCount === 1) {
      res.statusCode = 401;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ detail: "Unauthorized" }));
      return;
    }

    res.statusCode = 200;
    res.setHeader("content-type", "text/event-stream");
    res.end(
      createCompletedSseResponse({
        id: "resp_real_auth_refresh",
        output: [
          {
            id: "msg_real_auth_refresh",
            type: "message",
            status: "completed",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: "Local response server accepted the refreshed token."
              }
            ]
          }
        ]
      })
    );
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    await withTemporaryCodexHome(tempDir, async () => {
      const transport = new CodexTransport({
        responsesUrl: `http://127.0.0.1:${port}/responses`
      });
      const credentials = transport.resolveCredentials();
      const response = await transport.requestResponse(credentials, {
        model: "gpt-5.3-codex",
        input: [],
        tools: []
      });

      assert.equal(response.id, "resp_real_auth_refresh");
      assert.equal(requestCount, 2);
      assert.equal(authorizationHeaders[0], "Bearer expired-for-test");
      assert.match(authorizationHeaders[1], /^Bearer /);
      assert.notEqual(authorizationHeaders[1], authorizationHeaders[0]);

      const persisted = readJson(tempAuthPath);
      assert.equal(typeof persisted.tokens?.access_token, "string");
      assert.ok(persisted.tokens.access_token.length > 0);
      assert.notEqual(persisted.tokens.access_token, "expired-for-test");
      assert.equal(typeof persisted.tokens?.refresh_token, "string");
      assert.ok(persisted.tokens.refresh_token.length > 0);
      assert.equal(typeof persisted.last_refresh, "string");
    });
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });
  }
});

test("real CODEX_HOME auth.json can refresh and use the new access token for a live Codex request", async (t) => {
  if (process.env.RUN_REAL_CODEX_LIVE_REFRESH_TESTS !== "1") {
    t.skip(
      "Set RUN_REAL_CODEX_LIVE_REFRESH_TESTS=1 to perform a real refresh and live Codex request. Warning: this updates %CODEX_HOME%\\auth.json with rotated tokens."
    );
    return;
  }

  const authPath = getRealAuthPath();
  assert.equal(fs.existsSync(authPath), true, `Expected a real auth file at ${authPath}.`);

  const before = readJson(authPath);
  assert.equal(typeof before.tokens?.refresh_token, "string");
  assert.ok(before.tokens.refresh_token.length > 0);

  const transport = new CodexTransport();
  const credentials = transport.resolveCredentials();
  const originalAccessToken = credentials.accessToken;
  credentials.accessToken = "";

  const response = await transport.requestResponse(credentials, {
    model: process.env.REAL_CODEX_MODEL?.trim() || "gpt-5.3-codex",
    instructions: "You are a concise assistant. Reply with the single word OK.",
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: "Reply with the single word OK."
          }
        ]
      }
    ],
    tools: []
  });

  const after = readJson(authPath);
  const outputText = collectOutputText(response);

  assert.equal(typeof response?.id, "string");
  assert.ok(response.id.length > 0);
  assert.equal(typeof credentials.accessToken, "string");
  assert.ok(credentials.accessToken.length > 0);
  assert.equal(credentials.accessToken, after.tokens.access_token);
  assert.equal(typeof after.tokens?.refresh_token, "string");
  assert.ok(after.tokens.refresh_token.length > 0);
  assert.equal(typeof after.last_refresh, "string");
  assert.notEqual(credentials.accessToken, originalAccessToken);
  assert.notEqual(after.tokens.access_token, before.tokens.access_token);
  assert.notEqual(after.tokens.refresh_token, before.tokens.refresh_token);
  assert.ok(outputText.length > 0, "Expected the live Codex request to return assistant text.");
  assert.match(outputText, /\bOK\b/i);
});
