import { authOrCiRoute, ok } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { checklistFor, findReleaseByVersion } from "@/lib/releases/service";

/** CI gate: 200 when the release may go to PROD, 409 with the checklist when it may not. Accepts a CI token or a session. */
export const GET = authOrCiRoute(async (req) => {
  const sp = new URL(req.url).searchParams;
  const project = sp.get("project"), version = sp.get("version");
  if (!project || !version) throw badRequest("project and version are required");
  const release = await findReleaseByVersion(project, version.replace(/^v/, ""));
  const checklist = await checklistFor(release);
  return ok({ ...checklist, release: { id: release.id, version: release.version, status: release.status } }, { status: checklist.ready ? 200 : 409 });
});
