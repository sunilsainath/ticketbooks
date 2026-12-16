export type Person = { id: string; firstName: string; lastName: string; avatarUrl?: string | null } | null;
export type TreePage = { id: string; parentId: string | null; slug: string; title: string; kind: string; version: number; updatedAt: string };
export type PageDetail = {
  id: string; space: string; slug: string; title: string; body: string; kind: string; version: number; parentId: string | null;
  updatedAt: string; createdAt: string; createdBy: Person; updatedBy: Person;
  parent: { id: string; slug: string; title: string } | null;
  children: { id: string; slug: string; title: string }[];
  release: { id: string; version: string } | null;
  project: { key: string; name: string } | null;
};
export const KIND_LABEL: Record<string, string> = { PAGE: "Page", FUNCTIONALITY: "Functionality", RELEASE_NOTES: "Release notes" };
