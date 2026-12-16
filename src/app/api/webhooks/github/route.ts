import { NextResponse } from "next/server";
import { publicRoute, ok } from "@/lib/api";
import { unauthorized, badRequest, AppError } from "@/lib/errors";
import { handleGithubEvent, verifySignature } from "@/lib/git/github";

/** GitHub webhook (push, pull_request). Public route: the HMAC signature is the authentication. */
export const POST = publicRoute(async (req) => {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[github-webhook] GITHUB_WEBHOOK_SECRET is not set; rejecting delivery");
    throw new AppError("GitHub webhook is not configured", 503, "NOT_CONFIGURED");
  }
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), secret)) throw unauthorized("Invalid signature");
  const event = req.headers.get("x-github-event") ?? "";
  if (event === "ping") return ok({ ok: true, pong: true });
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { throw badRequest("Body must be JSON"); }
  const res = await handleGithubEvent(event, payload);
  return NextResponse.json({ ok: true, ...res });
}, { n: 600, ms: 60_000 });
