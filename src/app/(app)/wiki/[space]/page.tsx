"use client";

import { use } from "react";
import { WikiShell } from "@/components/wiki/shell";

export default function WikiSpacePage({ params }: { params: Promise<{ space: string }> }) {
  const { space } = use(params);
  return <WikiShell space={space} />;
}
