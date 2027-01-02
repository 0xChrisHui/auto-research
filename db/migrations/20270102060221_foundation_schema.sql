-- 地基的核心表（计划 3.3、3.4、3.5）。bootstrap-test 建一次，之后不改。
-- 扩展 vector、pg_trgm 由维护者在业务 schema 里开（计划 1.3）；schema 名由迁移会话的 search_path 定。
-- 每张表都有 fixture_run 列和行级策略：事务里没设 app.fixture_run 时只看得到真实行，设了就只看得到本次编号的行。

-- 课题：边界、状态、回收站清理授权
create table topics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  status text not null default 'pending',
  bounds jsonb,
  bounds_version integer not null default 0,
  trashed_at timestamptz,
  purge_preview_run text,
  purge_approved_at timestamptz,
  meta jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('pending', 'active', 'paused', 'archived', 'trash'))
);

-- 来源游标和状态（collect 写）
create table sources (
  id uuid primary key default gen_random_uuid(),
  adapter text not null,
  topic_id uuid references topics (id) on delete cascade,
  source_key text,
  params jsonb not null default '{}',
  cursor text,
  status text not null default 'ok',
  reason text,
  next_attempt_at timestamptz,
  first_failed_at timestamptz,
  last_success_at timestamptz,
  meta jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now()
);
create unique index sources_key_uniq on sources (coalesce(fixture_run, ''), source_key) where source_key is not null;

-- 资料
create table items (
  id uuid primary key default gen_random_uuid(),
  url text,
  canonical_url text,
  title text not null,
  author text,
  published_at timestamptz,
  date_uncertain boolean not null default false,
  visibility text not null default 'public',
  state text not null default 'new',
  processing text not null default 'none',
  relevance double precision,
  quality double precision,
  summary text,
  summary_source text,
  body text,
  body_source text,
  content_hash text,
  credibility text,
  source_name text,
  intake_note text,
  media text not null default 'article',
  duration_seconds integer,
  upload_id uuid,
  assessed_at timestamptz,
  indexed_at timestamptz,
  claimed_by text,
  claimed_until timestamptz,
  meta jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now(),
  check (visibility in ('public', 'private')),
  check (state in ('new', 'triaged', 'deep_read', 'stored', 'hidden', 'blocked')),
  check (processing in ('none', 'queued', 'held', 'done', 'low_value'))
);
create unique index items_canonical_uniq on items (coalesce(fixture_run, ''), canonical_url) where canonical_url is not null;
create index items_state on items (state, created_at);
create index items_content_hash on items (content_hash);
create index items_title_trgm on items using gin (title gin_trgm_ops);
create index items_body_trgm on items using gin (body gin_trgm_ops);

-- 资料和课题的关联
create table item_topics (
  item_id uuid not null references items (id) on delete cascade,
  topic_id uuid not null references topics (id) on delete cascade,
  fixture_run text,
  created_at timestamptz not null default now(),
  primary key (item_id, topic_id)
);
create index item_topics_topic on item_topics (topic_id);

-- 出处：谁找到的、用的什么打法
create table item_origins (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items (id) on delete cascade,
  adapter text not null,
  source_name text,
  method text,
  url text,
  topic_id uuid,
  fixture_run text,
  created_at timestamptz not null default now()
);
create index item_origins_item on item_origins (item_id);

-- 压缩后的原文快照
create table snapshots (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items (id) on delete cascade,
  content bytea not null,
  content_encoding text not null default 'gzip',
  content_type text not null default 'text/plain',
  size integer not null default 0,
  sha256 text,
  fixture_run text,
  created_at timestamptz not null default now()
);
create index snapshots_item on snapshots (item_id);

-- 段落、向量、全文检索列（library 写）
create table chunks (
  id uuid primary key default gen_random_uuid(),
  source_kind text not null,
  source_id text not null,
  version integer not null default 1,
  seq integer not null default 0,
  text text not null,
  private boolean not null default false,
  embedding halfvec(1024),
  tsv tsvector generated always as (to_tsvector('simple', text)) stored,
  fixture_run text,
  created_at timestamptz not null default now()
);
create unique index chunks_source_uniq on chunks (coalesce(fixture_run, ''), source_kind, source_id, version, seq);
create index chunks_embedding_hnsw on chunks using hnsw (embedding halfvec_cosine_ops);
create index chunks_tsv on chunks using gin (tsv);
create index chunks_text_trgm on chunks using gin (text gin_trgm_ops);

-- 主张
create table claims (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid references topics (id) on delete cascade,
  text text not null,
  status text not null default 'valid',
  rating text,
  confidence double precision,
  tags jsonb not null default '[]',
  meta jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('valid', 'low_confidence', 'new_evidence', 'overturned', 'wrong'))
);
create index claims_topic on claims (topic_id);

-- 主张的证据和原句
create table claim_evidence (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references claims (id) on delete cascade,
  item_id uuid not null references items (id) on delete cascade,
  quote text not null,
  stance text not null default 'support',
  strength text,
  meta jsonb not null default '{}',
  fixture_run text,
  created_at timestamptz not null default now(),
  check (stance in ('support', 'contradict'))
);
create index claim_evidence_claim on claim_evidence (claim_id);
create index claim_evidence_item on claim_evidence (item_id);

-- 更正
create table corrections (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  claim_id uuid not null references claims (id) on delete cascade,
  reason text not null,
  item_ids uuid[] not null default '{}',
  created_by text,
  fixture_run text,
  created_at timestamptz not null default now()
);

-- 运行记录：只存编号、时间、状态、简短原因
create table runs (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  kind text not null default 'job',
  job text,
  status text not null default 'success',
  reason text,
  ref text,
  host text,
  invocation_id text,
  cost_micro bigint,
  meta jsonb not null default '{}',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('running', 'success', 'failed', 'nothing_to_do', 'skipped'))
);
create unique index runs_invocation_uniq on runs (coalesce(fixture_run, ''), invocation_id) where invocation_id is not null;
create index runs_job on runs (job, seq);
create index runs_ref on runs (ref);

-- 批次和提交意图（W-11）
create table batches (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  route text not null,
  operation_key text not null,
  status text not null default 'intent',
  item_count integer not null,
  item_ids jsonb not null default '[]',
  model text,
  batch_id text,
  ledger_id uuid,
  error text,
  meta jsonb not null default '{}',
  intent_at timestamptz not null default now(),
  submitted_at timestamptz,
  collected_at timestamptz,
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('intent', 'submitted', 'collected', 'held', 'failed'))
);
create unique index batches_open_key on batches (coalesce(fixture_run, ''), operation_key) where status in ('intent', 'submitted', 'held');

-- 整理任务（CR-002）
create table claude_tasks (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  task_key text not null,
  route text not null,
  item_id text,
  channel text,
  status text not null default 'queued',
  attempts integer not null default 0,
  unknown_attempts integer not null default 0,
  invalid_attempts integer not null default 0,
  claimed_by text,
  claimed_until timestamptz,
  next_eligible_at timestamptz,
  error_kind text,
  reason text,
  result jsonb,
  input_version text,
  batch_ref uuid,
  meta jsonb not null default '{}',
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('queued', 'running', 'done', 'retry', 'unknown', 'held', 'failed')),
  check (channel is null or channel in ('subscription', 'api'))
);
create unique index claude_tasks_key_uniq on claude_tasks (coalesce(fixture_run, ''), task_key);
create index claude_tasks_queue on claude_tasks (status, next_eligible_at);

-- 调用桥状态（worker 写，web 只读）
create table claude_sub_status (
  id uuid primary key default gen_random_uuid(),
  state text not null default 'ok',
  used_today integer not null default 0,
  daily_cap integer not null default 0,
  queued integer not null default 0,
  oldest_queued_at timestamptz,
  token_issued_on date,
  last_success_at timestamptz,
  recovers_at timestamptz,
  reason text,
  cli_version text,
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now()
);
create unique index claude_sub_status_one on claude_sub_status (coalesce(fixture_run, ''));

-- 恢复订阅通道的请求（web 写请求，worker 写结果）
create table claude_sub_resume_requests (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  stop_reason text,
  requested_by text,
  status text not null default 'pending',
  result_reason text,
  processed_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('pending', 'verified', 'rejected'))
);

-- 预算账本：整数微美元
create table budget_ledger (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  service text not null,
  kind text not null default 'api',
  period text not null,
  month text,
  reserved_micro bigint not null default 0,
  settled_micro bigint,
  state text not null default 'reserved',
  operation text,
  env text,
  calls integer not null default 1,
  idempotency_key text,
  note text,
  run_id uuid,
  settled_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now(),
  check (kind in ('api', 'subscription')),
  check (state in ('reserved', 'settled', 'released'))
);
create index budget_ledger_period on budget_ledger (service, period);
create unique index budget_ledger_key_uniq on budget_ledger (coalesce(fixture_run, ''), idempotency_key) where idempotency_key is not null;

-- 屏蔽名单
create table blocklist (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid references topics (id) on delete cascade,
  kind text not null,
  value text not null,
  removed_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now(),
  check (kind in ('source', 'person', 'topic'))
);

-- 个人令牌：只存哈希和前 8 位
create table api_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  prefix text not null,
  scope text not null,
  name text not null default '',
  created_by text,
  last_used_at timestamptz,
  revoked_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now(),
  check (scope in ('read', 'write', 'ingest'))
);

-- 版本切换记录
create table releases (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  commit_sha text not null,
  status text not null,
  migration_ok boolean,
  smoke_ok boolean,
  previous_sha text,
  reason text,
  switched_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('switched', 'kept_migration', 'kept_smoke', 'already_current', 'rolled_back'))
);

-- 运行版本
create table strategy_runtime (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references topics (id) on delete cascade,
  version integer not null,
  active boolean not null default false,
  content jsonb not null default '{}',
  changes jsonb not null default '[]',
  source text,
  created_by text,
  fixture_run text,
  created_at timestamptz not null default now()
);
create unique index strategy_runtime_version_uniq on strategy_runtime (coalesce(fixture_run, ''), topic_id, version);
create unique index strategy_runtime_active_uniq on strategy_runtime (coalesce(fixture_run, ''), topic_id) where active;

-- 提醒和邮件状态
create table alerts (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  kind text not null,
  title text not null,
  body text not null default '',
  topic_id uuid,
  dedupe_key text not null,
  mail_status text not null default 'pending',
  mail_reason text,
  recipient text,
  attempts integer not null default 0,
  first_attempt_at timestamptz,
  last_attempt_at timestamptz,
  sent_at timestamptz,
  provider_id text,
  meta jsonb not null default '{}',
  fixture_run text,
  created_at timestamptz not null default now(),
  check (mail_status in ('pending', 'sent', 'failed', 'uncertain', 'skipped'))
);
create unique index alerts_dedupe_uniq on alerts (coalesce(fixture_run, ''), dedupe_key);

-- 分片上传的文件
create table uploads (
  id uuid primary key default gen_random_uuid(),
  filename text not null,
  content_type text not null,
  size bigint not null,
  sha256 text,
  part_size integer not null default 3145728,
  status text not null default 'open',
  reason text,
  owner text,
  completed_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('open', 'complete', 'failed'))
);

-- 上传的分片
create table upload_parts (
  upload_id uuid not null references uploads (id) on delete cascade,
  n integer not null,
  data bytea not null,
  size integer not null default 0,
  sha256 text not null default '',
  fixture_run text,
  created_at timestamptz not null default now(),
  primary key (upload_id, n)
);

-- 投喂队列
create table fetch_requests (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  kind text not null,
  url text,
  text text,
  upload_id uuid,
  title text,
  source_name text,
  private boolean not null default false,
  topic_id uuid,
  dedupe_key text,
  status text not null default 'queued',
  reason text,
  item_id uuid,
  claimed_by text,
  claimed_until timestamptz,
  attempts integer not null default 0,
  meta jsonb not null default '{}',
  processed_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now(),
  check (kind in ('text', 'link', 'file', 'sample')),
  check (status in ('queued', 'done', 'rejected', 'link_only', 'failed'))
);
create unique index fetch_requests_key_uniq on fetch_requests (coalesce(fixture_run, ''), dedupe_key) where dedupe_key is not null;
create index fetch_requests_queue on fetch_requests (kind, status, seq);

-- 索引请求（W-10）
create table index_requests (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  source_kind text not null,
  source_id text not null,
  version integer not null default 1,
  text text not null default '',
  private boolean not null default false,
  status text not null default 'queued',
  reason text,
  claimed_by text,
  claimed_until timestamptz,
  processed_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('queued', 'done', 'rejected'))
);
create unique index index_requests_key_uniq on index_requests (coalesce(fixture_run, ''), source_kind, source_id, version);

-- 闸门：维护者在运行状态页打开
create table capability_gates (
  id uuid primary key default gen_random_uuid(),
  gate text not null,
  open boolean not null default false,
  opened_by text,
  opened_at timestamptz,
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now()
);
create unique index capability_gates_uniq on capability_gates (coalesce(fixture_run, ''), gate);

-- 夹具运行编号的登记和清理审计（清理只改状态，不删行）
create table fixture_runs (
  run text primary key,
  kind text not null default 'auto',
  status text not null default 'active',
  ci_run text,
  commit_sha text,
  issued_at timestamptz not null default now(),
  cleaned_at timestamptz,
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now(),
  check (status in ('active', 'cleaning', 'cleaned')),
  check (kind in ('auto', 'e2e', 'f2')),
  check (fixture_run = run)
);

-- 人工验收入场码：只存哈希
create table manual_tickets (
  id uuid primary key default gen_random_uuid(),
  run text not null references fixture_runs (run) on delete cascade,
  ticket_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  fixture_run text,
  created_at timestamptz not null default now()
);

-- 运行器：检查点、租约、下次可试时间
create table job_state (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  checkpoint jsonb,
  lease_owner text,
  lease_until timestamptz,
  invocation_id text,
  next_attempt_at timestamptz,
  last_run_at timestamptz,
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now()
);
create unique index job_state_job_uniq on job_state (coalesce(fixture_run, ''), job);

-- 按服务暂停（密钥失效、超预留、站点登录失效等）
create table service_states (
  id uuid primary key default gen_random_uuid(),
  service text not null,
  state text not null default 'ok',
  reason text,
  paused_until timestamptz,
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now(),
  check (state in ('ok', 'paused'))
);
create unique index service_states_uniq on service_states (coalesce(fixture_run, ''), service);

-- 夹具运行的设置：模拟脚本、时钟、份额、通道
create table fixture_settings (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  fixture_run text,
  created_at timestamptz not null default now(),
  check (fixture_run is not null)
);
create unique index fixture_settings_key_uniq on fixture_settings (fixture_run, key);

-- Mock 适配器的调用记录和模拟发件箱（只在 mock 模式写）
create table mock_records (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  kind text not null,
  service text not null,
  operation text,
  backend text,
  route text,
  model text,
  url text,
  idempotency_key text,
  data jsonb not null default '{}',
  fixture_run text,
  created_at timestamptz not null default now(),
  check (kind in ('call', 'outbox'))
);
create index mock_records_kind on mock_records (kind, seq);

-- ───── 行级权限 ─────

alter table topics enable row level security;
alter table sources enable row level security;
alter table items enable row level security;
alter table item_topics enable row level security;
alter table item_origins enable row level security;
alter table snapshots enable row level security;
alter table chunks enable row level security;
alter table claims enable row level security;
alter table claim_evidence enable row level security;
alter table corrections enable row level security;
alter table runs enable row level security;
alter table batches enable row level security;
alter table claude_tasks enable row level security;
alter table claude_sub_status enable row level security;
alter table claude_sub_resume_requests enable row level security;
alter table budget_ledger enable row level security;
alter table blocklist enable row level security;
alter table api_tokens enable row level security;
alter table releases enable row level security;
alter table strategy_runtime enable row level security;
alter table alerts enable row level security;
alter table uploads enable row level security;
alter table upload_parts enable row level security;
alter table fetch_requests enable row level security;
alter table index_requests enable row level security;
alter table capability_gates enable row level security;
alter table fixture_runs enable row level security;
alter table manual_tickets enable row level security;
alter table job_state enable row level security;
alter table service_states enable row level security;
alter table fixture_settings enable row level security;
alter table mock_records enable row level security;

create policy topics_web on topics for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy topics_web_delete on topics as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy topics_worker on topics for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy topics_worker_delete on topics as restrictive for delete to :"worker_role" using (status = 'trash' and trashed_at <= now() - interval '30 days' and purge_preview_run is not null and purge_approved_at is not null);
create policy sources_web on sources for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy sources_web_delete on sources as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy sources_worker on sources for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy items_web on items for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy items_web_delete on items as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy items_worker on items for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy items_worker_delete on items as restrictive for delete to :"worker_role" using (id in (select item_id from item_topics where topic_id in (select id from topics where status = 'trash' and trashed_at <= now() - interval '30 days' and purge_preview_run is not null and purge_approved_at is not null)) and id not in (select item_id from item_topics where topic_id not in (select id from topics where status = 'trash' and trashed_at <= now() - interval '30 days' and purge_preview_run is not null and purge_approved_at is not null)));
create policy item_topics_web on item_topics for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy item_topics_web_delete on item_topics as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy item_topics_worker on item_topics for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy item_origins_web on item_origins for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy item_origins_web_delete on item_origins as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy item_origins_worker on item_origins for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy snapshots_web on snapshots for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy snapshots_web_delete on snapshots as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy snapshots_worker on snapshots for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy chunks_web on chunks for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy chunks_web_delete on chunks as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy chunks_worker on chunks for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy chunks_worker_delete on chunks as restrictive for delete to :"worker_role" using (source_kind = 'item' and source_id in (select id::text from items where id in (select item_id from item_topics where topic_id in (select id from topics where status = 'trash' and trashed_at <= now() - interval '30 days' and purge_preview_run is not null and purge_approved_at is not null)) and id not in (select item_id from item_topics where topic_id not in (select id from topics where status = 'trash' and trashed_at <= now() - interval '30 days' and purge_preview_run is not null and purge_approved_at is not null))));
create policy claims_web on claims for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy claims_web_delete on claims as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy claims_worker on claims for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy claim_evidence_web on claim_evidence for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy claim_evidence_web_delete on claim_evidence as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy claim_evidence_worker on claim_evidence for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy corrections_web on corrections for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy corrections_web_delete on corrections as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy corrections_worker on corrections for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy runs_web on runs for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy runs_web_delete on runs as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy runs_worker on runs for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy batches_web on batches for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy batches_web_delete on batches as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy batches_worker on batches for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy claude_tasks_web on claude_tasks for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy claude_tasks_web_delete on claude_tasks as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy claude_tasks_worker on claude_tasks for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy claude_sub_status_web on claude_sub_status for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy claude_sub_status_web_delete on claude_sub_status as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy claude_sub_status_worker on claude_sub_status for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy claude_sub_resume_requests_web on claude_sub_resume_requests for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy claude_sub_resume_requests_web_delete on claude_sub_resume_requests as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy claude_sub_resume_requests_worker on claude_sub_resume_requests for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy budget_ledger_web on budget_ledger for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy budget_ledger_web_delete on budget_ledger as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy budget_ledger_worker on budget_ledger for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy blocklist_web on blocklist for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy blocklist_web_delete on blocklist as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy blocklist_worker on blocklist for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy api_tokens_web on api_tokens for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy api_tokens_web_delete on api_tokens as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy releases_web on releases for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy releases_web_delete on releases as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy releases_worker on releases for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy strategy_runtime_web on strategy_runtime for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy strategy_runtime_web_delete on strategy_runtime as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy strategy_runtime_worker on strategy_runtime for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy alerts_web on alerts for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy alerts_web_delete on alerts as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy alerts_worker on alerts for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy uploads_web on uploads for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy uploads_web_delete on uploads as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy uploads_worker on uploads for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy uploads_worker_delete on uploads as restrictive for delete to :"worker_role" using (status <> 'complete' and created_at <= now() - interval '24 hours');
create policy upload_parts_web on upload_parts for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy upload_parts_web_delete on upload_parts as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy upload_parts_worker on upload_parts for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy fetch_requests_web on fetch_requests for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy fetch_requests_web_delete on fetch_requests as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy fetch_requests_worker on fetch_requests for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy index_requests_web on index_requests for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy index_requests_web_delete on index_requests as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy index_requests_worker on index_requests for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy capability_gates_web on capability_gates for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy capability_gates_web_delete on capability_gates as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy capability_gates_worker on capability_gates for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy fixture_runs_web on fixture_runs for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy fixture_runs_worker on fixture_runs for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy manual_tickets_web on manual_tickets for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy manual_tickets_web_delete on manual_tickets as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy job_state_web on job_state for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy job_state_web_delete on job_state as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy job_state_worker on job_state for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy service_states_web on service_states for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy service_states_web_delete on service_states as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy service_states_worker on service_states for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy fixture_settings_web on fixture_settings for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy fixture_settings_web_delete on fixture_settings as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy fixture_settings_worker on fixture_settings for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy mock_records_web on mock_records for all to :"web_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));
create policy mock_records_web_delete on mock_records as restrictive for delete to :"web_role" using (fixture_run is not null);
create policy mock_records_worker on mock_records for all to :"worker_role" using (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), '')) with check (fixture_run is not distinct from nullif(current_setting('app.fixture_run', true), ''));

-- 跨运行的少数几次查找（计划里写成 security definer 函数；迁移检查器不收函数，改成只给 web 角色的窄策略，
-- 由 TS 函数在一个事务里设好查找键再读一行）。
create policy api_tokens_web_lookup on api_tokens for select to :"web_role" using (token_hash = nullif(current_setting('app.token_lookup', true), ''));
create policy fixture_runs_web_lookup on fixture_runs for select to :"web_role" using (kind = nullif(current_setting('app.fixture_list_kind', true), '') or run = nullif(current_setting('app.fixture_claim', true), ''));
create policy fixture_runs_web_claim on fixture_runs for update to :"web_role" using (run = nullif(current_setting('app.fixture_claim', true), '')) with check (run = nullif(current_setting('app.fixture_claim', true), ''));
create policy manual_tickets_web_lookup on manual_tickets for select to :"web_role" using (ticket_hash = nullif(current_setting('app.ticket_lookup', true), ''));
create policy manual_tickets_web_consume on manual_tickets for update to :"web_role" using (ticket_hash = nullif(current_setting('app.ticket_lookup', true), '')) with check (ticket_hash = nullif(current_setting('app.ticket_lookup', true), ''));

-- ───── 授权 ─────

grant select, insert, update, delete on topics to :"web_role";
grant select, insert, update, delete on topics to :"worker_role";
grant select, insert, update, delete on sources to :"web_role";
grant select, insert, update on sources to :"worker_role";
grant select, insert, update, delete on items to :"web_role";
grant select, insert, update, delete on items to :"worker_role";
grant select, insert, update, delete on item_topics to :"web_role";
grant select, insert, update on item_topics to :"worker_role";
grant select, insert, update, delete on item_origins to :"web_role";
grant select, insert, update on item_origins to :"worker_role";
grant select, insert, update, delete on snapshots to :"web_role";
grant select, insert, update on snapshots to :"worker_role";
grant select, insert, update, delete on chunks to :"web_role";
grant select, insert, update, delete on chunks to :"worker_role";
grant select, insert, update, delete on claims to :"web_role";
grant select, insert, update on claims to :"worker_role";
grant select, insert, update, delete on claim_evidence to :"web_role";
grant select, insert, update on claim_evidence to :"worker_role";
grant select, insert, update, delete on corrections to :"web_role";
grant select, insert, update on corrections to :"worker_role";
grant select, insert, update, delete on runs to :"web_role";
grant select, insert, update on runs to :"worker_role";
grant select, insert, update, delete on batches to :"web_role";
grant select, insert, update on batches to :"worker_role";
grant select, insert, update, delete on claude_tasks to :"web_role";
grant select, insert, update on claude_tasks to :"worker_role";
grant select, delete on claude_sub_status to :"web_role";
grant select, insert, update on claude_sub_status to :"worker_role";
grant select, insert, update, delete on claude_sub_resume_requests to :"web_role";
grant select, update on claude_sub_resume_requests to :"worker_role";
grant select, insert, update, delete on budget_ledger to :"web_role";
grant select, insert, update on budget_ledger to :"worker_role";
grant select, insert, update, delete on blocklist to :"web_role";
grant select, insert, update on blocklist to :"worker_role";
grant select, insert, update, delete on api_tokens to :"web_role";
grant select, insert, update, delete on releases to :"web_role";
grant select, insert, update on releases to :"worker_role";
grant select, insert, update, delete on strategy_runtime to :"web_role";
grant select, insert, update on strategy_runtime to :"worker_role";
grant select, insert, update, delete on alerts to :"web_role";
grant select, insert, update on alerts to :"worker_role";
grant select, insert, update, delete on uploads to :"web_role";
grant select, insert, update, delete on uploads to :"worker_role";
grant select, insert, update, delete on upload_parts to :"web_role";
grant select, insert, update on upload_parts to :"worker_role";
grant select, insert, update, delete on fetch_requests to :"web_role";
grant select, insert, update on fetch_requests to :"worker_role";
grant select, insert, update, delete on index_requests to :"web_role";
grant select, insert, update on index_requests to :"worker_role";
grant select, insert, update, delete on capability_gates to :"web_role";
grant select, insert, update on capability_gates to :"worker_role";
grant select, insert, update on fixture_runs to :"web_role";
grant select on fixture_runs to :"worker_role";
grant select, insert, update, delete on manual_tickets to :"web_role";
grant select, insert, update, delete on job_state to :"web_role";
grant select, insert, update on job_state to :"worker_role";
grant select, insert, update, delete on service_states to :"web_role";
grant select, insert, update on service_states to :"worker_role";
grant select, insert, update, delete on fixture_settings to :"web_role";
grant select, insert, update on fixture_settings to :"worker_role";
grant select, insert, update, delete on mock_records to :"web_role";
grant select, insert, update on mock_records to :"worker_role";
