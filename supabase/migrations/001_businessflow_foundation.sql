-- BusinessFlow 360 AI: Foundation schema
-- Run only in the new businessflow-360-ai project.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  industry text,
  country text,
  currency text not null default 'USD',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id)
    on delete cascade,
  user_id uuid not null references auth.users(id)
    on delete cascade,
  role text not null default 'staff'
    check (role in ('owner', 'admin', 'staff', 'viewer')),
  primary key (workspace_id, user_id)
);

create table if not exists public.workspace_data (
  workspace_id uuid primary key references public.workspaces(id)
    on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists workspace_members_user_idx
  on public.workspace_members(user_id);

-- Initial ownership is established by the database.
create or replace function public.add_workspace_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.workspace_members(workspace_id, user_id, role)
  values (new.id, new.created_by, 'owner');
  return new;
end;
$$;

drop trigger if exists workspace_owner_trigger on public.workspaces;

create trigger workspace_owner_trigger
after insert on public.workspaces
for each row execute function public.add_workspace_owner();

-- All business tables use Row Level Security.
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_data enable row level security;

create or replace function public.is_workspace_member(p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members
    where workspace_id = p_workspace
      and user_id = (select auth.uid())
  );
$$;

create or replace function public.can_edit_workspace(p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members
    where workspace_id = p_workspace
      and user_id = (select auth.uid())
      and role in ('owner', 'admin', 'staff')
  );
$$;

revoke all on function public.is_workspace_member(uuid) from public;
revoke all on function public.can_edit_workspace(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to authenticated;
grant execute on function public.can_edit_workspace(uuid) to authenticated;

create policy "Profile owner can read"
on public.profiles for select to authenticated
using (id = (select auth.uid()));

create policy "Profile owner can insert"
on public.profiles for insert to authenticated
with check (id = (select auth.uid()));

create policy "Profile owner can update"
on public.profiles for update to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

create policy "Members can read workspaces"
on public.workspaces for select to authenticated
using (public.is_workspace_member(id));

create policy "Users can create their own workspaces"
on public.workspaces for insert to authenticated
with check (created_by = (select auth.uid()));

create policy "Owners and admins can update workspaces"
on public.workspaces for update to authenticated
using (
  exists (
    select 1 from public.workspace_members
    where workspace_id = id
      and user_id = (select auth.uid())
      and role in ('owner', 'admin')
  )
);

create policy "Members can read membership"
on public.workspace_members for select to authenticated
using (public.is_workspace_member(workspace_id));

create policy "Members can read business records"
on public.workspace_data for select to authenticated
using (public.is_workspace_member(workspace_id));

create policy "Editors can insert business records"
on public.workspace_data for insert to authenticated
with check (public.can_edit_workspace(workspace_id));

create policy "Editors can update business records"
on public.workspace_data for update to authenticated
using (public.can_edit_workspace(workspace_id))
with check (public.can_edit_workspace(workspace_id));

-- Prevent users from changing the workspace's creator.
create or replace function public.prevent_creator_change()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if new.created_by is distinct from old.created_by then
    raise exception 'Workspace creator cannot be changed';
  end if;
  return new;
end;
$$;

create trigger workspace_creator_guard
before update on public.workspaces
for each row execute function public.prevent_creator_change();
