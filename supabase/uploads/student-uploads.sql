-- Student uploads: the upload boxes in assignments (and modules), where the students on a
-- course's class list hand in files, signed in with Google.
-- Run in the Supabase SQL editor after supabase/exams/2-functions.sql. Safe to run again (after
-- an update, for instance). Until it has run, the editor does not offer Student uploads.
--
-- A box is a row of public.course_rows (type project_file or material) with i = 'upload':
-- c its title, d its instructions, h the box's own id and j its rules (upload_private.rules).
-- This file adds what a row can't hold: a record of every file (upload_private.files) with the
-- network, the device and the file's own details, as exams keep them; the public.upload_*
-- functions the editor and /upload/ call; and the private Storage bucket assignment-uploads.
--
-- It changes no existing function. Two triggers on public.course_rows, for upload boxes only:
-- one keeps every box's id its own (a copied box gets a new one, so it never shows another
-- course's files), one takes the records along when a course is archived or restored.

create schema if not exists upload_private;
revoke all on schema upload_private from public, anon, authenticated;

create table if not exists upload_private.files (
  id uuid primary key default gen_random_uuid(),
  box text not null,                         -- the box's id (course_rows.h)
  sheet_name text not null,                  -- the course offering
  is_archive boolean not null default false,
  user_id uuid not null,                     -- the account that uploaded it
  student_id uuid,                           -- who they were on the class list (which may have
  student_no text not null default '',       -- been pasted again since: upload_private.people)
  student_name text not null default '',
  student_email text not null,
  is_test boolean not null default false,    -- a lecturer or assistant trying the page
  slot integer not null default 1,           -- which of the student's files, when a box takes several
  original_name text not null,               -- the name the file had
  file_name text not null,                   -- the name it is kept under
  size_bytes bigint not null,
  path text not null unique,                 -- in the bucket: <box>/<id>/<name>
  ip text,
  user_agent text,
  device text,                               -- a random id the upload page keeps in the browser
  info jsonb not null default '{}'::jsonb,   -- what the page read: { file: {…}, device: {…} }
  created_at timestamptz not null default now(), -- the upload began
  stored_at timestamptz,                     -- it was complete (null: it never finished)
  etag text,                                 -- of the content: two files with the same are the same
  mime text,
  deleted_at timestamptz,                    -- the file is gone, its record stays
  deleted_by text                            -- who deleted it; '' for a version replaced since; null: not known
);
create index if not exists files_box_idx on upload_private.files (box, created_at);
create index if not exists files_course_idx on upload_private.files (sheet_name, is_archive);
alter table upload_private.files enable row level security;
revoke all on upload_private.files from public, anon, authenticated;

-- ── A box and its rules ──

create or replace function upload_private.rule_number(r jsonb, p_key text, p_low numeric, p_high numeric, p_default numeric) returns numeric
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(r->p_key) = 'number' then least(p_high, greatest(p_low, (r->>p_key)::numeric)) else p_default end
$$;

create or replace function upload_private.rule_time(r jsonb, p_key text) returns timestamptz
language plpgsql stable set search_path = '' as $$
begin
  return case when coalesce(r->>p_key, '') ~ '^\d{4}-\d{2}-\d{2}T' then (r->>p_key)::timestamptz end;
exception when others then
  return null;
end $$;

-- A box's rules, from what the editor saved in column j (js/course-editor.js uploadRulesOf has
-- the same defaults). types: extensions, empty for any. files: how many a student may hand in.
-- again: whether a file can be replaced, at most times times (null: no limit). keep: how many
-- versions of a replaced file stay, the newest and at least one before it (0: all of them).
-- name_mode: 'keep' the student's file name, or by the format in name, 'match' (the student
-- names the file so) or 'rename' (it is renamed). opens and due: instants. late: whether files
-- are still taken after the deadline, marked late.
create or replace function upload_private.rules(p text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare r jsonb; v_keep integer; v_name text;
begin
  begin
    r := p::jsonb;
  exception when others then
    r := null;
  end;
  if jsonb_typeof(r) is distinct from 'object' then r := '{}'::jsonb; end if;
  v_keep := round(upload_private.rule_number(r, 'keep', 0, 50, 2));
  -- The name format: without what a file name can't have, and braces only around its parts.
  v_name := regexp_replace(left(coalesce(r->>'name', ''), 120), '[\x01-\x1f\x7f\\/:*?"<>|]+', ' ', 'g');
  v_name := regexp_replace(v_name, '\{(id|name|surname|group|course|title|date|number|own)\}', E'\x01\\1\x02', 'gi');
  v_name := btrim(translate(translate(v_name, '{}', ''), E'\x01\x02', '{}'));
  return jsonb_build_object(
    'types', coalesce((select jsonb_agg(lower(t.v) order by t.ord)
      from jsonb_array_elements_text(case jsonb_typeof(r->'types') when 'array' then r->'types' else '[]'::jsonb end) with ordinality t(v, ord)
      where t.v ~ '^\.[A-Za-z0-9]{1,10}$'), '[]'::jsonb),
    'max_mb', upload_private.rule_number(r, 'max_mb', 0.1, 50, 10),
    'files', round(upload_private.rule_number(r, 'files', 1, 20, 1)),
    'again', case when jsonb_typeof(r->'again') = 'boolean' then (r->>'again')::boolean else true end,
    'times', round(upload_private.rule_number(r, 'times', 1, 100, null)),
    'keep', case when v_keep = 0 then 0 else greatest(2, v_keep) end,
    'name_mode', case when r->>'name_mode' in ('match', 'rename') and v_name <> '' then r->>'name_mode' else 'keep' end,
    'name', v_name,
    'opens', upload_private.rule_time(r, 'opens'),
    'due', upload_private.rule_time(r, 'due'),
    'late', case when jsonb_typeof(r->'late') = 'boolean' then (r->>'late')::boolean else false end);
end $$;

create or replace function upload_private.box_row(p_box text) returns public.course_rows
language sql stable security definer set search_path = '' as $$
  select r.* from public.course_rows r
  where r.i = 'upload' and r.h = p_box and p_box <> '' and r.type in ('project_file', 'material') limit 1
$$;

-- The assignment or module a box is in: the last one above it.
create or replace function upload_private.box_parent(r public.course_rows) returns public.course_rows
language sql stable security definer set search_path = '' as $$
  select p.* from public.course_rows p
  where p.sheet_name = r.sheet_name and p.is_archive = r.is_archive and p.type in ('module', 'project') and p.row_index < r.row_index
  order by p.row_index desc limit 1
$$;

-- What the box's page shows of it.
create or replace function upload_private.box_summary(r public.course_rows) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.h, 'title', coalesce(nullif(btrim(r.c), ''), 'Submission'), 'instructions', r.d,
    'parent', (upload_private.box_parent(r)).c, 'type', r.type,
    -- Hidden with its assignment or module (column f empty).
    'shown', coalesce(btrim((upload_private.box_parent(r)).f) <> '', false),
    'sheet_name', r.sheet_name, 'is_archive', r.is_archive,
    'course_code', exam_private.course_meta(r.sheet_name, r.is_archive, 'code'),
    'course_title', exam_private.course_meta(r.sheet_name, r.is_archive, 'title'),
    'course_colours', exam_private.course_meta(r.sheet_name, r.is_archive, 'theme_colours'),
    'rules', upload_private.rules(r.j))
$$;

-- Whether files are taken now: 'open', 'early' (not yet), 'late' (after the deadline, still
-- taken) or 'closed'. The deadline has a minute's grace, as an exam's end has.
create or replace function upload_private.state(p_rules jsonb, p_archive boolean) returns text
language sql stable set search_path = '' as $$
  select case when p_archive then 'closed'
    when (p_rules->>'opens')::timestamptz > now() then 'early'
    when (p_rules->>'due')::timestamptz + interval '1 minute' < now() then case when (p_rules->>'late')::boolean then 'late' else 'closed' end
    else 'open' end
$$;

-- Late: begun after the deadline, or still not complete 15 minutes after it.
create or replace function upload_private.is_late(p_rules jsonb, p_started timestamptz, p_stored timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(p_started > (p_rules->>'due')::timestamptz + interval '1 minute'
    or p_stored > (p_rules->>'due')::timestamptz + interval '15 minutes', false)
$$;

-- ── Whose file it is ──

-- The class list's student each file belongs to today (their id), found again after the list was
-- pasted anew or an email was corrected; the account's email when they are not on it.
drop view if exists upload_private.people;
create view upload_private.people as
  select f.id, f.box, f.sheet_name, f.is_archive, coalesce(a.id, b.id, c.id)::text as student, coalesce(a.id::text, b.id::text, c.id::text, f.student_email) as person
  from upload_private.files f
  left join exam_private.students a on a.id = f.student_id and a.sheet_name = f.sheet_name and a.is_archive = f.is_archive
  left join exam_private.students b on f.student_no <> '' and b.student_no = f.student_no and b.sheet_name = f.sheet_name and b.is_archive = f.is_archive
  left join exam_private.students c on c.email <> '' and c.email = f.student_email and c.sheet_name = f.sheet_name and c.is_archive = f.is_archive;
revoke all on upload_private.people from public, anon, authenticated;

-- The signed-in account on this course's class list. Not on it, there is no id: only their email,
-- and their name when they teach here (they can try the page).
create or replace function upload_private.me(p_sheet text, p_archive boolean) returns exam_private.students
language plpgsql stable security definer set search_path = '' as $$
declare s exam_private.students; v_email text := teaching_private.email();
begin
  if v_email is null then return s; end if;
  select x.* into s from exam_private.students x where x.sheet_name = p_sheet and x.is_archive = p_archive and x.email = v_email limit 1;
  if not found then
    s.email := v_email;
    s.full_name := coalesce((select nullif(btrim(a.display_name), '') from public.teaching_accounts a where a.email = v_email), v_email);
  end if;
  return s;
end $$;

-- A box's finished uploads (or one person's): whose each is, which version of that file (1 is the
-- first), how many newer versions are still in Storage, and whether it is the newest of all.
create or replace function upload_private.versions(p_box text, p_person text default null)
returns table (id uuid, person text, version integer, newer integer, latest boolean)
language sql stable security definer set search_path = '' as $$
  select f.id, p.person,
    (row_number() over (partition by p.person, f.slot order by f.stored_at, f.created_at, f.id))::integer,
    (count(*) filter (where f.deleted_at is null) over (partition by p.person, f.slot order by f.stored_at desc, f.created_at desc, f.id desc
      rows between unbounded preceding and current row) - (f.deleted_at is null)::integer)::integer,
    row_number() over (partition by p.person, f.slot order by f.stored_at desc, f.created_at desc, f.id desc) = 1
  from upload_private.files f join upload_private.people p on p.id = f.id
  where f.box = p_box and f.stored_at is not null and (p_person is null or p.person = p_person)
$$;

-- ── Names ──

-- Text for a file name: without what file systems refuse.
create or replace function upload_private.name_text(p text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p, ''), '[\x01-\x1f\x7f\\/:*?"<>|{}]+', ' ', 'g'), '\s+', ' ', 'g'))
$$;

-- A file name in its two parts: what comes before the last dot, and the extension with its dot.
create or replace function upload_private.name_ext(p text) returns text
language sql immutable set search_path = '' as $$ select coalesce(substring(p from '^.+(\.[^.\s]{1,16})$'), '') $$;
create or replace function upload_private.name_base(p text) returns text
language sql immutable set search_path = '' as $$ select left(p, length(p) - length(upload_private.name_ext(p))) $$;

-- The parts a name format can have, for a student: {id} student ID no. (else the email's name),
-- {name}, {surname}, {group}, {course}, {title} the box's, {date}. {number} is the file's
-- number and {own} the student's own text.
create or replace function upload_private.name_parts(r public.course_rows, s exam_private.students) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', coalesce(nullif(s.student_no, ''), split_part(s.email, '@', 1)),
    'name', s.full_name,
    'surname', coalesce(substring(btrim(s.full_name) from '(\S+)$'), ''),
    'group', s.group_name,
    'course', coalesce(nullif(btrim(exam_private.course_meta(r.sheet_name, r.is_archive, 'code')), ''), r.sheet_name),
    'title', coalesce(nullif(btrim(r.c), ''), 'Submission'),
    'date', to_char(now() at time zone 'Europe/Tirane', 'YYYY-MM-DD'))
$$;

-- The name a format gives. A part's spaces become "_" unless the format itself has spaces; an
-- empty part leaves no double "_".
create or replace function upload_private.format_name(p_format text, p_parts jsonb, p_number integer, p_own text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := p_format; k text; part text; v_spaces boolean := p_format ~ '\s';
begin
  foreach k in array array['id', 'name', 'surname', 'group', 'course', 'title', 'date', 'number', 'own'] loop
    part := upload_private.name_text(case k when 'number' then p_number::text when 'own' then p_own else p_parts->>k end);
    if not v_spaces then part := regexp_replace(part, '\s+', '_', 'g'); end if;
    v := regexp_replace(v, '\{' || k || '\}', part, 'gi');
  end loop;
  v := upload_private.name_text(v);
  v := regexp_replace(regexp_replace(v, '_{2,}', '_', 'g'), '-{2,}', '-', 'g');
  return btrim(left(v, 150), ' _-.');
end $$;

-- The name a student's file number p_slot gets by the box's format. Several files, and nothing in
-- the format to tell them apart: their number is added from the second on.
create or replace function upload_private.slot_name(p_rules jsonb, p_parts jsonb, p_slot integer, p_own text) returns text
language sql immutable set search_path = '' as $$
  select v || case when v <> '' and p_slot > 1 and p_rules->>'name' !~* '\{(number|own)\}' then '_' || p_slot else '' end
  from (select upload_private.format_name(p_rules->>'name', p_parts, p_slot, p_own) v) t
$$;

-- A name as it is compared: small letters without accents, and any of space, "_", "-" and "."
-- the same.
create or replace function upload_private.fold(p text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(translate(lower(regexp_replace(normalize(coalesce(p, ''), NFD), E'[\u0300-\u036f]', '', 'g')), 'ıøđł', 'iodl'), '[\s_.\-]+', '_', 'g')
$$;

-- Whether a file's name (without the extension) follows a format.
create or replace function upload_private.name_fits(p_format text, p_parts jsonb, p_base text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare v text := ''; piece text; k text;
begin
  for piece in select m[1] from regexp_matches(p_format, '(\{[a-z]+\}|[^{}]+|[{}])', 'gi') m loop
    k := lower(btrim(piece, '{}'));
    v := v || case
      when piece !~ '^\{' or not (p_parts ? k or k in ('number', 'own')) then regexp_replace(upload_private.fold(piece), '([^[:alnum:]_])', '\\\1', 'g')
      when k = 'number' then '[0-9]{1,2}'
      when k = 'own' then '.+'
      when k = 'date' then '[0-9_]{4,12}'
      else regexp_replace(upload_private.fold(upload_private.name_text(p_parts->>k)), '([^[:alnum:]_])', '\\\1', 'g') end;
  end loop;
  v := btrim(regexp_replace(v, '_{2,}', '_', 'g'), '_');
  return btrim(upload_private.fold(p_base), '_') ~ ('^' || v || '$');
exception when others then
  return true; -- a format this can't read stops nobody
end $$;

-- ── What is in Storage ──

-- Brings a box's records up to date with Storage: uploads that have arrived (with the size and
-- the content's tag Storage gives them), and files deleted since. A version nobody deleted but
-- that enough newer ones have replaced was cleared away by the upload page: deleted_by ''. Only
-- who may delete files is ever noted as having done it, not a student who opens the page next.
create or replace function upload_private.settle(p_box text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_keep integer := (upload_private.rules((upload_private.box_row(p_box)).j)->>'keep')::integer;
begin
  update upload_private.files f set stored_at = o.created_at, size_bytes = coalesce((o.metadata->>'size')::bigint, f.size_bytes),
      etag = nullif(btrim(coalesce(o.metadata->>'eTag', ''), '"'), ''), mime = nullif(o.metadata->>'mimetype', '')
    from storage.objects o
    where f.box = p_box and f.stored_at is null and o.bucket_id = 'assignment-uploads' and o.name = f.path;
  update upload_private.files f set deleted_at = now(),
      deleted_by = case when v_keep > 0 and (select v.newer from upload_private.versions(p_box) v where v.id = f.id) >= v_keep then ''
        when exam_private.course_access(f.sheet_name, f.is_archive) = 'manage' then teaching_private.email() end
    where f.box = p_box and f.stored_at is not null and f.deleted_at is null
      and not exists (select 1 from storage.objects o where o.bucket_id = 'assignment-uploads' and o.name = f.path);
end $$;

-- ── Triggers on public.course_rows ──

-- A box's id is its own. A row saved with an id another row has, or that belongs to another
-- course's files (a box copied by an editor that doesn't know them), gets a new one.
create or replace function upload_private.on_box() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.type not in ('project_file', 'material') then return new; end if;
  if coalesce(new.h, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or exists (select 1 from public.course_rows r where r.i = 'upload' and r.h = new.h and r.row_uid <> new.row_uid)
     or exists (select 1 from upload_private.files f where f.box = new.h and (f.sheet_name <> new.sheet_name or f.is_archive <> new.is_archive)) then
    new.h := gen_random_uuid()::text;
  end if;
  return new;
end $$;
drop trigger if exists upload_box on public.course_rows;
create trigger upload_box before insert or update of h, i on public.course_rows
  for each row when (new.i = 'upload') execute function upload_private.on_box();

-- A course archived or restored (teaching_move_course; nothing else can change a row's course)
-- takes its files' records along.
create or replace function upload_private.on_move() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update upload_private.files set sheet_name = new.sheet_name, is_archive = new.is_archive
    where sheet_name = old.sheet_name and is_archive = old.is_archive;
  return null;
end $$;
drop trigger if exists upload_move on public.course_rows;
create trigger upload_move after update of sheet_name, is_archive on public.course_rows
  for each row when (old.sheet_name <> new.sheet_name or old.is_archive <> new.is_archive) execute function upload_private.on_move();

-- ── Students (/upload/) ──

-- A box as its page shows it, signed in or not: the course, the rules, whether files are taken
-- now; signed in, who they are on the class list and their files, with the paths of replaced
-- versions the page may now clear away (prune). staff: a lecturer or assistant of the course,
-- who can try the page.
create or replace function public.upload_box(p_box text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r public.course_rows := upload_private.box_row(p_box); v_box jsonb; v_rules jsonb; s exam_private.students;
  v_email text := teaching_private.email(); v_staff text; v_person text; v_parts jsonb; v_keep integer;
begin
  if r.row_uid is null then raise exception 'This upload page is no longer available' using hint = 'gone'; end if;
  v_box := upload_private.box_summary(r);
  v_rules := v_box->'rules';
  v_staff := exam_private.course_access(r.sheet_name, r.is_archive);
  if not (v_box->>'shown')::boolean and v_staff is null then
    raise exception 'This upload page is not available now' using hint = 'gone'; end if;
  v_box := v_box || jsonb_build_object('state', upload_private.state(v_rules, r.is_archive), 'now', now(), 'email', v_email, 'staff', v_staff);
  if v_email is null then return v_box; end if;
  s := upload_private.me(r.sheet_name, r.is_archive);
  if s.id is null and v_staff is null then return v_box || jsonb_build_object('listed', false); end if;
  perform upload_private.settle(p_box);
  v_person := coalesce(s.id::text, v_email);
  v_parts := upload_private.name_parts(r, s);
  v_keep := (v_rules->>'keep')::integer;
  return v_box || jsonb_build_object('listed', s.id is not null, 'name', s.full_name, 'student_no', s.student_no,
    -- The name each file is to have, or will get, with the student's own text left open.
    'names', case when v_rules->>'name_mode' <> 'keep' then (select jsonb_agg(upload_private.slot_name(v_rules, v_parts, n, '…') order by n)
      from generate_series(1, (v_rules->>'files')::integer) n) end)
    || (select jsonb_build_object(
      'files', coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'slot', f.slot, 'version', v.version, 'latest', v.latest,
          'name', f.file_name, 'original', f.original_name, 'size', f.size_bytes, 'at', f.stored_at,
          'late', upload_private.is_late(v_rules, f.created_at, f.stored_at), 'path', case when f.deleted_at is null then f.path end)
          order by f.slot, v.version desc), '[]'::jsonb),
      'prune', coalesce(jsonb_agg(f.path) filter (where f.deleted_at is null and v_keep > 0 and v.newer >= v_keep), '[]'::jsonb))
      from upload_private.versions(p_box, v_person) v join upload_private.files f on f.id = v.id);
end $$;

-- Begins an upload: checks who uploads, the dates, the type, the size, the name and how often a
-- file may be replaced; records the network, the device and the file's details (p_info); and says
-- where the file goes. The Storage policy then lets that one file in, for an hour. p_as: the name
-- offered to a student whose file is not named by the box's format, once they take it.
create or replace function public.upload_start(p_box text, p_slot integer, p_name text, p_size bigint, p_info jsonb, p_as text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r public.course_rows := upload_private.box_row(p_box); s exam_private.students; v_rules jsonb; v_parts jsonb;
  v_email text := teaching_private.email(); v_staff text; v_person text; v_state text; v_id uuid := gen_random_uuid(); v_path text;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[\x01-\x1f\x7f]+', ' ', 'g')); v_ext text; v_base text; v_file text;
  v_done integer; v_kept integer; v_max numeric; v_format text; v_info jsonb := case when jsonb_typeof(p_info) = 'object' then p_info else '{}'::jsonb end;
begin
  if v_email is null then raise exception 'Sign in with Google to upload' using errcode = '42501', hint = 'sign_in'; end if;
  if r.row_uid is null then raise exception 'This upload page is no longer available' using hint = 'gone'; end if;
  v_staff := exam_private.course_access(r.sheet_name, r.is_archive);
  s := upload_private.me(r.sheet_name, r.is_archive);
  if s.id is null and v_staff is null then
    raise exception 'You are not on this course''s class list' using errcode = '42501', hint = 'not_listed'; end if;
  v_rules := upload_private.rules(r.j);
  -- Lecturers and assistants can try the page before it opens and after the deadline.
  if v_staff is null then
    if not (upload_private.box_summary(r)->>'shown')::boolean then
      raise exception 'This upload page is not available now' using hint = 'gone'; end if;
    v_state := upload_private.state(v_rules, r.is_archive);
    if v_state = 'early' then raise exception 'Uploads are not open yet' using hint = 'state'; end if;
    if v_state = 'closed' then raise exception 'The deadline has passed: files are no longer taken' using hint = 'state'; end if;
  end if;
  v_person := coalesce(s.id::text, v_email);
  -- Two uploads at once (two tabs) are counted one after the other.
  perform pg_advisory_xact_lock(hashtextextended(p_box || v_person, 0));
  perform upload_private.settle(p_box);

  -- The file.
  if v_name = '' or length(v_name) > 200 then raise exception 'The file needs a name of at most 200 characters'; end if;
  v_ext := upload_private.name_ext(v_name);
  v_base := coalesce(nullif(upload_private.name_text(upload_private.name_base(v_name)), ''), 'file');
  if jsonb_array_length(v_rules->'types') > 0 and not (v_rules->'types') ? lower(v_ext) then
    raise exception 'Only % files are taken here', (select string_agg(upper(substr(t.v, 2)), ', ' order by t.ord) from jsonb_array_elements_text(v_rules->'types') with ordinality t(v, ord));
  end if;
  v_max := (v_rules->>'max_mb')::numeric;
  if p_size is null or p_size <= 0 then raise exception 'This file is empty'; end if;
  if p_size > v_max * 1048576 then raise exception 'This file is too large: at most % MB', v_max; end if;

  -- Which file it is, and how often it was replaced.
  if p_slot is null or p_slot < 1 or p_slot > (v_rules->>'files')::integer then
    raise exception '%', case when (v_rules->>'files')::integer = 1 then 'One file is taken here' else 'At most ' || (v_rules->>'files') || ' files are taken here' end; end if;
  select count(*), count(*) filter (where f.deleted_at is null) into v_done, v_kept
    from upload_private.versions(p_box, v_person) v join upload_private.files f on f.id = v.id where f.slot = p_slot;
  if v_done > 0 and not (v_rules->>'again')::boolean then
    raise exception 'This file is uploaded and cannot be replaced' using hint = 'state'; end if;
  if v_done > (v_rules->>'times')::integer then
    raise exception 'This file cannot be replaced again: no re-uploads are left' using hint = 'state'; end if;
  -- Against floods: the page clears replaced versions away; without it, no more are taken.
  if ((v_rules->>'keep')::integer > 0 and v_kept >= (v_rules->>'keep')::integer + 8)
     or (select count(*) from upload_private.files f where f.box = p_box and f.user_id = auth.uid() and f.created_at > now() - interval '1 day') >= 80 then
    raise exception 'Too many uploads for now. Reload the page, or try again tomorrow.'; end if;

  -- Its name.
  v_format := v_rules->>'name';
  v_parts := upload_private.name_parts(r, s);
  v_file := v_base;
  if v_rules->>'name_mode' <> 'keep' and not (v_rules->>'name_mode' = 'match' and (upload_private.name_fits(v_format, v_parts, v_base)
      or ((v_rules->>'files')::integer > 1 and upload_private.name_fits(v_format || '_{number}', v_parts, v_base)))) then
    v_file := coalesce(nullif(upload_private.slot_name(v_rules, v_parts, p_slot, v_base), ''), v_base);
    if v_rules->>'name_mode' = 'match' and p_as is distinct from v_file || v_ext then
      raise exception 'Name this file "%"', v_file || v_ext using hint = 'name', detail = v_file || v_ext; end if;
  end if;
  v_file := v_file || v_ext;

  if length(v_info::text) > 60000 then
    v_info := jsonb_build_object('cut', true, 'file', jsonb_build_object('name', left(v_info#>>'{file,name}', 300), 'modified', left(v_info#>>'{file,modified}', 40)));
  end if;
  v_path := p_box || '/' || v_id || '/' || coalesce(nullif(left(regexp_replace(v_base, '[^A-Za-z0-9._-]+', '_', 'g'), 80), ''), 'file')
    || regexp_replace(v_ext, '[^A-Za-z0-9.]+', '', 'g');
  insert into upload_private.files (id, box, sheet_name, is_archive, user_id, student_id, student_no, student_name, student_email, is_test,
      slot, original_name, file_name, size_bytes, path, ip, user_agent, device, info)
    values (v_id, p_box, r.sheet_name, r.is_archive, auth.uid(), s.id, coalesce(s.student_no, ''), coalesce(s.full_name, ''), v_email, s.id is null,
      p_slot, v_name, v_file, p_size, v_path, exam_private.client_ip(), left(coalesce(exam_private.request_header('user-agent'), ''), 400),
      left(v_info#>>'{device,id}', 100), v_info);
  return jsonb_build_object('id', v_id, 'bucket', 'assignment-uploads', 'path', v_path, 'name', v_file);
end $$;

-- Storage policy (insert): a path upload_start gave this account in the last hour.
create or replace function public.upload_allowed(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from upload_private.files f
    where f.path = p_path and f.user_id = auth.uid() and f.stored_at is null and f.created_at > now() - interval '1 hour')
$$;

-- Storage policies (read and delete): 'manage' for admins and the course's lecturers, 'grade'
-- for its assistants; a student's own file is 'own', or 'replaced' once enough newer versions
-- are kept; else null.
create or replace function public.upload_access(p_path text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare f upload_private.files; v_access text; v_person text; v_keep integer;
begin
  select * into f from upload_private.files x where x.path = p_path;
  if not found then return null; end if;
  v_access := exam_private.course_access(f.sheet_name, f.is_archive);
  if v_access is not null then return v_access; end if;
  v_person := coalesce((upload_private.me(f.sheet_name, f.is_archive)).id::text, teaching_private.email());
  if v_person is null or not exists (select 1 from upload_private.people p where p.id = f.id and p.person = v_person) then return null; end if;
  v_keep := (upload_private.rules((upload_private.box_row(f.box)).j)->>'keep')::integer;
  return case when v_keep > 0 and (select v.newer from upload_private.versions(f.box, v_person) v where v.id = f.id) >= v_keep then 'replaced' else 'own' end;
end $$;

-- ── Lecturers, admins and assistants (course editor: js/course-uploads.js) ──

-- Whether this file has been run.
create or replace function public.uploads_ready() returns boolean
language sql immutable set search_path = '' as $$ select true $$;

create or replace function upload_private.require(p_sheet text, p_archive boolean, p_manage boolean) returns text
language plpgsql stable security definer set search_path = '' as $$
declare a text := exam_private.course_access(p_sheet, p_archive);
begin
  if a is null or (p_manage and a <> 'manage') then
    raise exception 'You do not have permission for this course''s uploads' using errcode = '42501'; end if;
  return a;
end $$;

-- A course's boxes at a glance: { listed: how many are on the class list, able: how many of them
-- can upload (have an email), boxes: { <box id>: { files, bytes, students: how many on the list
-- did, latest } }, left: the same for boxes that are no longer in the course while their files
-- still are in Storage }.
create or replace function public.upload_counts(p_sheet text, p_archive boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_box text;
begin
  perform upload_private.require(p_sheet, p_archive, false);
  for v_box in select distinct f.box from upload_private.files f where f.sheet_name = p_sheet and f.is_archive = p_archive loop
    perform upload_private.settle(v_box);
  end loop;
  return jsonb_build_object(
    'listed', (select count(*) from exam_private.students s where s.sheet_name = p_sheet and s.is_archive = p_archive),
    'able', (select count(*) from exam_private.students s where s.sheet_name = p_sheet and s.is_archive = p_archive and s.email <> ''),
    'boxes', coalesce((select jsonb_object_agg(t.box, t.facts) from (
      select f.box, jsonb_build_object('files', count(*) filter (where f.deleted_at is null), 'bytes', coalesce(sum(f.size_bytes) filter (where f.deleted_at is null), 0),
        'students', count(distinct p.student) filter (where not f.is_test), 'latest', max(f.stored_at)) facts
      from upload_private.files f join upload_private.people p on p.id = f.id where f.sheet_name = p_sheet and f.is_archive = p_archive and f.stored_at is not null
        and exists (select 1 from public.course_rows r where r.i = 'upload' and r.h = f.box) group by f.box) t), '{}'::jsonb),
    'left', coalesce((select jsonb_object_agg(t.box, t.facts) from (
      select f.box, jsonb_build_object('files', count(*), 'bytes', sum(f.size_bytes), 'latest', max(f.stored_at)) facts
      from upload_private.files f where f.sheet_name = p_sheet and f.is_archive = p_archive and f.stored_at is not null and f.deleted_at is null
        and not exists (select 1 from public.course_rows r where r.i = 'upload' and r.h = f.box) group by f.box) t), '{}'::jsonb));
end $$;

-- A box's class list and every upload to it. A file nobody finished uploading is there too (at
-- null): what a student who "tried" did. facts: the few details the list compares; the rest
-- comes one file at a time (upload_info). storage: bytes in Storage, this box's and all.
create or replace function public.upload_list(p_box text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r public.course_rows := upload_private.box_row(p_box); v_sheet text := r.sheet_name; v_archive boolean := r.is_archive; v_access text; v_rules jsonb;
begin
  -- A box taken out of the course, whose files are still there.
  if v_sheet is null then select f.sheet_name, f.is_archive into v_sheet, v_archive from upload_private.files f where f.box = p_box limit 1; end if;
  if v_sheet is null then raise exception 'This upload box is not in the course any more' using hint = 'gone'; end if;
  v_access := upload_private.require(v_sheet, v_archive, false);
  perform upload_private.settle(p_box);
  v_rules := upload_private.rules(r.j);
  return jsonb_build_object('access', v_access, 'now', now(),
    'box', case when r.row_uid is null then null else upload_private.box_summary(r) || jsonb_build_object('state', upload_private.state(v_rules, v_archive)) end,
    'students', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'student_no', s.student_no, 'name', s.full_name, 'email', s.email,
        'group', s.group_name) order by s.list_order, s.full_name)
      from exam_private.students s where s.sheet_name = v_sheet and s.is_archive = v_archive), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'person', p.person, 'slot', f.slot,
        'version', v.version, 'newer', v.newer, 'latest', coalesce(v.latest, false), 'test', f.is_test,
        'name', f.file_name, 'original', f.original_name, 'size', f.size_bytes, 'started', f.created_at, 'at', f.stored_at,
        'late', f.stored_at is not null and upload_private.is_late(v_rules, f.created_at, f.stored_at),
        'path', case when f.stored_at is not null and f.deleted_at is null then f.path end, 'deleted_at', f.deleted_at, 'deleted_by', f.deleted_by,
        'student_no', f.student_no, 'student_name', f.student_name, 'email', f.student_email,
        'etag', f.etag, 'mime', f.mime, 'ip', f.ip, 'device', f.device, 'agent', f.user_agent,
        'facts', jsonb_strip_nulls(jsonb_build_object('author', left(f.info#>>'{file,author}', 200), 'last_by', left(f.info#>>'{file,last_by}', 200),
          'modified', f.info#>'{file,modified}', 'platform', left(f.info#>>'{device,platform}', 100)))) order by f.created_at)
      from upload_private.files f join upload_private.people p on p.id = f.id
        left join upload_private.versions(p_box) v on v.id = f.id where f.box = p_box), '[]'::jsonb),
    'storage', jsonb_build_object(
      'box', (select coalesce(sum(f.size_bytes), 0) from upload_private.files f where f.box = p_box and f.stored_at is not null and f.deleted_at is null),
      'all', case when v_access = 'manage' then (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o) end));
end $$;

-- Everything recorded with one upload.
create or replace function public.upload_info(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare f upload_private.files;
begin
  select * into f from upload_private.files x where x.id = p_id;
  if not found then raise exception 'This upload is no longer recorded'; end if;
  perform upload_private.require(f.sheet_name, f.is_archive, false);
  return to_jsonb(f) - array['user_id'];
end $$;

-- The files still in Storage of some boxes, or of the whole course (null): what the editor
-- deletes before it takes their records away.
create or replace function public.upload_paths(p_sheet text, p_archive boolean, p_boxes text[] default null) returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  perform upload_private.require(p_sheet, p_archive, true);
  return (select coalesce(array_agg(f.path), '{}'::text[]) from upload_private.files f
    where f.sheet_name = p_sheet and f.is_archive = p_archive and (p_boxes is null or f.box = any(p_boxes))
      and exists (select 1 from storage.objects o where o.bucket_id = 'assignment-uploads' and o.name = f.path));
end $$;

-- Takes away the records of files that are gone from Storage: of some boxes, or of the whole
-- course (null), once they are deleted from the editor. Returns how many are left (their files
-- are still there).
create or replace function public.upload_forget(p_sheet text, p_archive boolean, p_boxes text[] default null) returns integer
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform upload_private.require(p_sheet, p_archive, true);
  delete from upload_private.files f
    where f.sheet_name = p_sheet and f.is_archive = p_archive and (p_boxes is null or f.box = any(p_boxes))
      and not exists (select 1 from storage.objects o where o.bucket_id = 'assignment-uploads' and o.name = f.path);
  return (select count(*) from upload_private.files f where f.sheet_name = p_sheet and f.is_archive = p_archive and (p_boxes is null or f.box = any(p_boxes)));
end $$;

-- The same for single uploads, so that a student can start afresh (with every replacement).
create or replace function public.upload_reset(p_ids uuid[]) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare f upload_private.files; n integer := 0;
begin
  for f in select * from upload_private.files x where x.id = any(p_ids) loop
    perform upload_private.require(f.sheet_name, f.is_archive, true);
    delete from upload_private.files x where x.id = f.id
      and not exists (select 1 from storage.objects o where o.bucket_id = 'assignment-uploads' and o.name = x.path);
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ── Grants: nothing in upload_private is callable; the page works signed out, the rest needs a session ──
do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'upload_private' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['upload_box(text)', 'upload_start(text, integer, text, bigint, jsonb, text)', 'upload_allowed(text)', 'upload_access(text)',
    'uploads_ready()', 'upload_counts(text, boolean)', 'upload_list(text)', 'upload_info(uuid)', 'upload_paths(text, boolean, text[])',
    'upload_forget(text, boolean, text[])', 'upload_reset(uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  grant execute on function public.upload_box(text) to anon;
end $$;

-- ── Storage: the assignment-uploads bucket ──
-- Private, at most 50 MB a file (the free plan's own limit). A signed-in student uploads to the
-- path upload_start gave them, reads their own files, and clears away versions they replaced;
-- the course's lecturers, assistants and admins read; lecturers and admins delete.
insert into storage.buckets (id, name, public, file_size_limit) values ('assignment-uploads', 'assignment-uploads', false, 52428800)
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "Assignment uploads: students upload" on storage.objects;
create policy "Assignment uploads: students upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'assignment-uploads' and public.upload_allowed(name));
drop policy if exists "Assignment uploads: students, lecturers and assistants read" on storage.objects;
create policy "Assignment uploads: students, lecturers and assistants read" on storage.objects
  for select to authenticated
  using (bucket_id = 'assignment-uploads' and public.upload_access(name) is not null);
drop policy if exists "Assignment uploads: lecturers delete, students what they replaced" on storage.objects;
create policy "Assignment uploads: lecturers delete, students what they replaced" on storage.objects
  for delete to authenticated
  using (bucket_id = 'assignment-uploads' and public.upload_access(name) in ('manage', 'replaced'));
