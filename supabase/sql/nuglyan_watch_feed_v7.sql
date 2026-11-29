
-- Watch-feed v7. Separate public watch data; no demo rows or destructive changes.
create table public.nuglyan_watch_threads (
 id uuid primary key,
 entry_id uuid not null references public.kinoteka_entries(id),
 payload jsonb not null,
 revision integer not null default 1 check (revision>0),
 constraint watch_payload check ((
  jsonb_typeof(payload)='object' and payload->>'id'=id::text and payload->>'titleId'=entry_id::text
  and payload->>'status' in ('watching','paused','completed','dropped')
  and jsonb_typeof(payload->'posts')='array'
  and jsonb_typeof(payload->'archived')='boolean'
  and ((payload->>'archived')::boolean=(payload->>'status' in ('completed','dropped')))
 ) is true)
);
create unique index nuglyan_one_active_thread on public.nuglyan_watch_threads(entry_id) where (payload->>'archived')='false';
create index nuglyan_watch_entry_idx on public.nuglyan_watch_threads(entry_id);
alter table public.nuglyan_watch_threads enable row level security;
revoke all on public.nuglyan_watch_threads from public,anon,authenticated;
grant select on public.nuglyan_watch_threads to anon,authenticated;
grant insert,update on public.nuglyan_watch_threads to authenticated;
create policy watch_public_read on public.nuglyan_watch_threads for select to anon,authenticated
 using (exists(select 1 from public.kinoteka_publications p where p.entry_id=nuglyan_watch_threads.entry_id));
create policy watch_admin_read on public.nuglyan_watch_threads for select to authenticated using ((select kinoteka_private.is_admin()));
create policy watch_admin_insert on public.nuglyan_watch_threads for insert to authenticated
 with check ((select kinoteka_private.is_admin()) and exists(select 1 from public.kinoteka_publications p where p.entry_id=nuglyan_watch_threads.entry_id));
create policy watch_admin_update on public.nuglyan_watch_threads for update to authenticated
 using ((select kinoteka_private.is_admin()) and (payload->>'archived')='false')
 with check ((select kinoteka_private.is_admin()) and exists(select 1 from public.kinoteka_publications p where p.entry_id=nuglyan_watch_threads.entry_id));
-- Archive and optional score update in one transaction. All other card fields, including draft text, remain intact.
create function public.nuglyan_finish_watch(p_id uuid,p_revision integer,p_entry_version bigint,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare eid uuid; r integer; v bigint; original jsonb; card jsonb; entry_title text; rating numeric;
begin
 if not kinoteka_private.is_admin() then raise exception 'Forbidden' using errcode='42501'; end if;
 if p_payload->>'status' not in ('completed','dropped') or p_payload->>'archived' is distinct from 'true' then raise exception 'Invalid status'; end if;
 if jsonb_typeof(p_payload->'rating')='number' then
  rating=(p_payload->>'rating')::numeric;
  if rating<1 or rating>10 then raise exception 'Invalid rating'; end if;
 elsif p_payload->'rating' is distinct from 'null'::jsonb then raise exception 'Invalid rating'; end if;
 update public.nuglyan_watch_threads set payload=p_payload,revision=revision+1 where id=p_id and revision=p_revision and payload->>'archived'='false' returning entry_id,revision into eid,r;
 if eid is null then raise exception 'Thread version conflict' using errcode='40001'; end if;
 if rating is not null then
  select e.original_json::jsonb,e.version,e.title into original,v,entry_title from public.kinoteka_entries e where e.id=eid for update;
  select p.card into card from public.kinoteka_publications p where p.entry_id=eid;
  if original is null or card is null then raise exception 'Published card missing'; end if;
  if v is distinct from p_entry_version then raise exception 'Card version conflict' using errcode='40001'; end if;
  original=jsonb_set(original,'{score}',to_jsonb(rating),true);
  if jsonb_typeof(original->'draft')='object' then original=jsonb_set(original,'{draft,score}',to_jsonb(rating),true); end if;
  card=jsonb_set(card,'{authorRating}',to_jsonb(rating),true);
  v=public.nuglyan_commit_card(eid,v,entry_title,original::text,'publish',card);
 end if;
 return jsonb_build_object('revision',r,'entryVersion',v);
end;$$;
revoke all on function public.nuglyan_finish_watch(uuid,integer,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.nuglyan_finish_watch(uuid,integer,bigint,jsonb) to authenticated;
