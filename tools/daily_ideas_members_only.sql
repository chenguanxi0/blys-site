-- Apply to the production database before deploying the matching page.
begin;

-- Remove direct and legacy public access to the content.
drop policy if exists "daily ideas public read" on public.daily_ideas;
revoke select on table public.daily_ideas from public, anon, authenticated;
revoke execute on function public.list_daily_ideas() from public, anon, authenticated;
revoke execute on function public.get_daily_idea(date) from public, anon, authenticated;

create or replace function public.list_daily_ideas_member(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user record;
begin
  if nullif(btrim(coalesce(p_token, '')), '') is null then
    return jsonb_build_object('ok', false, 'msg', '请先登录并开通会员');
  end if;
  select email, is_admin, vip_expire into v_user
    from public.profiles where token = p_token limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'msg', '请先登录');
  end if;
  if not (
    coalesce(v_user.is_admin, false)
    or lower(coalesce(v_user.email, '')) in ('491788533@qq.com', '491788533@gmail.com')
    or coalesce(v_user.vip_expire > now(), false)
  ) then
    return jsonb_build_object('ok', false, 'msg', '需要开通会员');
  end if;
  return jsonb_build_object('ok', true, 'list', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', id, 'idea_date', to_char(idea_date, 'YYYY-MM-DD'),
      'title', title, 'content', content, 'updated_at', updated_at
    ) order by idea_date desc) from public.daily_ideas
  ), '[]'::jsonb));
end;
$$;

revoke execute on function public.list_daily_ideas_member(text) from public;
grant execute on function public.list_daily_ideas_member(text) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
