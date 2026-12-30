import type { AIPublicConfig } from "@gleamsuite/core";
import { AIForm } from "@/components/settings/AIForm";
import { requireUser, serverApi } from "@/lib/server";

const NONE: AIPublicConfig = { configured: false, provider: null, model: null, baseUrl: null, hasApiKey: false, source: "none", caps: null, simple: false, research: false, runCode: false, voice: false, voiceLive: false, refsLocalOnly: false, keepEarlier: true, photoLocation: false, serverRuns: false, local: false, refsAllowed: true, thinking: "default", contextTokens: null, contextSource: null, webSearch: false };

export default async function AIPage() {
  const user = await requireUser("/settings/ai");
  const config = (await serverApi<AIPublicConfig>("/ai/config")) ?? NONE;
  return <AIForm initial={config} isAdmin={user.isAdmin} />;
}
