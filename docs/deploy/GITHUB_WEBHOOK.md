# GitHub webhook: link commits and pull requests to tickets

Strike reads `ABC-123` style keys from commit messages, PR titles, PR descriptions and branch names, and shows the commits and
PRs in the **Development** section of each ticket. It also lists tickets with commits on a project's QA/PROD branch under
**Suggest tickets from commits** on a release.

## Setup

1. Generate a secret: `openssl rand -hex 32`.
2. Set `GITHUB_WEBHOOK_SECRET` to it in the app environment (Vercel project settings) and redeploy.
   Until it is set, the endpoint answers **503** to everything.
3. In GitHub: repository, **Settings, Webhooks, Add webhook**.
   - Payload URL: `https://<your-app>/api/webhooks/github`
   - Content type: `application/json`
   - Secret: the same value
   - Events: **Just the push event** plus **Pull requests** (choose "Let me select individual events").
4. GitHub sends a `ping`; the delivery should show `200`.
5. On each project, set the **QA branch** and **PROD branch** names (project settings) so suggestions know which pushes count.

## Behaviour

- Signature is checked with `X-Hub-Signature-256` (HMAC-SHA256 of the raw body). Missing or wrong signature: `401`.
- Only keys of existing tickets are linked; any project's key works. Unknown keys are ignored.
- Deliveries are idempotent: redelivering the same push or PR event does not duplicate links or history.
- Each new reference is written to the ticket's activity ("referenced in commit abc1234", "PR #12 merged").
- Only the author's name (or GitHub login for PRs) is stored, never an email address.
- No database change is needed: the `CommitLink` table already exists.
