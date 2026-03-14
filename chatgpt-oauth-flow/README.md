# ChatGPT OAuth Flow (Separate Folder)

This folder contains a minimal OAuth 2.0 Authorization Code + PKCE server you can use for ChatGPT Action testing.

## Endpoints

- `GET /authorize` - login + consent page
- `POST /authorize` - issues an auth code and redirects back
- `POST /token` - exchanges code for access token (supports PKCE S256)
- `GET /userinfo` - returns the current user profile from bearer token
- `GET /.well-known/oauth-authorization-server` - metadata
- `GET /health` - health check

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create env file:
   ```bash
   copy .env.example .env
   ```
3. Update `.env` values:
   - `OAUTH_CLIENT_ID`
   - `OAUTH_CLIENT_SECRET`
   - `ALLOWED_REDIRECT_URI` (must exactly match ChatGPT's callback URI for your action)
4. Start server:
   ```bash
   npm start
   ```

Server runs at `http://localhost:5050` by default.

## ChatGPT Action OAuth Settings

In your ChatGPT action authentication config, use:

- Authorization URL: `http://localhost:5050/authorize`
- Token URL: `http://localhost:5050/token`
- Client ID: same as `OAUTH_CLIENT_ID`
- Client Secret: same as `OAUTH_CLIENT_SECRET`
- Scope: anything you want (example `openid profile email`)

Use the exact callback URL ChatGPT provides as `ALLOWED_REDIRECT_URI` in `.env`.

## Demo Credentials

- Username: `demo`
- Password: `password123`

## Notes

- Storage is in-memory, so restarting clears codes and tokens.
- This is for local/dev testing, not production.