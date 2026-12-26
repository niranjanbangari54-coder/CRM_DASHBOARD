-- Phase 3D: additive index for owner-scoped, ordered workspace discovery.
-- No changes to grants, RLS, payment state, payload limits or existing data.
begin;
create index if not exists workspaces_owner_created_idx
  on public.workspaces (created_by, created_at, id);
commit;
