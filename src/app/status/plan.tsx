// 采集计划：每个课题按边界、运行版本和屏蔽算出来的渠道（W-02）。
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { TopicPlan } from "@/features/foundation/status";
import type { ChannelPlan } from "@/lib/strategy/effective";

const CHANNEL_NOTE: Record<ChannelPlan["status"], string> = {
  active: "",
  outOfBounds: "不在边界内，已忽略",
  blocked: "已屏蔽",
  paused: "已暂停",
};

const TOPIC_STATUS: Record<string, string> = { pending: "待开题", active: "进行中", paused: "已暂停" };

export function PlanSection({ topics }: { topics: TopicPlan[] }) {
  return (
    <section aria-labelledby="plan-title" className="flex flex-col gap-2">
      <h2 id="plan-title" className="font-heading text-lg font-semibold">
        采集计划
      </h2>
      {topics.length === 0 && <p className="text-sm text-muted-foreground">还没有课题。</p>}
      {topics.map((topic) => (
        <article key={topic.id} aria-label={topic.name}>
          <Card>
            <CardHeader>
              <CardTitle>{topic.name}</CardTitle>
              <p className="text-sm text-muted-foreground">
                {TOPIC_STATUS[topic.status] ?? topic.status}
                {topic.plan && (
                  <>
                    {" · "}边界 {topic.plan.boundsVersion} / 运行版本 {topic.plan.runtimeVersion ?? "—"}
                    {" · "}预算份额 {Math.round(topic.plan.budgetShare * 100)}%
                  </>
                )}
              </p>
            </CardHeader>
            <CardContent>
              {topic.plan ? (
                <ul className="flex flex-col gap-1 text-sm">
                  {topic.plan.plan.map((channel) => (
                    <li key={channel.adapter}>
                      {channel.adapter}（{Math.round(channel.share * 100)}%）
                      {CHANNEL_NOTE[channel.status] && <span className="text-muted-foreground">{CHANNEL_NOTE[channel.status]}</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">边界还没填好。</p>
              )}
            </CardContent>
          </Card>
        </article>
      ))}
    </section>
  );
}
