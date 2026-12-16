"use client";

import { use } from "react";
import { WikiShell } from "@/components/wiki/shell";

export default function WikiPageRoute({ params }: { params: Promise<{ space: string; slug: string }> }) {
  const { space, slug } = use(params);
  return <WikiShell space={space} slug={slug} />;
}
