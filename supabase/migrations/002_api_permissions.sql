begin;

grant usage on schema public to authenticated;

revoke all on table
  public.profiles,
  public.workspaces,
  public.workspace_members,
  public.workspace_data
from anon, public, authenticated;

grant select, insert, update
on public.profiles to authenticated;

grant select, insert, update
on public.workspaces to authenticated;

grant select
on public.workspace_members to authenticated;

grant select, insert, update
on public.workspace_data to authenticated;

commit;
