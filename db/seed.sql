-- 测试库种子：两道默认关着的闸门（计划 1.10）。只用字面量，可以重复执行。
insert into capability_gates (id, gate, open)
values
  ('00000000-0000-4000-8000-000000000001', 'voyage_training_off', false),
  ('00000000-0000-4000-8000-000000000002', 'x_smoke_passed', false)
on conflict do nothing;
