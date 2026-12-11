#!/usr/bin/env node
/*
 * One-time Google sign-in for the database backups (docs/database-backups.md, step 3).
 *
 * Run it on your own computer, from the pack376-portal folder:
 *
 *   node scripts/backup/google-drive-auth.mjs
 *
 * It asks for the OAuth client ID and secret you created in Google Cloud,
 * opens Google's sign-in page in your browser, and then prints a refresh
 * token for you to paste into GitHub as the GDRIVE_REFRESH_TOKEN secret.
 * It also creates the "Pack 376 Portal Backups" folder so you can see it in
 * Drive straight away.
 *
 * The token only grants the drive.file scope: access to files and folders
 * the backup job creates, nothing else in that Google account. Nothing is
 * saved to disk. Never paste the token into a chat, an issue or a commit.
 */
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import http from "node:http";
import readline from "node:readline/promises";
import { DRIVE_SCOPE, DriveClient } from "./drive.mjs";

function base64url(buffer) {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function ask(rl, question, envValue) {
  if (envValue) return envValue.trim();
  return (await rl.question(question)).trim();
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const clientId = await ask(rl, "OAuth client ID: ", process.env.GDRIVE_CLIENT_ID);
  const clientSecret = await ask(rl, "OAuth client secret: ", process.env.GDRIVE_CLIENT_SECRET);
  rl.close();
  if (!clientId || !clientSecret) throw new Error("Both the client ID and the client secret are needed.");

  const verifier = base64url(randomBytes(48));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  const state = base64url(randomBytes(16));

  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const redirectUri = `http://127.0.0.1:${port}`;

  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  })}`;

  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out after 5 minutes waiting for the Google sign-in.")), 5 * 60_000);
    server.on("request", (req, res) => {
      const url = new URL(req.url ?? "/", redirectUri);
      if (url.pathname !== "/") {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get("error");
      const ok = !error && url.searchParams.get("state") === state && url.searchParams.get("code");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        ok
          ? "<p style='font:18px system-ui'>Signed in. You can close this tab and go back to the Terminal.</p>"
          : "<p style='font:18px system-ui'>Sign-in did not finish. Go back to the Terminal.</p>",
      );
      clearTimeout(timer);
      if (ok) resolve(url.searchParams.get("code"));
      else reject(new Error(error ? `Google returned "${error}".` : "The sign-in reply didn't match this request."));
    });
    console.log("\nOpening Google's sign-in page in your browser. If it doesn't open, copy this address into it:\n");
    console.log(authUrl + "\n");
    console.log("Sign in as the Google account that should own the backups, then allow access.\n");
    if (process.platform === "darwin") spawn("open", [authUrl], { stdio: "ignore", detached: true }).unref();
  }).finally(() => server.close());

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google refused the sign-in code: ${body.error_description || body.error || res.status}`);
  if (!body.refresh_token) throw new Error("Google sent no refresh token. Remove the app's access at myaccount.google.com/permissions and run this again.");

  const drive = new DriveClient({ clientId, clientSecret, refreshToken: body.refresh_token });
  await drive.folderId();
  console.log(`Done. The "${drive.folderName}" folder is ready in that account's Google Drive.\n`);
  console.log("Copy the line below into GitHub as the GDRIVE_REFRESH_TOKEN secret (it is shown only once):\n");
  console.log(body.refresh_token);
  console.log("\nThen clear this Terminal window (Cmd+K).");
}

main().catch((error) => {
  console.error(`\nError: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
