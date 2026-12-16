import { authOrCiRoute, parseBody, ok } from "@/lib/api";
import { deploymentSchema, findReleaseByVersion, recordDeployment } from "@/lib/releases/service";

/** Record a QA or PROD deployment (CI token or session). PROD applies the same gate as GET /api/releases/gate. */
export const POST = authOrCiRoute(async (req, user, viaCi) => {
  const { project, version, ...rest } = await parseBody(req, deploymentSchema);
  const release = await findReleaseByVersion(project, version.replace(/^v/, ""));
  return ok(await recordDeployment(user, release, rest, viaCi), { status: 201 });
});
