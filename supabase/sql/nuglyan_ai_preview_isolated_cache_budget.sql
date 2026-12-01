-- Applied previously to the shared Supabase project; isolated preview tables only.
begin;
create table public.nuglyan_ai_preview_cache (
 entry_id text primary key check (char_length(entry_id) between 1 and 100),
 doc_hash text not null check (doc_hash ~ '^[0-9a-f]{64}$'),
 embedding jsonb not null check (jsonb_typeof(embedding)='array' and jsonb_array_length(embedding)=1024),
 updated_at timestamptz not null default now()
);
create table public.nuglyan_ai_preview_budget (
 day_utc date primary key,
 input_bytes integer not null check(input_bytes between 0 and 100000),
 calls integer not null check(calls between 0 and 50)
);
alter table public.nuglyan_ai_preview_cache enable row level security;
alter table public.nuglyan_ai_preview_budget enable row level security;
revoke all on public.nuglyan_ai_preview_cache, public.nuglyan_ai_preview_budget from public, anon, authenticated;
grant select,insert,update,delete on public.nuglyan_ai_preview_cache to service_role;
grant select,insert,update on public.nuglyan_ai_preview_budget to service_role;
create function public.nuglyan_ai_preview_reserve(p_bytes integer)
returns boolean language plpgsql security invoker set search_path='' as $$
declare allowed boolean;
begin
 if p_bytes is null or p_bytes < 1 or p_bytes > 32000 then return false; end if;
 insert into public.nuglyan_ai_preview_budget as b(day_utc,input_bytes,calls)
 values ((now() at time zone 'UTC')::date,p_bytes,1)
 on conflict (day_utc) do update set input_bytes=b.input_bytes+excluded.input_bytes,calls=b.calls+1
 where b.input_bytes+excluded.input_bytes<=100000 and b.calls<50
 returning true into allowed;
 return coalesce(allowed,false);
end;
$$;
revoke all on function public.nuglyan_ai_preview_reserve(integer) from public,anon,authenticated;
grant execute on function public.nuglyan_ai_preview_reserve(integer) to service_role;
commit;