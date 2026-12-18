import type { AIUsageRow } from "@gleamsuite/core";
import { requireUser, serverApi } from "@/lib/server";

const fmt = (n: number) => n.toLocaleString("en-US");

export default async function UsagePage() {
  const user = await requireUser("/settings/usage");
  const data = (await serverApi<{ usage: AIUsageRow[]; days: number }>("/ai/usage?days=30")) ?? { usage: [], days: 30 };
  const total = data.usage.reduce((acc, r) => ({ requests: acc.requests + r.requests, input: acc.input + r.inputTokens, output: acc.output + r.outputTokens }), { requests: 0, input: 0, output: 0 });

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        AI requests and tokens over the last {data.days} days{user.isAdmin ? " for everyone in the workspace" : " for your account"}.
      </p>
      <dl className="grid grid-cols-3 gap-3">
        {[
          ["Requests", total.requests],
          ["Input tokens", total.input],
          ["Output tokens", total.output],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-surface p-4">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">{fmt(value as number)}</dd>
          </div>
        ))}
      </dl>
      {data.usage.length === 0 ? (
        <p className="py-6 text-sm text-muted">No AI requests yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase tracking-wide text-muted">
              <tr>
                {user.isAdmin && <th className="px-4 py-2 font-semibold">User</th>}
                <th className="px-4 py-2 font-semibold">Module</th>
                <th className="px-4 py-2 font-semibold">Model</th>
                <th className="px-4 py-2 text-right font-semibold">Requests</th>
                <th className="px-4 py-2 text-right font-semibold">Input</th>
                <th className="px-4 py-2 text-right font-semibold">Output</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.usage.map((r, i) => (
                <tr key={i}>
                  {user.isAdmin && <td className="px-4 py-2">{r.userName}</td>}
                  <td className="px-4 py-2 capitalize">{r.module}</td>
                  <td className="px-4 py-2 text-muted">
                    {r.provider} · {r.model}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(r.requests)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(r.inputTokens)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(r.outputTokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
