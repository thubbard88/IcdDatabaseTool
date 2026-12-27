-- Before anything is changed: whether this can be done here. Until the tables were looked at further down, nothing in them is read, and
-- nothing that somebody else made is called: whoever made them may have left something that runs with the rights of whoever reads.
do $$
declare
  x record;
  bad text;
begin
  -- With an older view of the data than the locks give, something put in meanwhile would not be seen.
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed". Nothing was changed.'; end if;
  if current_setting('server_version_num')::integer < 160000 then raise exception 'Governed projects need PostgreSQL 16 or newer. Nothing was changed.'; end if;
  if to_regclass('icd_workbench.meta') is null then raise exception 'This database has no tables for ICD Workbench. Nothing was changed.'; end if;
  if to_regclass('icd_workbench.integration_records') is null then raise exception 'The tables of ICD Workbench are of an older form. Bring them up to date first, with "ICD Workbench: Connect to Database". Nothing was changed.'; end if;
  if current_setting('server_encoding') <> 'UTF8' then raise exception 'Governed projects need a database with the encoding UTF8. Nothing was changed.'; end if;
  if to_regnamespace('icd_expected') is not null then raise exception 'There is a schema icd_expected, which this script makes for a moment. Rename or remove that one first. Nothing was changed.'; end if;
  if to_regnamespace('icd_governed') is not null then raise exception 'This database has the protection already. Nothing was changed.'; end if;
  -- icd_owner owns everything, and nobody can sign in as it. Each account that works here is given one of the others: icd_readers for whoever
  -- reads, approves or releases, and icd_members, which can also write, for whoever edits. Whoever is in icd_members can change and remove every
  -- project that is not governed, and can lock the tables.
  if not exists (select from pg_catalog.pg_roles where rolname = 'icd_owner') then create role icd_owner nologin; end if;
  if not exists (select from pg_catalog.pg_roles where rolname = 'icd_members') then create role icd_members nologin; end if;
  if not exists (select from pg_catalog.pg_roles where rolname = 'icd_readers') then create role icd_readers nologin; end if;
  grant icd_readers to icd_members;
  if exists (select from pg_catalog.pg_roles where rolname = 'icd_owner' and (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole)) then raise exception 'The role icd_owner can sign in, or has rights it must not have. Nothing was changed.'; end if;
  select string_agg(r.rolname, ', ' order by r.rolname) into bad from pg_catalog.pg_roles r
    where not r.rolsuper and r.rolname not in ('icd_owner', current_user) and to_regrole('icd_owner') is not null and pg_has_role(r.oid, to_regrole('icd_owner')::oid, 'member');
  if bad is not null then raise exception 'These accounts belong to icd_owner, and so could have changed all that the protection rests on: %. If that is another administrator, run this with that account. If not, the role was made or given by somebody who must not, and nothing that belongs to it can be trusted. Nothing was changed.', bad; end if;
  -- An administrator who is not a superuser can hand tables only to a role they belong to.
  if not (select rolsuper from pg_catalog.pg_roles where rolname = current_user) then execute format('grant icd_owner to %I with inherit true, set true', current_user); end if;
  -- The accounts that made the tables lose them below. They go on working as members.
  for x in select distinct r.rolname as name from pg_catalog.pg_class c join pg_catalog.pg_roles r on r.oid = c.relowner
    where c.relnamespace = 'icd_workbench'::regnamespace and not r.rolsuper and r.rolname not in ('icd_owner', current_user) loop
    execute format('grant icd_members to %I', x.name);
  end loop;
  -- From here on nobody changes them, so that what is looked at below is what is protected. The schema first: whoever owns it could call
  -- it something else at any moment, and put one of their own in its place.
  alter schema icd_workbench owner to icd_owner;
  begin
    lock table icd_workbench.meta, icd_workbench.projects, icd_workbench.project_parts, icd_workbench.signals, icd_workbench.subsystems, icd_workbench.messages, icd_workbench.devices, icd_workbench.device_types, icd_workbench.buses, icd_workbench.bus_types, icd_workbench.realizations, icd_workbench.message_roles, icd_workbench.definition_revisions, icd_workbench.interface_revisions, icd_workbench.subscriptions, icd_workbench.software_mappings, icd_workbench.discrete_links, icd_workbench.connectors, icd_workbench.connector_types, icd_workbench.sampling_methods, icd_workbench.dispositions, icd_workbench.approval_records, icd_workbench.history, icd_workbench.baselines, icd_workbench.last_changed, icd_workbench.integration_records, icd_workbench.message_signals, icd_workbench.routing, icd_workbench.ports, icd_workbench.frames, icd_workbench.frame_fields, icd_workbench.published_messages in access exclusive mode;
  exception when undefined_table or wrong_object_type then raise exception 'The tables are not as ICD Workbench makes them: %. Nothing was changed.', sqlerrm;
  end;
end $$;

-- A schema of its own: "grant ... on all tables in schema icd_workbench" must not reach it.
create schema icd_governed;

-- What the tables of a schema are made of, a line for each thing. Whoever owned them may have left something on them that runs with the
-- rights of the owner, shows rows of their own, or stops a change: so everything counts that is not part of ICD Workbench.
create function icd_governed.structure(space text) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp set quote_all_identifiers = off as $$
  with n as (select oid from pg_catalog.pg_namespace where nspname = space), c as (select * from pg_catalog.pg_class where relnamespace in (select oid from n)),
  lines as (
    select format('relation %s of kind %s %s %s %s', relname, relkind, relpersistence, relreplident, (select amname from pg_catalog.pg_am a where a.oid = relam)) || case when relforcerowsecurity then ', row security forced' else '' end || case when relispartition then ', a partition' else '' end as x from c
    union all select format('column %s.%s %s %s%s%s %s %s', c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated, a.attcollation::regcollation, pg_get_expr(d.adbin, d.adrelid))
      from c join pg_catalog.pg_attribute a on a.attrelid = c.oid left join pg_catalog.pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum where c.relkind <> 'i' and a.attnum > 0 and not a.attisdropped
    -- On either side: a key of another table can keep rows here from being removed. Those of the protection itself are left out.
    union all select format('constraint %s of %s: %s', k.conname, k.conrelid::regclass, pg_get_constraintdef(k.oid)) from pg_catalog.pg_constraint k join pg_catalog.pg_class r on r.oid = k.conrelid
      where (k.conrelid in (select oid from c) or k.confrelid in (select oid from c)) and k.contype <> 'n' and (r.relnamespace in (select oid from n) or r.relnamespace is distinct from to_regnamespace('icd_governed'))
    union all select format('index %s %s', pg_get_indexdef(i.indexrelid), i.indisvalid) from pg_catalog.pg_index i where i.indrelid in (select oid from c)
    union all select format('table %s that inherits from %s', i.inhrelid::regclass, i.inhparent::regclass) from pg_catalog.pg_inherits i where i.inhrelid in (select oid from c) or i.inhparent in (select oid from c)
    union all select format('statistics %s', x.stxname) from pg_catalog.pg_statistic_ext x where x.stxrelid in (select oid from c)
    union all select format('rule %s of %s', w.rulename, w.ev_class::regclass) from pg_catalog.pg_rewrite w where w.ev_class in (select oid from c) and w.rulename <> '_RETURN'
    union all select format('view %s: %s', c.relname, pg_get_viewdef(c.oid)) from c where c.relkind in ('v', 'm')
    union all select format('publication %s', b.pubname) from pg_catalog.pg_publication b where b.oid in (select prpubid from pg_catalog.pg_publication_rel where prrelid in (select oid from c) union select pnpubid from pg_catalog.pg_publication_namespace where pnnspid in (select oid from n))
    union all select format('function %s', f.oid::regprocedure) from pg_catalog.pg_proc f where f.pronamespace in (select oid from n)
    union all select format('type %s', y.typname) from pg_catalog.pg_type y where y.typnamespace in (select oid from n) and y.typrelid = 0 and y.typcategory <> 'A'
    union all select format('operator %s', o.oid::regoperator) from pg_catalog.pg_operator o where o.oprnamespace in (select oid from n)
    union all select format('operator class %s', o.opcname) from pg_catalog.pg_opclass o where o.opcnamespace in (select oid from n)
    union all select format('collation %s', o.collname) from pg_catalog.pg_collation o where o.collnamespace in (select oid from n))
  select replace(x, 'icd_expected', 'icd_workbench') from lines
$$;

-- The tables as ICD Workbench makes them, in a schema that is there for a moment, to compare with.
create schema if not exists icd_expected;

-- One row: the form of these tables. A version of the workbench that knows only older forms leaves the database alone.
create table icd_expected.meta (
  only_row boolean primary key default true check (only_row),
  format integer not null
);

-- "format" is the form of the project's records, which is numbered separately.
create table icd_expected.projects (
  id bigint generated always as identity primary key,
  name text not null unique,
  format integer not null,
  saved_at timestamptz not null default now(),
  saved_by text not null default current_user
);

-- What a project consists of. kind "value": it is in "value". "list" and "map": it has a table of its own.
create table icd_expected.project_parts (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('value', 'list', 'map')),
  value json,
  primary key (project_id, name),
  check ((kind = 'value') = (value is not null))
);

-- In the tables below, "record" tells the records of a project apart, "copy" is above 0 only when
-- two have the same key, and "position" gives their order. "data" is the record.
create table icd_expected.signals (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  name text generated always as (data ->> 'name') stored,
  type text generated always as (data ->> 'type') stored,
  unit text generated always as (data ->> 'unit') stored,
  min_value double precision generated always as ((data ->> 'min')::double precision) stored,
  max_value double precision generated always as ((data ->> 'max')::double precision) stored,
  rate_hz double precision generated always as ((data ->> 'rateHz')::double precision) stored,
  latency_ms double precision generated always as ((data ->> 'latencyMs')::double precision) stored,
  accuracy double precision generated always as ((data ->> 'accuracy')::double precision) stored,
  bandwidth_hz double precision generated always as ((data ->> 'bandwidthHz')::double precision) stored,
  owner text generated always as (data ->> 'owner') stored,
  retired_by text generated always as (data ->> 'retiredBy') stored,
  description text generated always as (data ->> 'description') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.subsystems (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  name text generated always as (data ->> 'name') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.messages (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  name text generated always as (data ->> 'name') stored,
  subsystem_id text generated always as (data ->> 'subsystemId') stored,
  description text generated always as (data ->> 'description') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.devices (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  title text generated always as (data ->> 'title') stored,
  type_id text generated always as (data ->> 'typeId') stored,
  supplier text generated always as (data ->> 'supplier') stored,
  hardware_part text generated always as (data ->> 'hardwarePart') stored,
  software_part text generated always as (data ->> 'softwarePart') stored,
  assurance_level text generated always as (data ->> 'assuranceLevel') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.device_types (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  name text generated always as (data ->> 'name') stored,
  manufacturer text generated always as (data ->> 'manufacturer') stored,
  part_number text generated always as (data ->> 'partNumber') stored,
  revision text generated always as (data ->> 'revision') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.buses (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  name text generated always as (data ->> 'name') stored,
  protocol text generated always as (data ->> 'protocol') stored,
  kind text generated always as (data ->> 'kind') stored,
  bit_rate double precision generated always as ((data ->> 'bitRate')::double precision) stored,
  load_limit_pct double precision generated always as ((data ->> 'loadLimitPct')::double precision) stored,
  primary key (project_id, record, copy)
);

create table icd_expected.bus_types (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  name text generated always as (data ->> 'name') stored,
  base text generated always as (data ->> 'base') stored,
  description text generated always as (data ->> 'description') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.realizations (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  message_id text generated always as (data ->> 'messageId') stored,
  bus text generated always as (data ->> 'bus') stored,
  title text generated always as (data ->> 'title') stored,
  example boolean generated always as ((data ->> 'example')::boolean) stored,
  primary key (project_id, record, copy)
);

create table icd_expected.message_roles (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  primary key (project_id, record, copy)
);

create table icd_expected.software_mappings (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  device text generated always as (data ->> 'device') stored,
  signal_id text generated always as (data ->> 'signalId') stored,
  variable text generated always as (data ->> 'variable') stored,
  type text generated always as (data ->> 'type') stored,
  requirement text generated always as (data ->> 'requirement') stored,
  simulation text generated always as (data ->> 'simulation') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.discrete_links (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  bus text generated always as (data ->> 'bus') stored,
  from_device text generated always as (data ->> 'from') stored,
  to_device text generated always as (data ->> 'to') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.connectors (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  device text generated always as (data ->> 'dev') stored,
  ref text generated always as (data ->> 'ref') stored,
  type text generated always as (data ->> 'type') stored,
  gender text generated always as (data ->> 'gender') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.connector_types (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  label text generated always as (data ->> 'label') stored,
  family text generated always as (data ->> 'family') stored,
  standard text generated always as (data ->> 'standard') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.sampling_methods (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  label text generated always as (data ->> 'label') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.dispositions (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  finding text generated always as (data ->> 'finding') stored,
  item text generated always as (data ->> 'item') stored,
  reason text generated always as (data ->> 'reason') stored,
  reviewer text generated always as (data ->> 'reviewer') stored,
  date text generated always as (data ->> 'date') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.approval_records (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  role text generated always as (data ->> 'role') stored,
  name text generated always as (data ->> 'name') stored,
  date text generated always as (data ->> 'date') stored,
  revision text generated always as (data ->> 'revision') stored,
  checksum text generated always as (data ->> 'checksum') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.history (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  rev text generated always as (data ->> 'rev') stored,
  commit_id text generated always as (data ->> 'id') stored,
  author text generated always as (data ->> 'author') stored,
  date text generated always as (data ->> 'date') stored,
  request text generated always as (data ->> 'request') stored,
  message text generated always as (data ->> 'message') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.baselines (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  label text generated always as (data ->> 'label') stored,
  state text generated always as (data ->> 'state') stored,
  date text generated always as (data ->> 'date') stored,
  revision text generated always as (data ->> 'revision') stored,
  actor text generated always as (data ->> 'actor') stored,
  checksum text generated always as (data ->> 'checksum') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.last_changed (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  changed_by text generated always as (data ->> 'by') stored,
  changed_at text generated always as (data ->> 'at') stored,
  primary key (project_id, record, copy)
);

-- Lists inside records, unfolded for queries.
create view icd_expected.message_signals as
  select m.project_id, m.id as message_id, s.value #>> '{}' as signal_id, s.ordinality as place
  from icd_expected.messages m cross join lateral json_array_elements(case when json_typeof(m.data -> 'signalIds') = 'array' then m.data -> 'signalIds' else '[]' end) with ordinality as s;

create view icd_expected.routing as
  select r.project_id, r.record as message_id, d.key as device, d.value as role
  from icd_expected.message_roles r cross join lateral json_each_text(r.data) d;

create view icd_expected.ports as
  select d.project_id, d.id as device, p.value ->> 'name' as name, p.value ->> 'bus' as bus, p.value ->> 'role' as role, p.value ->> 'portId' as port_type
  from icd_expected.devices d cross join lateral json_array_elements(case when json_typeof(d.data -> 'ports') = 'array' then d.data -> 'ports' else '[]' end) with ordinality as p;

create view icd_expected.frames as
  select r.project_id, r.id as realization_id, r.message_id, r.bus, f.value ->> 'id' as id, f.value ->> 'label' as label, f.value ->> 'address' as address,
    (f.value ->> 'rateHz')::double precision as rate_hz, (f.value ->> 'payloadBytes')::double precision as payload_bytes, f.value as data
  from icd_expected.realizations r cross join lateral json_array_elements(case when json_typeof(r.data -> 'frames') = 'array' then r.data -> 'frames' else '[]' end) with ordinality as f;

create view icd_expected.frame_fields as
  select f.project_id, f.id as frame_id, x.value ->> 'name' as name, x.value ->> 'signalId' as signal_id, f.data -> 'layout' ->> 'unit' as unit,
    (x.value ->> 'start')::double precision as start, (x.value ->> 'len')::double precision as length
  from icd_expected.frames f cross join lateral json_array_elements(case when json_typeof(f.data -> 'layout' -> 'fields') = 'array' then f.data -> 'layout' -> 'fields' else '[]' end) with ordinality as x;

insert into icd_expected.meta (format) values (1);

alter table icd_expected.devices
  add column name text generated always as (data ->> 'name') stored,
  add column code text generated always as (data ->> 'code') stored;
alter table icd_expected.buses
  add column code text generated always as (data ->> 'code') stored;

create or replace view icd_expected.routing as
  select r.project_id, r.record as message_id, d.key as device, d.value as role,
    (select coalesce(x.name, x.id) from icd_expected.devices x
    where x.project_id = r.project_id and (x.id = case when d.key like 'id:%' then substr(d.key, 4) else d.key end or x.name = d.key)
    order by x.name = d.key, x.position, x.copy limit 1) as device_name
  from icd_expected.message_roles r cross join lateral json_each_text(r.data) d;

create or replace view icd_expected.ports as
  select d.project_id, d.id as device, p.value ->> 'name' as name, p.value ->> 'bus' as bus, p.value ->> 'role' as role, p.value ->> 'portId' as port_type,
    coalesce(d.name, d.id) as device_name,
    (select coalesce(x.name, x.id) from icd_expected.buses x
    where x.project_id = d.project_id and (x.id = case when (p.value ->> 'bus') like 'id:%' then substr((p.value ->> 'bus'), 4) else (p.value ->> 'bus') end or x.name = (p.value ->> 'bus'))
    order by x.name = (p.value ->> 'bus'), x.position, x.copy limit 1) as bus_name
  from icd_expected.devices d cross join lateral json_array_elements(case when json_typeof(d.data -> 'ports') = 'array' then d.data -> 'ports' else '[]' end) with ordinality as p;

create or replace view icd_expected.frames as
  select r.project_id, r.id as realization_id, r.message_id, r.bus, f.value ->> 'id' as id, f.value ->> 'label' as label, f.value ->> 'address' as address,
    (f.value ->> 'rateHz')::double precision as rate_hz, (f.value ->> 'payloadBytes')::double precision as payload_bytes, f.value as data,
    (select coalesce(x.name, x.id) from icd_expected.buses x
    where x.project_id = r.project_id and (x.id = case when r.bus like 'id:%' then substr(r.bus, 4) else r.bus end or x.name = r.bus)
    order by x.name = r.bus, x.position, x.copy limit 1) as bus_name
  from icd_expected.realizations r cross join lateral json_array_elements(case when json_typeof(r.data -> 'frames') = 'array' then r.data -> 'frames' else '[]' end) with ordinality as f;

update icd_expected.meta set format = 2;

alter table icd_expected.project_parts drop constraint project_parts_kind_check;
alter table icd_expected.project_parts add constraint project_parts_kind_check check (kind in ('value', 'list', 'map', 'revised'));
alter table icd_expected.messages
  add column definition_revision text generated always as (data ->> 'definition') stored,
  add column publisher text generated always as (data ->> 'publisher') stored;

-- One row for each revision. "data" holds the revision, and in "of" the definition or the interface it belongs to.
create table icd_expected.definition_revisions (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  definition text generated always as (data ->> 'of') stored,
  id text generated always as (data -> 'revision' ->> 'id') stored,
  label text generated always as (data -> 'revision' ->> 'label') stored,
  state text generated always as (data -> 'revision' ->> 'state') stored,
  name text generated always as (data -> 'revision' ->> 'name') stored,
  description text generated always as (data -> 'revision' ->> 'description') stored,
  subsystem_id text generated always as (data -> 'revision' ->> 'subsystemId') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.interface_revisions (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  interface text generated always as (data ->> 'of') stored,
  id text generated always as (data -> 'revision' ->> 'id') stored,
  label text generated always as (data -> 'revision' ->> 'label') stored,
  state text generated always as (data -> 'revision' ->> 'state') stored,
  name text generated always as (data -> 'revision' ->> 'name') stored,
  description text generated always as (data -> 'revision' ->> 'description') stored,
  primary key (project_id, record, copy)
);

create table icd_expected.subscriptions (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
  id text generated always as (data ->> 'id') stored,
  message_id text generated always as (data ->> 'messageId') stored,
  device text generated always as (data ->> 'device') stored,
  input text generated always as (data ->> 'input') stored,
  primary key (project_id, record, copy)
);
create index on icd_expected.definition_revisions (project_id, id);
create index on icd_expected.subscriptions (project_id, message_id);

-- What each message is called and holds, in both forms.
create view icd_expected.published_messages as
  select m.project_id, m.id, coalesce(d.name, m.name) as name, coalesce(d.subsystem_id, m.subsystem_id) as subsystem_id, coalesce(d.description, m.description) as description,
    m.publisher, m.definition_revision, coalesce(d.data -> 'revision', m.data) as content, m.position
  from icd_expected.messages m left join icd_expected.definition_revisions d on d.project_id = m.project_id and d.id = m.definition_revision and d.copy = 0;

create or replace view icd_expected.message_signals as
  select m.project_id, m.id as message_id, s.value #>> '{}' as signal_id, s.ordinality as place
  from icd_expected.published_messages m cross join lateral json_array_elements(case when json_typeof(m.content -> 'signalIds') = 'array' then m.content -> 'signalIds' else '[]' end) with ordinality as s;

create or replace view icd_expected.routing as
  select r.project_id, r.message_id, r.device, r.role, (select coalesce(x.name, x.id) from icd_expected.devices x
    where x.project_id = r.project_id and (x.id = case when r.device like 'id:%' then substr(r.device, 4) else r.device end or x.name = r.device)
    order by x.name = r.device, x.position, x.copy limit 1) as device_name
  from (
    select o.project_id, o.record as message_id, d.key as device, d.value as role from icd_expected.message_roles o cross join lateral json_each_text(o.data) d
    union all select m.project_id, m.id, m.publisher, 'P' from icd_expected.messages m where m.publisher is not null
    union all select m.project_id, m.id, x.value #>> '{}', 'P' from icd_expected.messages m cross join lateral json_array_elements(case when json_typeof(m.data -> 'publishersToSettle') = 'array' then m.data -> 'publishersToSettle' else '[]' end) with ordinality as x
    union all select s.project_id, s.message_id, s.device, 'S' from icd_expected.subscriptions s
    union all select u.project_id, x.value ->> 'messageId', x.value ->> 'device', x.value ->> 'role' from icd_expected.project_parts u cross join lateral json_array_elements(case when json_typeof(u.value) = 'array' then u.value else '[]' end) with ordinality as x
      where u.name = 'unplaced' and x.value ->> 'device' is not null
  ) r;

-- A frame as it is sent: what is set for this LRU, and otherwise what the definition says.
create or replace view icd_expected.frames as
  select f.project_id, f.realization_id, f.message_id, f.bus, f.data ->> 'id' as id, f.data ->> 'label' as label, f.data ->> 'address' as address,
    (f.data ->> 'rateHz')::double precision as rate_hz, (f.data ->> 'payloadBytes')::double precision as payload_bytes, f.data, (select coalesce(x.name, x.id) from icd_expected.buses x
    where x.project_id = f.project_id and (x.id = case when f.bus like 'id:%' then substr(f.bus, 4) else f.bus end or x.name = f.bus)
    order by x.name = f.bus, x.position, x.copy limit 1) as bus_name
  from (
    select r.project_id, r.id as realization_id, r.message_id, r.bus,
      case when x.value ->> 'of' is null then x.value else ((shared.value::jsonb || x.value::jsonb) - 'of')::json end as data
    from icd_expected.realizations r cross join lateral json_array_elements(case when json_typeof(r.data -> 'frames') = 'array' then r.data -> 'frames' else '[]' end) with ordinality as x
    left join lateral (
      select y.value from icd_expected.published_messages m cross join lateral json_array_elements(case when json_typeof(m.content -> 'encodings') = 'array' then m.content -> 'encodings' else '[]' end) with ordinality as e cross join lateral json_array_elements(case when json_typeof(e.value -> 'frames') = 'array' then e.value -> 'frames' else '[]' end) with ordinality as y
      where m.project_id = r.project_id and m.id = r.message_id and e.value ->> 'id' = r.data ->> 'encodingId' and y.value ->> 'id' = x.value ->> 'of' limit 1
    ) shared on true
  ) f where f.data is not null;

-- Whoever may use the messages may use what is new, so that nobody is shut out until rights are given again.
do $$
declare
  given record;
  added text;
begin
  for given in
    select a.privilege_type as what, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_class c cross join lateral aclexplode(c.relacl) a
    where c.oid = 'icd_expected.messages'::regclass and a.grantee <> c.relowner and a.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
  loop
    foreach added in array array['definition_revisions', 'interface_revisions', 'subscriptions', 'published_messages'] loop
      if added <> 'published_messages' or given.what = 'SELECT' then
        execute format('grant %s on icd_expected.%I to %s', given.what, added, given.whom);
      end if;
    end loop;
  end loop;
end $$;

update icd_expected.meta set format = 3;

create table icd_expected.integration_records (
  project_id bigint not null references icd_expected.projects (id) on delete cascade,
  kind text not null,
  id text not null,
  data json not null,
  primary key (project_id, kind, id)
);

-- Whoever may use the messages may use what is new, as with form 3.
do $$
declare
  given record;
begin
  for given in
    select a.privilege_type as what, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_class c cross join lateral aclexplode(c.relacl) a
    where c.oid = 'icd_expected.messages'::regclass and a.grantee <> c.relowner and a.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
  loop
    execute format('grant %s on icd_expected.integration_records to %s', given.what, given.whom);
  end loop;
end $$;

update icd_expected.meta set format = 4;

do $$
declare
  x text;
begin
  select coalesce('there is ' || a.x, 'missing is ' || b.x) into x from icd_governed.structure('icd_workbench') a (x) full join icd_governed.structure('icd_expected') b (x) using (x) where a.x is null or b.x is null order by a.x is null, 1 limit 1;
  if x is not null then raise exception 'The tables are not as ICD Workbench makes them: %. Somebody has changed them, and that could lead past the protection, or they are of a newer form than 4, which this script is for. Take the change back first. Nothing was changed.', x; end if;
  if (select format from icd_workbench.meta) is distinct from 4 then raise exception 'This script is for form 4 of the tables of ICD Workbench, and these have another. Nothing was changed.'; end if;
end $$;
drop schema icd_expected cascade;

-- One row: the form of this protection, numbered by itself, and what protect() left, to see whether that was changed since.
create table icd_governed.meta (
  only_row boolean primary key default true check (only_row),
  format integer not null,
  shape text not null default ''
);
insert into icd_governed.meta (format) values (1);

-- One row for each governed project: how it stands now. The events say how it came to that.
create table icd_governed.projects (
  project_id bigint primary key references icd_workbench.projects (id) on delete restrict,
  events bigint not null default 0,
  last_sum text not null default '',
  commit_no integer not null default 1,
  revision text not null,
  checksum text not null,
  policy_no integer not null default 1,
  required text[] not null check (cardinality(required) > 0 and array_position(required, null) is null and array_position(required, '') is null),
  self_approval boolean not null,
  decisions_no integer not null default 1
);

-- A right counts only while the name and the number of the login both fit. After a restore on another server they do not.
create table icd_governed.rights (
  project_id bigint not null references icd_governed.projects,
  login name not null,
  login_id oid not null,
  what text not null check (what in ('read', 'edit', 'review', 'release', 'manage')),
  role text not null default '' check ((what = 'review') = (role <> '')),
  primary key (project_id, login, what, role)
);

-- Commits, approvals, revocations, releases, policies, rights and refusals. "data" is the record. Rows are only ever added.
create table icd_governed.events (
  project_id bigint not null references icd_governed.projects,
  number bigint not null,
  data json not null,
  previous text not null,
  sum text not null,
  action text not null generated always as (data ->> 'action') stored,
  at text not null generated always as (data ->> 'at') stored,
  login text not null generated always as (data ->> 'login') stored,
  primary key (project_id, number)
);
create unique index on icd_governed.events (project_id, lower(data ->> 'label')) where data ->> 'action' = 'release';

-- What was refused to somebody with a right in the project. Beside the events and not among them: an event needs the project to itself until
-- the transaction ends, and whoever may do nothing could so keep everybody waiting. So nothing here refers to another table either. Rows
-- are only ever added. As they are in no sum, a change by an administrator does not show.
create table icd_governed.refused (
  project_id bigint not null,
  number bigint generated always as identity primary key,
  at text not null,
  login text not null,
  login_id bigint not null,
  signed_in text,
  tried text not null,
  why text not null
);
create index on icd_governed.refused (project_id, number);
create index on icd_governed.refused (project_id, login_id, at collate "C");

-- Who wrote to the working copy, until a commit holds all that is in it. One that leaves edits out leaves their authors here.
create table icd_governed.contributors (
  project_id bigint not null references icd_governed.projects,
  login_id oid not null,
  login name not null,
  primary key (project_id, login_id)
);

-- Who may do what ------------------------------------------------------------------------------

create function icd_governed.holds(p bigint, who name, who_id oid, wanted text, as_role text default null) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from icd_governed.rights r join pg_catalog.pg_roles a on a.oid = r.login_id and a.rolname = r.login
    where r.project_id = p and r.login = who and r.login_id = who_id
      and (wanted = 'read' or r.what = wanted and (wanted <> 'review' or r.role = as_role)))
$$;

-- session_user is the login. "set role" does not change it. system_user is null when the server asked for no proof of it.
create function icd_governed.may(p bigint, wanted text, as_role text default null) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select system_user is not null and icd_governed.holds(p, session_user, (select oid from pg_catalog.pg_roles where rolname = session_user), wanted, as_role)
$$;

-- The governed projects in which this login does not have a right. 'none' gives all of them.
create function icd_governed.shut(wanted text) returns bigint[]
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(array_agg(project_id), '{}') from icd_governed.projects where wanted = 'none' or icd_governed.may(project_id, wanted) is not true
$$;

-- Accounts that can get past the rules, or take on another account. They use a second account for work in a project.
create function icd_governed.above(who oid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select from pg_catalog.pg_roles a where a.oid = who and (a.rolsuper or a.rolbypassrls or a.rolcreaterole or a.rolreplication
    or exists (select from pg_catalog.pg_roles g where g.rolname in ('icd_owner', 'pg_execute_server_program', 'pg_write_server_files', 'pg_read_server_files') and pg_has_role(a.oid, g.oid, 'member'))
    or exists (select from pg_catalog.pg_database d where d.datname = current_database() and pg_has_role(a.oid, d.datdba, 'member'))))
$$;

-- Sums ------------------------------------------------------------------------------------------

create function icd_governed.sum_of(t text) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select encode(sha256(convert_to(t, 'UTF8')), 'hex')
$$;

-- The same text as canonical() in src/webview/lib/sha256.ts.
create function icd_governed.canonical(v json) returns text language plpgsql immutable as $$
begin
  case pg_catalog.json_typeof(v)
    when 'object' then return '{' || coalesce((select pg_catalog.string_agg(pg_catalog.to_json(key)::text || ':' || icd_governed.canonical(value), ',' order by key collate pg_catalog."C") from pg_catalog.json_each(v)), '') || '}';
    when 'array' then return '[' || coalesce((select pg_catalog.string_agg(icd_governed.canonical(value), ',' order by place) from pg_catalog.json_array_elements(v) with ordinality x (value, place)), '') || ']';
    when 'string' then return pg_catalog.to_json(v #>> '{}')::text;
    else return v::text;
  end case;
end $$;

create function icd_governed.checksum(v json) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select icd_governed.sum_of(icd_governed.canonical(v))
$$;

-- What the workbench can read. A record stays for good, so one that it cannot read would shut everybody out.
-- This is made from the checks of the program itself (src/storage/validate.ts): what is taken here, the program opens.
create function icd_governed.shapes() returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $$ select $shapes$
{
"closed": ["history","committed","baselines","baseline","baselineLabel","approvalRecords","dispositions","approvals","missingApprovals","oldNames"],
"needed": ["baselineLabel","baseline","nextRelease","approvals","commitDraft","history","baselines","signals","subsystems","messages","devices","buses","realizations","mappings","discreteLinks","connectors","connectorTypes","definitions","interfaces","subscriptions"],
"design": ["signals","subsystems","messages","devices","buses","realizations","mappings","discreteLinks","connectors","connectorTypes","samplingMethods","deviceTypes","busTypes","requirementIds","definitions","interfaces","subscriptions","unplaced"],
"tables": {
  "signals": {"table":"signals","form":"list"},
  "subsystems": {"table":"subsystems","form":"list"},
  "messages": {"table":"messages","form":"list"},
  "devices": {"table":"devices","form":"list"},
  "deviceTypes": {"table":"device_types","form":"list"},
  "buses": {"table":"buses","form":"list"},
  "busTypes": {"table":"bus_types","form":"list"},
  "realizations": {"table":"realizations","form":"list"},
  "roles": {"table":"message_roles","form":"map"},
  "definitions": {"table":"definition_revisions","form":"revised"},
  "interfaces": {"table":"interface_revisions","form":"revised"},
  "subscriptions": {"table":"subscriptions","form":"list"},
  "mappings": {"table":"software_mappings","form":"list"},
  "discreteLinks": {"table":"discrete_links","form":"list"},
  "connectors": {"table":"connectors","form":"list"},
  "connectorTypes": {"table":"connector_types","form":"list"},
  "samplingMethods": {"table":"sampling_methods","form":"list"},
  "dispositions": {"table":"dispositions","form":"list"},
  "approvalRecords": {"table":"approval_records","form":"list"},
  "history": {"table":"history","form":"list"},
  "baselines": {"table":"baselines","form":"list"},
  "lastChanged": {"table":"last_changed","form":"map"}
},
"parts": {
  "baselineLabel": "text",
  "baseline": "text",
  "nextRelease": "text",
  "approvals": {"list":"text"},
  "commitDraft": "text",
  "history": {"list":{"must":{"rev":"key","message":"text"},"may":{"format":"number","id":"key","parents":{"list":"key"},"design":"text","author":"text","date":"text","request":"text","items":{"list":"text"},"changes":{"list":{"must":{"path":{"list":"text"}},"may":{"before":"any","after":"any","prev":"text"}}}}}},
  "committed": {"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"same":"2"},"devices":{"same":"3"},"buses":{"same":"5"},"realizations":{"same":"6"},"mappings":{"same":"20"},"discreteLinks":{"same":"22"},"connectors":{"same":"23"},"connectorTypes":{"same":"24"},"definitions":{"same":"25"},"interfaces":{"same":"27"},"subscriptions":{"same":"28"}},"may":{"samplingMethods":{"same":"29"},"deviceTypes":{"same":"30"},"busTypes":{"same":"31"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},"unplaced":{"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}}}},
  "dispositions": {"list":{"must":{"finding":"key","item":"text","text":"text","evidence":"text","reason":"text","reviewer":"text","date":"text"},"may":{}}},
  "removedIds": {"map":"text"},
  "approvalRecords": {"list":{"must":{"role":"key","name":"text","date":"text","revision":"text","checksum":"text"},"may":{}}},
  "targets": {"list":{"same":"32"}},
  "signalBindings": {"list":{"same":"33"}},
  "configurations": {"list":{"same":"34"}},
  "integrationNewer": "number",
  "lastChanged": {"map":{"must":{"by":"text","at":"text"},"may":{"content":"text"}}},
  "missingApprovals": {"oneOf":["warn","block"]},
  "library": {"must":{"namespace":"key","supplier":"text"},"may":{}},
  "oldNames": {"must":{"devices":{"map":"key"},"buses":{"map":"key"}},"may":{}},
  "signals": {"list":{"must":{"id":"key","name":"text","type":{"oneOf":["float","bool","enum","uint"]}},"may":{"description":"text","unit":"text","range":"text","resolution":"text","min":"number","max":"number","rateHz":"number","onChange":"bool","latencyMs":"number","endToEndMs":"number","accuracy":"number","bandwidthHz":"number","maxRate":"number","enumValues":{"list":{"must":{"value":"number","name":"text","meaning":"text"},"may":{"reserved":"bool"}}},"owner":"text","validWhen":"text","staleAfter":"text","valueOnLoss":"text","positiveDirection":"text","requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"retiredBy":"text","replaces":"text","libraryIds":{"list":"key"}}}},
  "subsystems": {"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},
  "messages": {"list":{"must":{"id":"key","definition":"key"},"may":{"publisher":"key","output":"key","code":"text","publishersToSettle":{"list":"key"}}}},
  "devices": {"all":[{"same":"4"},{"list":{"must":{"ports":{"list":{"must":{"id":"key"},"may":{"aside":{"map":"any"}}}}},"may":{"interfaceRevision":"key","redundancy":{"must":{"group":"text","channel":"text"},"may":{}},"aside":{"map":"any"}}}}]},
  "buses": {"list":{"must":{"name":"key","id":"key","protocol":"key","kind":"text","settings":{"list":{"tuple":2}},"color":"text","fill":"text","diagram":{"must":{"kind":{"oneOf":["bar","link","stub"]}},"may":{"x":"number","y":"number","w":"number","route":{"oneOf":["over","straight"]}}}},"may":{"bitRate":"number","loadLimitPct":"number","draft":"bool"}}},
  "realizations": {"list":{"must":{"id":"key","messageId":"text","bus":"text","title":"text","frames":{"list":{"when":{"has":"of"},"then":{"must":{"id":"key","of":"key"},"may":{"label":"text","address":"text","payloadBytes":"number","rateHz":"number","signalIds":{"list":"text"},"layout":{"same":"7"},"priority":"number","jitterMs":"number","code":{"must":{},"may":{"name":"text","bytes":"number","icdId":"text"}}}},"else":{"same":"9"}}}},"may":{"port":"key","encodingId":"key","aside":{"map":"any"},"example":"bool","rateNote":"text","note":"text","unassignedLayout":{"same":"7"},"channels":{"same":"11"}}}},
  "mappings": {"all":[{"same":"21"},{"list":{"all":[{"must":{},"may":{"subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"unassigned":"any","aside":{"map":"any"}}},"path"]}}]},
  "discreteLinks": {"list":{"must":{"bus":"key","from":"text","to":"text","source":{"list":{"tuple":2}},"receiver":{"list":{"tuple":2}},"discretes":{"list":{"must":{"id":"key","name":"text","type":"text","activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]},"pins":"text","trueLabel":"text","falseLabel":"text"},"may":{}}}},"may":{}}},
  "connectors": {"list":{"must":{"dev":"key","ref":"key","type":"text","gender":{"oneOf":["pin","socket"]},"pins":{"map":{"tuple":5}}},"may":{}}},
  "connectorTypes": {"list":{"must":{"id":"key","label":"text","family":"text","standard":"text","shape":{"oneOf":["D","round","rect"]},"rows":{"list":"number"},"labels":{"oneOf":["numbers","letters","list"]}},"may":{"list":{"list":"text"}}}},
  "samplingMethods": {"list":{"must":{"id":"key","label":"text","summary":"text","delay":{"must":{"nominal":"number","worst":"number"},"may":{}},"error":{"must":{"order":"number","nominal":"number","worst":"number"},"may":{}}},"may":{}}},
  "deviceTypes": {"list":{"must":{"id":"key","name":"text","ports":{"list":{"must":{"id":"key","protocol":"key"},"may":{"variant":"text","direction":{"oneOf":["Transmit","Receive","Bidirectional"]},"rates":{"list":"number"},"electrical":"text","connectorPins":"text","capacity":"number","resource":"text"}}}},"may":{"manufacturer":"text","partNumber":"text","revision":"text","libraryIds":{"list":"key"}}}},
  "busTypes": {"list":{"must":{"name":"key","base":"key","settings":{"list":{"must":{"name":"key"},"may":{"unit":"text","value":"text","description":"text"}}},"color":"text","fill":"text"},"may":{"description":"text","maxPayloadBytes":"number","overheadBits":"number","bitsPerByte":"number","address":{"must":{"kind":{"oneOf":["number","text","none"]}},"may":{"noun":"text","max":"number"}}}}},
  "requirementIds": {"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},
  "definitions": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"encodings":{"list":{"must":{"id":"key","frames":{"list":{"same":"9"}}},"may":{"name":"text"}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"26"},"description":"text","status":"text"}}}},
  "interfaces": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","typeIds":{"list":"text"},"outputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"definition":"key","encodings":{"list":"text"},"configurable":{"list":{"oneOf":["address","rate","layout"]}}},"may":{}}},"inputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"name":"text","accepts":{"list":"text"}},"may":{}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"26"},"description":"text"}}}},
  "subscriptions": {"list":{"must":{"id":"key","messageId":"key","device":"key"},"may":{"input":"key","bindings":{"list":{"must":{"realizationId":"key","port":"key"},"may":{}}}}}},
  "unplaced": {"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}},
  "roles": {"map":{"map":{"oneOf":["P","S",""]}}}
},
"integration": {
  "target": {"same":"32"},
  "signalBinding": {"same":"33"},
  "configuration": {"same":"34"}
},
"validation": {
  "must": {"errors":"number","warnings":"number"},
  "may": {"unassessed":"number","accepted":"number","reopened":"number","decisions":{"same":"35"}}
},
"releases": {
  "now": {"must":{"label":"key","state":{"oneOf":["Released","Superseded"]}},"may":{"format":"number","date":"text","id":"text","revision":"text","actor":"text","checksum":"text","generator":"text","validation":{"same":"36"},"approvals":{"same":"37"},"snapshot":{"same":"39"}}},
  "before": {"must":{"label":"key","state":{"oneOf":["Released","Superseded"]}},"may":{"format":"number","date":"text","id":"text","revision":"text","actor":"text","checksum":"text","generator":"text","validation":{"same":"36"},"approvals":{"same":"37"},"snapshot":{"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"list":{"must":{"id":"key","name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}}},"may":{"description":"text","status":"text"}}},"devices":{"same":"4"},"buses":{"same":"5"},"realizations":{"list":{"must":{"id":"key","messageId":"text","bus":"text","title":"text","frames":{"list":{"same":"10"}}},"may":{"example":"bool","rateNote":"text","note":"text","unassignedLayout":{"same":"7"},"channels":{"same":"11"},"layout":{"same":"7"},"code":{"must":{"id":"text","bytes":"number"},"may":{"name":"text","icdId":"text"}}}}},"roles":{"map":{"map":{"oneOf":["P","S",""]}}},"mappings":{"same":"21"},"discreteLinks":{"same":"22"},"connectors":{"same":"23"},"connectorTypes":{"same":"24"}},"may":{"samplingMethods":{"same":"29"},"deviceTypes":{"same":"30"},"busTypes":{"same":"31"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}}}}}}
},
"again": {
  "1": {"list":{"must":{"id":"key","name":"text","type":{"oneOf":["float","bool","enum","uint"]}},"may":{"description":"text","unit":"text","range":"text","resolution":"text","min":"number","max":"number","rateHz":"number","onChange":"bool","latencyMs":"number","endToEndMs":"number","accuracy":"number","bandwidthHz":"number","maxRate":"number","enumValues":{"list":{"must":{"value":"number","name":"text","meaning":"text"},"may":{"reserved":"bool"}}},"owner":"text","validWhen":"text","staleAfter":"text","valueOnLoss":"text","positiveDirection":"text","requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"retiredBy":"text","replaces":"text","libraryIds":{"list":"key"}}}},
  "2": {"list":{"must":{"id":"key","definition":"key"},"may":{"publisher":"key","output":"key","code":"text","publishersToSettle":{"list":"key"}}}},
  "3": {"all":[{"same":"4"},{"list":{"must":{"ports":{"list":{"must":{"id":"key"},"may":{"aside":{"map":"any"}}}}},"may":{"interfaceRevision":"key","redundancy":{"must":{"group":"text","channel":"text"},"may":{}},"aside":{"map":"any"}}}}]},
  "4": {"list":{"all":[{"when":{"like":{"id":"^ICD-DEV-[0-9]+$"}},"then":{"when":{"has":"name"},"then":{"must":{"name":"key"},"may":{"code":"text"}},"else":"any"},"else":"any"},{"must":{"id":"key","title":"text","ports":{"list":{"must":{"name":"text","bus":"text"},"may":{"role":{"oneOf":["Transmitter","Receiver"]},"portId":"text"}}},"diagram":{"must":{"x":"number","y":"number"},"may":{}}},"may":{"subsystemId":"text","typeId":"text","supplier":"text","hardwarePart":"text","softwarePart":"text","assuranceLevel":"text","power":{"map":"text"},"sampling":{"must":{"method":"text"},"may":{"rateHz":"number"}}}}]}},
  "5": {"list":{"must":{"name":"key","id":"key","protocol":"key","kind":"text","settings":{"list":{"tuple":2}},"color":"text","fill":"text","diagram":{"must":{"kind":{"oneOf":["bar","link","stub"]}},"may":{"x":"number","y":"number","w":"number","route":{"oneOf":["over","straight"]}}}},"may":{"bitRate":"number","loadLimitPct":"number","draft":"bool"}}},
  "6": {"list":{"must":{"id":"key","messageId":"text","bus":"text","title":"text","frames":{"list":{"when":{"has":"of"},"then":{"must":{"id":"key","of":"key"},"may":{"label":"text","address":"text","payloadBytes":"number","rateHz":"number","signalIds":{"list":"text"},"layout":{"same":"7"},"priority":"number","jitterMs":"number","code":{"must":{},"may":{"name":"text","bytes":"number","icdId":"text"}}}},"else":{"same":"9"}}}},"may":{"port":"key","encodingId":"key","aside":{"map":"any"},"example":"bool","rateNote":"text","note":"text","unassignedLayout":{"same":"7"},"channels":{"same":"11"}}}},
  "7": {"must":{"unit":{"oneOf":["bit","byte"]},"total":"number","perRow":"number","major":"number","reversed":"bool","origin":"number","colLeft":"text","colRight":"text","tickNote":"text","fields":{"list":{"must":{"tag":"text","name":"text","start":"number","len":"number","color":"text","detail":"text"},"may":{"signalId":"text","code":{"when":"list","then":{"list":{"same":"8"}},"else":{"same":"8"}}}}}},"may":{"frame":"text","byteOrder":{"oneOf":["little","big"]},"bitNumbering":{"oneOf":["lsb0","msb0"]}}},
  "8": {"must":{"name":"text","value":"text","raw":"text"},"may":{"unit":"text","scale":"number","offset":"number","startBit":"number","bitLength":"number","signalId":"text","invalid":{"list":"number"},"reserved":{"list":{"must":{"from":"number","to":"number"},"may":{}}}}},
  "9": {"all":[{"same":"10"},{"must":{"id":"key"},"may":{}}]},
  "10": {"must":{"rateHz":"number"},"may":{"id":"key","label":"text","address":"text","payloadBytes":"number","signalIds":{"list":"text"},"layout":{"same":"7"},"code":{"must":{},"may":{"name":"text","bytes":"number","icdId":"text"}},"priority":"number","jitterMs":"number"}},
  "11": {"list":{"must":{"id":"key","signalId":"text","quantity":{"oneOf":["voltage","current"]},"source":{"must":{"device":"key","kind":{"oneOf":["converter","direct"]},"wiring":{"oneOf":["single-ended","differential"]}},"may":{"port":"text","description":"text","converter":{"same":"12"},"range":{"must":{"low":"number","high":"number"},"may":{}},"impedanceOhm":{"same":"13"},"errors":{"same":"14"},"filter":{"same":"17"},"pins":{"same":"19"},"responseMs":{"same":"18"},"updateRateHz":"number","transferMs":{"same":"18"},"convertMs":{"same":"18"},"settleMs":{"same":"18"},"clamp":"bool","unpowered":{"oneOf":["zero","open"]},"complianceV":{"same":"13"}}},"receivers":{"list":{"must":{"device":"key","kind":{"oneOf":["converter","direct"]},"wiring":{"oneOf":["single-ended","differential"]}},"may":{"port":"text","description":"text","converter":{"same":"12"},"range":{"must":{"low":"number","high":"number"},"may":{}},"impedanceOhm":{"same":"13"},"errors":{"same":"14"},"filter":{"same":"17"},"pins":{"same":"19"},"responseMs":{"same":"18"},"sampleRateHz":"number","trigger":{"oneOf":["free-running","software"]},"channelsInScan":"number","muxMs":{"same":"18"},"acquireMs":{"same":"18"},"convertMs":{"same":"18"},"transferMs":{"same":"18"},"senseOhm":{"same":"13"},"openInput":{"oneOf":["low","high","floating"]},"invalidBelow":"number","invalidAbove":"number","onInvalid":"text"}}}},"may":{"description":"text","scaling":{"must":{"engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}},"cable":{"must":{},"may":{"description":"text","resistanceOhm":{"same":"13"}}},"code":{"must":{},"may":{"name":"text"}}}}},
  "12": {"must":{"bits":"number","coding":{"oneOf":["unsigned","twos-complement"]}},"may":{"description":"text"}},
  "13": {"must":{"value":"number","basis":{"oneOf":["datasheet","measured","assumed"]}},"may":{"ref":"text"}},
  "14": {"must":{},"may":{"offset":{"same":"15"},"gain":{"same":"15"},"linearity":{"same":"15"},"dnl":{"same":"15"},"reference":{"same":"15"},"noise":{"same":"15"},"offsetDrift":{"same":"16"},"gainDrift":{"same":"16"},"referenceDrift":{"same":"16"},"tempC":{"must":{"min":"number","max":"number","statedAt":"number"},"may":{}},"enob":{"same":"13"}}},
  "15": {"must":{"value":"number","basis":{"oneOf":["datasheet","measured","assumed"]},"unit":{"oneOf":["LSB","%FS","ppmFS","abs"]}},"may":{"ref":"text"}},
  "16": {"must":{"value":"number","basis":{"oneOf":["datasheet","measured","assumed"]},"unit":{"oneOf":["LSB/°C","ppmFS/°C","abs/°C"]}},"may":{"ref":"text"}},
  "17": {"must":{"response":{"oneOf":["none","butterworth","other"]}},"may":{"order":"number","cutoffHz":{"same":"13"},"delayMs":{"same":"18"},"requiredRejectionDb":{"same":"13"}}},
  "18": {"must":{"worst":"number","basis":{"oneOf":["datasheet","measured","assumed"]}},"may":{"nominal":"number","ref":"text"}},
  "19": {"must":{"connector":"text","high":"text"},"may":{"low":"text","shield":"text"}},
  "20": {"all":[{"same":"21"},{"list":{"all":[{"must":{},"may":{"subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"unassigned":"any","aside":{"map":"any"}}},"path"]}}]},
  "21": {"list":{"must":{"device":"key","signalId":"key","variable":"text","type":"text","requirement":"text"},"may":{"simulation":"text","unit":"text"}}},
  "22": {"list":{"must":{"bus":"key","from":"text","to":"text","source":{"list":{"tuple":2}},"receiver":{"list":{"tuple":2}},"discretes":{"list":{"must":{"id":"key","name":"text","type":"text","activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]},"pins":"text","trueLabel":"text","falseLabel":"text"},"may":{}}}},"may":{}}},
  "23": {"list":{"must":{"dev":"key","ref":"key","type":"text","gender":{"oneOf":["pin","socket"]},"pins":{"map":{"tuple":5}}},"may":{}}},
  "24": {"list":{"must":{"id":"key","label":"text","family":"text","standard":"text","shape":{"oneOf":["D","round","rect"]},"rows":{"list":"number"},"labels":{"oneOf":["numbers","letters","list"]}},"may":{"list":{"list":"text"}}}},
  "25": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"encodings":{"list":{"must":{"id":"key","frames":{"list":{"same":"9"}}},"may":{"name":"text"}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"26"},"description":"text","status":"text"}}}},
  "26": {"must":{"id":"key","label":"text","supplier":"text","hash":"text"},"may":{"source":"text"}},
  "27": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","typeIds":{"list":"text"},"outputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"definition":"key","encodings":{"list":"text"},"configurable":{"list":{"oneOf":["address","rate","layout"]}}},"may":{}}},"inputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"name":"text","accepts":{"list":"text"}},"may":{}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"26"},"description":"text"}}}},
  "28": {"list":{"must":{"id":"key","messageId":"key","device":"key"},"may":{"input":"key","bindings":{"list":{"must":{"realizationId":"key","port":"key"},"may":{}}}}}},
  "29": {"list":{"must":{"id":"key","label":"text","summary":"text","delay":{"must":{"nominal":"number","worst":"number"},"may":{}},"error":{"must":{"order":"number","nominal":"number","worst":"number"},"may":{}}},"may":{}}},
  "30": {"list":{"must":{"id":"key","name":"text","ports":{"list":{"must":{"id":"key","protocol":"key"},"may":{"variant":"text","direction":{"oneOf":["Transmit","Receive","Bidirectional"]},"rates":{"list":"number"},"electrical":"text","connectorPins":"text","capacity":"number","resource":"text"}}}},"may":{"manufacturer":"text","partNumber":"text","revision":"text","libraryIds":{"list":"key"}}}},
  "31": {"list":{"must":{"name":"key","base":"key","settings":{"list":{"must":{"name":"key"},"may":{"unit":"text","value":"text","description":"text"}}},"color":"text","fill":"text"},"may":{"description":"text","maxPayloadBytes":"number","overheadBits":"number","bitsPerByte":"number","address":{"must":{"kind":{"oneOf":["number","text","none"]}},"may":{"noun":"text","max":"number"}}}}},
  "32": {"when":{"like":{"id":"^ICD-TGT-000[12]$"}},"then":{"must":{"id":{"like":"^ICD-TGT-[0-9]+$"}},"may":{"key":"text","name":"text","kind":{"oneOf":["software","observer"]},"names":{"oneOf":["lru","target"]},"place":"number","description":"text","adapter":"text","retired":"bool"}},"else":{"must":{"id":{"like":"^ICD-TGT-[0-9]+$"},"key":"text","name":"text","kind":{"oneOf":["software","observer"]},"names":{"oneOf":["lru","target"]},"place":"number"},"may":{"description":"text","adapter":"text","retired":"bool"}}},
  "33": {"all":[{"must":{"id":{"like":"^ICD-BND-[0-9]+$"},"target":{"like":"^ICD-TGT-[0-9]+$"},"device":{"like":"^ICD-DEV-[0-9]+$"},"path":"key"},"may":{"subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"signalId":"key","unassigned":"any","discreteId":"key","field":{"oneOf":["value"]},"type":"text","unit":"text","conversion":{"must":{"scale":"number","offset":"number"},"may":{}},"requirement":"text","note":"text","optional":"bool","point":{"oneOf":["variable","wire"]},"via":"text","sample":{"when":{"text":"update"},"then":"any","else":{"must":{"rateHz":"number"},"may":{}}},"alternates":{"list":"text"}}},"subject",{"when":{"has":"discreteId"},"then":"any","else":"path"}]},
  "34": {"must":{"id":{"like":"^ICD-CFG-[0-9]+$"},"name":"text","default":"key","lrus":{"map":"key"}},"may":{"observers":{"list":"key"}}},
  "35": {"list":{"must":{"finding":"key","item":"text","text":"text","evidence":"text","reason":"text","reviewer":"text","date":"text"},"may":{}}},
  "36": {"must":{"errors":"number","warnings":"number"},"may":{"unassessed":"number","accepted":"number","reopened":"number","decisions":{"same":"35"}}},
  "37": {"must":{"given":{"same":"38"},"missing":{"list":"text"}},"may":{}},
  "38": {"list":{"must":{"role":"key","name":"text","date":"text","revision":"text","checksum":"text"},"may":{}}},
  "39": {"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"same":"2"},"devices":{"same":"3"},"buses":{"same":"5"},"realizations":{"same":"6"},"mappings":{"same":"20"},"discreteLinks":{"same":"22"},"connectors":{"same":"23"},"connectorTypes":{"same":"24"},"definitions":{"same":"25"},"interfaces":{"same":"27"},"subscriptions":{"same":"28"}},"may":{"samplingMethods":{"same":"29"},"deviceTypes":{"same":"30"},"busTypes":{"same":"31"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},"unplaced":{"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}}}}
}
}
$shapes$::jsonb $$;

-- Whether a value has a shape. Has no path of its own, as that would be set again for each value: only functions that have one call it.
create function icd_governed.fits(v jsonb, s jsonb) returns boolean language plpgsql immutable as $$
declare
  w jsonb;
begin
  if pg_catalog.jsonb_typeof(s) = 'string' then
    return case s #>> '{}' when 'any' then true when 'text' then pg_catalog.jsonb_typeof(v) = 'string' when 'key' then pg_catalog.jsonb_typeof(v) = 'string' and v <> '""'
      when 'number' then pg_catalog.jsonb_typeof(v) = 'number' when 'bool' then pg_catalog.jsonb_typeof(v) = 'boolean'
      when 'path' then pg_catalog.jsonb_typeof(v) is distinct from 'object' or coalesce(v -> 'unassigned', 'true') = 'true' and not (v -> 'unassigned' is not null and v -> 'frameId' is not null)
        and (v -> 'port' is null or v -> 'frameId' is not null and v -> 'subscriptionId' is not null) and (v -> 'frameId' is null or v -> 'subscriptionId' is null or v -> 'port' is not null)
      when 'subject' then pg_catalog.jsonb_typeof(v) is distinct from 'object' or case when v -> 'discreteId' is null then icd_governed.fits(v -> 'signalId', '"key"')
        else coalesce(v -> 'signalId', v -> 'subscriptionId', v -> 'frameId', v -> 'port', v -> 'unassigned') is null end
    end is true;
  elsif s -> 'same' is not null then
    return icd_governed.fits(v, icd_governed.shapes() -> 'again' -> (s ->> 'same'));
  elsif s -> 'all' is not null then
    return not exists (select from pg_catalog.jsonb_array_elements(s -> 'all') x where not icd_governed.fits(v, x));
  elsif s -> 'when' is not null then
    w := s -> 'when';
    return icd_governed.fits(v, case when case
      when w = '"list"' then pg_catalog.jsonb_typeof(v) = 'array'
      when w -> 'text' is not null then v = w -> 'text'
      when pg_catalog.jsonb_typeof(v) is distinct from 'object' then false
      when w -> 'has' is not null then v -> (w ->> 'has') is not null
      else not exists (select from pg_catalog.jsonb_each_text(w -> 'like') x where (pg_catalog.jsonb_typeof(v -> x.key) = 'string' and v ->> x.key ~ x.value) is not true) end then s -> 'then' else s -> 'else' end);
  elsif v is null then return false;
  elsif s -> 'must' is not null then
    -- The plain ones are looked at in place: a call for each value takes several times as long.
    return pg_catalog.jsonb_typeof(v) = 'object' and not exists (
      select from (select v -> f.key as x, f.value as s from pg_catalog.jsonb_each(s -> 'must') f union all select v -> f.key, f.value from pg_catalog.jsonb_each(s -> 'may') f where v -> f.key is not null) f
      where case f.s when '"any"' then false when '"text"' then pg_catalog.jsonb_typeof(f.x) is distinct from 'string' when '"key"' then pg_catalog.jsonb_typeof(f.x) is distinct from 'string' or f.x = '""'
        when '"number"' then pg_catalog.jsonb_typeof(f.x) is distinct from 'number' when '"bool"' then pg_catalog.jsonb_typeof(f.x) is distinct from 'boolean' else not icd_governed.fits(f.x, f.s) end);
  elsif s -> 'list' is not null then
    if pg_catalog.jsonb_typeof(v) <> 'array' then return false; end if;
    return case when s -> 'list' in ('"text"', '"key"') then not exists (select from pg_catalog.jsonb_array_elements(v) x where pg_catalog.jsonb_typeof(x) <> 'string' or s -> 'list' = '"key"' and x = '""')
      else not exists (select from pg_catalog.jsonb_array_elements(v) x where not icd_governed.fits(x, s -> 'list')) end;
  elsif s -> 'map' is not null then
    if pg_catalog.jsonb_typeof(v) <> 'object' then return false; end if;
    return not exists (select from pg_catalog.jsonb_each(v) x where not icd_governed.fits(x.value, s -> 'map'));
  elsif s -> 'tuple' is not null then
    if pg_catalog.jsonb_typeof(v) <> 'array' then return false; end if;
    return pg_catalog.jsonb_array_length(v) = (s ->> 'tuple')::pg_catalog.int4 and not exists (select from pg_catalog.jsonb_array_elements(v) x where pg_catalog.jsonb_typeof(x) <> 'string');
  elsif s -> 'revised' is not null then
    if not icd_governed.fits(v, '{"must":{"id":"key","revisions":{"list":"any"}},"may":{}}') then return false; end if;
    return v -> 'revisions' <> '[]' and v - 'id' - 'revisions' = '{}' and icd_governed.fits(v -> 'revisions', pg_catalog.jsonb_build_object('list', s -> 'revised'));
  elsif s -> 'oneOf' is not null then return pg_catalog.jsonb_typeof(v) = 'string' and s -> 'oneOf' @> v;
  elsif s -> 'like' is not null then return pg_catalog.jsonb_typeof(v) = 'string' and v #>> '{}' ~ (s ->> 'like');
  elsif s -> 'is' is not null then return v = s -> 'is';
  end if;
  return false;
end $$;

-- What holds for any value that is kept: a key only once, as the sum would count both and the program takes the last, no number or text
-- that the program could not hold, and no more than 64 levels, as from some thousand on the program could not take it apart.
create function icd_governed.sound(v json) returns boolean language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  return v is not null and v::text is json with unique keys and not jsonb_path_exists(v::jsonb, 'strict $.**{64 to last}')
    and not jsonb_path_exists(v::jsonb, '$.** ? (@.type() == "number" && (@ > 1.7976931348623157e308 || @ < -1.7976931348623157e308))');
exception when others then return false;
end $$;
-- Only for a refusal to say so.
create function icd_governed.too_deep(v json) returns boolean language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  return coalesce(jsonb_path_exists(v::jsonb, 'strict $.**{64 to last}'), false);
exception when statement_too_complex then return true; when others then return false;
end $$;
-- The same as sound(), and that it has its shape.
create function icd_governed.readable(v json, s jsonb) returns boolean language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  return v is not null and s is not null and v::text is json with unique keys and not jsonb_path_exists(v::jsonb, 'strict $.**{64 to last}')
    and not jsonb_path_exists(v::jsonb, '$.** ? (@.type() == "number" && (@ > 1.7976931348623157e308 || @ < -1.7976931348623157e308))') and icd_governed.fits(v::jsonb, s);
exception when others then return false;
end $$;

create function icd_governed.is_design(v json) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select icd_governed.readable(v, icd_governed.shapes() -> 'parts' -> 'committed')
$$;

-- Text that people tell apart by looking at it: no control characters, no space but the plain one, nothing that is not seen. Letters of
-- two alphabets that look alike are not found out.
create function icd_governed.visible(t text) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(t, '') <> '' and t = btrim(t) and t !~ E'[\\u0001-\\u001f\\u007f-\\u00a0\\u00ad\\u034f\\u061c\\u115f-\\u1160\\u1680\\u17b4-\\u17b5\\u180b-\\u180f\\u2000-\\u200f\\u2028-\\u202f\\u205f-\\u206f\\u2800\\u3000\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff0-\\ufffc\\U0001d173-\\U0001d17a\\U000e0000-\\U000e0fff]'
$$;
-- Text without a single character that people see.
create function icd_governed.blank(t text) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(regexp_replace(t, E'[ \\u0001-\\u001f\\u007f-\\u00a0\\u00ad\\u034f\\u061c\\u115f-\\u1160\\u1680\\u17b4-\\u17b5\\u180b-\\u180f\\u2000-\\u200f\\u2028-\\u202f\\u205f-\\u206f\\u2800\\u3000\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff0-\\ufffc\\U0001d173-\\U0001d17a\\U000e0000-\\U000e0fff]', '', 'g'), '') = ''
$$;
-- The same for two texts that are written differently and look the same: capitals, full-width letters, several spaces.
create function icd_governed.look(t text) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select lower(normalize(regexp_replace(btrim(t), ' +', ' ', 'g'), NFKC))
$$;
create function icd_governed.are_roles(roles text[]) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(cardinality(roles), 0) > 0 and cardinality(roles) <= 50 and not exists (select from unnest(roles) r where not icd_governed.visible(r) or length(r) > 200) and (select count(distinct icd_governed.look(r)) from unnest(roles) r) = cardinality(roles)
$$;

-- A record with the account that is signed in and the time of the server, whatever it said itself.
create function icd_governed.signed(v json, who text, at text) returns json language sql stable set search_path = pg_catalog, pg_temp as $$
  select json_object_agg(key, value order by n) from (
    select key, value, n from json_each(v) with ordinality x (key, value, n) where key not in (who, at)
    union all select who, to_json(session_user::text), 1000001
    union all select at, to_json(to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), 1000002) x
$$;

-- The design in the working copy, put together as the workbench does.
create function icd_governed.working(p bigint) returns json language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  t record;
  part json;
  whole text := '';
begin
  for t in select x.name, x.kind, x.value, icd_governed.shapes() -> 'tables' -> x.name ->> 'table' as held from icd_workbench.project_parts x where x.project_id = p and icd_governed.shapes() -> 'design' @> to_jsonb(x.name) loop
    if t.kind = 'value' then part := t.value;
    elsif t.kind = 'list' then
      execute format('select coalesce(json_agg(data order by position, record collate "C", copy), ''[]'') from icd_workbench.%I where project_id = $1', t.held) into part using p;
    elsif t.kind = 'revised' then
      execute format($q$select coalesce(json_agg(json_build_object('id', id, 'revisions', revisions) order by first), '[]') from (
        select id, json_agg(revision order by n) as revisions, min(n) as first from (
          select data ->> 'of' as id, data -> 'revision' as revision, n, n - row_number() over (partition by data ->> 'of' order by n) as run
          from (select data, row_number() over (order by position, record collate "C", copy) as n from icd_workbench.%I where project_id = $1) x) x group by id, run) x$q$, t.held) into part using p;
    else return null;
    end if;
    whole := whole || ',' || to_json(t.name)::text || ':' || part::text;
  end loop;
  return ('{' || substr(whole, 2) || '}')::json;
end $$;

-- An LRU that is in the working copy twice. The workbench cannot tell which of the two is meant, and opens nothing.
create function icd_governed.twice(p bigint) returns text language sql stable set search_path = pg_catalog, pg_temp as $$
  select data ->> 'id' from icd_workbench.devices where project_id = p group by data ->> 'id' having count(*) > 1 limit 1
$$;

-- The first thing in a project that the workbench could not read, in words, or null. A record of an ordinary project can have been written
-- by anybody, and once the project is governed nobody could take it out again.
create function icd_governed.unreadable(p bigint) returns text language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  known jsonb := icd_governed.shapes();
  t record;
  bad text;
begin
  select format('the part "%s" of the project', x.name) into bad from icd_workbench.project_parts x where x.project_id = p and not case x.kind when 'value' then known -> 'parts' -> x.name is null and icd_governed.sound(x.value) or icd_governed.readable(x.value, known -> 'parts' -> x.name)
          else x.kind is not distinct from known -> 'tables' -> x.name ->> 'form' end limit 1;
  if bad is not null then return bad; end if;
  for t in select k.key, k.value ->> 'table' as held, k.value ->> 'form' as form from jsonb_each(known -> 'tables') k order by k.key loop
    -- The name of a release is in its row twice. A place far out would leave no room before it for the next one.
    execute format($q$select x.record from icd_workbench.%I x cross join (select $2 as key, $3 as form) t cross join (select $4 as known) k where x.project_id = $1
      and not (abs(x.position) < 1e15 and case when t.key = 'baselines' then x.record is not distinct from x.data ->> 'label'
        and icd_governed.readable(x.data, known -> 'releases' -> case when json_typeof(x.data -> 'format') = 'number' and (x.data ->> 'format')::numeric >= 4 then 'now' else 'before' end) else icd_governed.readable(case t.form when 'map' then json_build_object(x.record, x.data) when 'revised' then json_build_array(json_build_object('id', x.data -> 'of', 'revisions', json_build_array(x.data -> 'revision'))) else json_build_array(x.data) end, known -> 'parts' -> t.key) end) order by x.record limit 1$q$, t.held)
      into bad using p, t.key, t.form, known;
    if bad is not null then return format('the row "%s" of the table %s', bad, t.held); end if;
  end loop;
  select format('the row "%s" of the table integration_records', x.id) into bad from icd_workbench.integration_records x where x.project_id = p and not case x.kind
        when 'format' then coalesce(x.data ->> 'format' ~ '^[1-9][0-9]{0,8}$' and json_typeof(x.data -> 'format') = 'number' and (x.data ->> 'format')::integer <= 2 and icd_governed.sound(x.data), false)
        else known -> 'integration' -> x.kind is null and icd_governed.sound(x.data) or x.data ->> 'id' is not distinct from x.id and icd_governed.readable(x.data, known -> 'integration' -> x.kind) end limit 1;
  if bad is not null then return bad; end if;
  -- One that a release could name and would not find.
  select format('the row "%s" of the table dispositions', x.record) into bad from icd_workbench.dispositions x where x.project_id = p and (x.record is distinct from x.data ->> 'finding'
    or x.copy <> 0 and not exists (select from icd_workbench.dispositions y where y.project_id = p and y.record = x.record and y.copy = 0)) limit 1;
  if bad is not null then return bad; end if;
  bad := icd_governed.twice(p);
  return case when bad is not null then format('the LRU "%s", which is there twice, in the table devices', bad) end;
end $$;

-- What the functions below share. Nobody but they may use these ---------------------------------

-- Locks the project. Every action changes this row, so one that began before another ended is turned away and starts over.
-- The row of the workbench comes first, as a save has it already when it gets here.
create function icd_governed.take(p bigint) returns icd_governed.projects language sql set search_path = pg_catalog, pg_temp as $$
  select from icd_workbench.projects where id = p for share;
  update icd_governed.projects set events = events + 1 where project_id = p returning *
$$;
-- Only for an account with a right in the project: nobody else holds it up, or adds to its events.
create function icd_governed.enter(p bigint) returns icd_governed.projects language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
begin
  if icd_governed.may(p, 'read') then select * into s from icd_governed.take(p); end if;
  return s;
end $$;

create function icd_governed.record(p bigint, what text, more json) returns bigint language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  body json;
  next_sum text;
begin
  select * into strict s from icd_governed.projects where project_id = p;
  select row_to_json(x) into body from (select p as project, s.events as number, to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
    session_user as login, (select oid::bigint from pg_catalog.pg_roles where rolname = session_user) as "loginId", system_user as "signedIn", what as action) x;
  body := (rtrim(body::text, '}') || ',' || ltrim(more::text, '{'))::json;
  next_sum := icd_governed.sum_of(s.last_sum || body::text);
  insert into icd_governed.events (project_id, number, data, previous, sum) values (p, s.events, body, s.last_sum, next_sum);
  update icd_governed.projects set last_sum = next_sum where project_id = p;
  return s.events;
end $$;

-- Ends an act. What it did is undone, and with it the lock on the project, so that a refusal holds nobody up. See refused_act().
create function icd_governed.refuse(why text) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  raise exception using errcode = 'ICD01', message = why;
end $$;
-- An error would undo the record of the attempt, so a refusal is an answer.
create function icd_governed.refused_act(p bigint, what text, reason text) returns json language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  -- At most 60 of an account within a minute, so that nobody buries those of others. The answer is the same either way.
  insert into icd_governed.refused (project_id, at, login, login_id, signed_in, tried, why)
    select p, to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), a.rolname, a.oid::bigint, system_user, what, reason || case when n.n = 59 then ' (Further refusals of this account within a minute are not written down.)' else '' end
    from pg_catalog.pg_roles a cross join lateral (select count(*) as n from icd_governed.refused r where r.project_id = p and r.login_id = a.oid::bigint
      and r.at collate "C" > to_char((clock_timestamp() - interval '1 minute') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) n
    where a.rolname = session_user and n.n < 60;
  return json_build_object('ok', false, 'why', case when icd_governed.may(p, 'read') then reason else 'There is no such project for this account.' end);
end $$;

create function icd_governed.put_part(p bigint, part text, v json) returns void language sql set search_path = pg_catalog, pg_temp as $$
  insert into icd_workbench.project_parts (project_id, name, kind, value) values (p, part, 'value', v)
  on conflict (project_id, name) do update set kind = 'value', value = excluded.value
$$;

-- Whether a login wrote any of what the next release would add, the newest commit in any case.
create function icd_governed.is_author(p bigint, who oid) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from icd_governed.events e, icd_governed.projects s
    where e.project_id = p and s.project_id = p and e.action = 'commit'
      and ((e.data ->> 'commit')::integer = s.commit_no
        or (e.data ->> 'commit')::integer > coalesce((select max((r.data ->> 'commit')::integer) from icd_governed.events r where r.project_id = p and r.action = 'release'), 0))
      -- By its number, as it may have another name now, and by its name, as somebody may have made the account anew.
      and exists (select from json_array_elements(e.data -> 'authors') x where (x ->> 'loginId')::bigint = who::bigint or x ->> 'login' = (select a.rolname::text from pg_catalog.pg_roles a where a.oid = who)))
$$;

-- The approvals that count now.
create function icd_governed.counting(p bigint) returns table (role text, number bigint, data json)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select e.data ->> 'role', e.number, e.data
  from icd_governed.events e join icd_governed.projects s on s.project_id = e.project_id
  where e.project_id = p and e.action = 'approve' and icd_governed.may(p, 'read')
    and (e.data ->> 'commit')::integer = s.commit_no and (e.data ->> 'policy')::integer = s.policy_no and (e.data ->> 'decisions')::integer = s.decisions_no
    and e.data ->> 'checksum' = s.checksum and e.data ->> 'role' = any (s.required)
    and icd_governed.holds(p, e.login::name, (e.data ->> 'loginId')::oid, 'review', e.data ->> 'role')
    and (s.self_approval or not icd_governed.is_author(p, (e.data ->> 'loginId')::oid))
    and not exists (select from icd_governed.events r where r.project_id = p and r.action = 'revoke' and (r.data ->> 'approval')::bigint = e.number)
$$;

-- All that the protection rests on, as one sum: the tables, triggers, rules, policies and functions, and who may call them.
create function icd_governed.shape() returns text
language sql stable security definer set search_path = pg_catalog, pg_temp set quote_all_identifiers = off as $$
  with spaces as (select oid from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed')),
  parts as (
    select 'trigger ' || t.tgenabled::text || pg_get_triggerdef(t.oid) as x from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid where c.relnamespace in (select oid from spaces) and not t.tgisinternal
    union all select format('rule %s %s', c.relname, r.rulename) from pg_catalog.pg_rewrite r join pg_catalog.pg_class c on c.oid = r.ev_class where c.relnamespace in (select oid from spaces) and c.relkind in ('r', 'p')
    union all select format('policy %s.%s %s %s %s %s %s %s', c.relnamespace::regnamespace, c.relname, l.polname, l.polcmd, l.polpermissive, (select string_agg(coalesce(a.rolname, 'public'), ',' order by a.rolname) from unnest(l.polroles) o left join pg_catalog.pg_roles a on a.oid = o),
      pg_get_expr(l.polqual, l.polrelid), pg_get_expr(l.polwithcheck, l.polrelid)) from pg_catalog.pg_policy l join pg_catalog.pg_class c on c.oid = l.polrelid where c.relnamespace in (select oid from spaces)
    union all select s.x from unnest('{icd_workbench,icd_governed}'::text[]) n cross join lateral icd_governed.structure(n) s (x)
    -- Rights to single columns and to the numbers of new projects.
    union all select format('right %s to %s.%s of %s', a.privilege_type, c.relname, t.attname, a.grantee::regrole) from pg_catalog.pg_attribute t join pg_catalog.pg_class c on c.oid = t.attrelid cross join lateral aclexplode(t.attacl) a where c.relnamespace in (select oid from spaces) and a.privilege_type <> 'SELECT'
    union all select format('right %s to %s of %s', a.privilege_type, c.relname, a.grantee::regrole) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a where c.relnamespace in (select oid from spaces) and c.relkind = 'S' and a.grantee <> c.relowner
    union all select format('function %s %s %s', pg_get_functiondef(f.oid), pg_get_userbyid(f.proowner),
      (select string_agg(case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end || a.is_grantable, ',' order by case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end collate "C") from aclexplode(f.proacl) a))
      from pg_catalog.pg_proc f where f.pronamespace in (select oid from spaces) and f.prokind = 'f')
  select icd_governed.sum_of(string_agg(x, chr(10) order by x collate "C")) from parts
$$;

-- What in the setup would let someone past the rules. Approvals and releases are refused while there is anything.
create function icd_governed.problems(p bigint) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with mine as (select c.* from pg_catalog.pg_class c where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace)),
  found as (
    select format('Table %s has no row security.', relname) as x from mine where relkind in ('r', 'p') and not relrowsecurity
    union all select format('View %s shows rows of every project.', relname) from mine where relkind = 'm' or relkind = 'v' and not coalesce('security_invoker=true' = any (reloptions), false)
    union all select format('%s %s does not belong to icd_owner.', case when relkind in ('v', 'm') then 'View' else 'Table' end, relname) from mine where relkind in ('r', 'p', 'v', 'm') and pg_get_userbyid(relowner) <> 'icd_owner'
    union all select format('Schema %s does not belong to icd_owner.', nspname) from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed') and pg_get_userbyid(nspowner) <> 'icd_owner'
    -- With a trigger of their own, somebody could have the functions here do more than they say.
    union all select distinct format('%s can be emptied, or given triggers, by an account other than icd_owner.', relname) from mine cross join lateral aclexplode(relacl) a
      where relkind in ('r', 'p', 'v', 'm') and a.grantee <> relowner and a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
    union all select distinct format('An account other than icd_owner can add tables and functions to schema %s.', n.nspname) from pg_catalog.pg_namespace n cross join lateral aclexplode(n.nspacl) a
      where n.nspname in ('icd_workbench', 'icd_governed') and a.grantee <> n.nspowner and a.privilege_type = 'CREATE'
    union all select 'Someone can sign in as icd_owner.' from pg_catalog.pg_roles where rolname = 'icd_owner' and rolcanlogin
    union all select format('Trigger %s of %s is switched off.', t.tgname, c.relname) from pg_catalog.pg_trigger t join mine c on c.oid = t.tgrelid where not t.tgisinternal and t.tgenabled = 'D'
    union all select 'The protection is not as it was set up. An administrator has to look at it, and set it up again.' from icd_governed.meta where shape <> icd_governed.shape()
    union all select distinct format('%s has a right here and is above the rules.', r.login) from icd_governed.rights r where r.project_id = p and icd_governed.above(r.login_id)
    union all select distinct format('The account %s is not the one the right was given to.', r.login) from icd_governed.rights r
      where r.project_id = p and not exists (select from pg_catalog.pg_roles a where a.rolname = r.login and a.oid = r.login_id))
  select x from found where icd_governed.may(p, 'read')
$$;

-- What people do ---------------------------------------------------------------------------------
-- Each looks at the right first, before it locks the project, and once more when it has it: the right can have gone while it waited.
-- What it takes is limited in size, as it stays for good. The limits are far from what people write (src/storage/acts.ts).

create function icd_governed.commit(p bigint, made_on integer, history_record json, content json) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  why text;
  now_sum text;
  was json;
  who json;
  shape jsonb := icd_governed.shapes() -> 'parts' -> 'history' -> 'list';
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'edit') then return icd_governed.refused_act(p, 'commit', 'This account may not edit.'); end if;
  begin
    s := icd_governed.enter(p);
    select value into was from icd_workbench.project_parts where project_id = p and name = 'committed';
    why := case
      when s.project_id is null or not icd_governed.may(p, 'edit') then 'This account may not edit.'
      when made_on is distinct from s.commit_no then 'Someone else committed first.'
      when length(content::text) > 200000000 then 'The design is larger than a governed project takes.'
      when length(history_record ->> 'message') > 100000 then 'The message of a commit can have at most 100,000 characters.'
      when greatest(length(history_record ->> 'id'), length(history_record ->> 'rev')) > 200 then 'The ID and the label of a commit can have at most 200 characters.'
      when history_record ->> 'rev' <> '' and not icd_governed.visible(history_record ->> 'rev') or history_record ->> 'id' <> '' and not icd_governed.visible(history_record ->> 'id') then 'The ID and the label of a commit cannot hold characters that cannot be seen.'
      when icd_governed.too_deep(content) or icd_governed.too_deep(history_record) then 'Something in the commit is nested deeper than the 64 levels that a governed project takes.'
      when length(history_record::text) > 5000000 + 6 * (length(content::text) + length(was::text)) then 'The commit says far more about its changes than the design holds.'
      when not icd_governed.is_design(content) then 'There is no design to commit.'
      when not icd_governed.readable(history_record, shape) or coalesce(history_record ->> 'id', '') = '' or json_typeof(history_record -> 'format') is distinct from 'number' or (history_record ->> 'format')::numeric <> 4 then 'The commit is not one that ICD Workbench can read. It needs an ID, a label, a message and the form 4.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    now_sum := icd_governed.checksum(content);
    why := case
      when history_record ->> 'design' is distinct from now_sum then 'The commit names another checksum than the design has.'
      -- Whether the list is right is not worked out here. The workbench does that, and warns.
      when history_record -> 'changes' is null or json_array_length(history_record -> 'changes') = 0 and now_sum <> s.checksum then 'The commit does not say what it changed.'
      when exists (select from icd_workbench.history h where h.project_id = p and h.record = history_record ->> 'id') then 'There is a commit with this ID.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    history_record := icd_governed.signed(history_record, 'author', 'date');
    insert into icd_workbench.history (project_id, record, position, data)
      select p, history_record ->> 'id', coalesce(min(position), 0) - 1, history_record from icd_workbench.history where project_id = p;
    perform icd_governed.put_part(p, 'committed', content);
    select json_agg(json_build_object('login', login, 'loginId', id) order by id) into who from (select login::text, login_id::bigint as id from icd_governed.contributors where project_id = p
      union select rolname::text, oid::bigint from pg_catalog.pg_roles where rolname = session_user) c;
    -- Whoever wrote something that this commit leaves out is an author of a later one. Nobody can add to them meanwhile: see wrote().
    if exists (select from icd_governed.contributors where project_id = p) and icd_governed.checksum(icd_governed.working(p)) = now_sum then
      delete from icd_governed.contributors where project_id = p;
    end if;
    update icd_governed.projects set commit_no = commit_no + 1, revision = history_record ->> 'rev', checksum = now_sum where project_id = p;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'commit', json_build_object('commit', s.commit_no + 1, 'id', history_record ->> 'id',
      'revision', history_record ->> 'rev', 'before', s.checksum, 'after', now_sum, 'authors', who, 'seal', icd_governed.sum_of(history_record::text))));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'commit', sqlerrm);
  end;
end $$;

create function icd_governed.approve(p bigint, seen_commit integer, seen_checksum text, seen_policy integer, seen_decisions integer, as_role text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  wrong text;
  why text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'review', as_role) then return icd_governed.refused_act(p, 'approve', 'This account may not give this approval.'); end if;
  begin
    s := icd_governed.enter(p);
    wrong := (select string_agg(x, ' ') from icd_governed.problems(p) x);
    why := case
      when s.project_id is null or not icd_governed.may(p, 'review', as_role) then 'This account may not give this approval.'
      when wrong is not null then 'The database is not set up safely: ' || wrong
      when as_role is null or as_role <> all (s.required) then 'This approval is not asked for.'
      when seen_commit is distinct from s.commit_no or seen_checksum is distinct from s.checksum then 'The committed design is not the one that was reviewed.'
      when seen_policy is distinct from s.policy_no then 'The rules for approvals changed.'
      when seen_decisions is distinct from s.decisions_no then 'The accepted warnings changed.'
      when not s.self_approval and icd_governed.is_author(p, (select oid from pg_catalog.pg_roles where rolname = session_user)) then 'Nobody approves their own work in this project.'
      when exists (select from icd_governed.counting(p) c where c.role = as_role) then 'This approval was given already.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'approve', json_build_object('role', as_role, 'commit', s.commit_no, 'revision', s.revision,
      'checksum', s.checksum, 'policy', s.policy_no, 'decisions', s.decisions_no)));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'approve', sqlerrm);
  end;
end $$;

-- By whoever gave it, or by a manager.
create function icd_governed.revoke_approval(p bigint, approval bigint, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  given icd_governed.events;
  why text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  -- An event never changes, so it is the same after the lock.
  select * into given from icd_governed.events e where e.project_id = p and e.number = approval and e.action = 'approve';
  if not (icd_governed.may(p, 'manage') or coalesce(given.login = session_user and icd_governed.may(p, 'review', given.data ->> 'role'), false)) then
    return icd_governed.refused_act(p, 'revoke', 'This account may not revoke this approval.');
  end if;
  begin
    s := icd_governed.enter(p);
    why := case
      when s.project_id is null or not (icd_governed.may(p, 'manage') or coalesce(given.login = session_user and icd_governed.may(p, 'review', given.data ->> 'role'), false)) then 'This account may not revoke this approval.'
      when given.number is null then 'There is no such approval.'
      when icd_governed.blank(reason) then 'Give a reason.'
      when length(reason) > 10000 then 'A reason can have at most 10,000 characters.'
      when exists (select from icd_governed.events r where r.project_id = p and r.action = 'revoke' and (r.data ->> 'approval')::bigint = approval) then 'It is revoked already.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'revoke', json_build_object('approval', approval, 'reason', reason)));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'revoke', sqlerrm);
  end;
end $$;

-- The content comes from the database and not from the caller. What the checks found is what the caller says: the server cannot run them.
create function icd_governed.release(p bigint, seen_commit integer, seen_checksum text, seen_policy integer, release_label text, validation json, generator text, next_label text default null) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  wrong text;
  why text;
  missing text;
  content json;
  body json;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'release') then return icd_governed.refused_act(p, 'release', 'This account may not release.'); end if;
  begin
    s := icd_governed.enter(p);
    wrong := (select string_agg(x, ' ') from icd_governed.problems(p) x);
    release_label := btrim(release_label);
    select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
    select string_agg(r, ', ') into missing from unnest(s.required) r where r not in (select c.role from icd_governed.counting(p) c);
    why := case
      when s.project_id is null or not icd_governed.may(p, 'release') then 'This account may not release.'
      when wrong is not null then 'The database is not set up safely: ' || wrong
      when seen_commit is distinct from s.commit_no or seen_checksum is distinct from s.checksum then 'The committed design is not the one that was looked at.'
      when seen_policy is distinct from s.policy_no then 'The rules for approvals changed.'
      when missing is not null then 'These approvals are missing: ' || missing || '.'
      when greatest(length(release_label), length(next_label)) > 200 then 'The label of a release can have at most 200 characters.'
      when not icd_governed.visible(release_label) then 'Give the release a label, without characters that cannot be seen.'
      when icd_governed.too_deep(validation) then 'What the checks found is nested deeper than the 64 levels that a governed project takes.'
      when not icd_governed.readable(validation, icd_governed.shapes() -> 'validation') or generator is null then 'Say what the checks found, and which program made the release.'
      when length(generator) > 200 or length((validation::jsonb - 'decisions')::text) > 1000000
        or (select count(*) > count(distinct x ->> 'finding') from json_array_elements(coalesce(validation -> 'decisions', '[]')) x) then 'What the checks found is longer than a release takes.'
      when exists (select from json_array_elements(coalesce(validation -> 'decisions', '[]')) x where not exists (select from icd_workbench.dispositions d where d.project_id = p and d.record = x ->> 'finding' and d.copy = 0)) then 'What the checks found names a warning that nobody accepted.'
      when exists (select from icd_workbench.baselines b where b.project_id = p and icd_governed.look(b.record) = icd_governed.look(release_label)) then 'This label was used before.'
      when icd_governed.checksum(content) is distinct from s.checksum then 'The committed design was changed without a commit.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    -- The accepted warnings as they are recorded, with who accepted them, and not as the caller has them.
    select json_object_agg(key, case when key = 'decisions' then (select coalesce(json_agg(d.data order by x.n), '[]') from json_array_elements(validation -> 'decisions') with ordinality x (value, n)
        join icd_workbench.dispositions d on d.project_id = p and d.record = x.value ->> 'finding' and d.copy = 0) else value end order by place) into validation from json_each(validation) with ordinality v (key, value, place);
    select row_to_json(x) into body from (select release_label as label, 4 as format, 'Released' as state, to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as date,
      release_label || '-' || s.revision || '-' || left(s.checksum, 12) as id, s.revision as revision, session_user as actor, s.checksum as checksum, release.generator as generator, release.validation as validation,
      json_build_object('given', (select json_agg(json_build_object('role', c.role, 'name', c.data ->> 'login', 'date', c.data ->> 'at', 'revision', s.revision, 'checksum', s.checksum, 'event', c.number)) from icd_governed.counting(p) c), 'missing', '[]'::json) as approvals,
      content as snapshot) x;
    insert into icd_workbench.baselines (project_id, record, position, data) select p, release_label, coalesce(min(position), 0) - 1, body from icd_workbench.baselines where project_id = p;
    perform icd_governed.put_part(p, 'baseline', to_json(release_label));
    perform icd_governed.put_part(p, 'baselineLabel', to_json('Baseline ' || release_label || ' + working copy'));
    if next_label <> '' then perform icd_governed.put_part(p, 'nextRelease', to_json(next_label)); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'release', json_build_object('label', release_label, 'commit', s.commit_no, 'revision', s.revision, 'checksum', s.checksum,
      'policy', s.policy_no, 'decisions', s.decisions_no, 'approvals', (select json_agg(c.number) from icd_governed.counting(p) c), 'seal', icd_governed.sum_of(body::text))));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'release', sqlerrm);
  end;
end $$;

-- Accepts a warning, or takes that back when "decision" is null.
create function icd_governed.decide(p bigint, about text, decision json, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  was json;
  why text;
begin
  if json_typeof(decision) = 'null' then decision := null; end if;
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'edit') then return icd_governed.refused_act(p, 'decide', 'This account may not edit.'); end if;
  begin
    s := icd_governed.enter(p);
    why := case
      when s.project_id is null or not icd_governed.may(p, 'edit') then 'This account may not edit.'
      when length(reason) > 10000 then 'A reason can have at most 10,000 characters.'
      when length(decision::text) > 1000000 then 'What is said about the warning is longer than a governed project takes.'
      when decision is not null and length(about) > 10000 then 'The name of a warning can have at most 10,000 characters.'
      when icd_governed.too_deep(decision) then 'What is said about the warning is nested deeper than the 64 levels that a governed project takes.'
      when coalesce(about, '') = '' or icd_governed.blank(reason) or decision is not null and (not icd_governed.readable(decision, icd_governed.shapes() -> 'parts' -> 'dispositions' -> 'list') or (decision ->> 'finding') is distinct from about) then 'Say what is decided, and why.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    if decision is not null then decision := icd_governed.signed(decision, 'reviewer', 'date'); end if;
    delete from icd_workbench.dispositions d where d.project_id = p and d.record = about returning d.data into was;
    if was is null and decision is null then perform icd_governed.refuse('This warning is not accepted.'); end if;
    if decision is not null then
      insert into icd_workbench.dispositions (project_id, record, position, data) select p, about, coalesce(max(position), 0) + 1, decision from icd_workbench.dispositions where project_id = p;
    end if;
    update icd_governed.projects set decisions_no = decisions_no + 1 where project_id = p;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'decide', json_build_object('decisions', s.decisions_no + 1, 'about', about, 'before', was, 'after', decision, 'reason', reason)));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'decide', sqlerrm);
  end;
end $$;

create function icd_governed.set_policy(p bigint, roles text[], allow_self boolean, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  why text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'manage') then return icd_governed.refused_act(p, 'policy', 'This account may not change the rules.'); end if;
  begin
    s := icd_governed.enter(p);
    why := case
      when s.project_id is null or not icd_governed.may(p, 'manage') then 'This account may not change the rules.'
      when length(reason) > 10000 then 'A reason can have at most 10,000 characters.'
      when not icd_governed.are_roles(roles) or allow_self is null or icd_governed.blank(reason) then 'Name at least one approval and at most 50, each by another name of at most at most 200 characters and without characters that cannot be seen, and give a reason.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    update icd_governed.projects set policy_no = policy_no + 1, required = roles, self_approval = allow_self where project_id = p;
    perform icd_governed.put_part(p, 'approvals', to_json(roles));
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'policy', json_build_object('policy', s.policy_no + 1, 'required', roles, 'selfApproval', allow_self,
      'before', json_build_object('required', s.required, 'selfApproval', s.self_approval), 'reason', reason)));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'policy', sqlerrm);
  end;
end $$;

create function icd_governed.set_right(p bigint, who name, wanted text, as_role text, give boolean, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  a pg_catalog.pg_roles;
  why text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'manage') then return icd_governed.refused_act(p, 'right', 'This account may not give or take rights.'); end if;
  begin
    s := icd_governed.enter(p);
    as_role := coalesce(as_role, '');
    select * into a from pg_catalog.pg_roles r where r.rolname = who;
    why := case
      when s.project_id is null or not icd_governed.may(p, 'manage') then 'This account may not give or take rights.'
      when length(reason) > 10000 then 'A reason can have at most 10,000 characters.'
      when who is null or give is null or icd_governed.blank(reason) or wanted is null or wanted not in ('read', 'edit', 'review', 'release', 'manage') or (wanted = 'review') <> (as_role <> '') or length(as_role) > 200 then 'Say which right, and why.'
      when give and as_role <> '' and not icd_governed.visible(as_role) then 'The name of the approval holds a character that cannot be seen.'
      when not give and not exists (select from icd_governed.rights r where r.project_id = p and r.login = who and r.what = wanted and r.role = as_role) then 'The account does not have this right.'
      when give and (a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid)) then 'This account cannot have rights here.'
      when not give and wanted = 'manage' and not exists (select from icd_governed.rights r join pg_catalog.pg_roles x on x.oid = r.login_id and x.rolname = r.login
        where r.project_id = p and r.what = 'manage' and r.login <> who and x.rolcanlogin and coalesce(x.rolvaliduntil > now(), true) and not icd_governed.above(x.oid)) then 'A governed project needs a project manager. Give someone else that right first.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    delete from icd_governed.rights r where r.project_id = p and r.login = who and r.what = wanted and r.role = as_role;
    if give then insert into icd_governed.rights values (p, who, a.oid, wanted, as_role); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'right', json_build_object('to', who, 'toId', a.oid::bigint, 'right', wanted, 'role', as_role, 'given', give, 'reason', reason)));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'right', sqlerrm);
  end;
end $$;

-- For the administrator: moves a project over. What was recorded before is sealed as it is, and marked as not verified.
create function icd_governed.govern(p bigint, manager name, roles text[], allow_self boolean, reason text) returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  content json;
  a pg_catalog.pg_roles;
  bad text;
begin
  -- With an older view of the data than the lock gives, somebody's last change would be missing in what is sealed.
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  perform from icd_workbench.projects where id = p for update;
  if not found then raise exception 'There is no such project.'; end if;
  select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
  if not icd_governed.is_design(content) or not exists (select from icd_workbench.projects where id = p and format in (4, 5))
    or not exists (select from icd_workbench.project_parts where project_id = p and name = 'oldNames')
    or exists (select from jsonb_array_elements_text(icd_governed.shapes() -> 'needed') k where not exists (select from icd_workbench.project_parts where project_id = p and name = k)) then
    raise exception 'This project is of an older form, or was not stored by this version. Open it in ICD Workbench and save it first.';
  end if;
  -- Of a record that cannot be read nobody could open the project, and nobody could take it out any more.
  bad := icd_governed.unreadable(p);
  if bad is not null then raise exception 'ICD Workbench could not read %. Mend or remove it first. Nothing was changed.', bad; end if;
  if not icd_governed.are_roles(roles) or allow_self is null or icd_governed.blank(reason) then raise exception 'Name at least one approval, say whether people may approve their own work, and give a reason.'; end if;
  select * into a from pg_catalog.pg_roles r where r.rolname = manager;
  if a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid) then raise exception 'The account % cannot be the project manager: it does not exist, cannot sign in, or is above the rules.', manager; end if;
  -- The parts that say where the records are. One that is not there yet would leave the records unread.
  insert into icd_workbench.project_parts (project_id, name, kind) select p, x, 'list' from unnest('{history,baselines,dispositions,approvalRecords}'::text[]) x on conflict (project_id, name) do nothing;
  if exists (select from icd_workbench.project_parts where project_id = p and name in ('history', 'baselines', 'dispositions', 'approvalRecords') and kind <> 'list') then raise exception 'The records of this project are not stored as lists. It cannot be governed.'; end if;
  -- Before it is governed: from then on these are closed, to an administrator as well.
  perform icd_governed.put_part(p, 'approvals', to_json(roles));
  perform icd_governed.put_part(p, 'missingApprovals', '"block"');
  -- A version of the workbench that does not know governed projects leaves one with this number alone.
  update icd_workbench.projects set format = format + 1000 where id = p;
  insert into icd_governed.projects (project_id, events, revision, checksum, required, self_approval)
    values (p, 1, coalesce((select data ->> 'rev' from icd_workbench.history where project_id = p order by position limit 1), 'r0'), icd_governed.checksum(content), roles, allow_self);
  insert into icd_governed.rights values (p, manager, a.oid, 'manage', '');
  perform icd_governed.record(p, 'governed', (select row_to_json(x) from (select reason, manager, 1 as commit, 1 as policy, roles as required, allow_self as "selfApproval",
    (select checksum from icd_governed.projects where project_id = p) as after, false as verified,
    (select coalesce(json_agg(json_build_object('in', o.t, 'record', o.record, 'copy', o.copy, 'seal', icd_governed.sum_of(o.data::text)) order by o.t, o.record, o.copy), '[]') from (
      select 'history' as t, record, copy, data from icd_workbench.history where project_id = p
      union all select 'baselines', record, copy, data from icd_workbench.baselines where project_id = p
      union all select 'approval_records', record, copy, data from icd_workbench.approval_records where project_id = p
      union all select 'dispositions', record, copy, data from icd_workbench.dispositions where project_id = p) o) as earlier) x));
end $$;

-- For the workbench: how a governed project stands for the account that asks. Null for another project, and for one it may not read.
create function icd_governed.standing(project_name text) returns json
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select json_build_object('format', (select format from icd_governed.meta), 'project', s.project_id, 'events', s.events, 'commit', s.commit_no, 'policy', s.policy_no, 'decisions', s.decisions_no,
    'mayEdit', icd_governed.may(s.project_id, 'edit'), 'account', session_user, 'required', s.required, 'selfApproval', s.self_approval,
    'rights', (select coalesce(json_agg(json_build_object('right', r.what, 'role', r.role) order by r.what, r.role), '[]') from icd_governed.rights r where r.project_id = s.project_id and r.login = session_user and icd_governed.may(s.project_id, r.what, r.role)),
    'releases', (select count(*) from icd_governed.events e where e.project_id = s.project_id and e.action = 'release'),
    -- Those from before the project was governed. They never count.
    'earlier', (select coalesce(json_agg(a.data order by a.position, a.record, a.copy), '[]') from icd_workbench.approval_records a where a.project_id = s.project_id),
    'approvals', (select coalesce(json_agg(json_build_object('event', e.number, 'role', e.data ->> 'role', 'name', e.login, 'date', e.at, 'revision', e.data ->> 'revision', 'checksum', e.data ->> 'checksum',
        'counts', e.number in (select c.number from icd_governed.counting(s.project_id) c)) order by e.number desc), '[]')
      from icd_governed.events e where e.project_id = s.project_id and e.action = 'approve'
        and not exists (select from icd_governed.events r where r.project_id = s.project_id and r.action = 'revoke' and (r.data ->> 'approval')::bigint = e.number)))
  from icd_governed.projects s join icd_workbench.projects w on w.id = s.project_id where w.name = project_name and icd_governed.may(s.project_id, 'read')
$$;

-- What does not fit together. "known" is a number and a sum from an export that was kept elsewhere: without one, somebody
-- who may change everything can work all sums out again.
create function icd_governed.verify(p bigint, known_number bigint default null, known_sum text default null) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with mine as (select * from icd_governed.events where project_id = p and icd_governed.may(p, 'read')),
  said as (select distinct on (data ->> 'about') data ->> 'about' as record, data -> 'after' as after from mine where action = 'decide' order by data ->> 'about', number desc),
  sealed as (
    select 'history' as t, data ->> 'id' as record, 0 as copy, data ->> 'seal' as seal from mine where action = 'commit'
    union all select 'baselines', data ->> 'label', 0, data ->> 'seal' from mine where action = 'release'
    union all select x ->> 'in', x ->> 'record', (x ->> 'copy')::integer, x ->> 'seal' from mine, json_array_elements(data -> 'earlier') x where action = 'governed' and not (x ->> 'in' = 'dispositions' and x ->> 'record' in (select record from said))
    union all select 'dispositions', record, 0, icd_governed.sum_of(after::text) from said where json_typeof(after) <> 'null'),
  held as (
    select 'history' as t, record, copy, data from icd_workbench.history where project_id = p
    union all select 'baselines', record, copy, data from icd_workbench.baselines where project_id = p
    union all select 'approval_records', record, copy, data from icd_workbench.approval_records where project_id = p
    union all select 'dispositions', record, copy, data from icd_workbench.dispositions where project_id = p)
  select 'This account may not read the project.' where icd_governed.may(p, 'read') is not true
  union all select format('Event %s was changed.', number) from mine where sum <> icd_governed.sum_of(previous || data::text) or (data ->> 'number')::bigint <> number
  union all select format('Event %s does not follow the one before.', number) from (select *, lag(sum, 1, '') over (order by number) as before, row_number() over (order by number) as place from mine) x where previous <> before or place <> number
  union all select 'The last event is missing.' from icd_governed.projects s where s.project_id = p and exists (select from mine) and s.last_sum is distinct from (select sum from mine order by number desc limit 1)
  union all select format('Event %s is not the one that was exported.', known_number) where known_number is not null and not exists (select from mine where number = known_number and sum = known_sum)
  union all select format('%s %s was changed or removed.', s.t, s.record) from sealed s left join held h using (t, record, copy) where icd_governed.may(p, 'read') and (h.data is null or icd_governed.sum_of(h.data::text) <> s.seal)
  union all select format('%s %s was added without an event.', h.t, h.record) from held h left join sealed s using (t, record, copy) where icd_governed.may(p, 'read') and s.seal is null
  union all select 'The committed design is not the one of the last commit.' from icd_governed.projects s join icd_workbench.project_parts c on c.project_id = p and c.name = 'committed'
    where s.project_id = p and icd_governed.may(p, 'read') and (icd_governed.checksum(c.value) <> s.checksum
      or s.checksum is distinct from (select data ->> 'after' from mine where action in ('commit', 'governed') order by number desc limit 1))
  -- Such a part says where its records are. One that holds something itself would be read in their place.
  union all select format('The part %s does not lead to its records.', k) from unnest('{history,baselines,dispositions,approvalRecords}'::text[]) k
    where icd_governed.may(p, 'read') and not exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = k and x.kind = 'list')
  union all select 'What the project shows as its rules are not the ones that hold.' from icd_governed.projects s where s.project_id = p and icd_governed.may(p, 'read')
    and (select count(*) from icd_workbench.project_parts x where x.project_id = p and (x.name = 'approvals' and x.value::jsonb = to_jsonb(s.required) or x.name = 'missingApprovals' and x.value #>> '{}' = 'block')) <> 2
  union all select 'The release the project says it is based on is not the last one.' from (select data ->> 'label' as label from mine where action = 'release' order by number desc limit 1) r
    where not exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'baseline' and x.value #>> '{}' = r.label)
  union all select 'The rules are not the ones that were last set.' from icd_governed.projects s where s.project_id = p and exists (select from mine)
    and (to_json(s.required)::text || s.self_approval) is distinct from (select (data -> 'required')::text || (data ->> 'selfApproval') from mine where action in ('policy', 'governed') order by number desc limit 1)
$$;

-- What the server does by itself -----------------------------------------------------------------

-- Runs as the owner, so that it sees every governed project, whoever writes.
create function icd_governed.keep() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if tg_table_schema = 'icd_workbench' then
    if tg_op = 'TRUNCATE' then
      if not exists (select from icd_governed.projects) then return null; end if;
    elsif not exists (select from icd_governed.projects g where g.project_id = old.project_id or tg_op = 'UPDATE' and g.project_id = new.project_id) then
      return case tg_op when 'DELETE' then old else new end;
    end if;
  end if;
  -- A project that became governed after this transaction began is not seen here. wrote() turns that away.
  raise exception '% of % is not allowed: these records stay as they are.', tg_op, tg_table_name using errcode = '42501';
end $$;

-- After each statement on a table of the workbench, by anybody but the functions here: the rules for rows once more, on the project as it is
-- now, as those go by what was so when the statement or the transaction began. The locks make a transaction with an older view of the
-- project fail, and hold up a commit until this one has ended. The first argument is 'closed' for a table of records, 'author' for one
-- whose changes make somebody an author, and otherwise 'edit'. A row that is moved to another project is written in both.
create function icd_governed.wrote() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  touched bigint[] := '{}';
  p bigint;
  known jsonb := icd_governed.shapes();
  bad text;
begin
  if tg_op <> 'INSERT' then touched := touched || (select coalesce(array_agg(distinct project_id), '{}') from changed); end if;
  if tg_op <> 'DELETE' then touched := touched || (select coalesce(array_agg(distinct project_id), '{}') from arrived); end if;
  if touched = '{}' then return null; end if;
  perform from icd_workbench.projects where id = any (touched) order by id for share;
  for p in select g.project_id from icd_governed.projects g where g.project_id = any (touched) order by g.project_id for share loop
    if tg_argv[0] = 'closed' then raise exception '% of % is not allowed: these records stay as they are.', tg_op, tg_table_name using errcode = '42501'; end if;
    if icd_governed.may(p, 'edit') is not true then raise exception 'This account may not edit this project.' using errcode = '42501'; end if;
    if tg_table_name = 'project_parts' then
      if tg_op <> 'INSERT' then select x.name into bad from changed x where x.project_id = p and known -> 'closed' @> to_jsonb(x.name) limit 1; end if;
      if tg_op <> 'DELETE' then select coalesce(bad, (select x.name from arrived x where x.project_id = p and known -> 'closed' @> to_jsonb(x.name) limit 1)) into bad; end if;
      if bad is not null then raise exception 'The part % of a project is not changed like this: it belongs to what is recorded.', bad using errcode = '42501'; end if;
      select k into bad from jsonb_array_elements_text(known -> 'needed') k where not exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = k) limit 1;
      if bad is not null then raise exception 'ICD Workbench could not open the project without its part %.', bad using errcode = '22023'; end if;
      if tg_op <> 'DELETE' then
        select x.name into bad from arrived x where x.project_id = p and not case x.kind when 'value' then known -> 'parts' -> x.name is null and icd_governed.sound(x.value) or icd_governed.readable(x.value, known -> 'parts' -> x.name)
          else x.kind is not distinct from known -> 'tables' -> x.name ->> 'form' end limit 1;
      end if;
    elsif tg_op = 'DELETE' then null;
    elsif tg_table_name = 'integration_records' then
      select x.id into bad from arrived x where x.project_id = p and not case x.kind
        when 'format' then coalesce(x.data ->> 'format' ~ '^[1-9][0-9]{0,8}$' and json_typeof(x.data -> 'format') = 'number' and (x.data ->> 'format')::integer <= 2 and icd_governed.sound(x.data), false)
        else known -> 'integration' -> x.kind is null and icd_governed.sound(x.data) or x.data ->> 'id' is not distinct from x.id and icd_governed.readable(x.data, known -> 'integration' -> x.kind) end limit 1;
    else
      select x.record into bad from arrived x cross join (select k.key, k.value ->> 'form' as form from jsonb_each(known -> 'tables') k where k.value ->> 'table' = tg_table_name) t where x.project_id = p
        and not icd_governed.readable(case t.form when 'map' then json_build_object(x.record, x.data) when 'revised' then json_build_array(json_build_object('id', x.data -> 'of', 'revisions', json_build_array(x.data -> 'revision'))) else json_build_array(x.data) end, known -> 'parts' -> t.key) limit 1;
      if bad is null and tg_table_name = 'devices' then
        bad := icd_governed.twice(p);
        if bad is not null then raise exception 'ICD Workbench could not open the project with the LRU % in it twice.', bad using errcode = '22023'; end if;
      end if;
    end if;
    if bad is not null then raise exception 'ICD Workbench could not read % in % as it is written here.', bad, tg_table_name using errcode = '22023'; end if;
    -- Renewed also when it is there, so that a commit with an older view does not take it away.
    if tg_argv[0] = 'author' then
      insert into icd_governed.contributors (project_id, login_id, login) select p, oid, rolname from pg_catalog.pg_roles where rolname = session_user
        on conflict (project_id, login_id) do update set login = excluded.login;
    end if;
  end loop;
  return null;
end $$;

create function icd_governed.saved() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select from icd_governed.projects g where g.project_id = old.id) then
    if new.id <> old.id or new.name <> old.name then raise exception 'A governed project keeps its name.' using errcode = '42501'; end if;
    if new.format not in (1004, 1005) or new.format < old.format then raise exception 'A governed project stays one, and its form does not go back.' using errcode = '42501'; end if;
    new.saved_by := session_user;
    new.saved_at := now();
  end if;
  return new;
end $$;

-- Sets up owners, row security, triggers and rights on the tables that are there. It has to run again when a new form of them
-- brings more: the workbench does that in the same transaction. Each governed project then gets an event.
create function icd_governed.protect() returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  t record;
  g record;
  editable text;
  what text;
  closed text := (select string_agg(quote_literal(k), ', ') from jsonb_array_elements_text(icd_governed.shapes() -> 'closed') k);
begin
  -- A trigger or a rule of somebody else would run with the rights of icd_owner. Whoever made it has to take it away first.
  for t in select c.oid::regclass as name, x.what from pg_catalog.pg_class c join (
      select tgrelid as rel, 'trigger ' || tgname as what from pg_catalog.pg_trigger r join pg_catalog.pg_proc f on f.oid = r.tgfoid where not r.tgisinternal and f.pronamespace <> 'icd_governed'::regnamespace
      union all select ev_class, 'rule ' || rulename from pg_catalog.pg_rewrite w join pg_catalog.pg_class k on k.oid = w.ev_class where k.relkind in ('r', 'p')) x on x.rel = c.oid
    where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    raise exception 'Table % has a % that is not part of ICD Workbench. Remove it first. Nothing was changed.', t.name, t.what;
  end loop;

  -- Owners. The schemas first, as an owner of a table needs the right to add to its schema.
  for t in select nspname as name from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed') and pg_get_userbyid(nspowner) <> 'icd_owner' loop
    execute format('alter schema %I owner to icd_owner', t.name);
  end loop;
  for t in select c.oid::regclass as name, c.relkind from pg_catalog.pg_class c where c.relkind in ('r', 'v') and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and pg_get_userbyid(c.relowner) <> 'icd_owner' loop
    execute format('alter %s %s owner to icd_owner', case t.relkind when 'v' then 'view' else 'table' end, t.name);
  end loop;
  for t in select f.oid::regprocedure as name from pg_catalog.pg_proc f where f.pronamespace = 'icd_governed'::regnamespace and pg_get_userbyid(f.proowner) <> 'icd_owner' loop
    execute format('alter function %s owner to icd_owner', t.name);
  end loop;

  for t in select c.oid, c.relname as name, c.relnamespace::regnamespace as s from pg_catalog.pg_class c where c.relkind = 'r' and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    execute format('alter table %s.%I enable row level security, no force row level security', t.s, t.name);
    for g in select polname as name from pg_catalog.pg_policy where polrelid = t.oid loop execute format('drop policy %I on %s.%I', g.name, t.s, t.name); end loop;
    if t.name = 'meta' then
      execute format('create policy seen on %s.%I for select using (true)', t.s, t.name);
      continue;
    end if;
    execute format('create policy seen on %s.%I for select using (%I <> all ((select icd_governed.shut(''read''))::bigint[]))', t.s, t.name, case when t.s::text = 'icd_workbench' and t.name = 'projects' then 'id' else 'project_id' end);
    continue when t.s::text = 'icd_governed' or t.name = 'meta';
    editable := case
      when t.name = 'projects' then 'id <> all ((select icd_governed.shut(''edit''))::bigint[])'
      when t.name in ('history', 'baselines', 'approval_records', 'dispositions') then 'project_id <> all ((select icd_governed.shut(''none''))::bigint[])'
      -- A part says in which form a collection is held, so whoever writes the row "baselines" decides what is read as the releases.
      when t.name = 'project_parts' then 'project_id <> all ((select icd_governed.shut(''none''))::bigint[]) or project_id <> all ((select icd_governed.shut(''edit''))::bigint[])
        and name not in (' || closed || ')'
      else 'project_id <> all ((select icd_governed.shut(''edit''))::bigint[])' end;
    execute format('create policy added on icd_workbench.%I for insert with check (%s)', t.name, editable);
    execute format('create policy changed on icd_workbench.%I for update using (%s) with check (%s)', t.name, editable, editable);
    execute format('create policy removed on icd_workbench.%I for delete using (%s)', t.name, case when t.name = 'projects' then 'id <> all ((select icd_governed.shut(''none''))::bigint[])' else editable end);
    execute format('create or replace trigger keep_all before truncate on icd_workbench.%I for each statement execute function icd_governed.keep()', t.name);
    if t.name = 'projects' then
      create or replace trigger saved before update on icd_workbench.projects for each row execute function icd_governed.saved();
      continue;
    elsif t.name in ('history', 'baselines', 'approval_records') then
      execute format('create or replace trigger keep before update or delete on icd_workbench.%I for each row execute function icd_governed.keep()', t.name);
    end if;
    -- Marks go along with other changes, and targets, bindings and configurations are in no commit: whoever writes those is not an author of the design.
    what := case when t.name in ('history', 'baselines', 'approval_records', 'dispositions') then 'closed' when t.name in ('last_changed', 'integration_records') then 'edit' else 'author' end;
    execute format('create or replace trigger wrote_new after insert on icd_workbench.%I referencing new table as arrived for each statement when (current_user <> ''icd_owner'') execute function icd_governed.wrote(%L)', t.name, what);
    execute format('create or replace trigger wrote_change after update on icd_workbench.%I referencing old table as changed new table as arrived for each statement when (current_user <> ''icd_owner'') execute function icd_governed.wrote(%L)', t.name, what);
    execute format('create or replace trigger wrote_gone after delete on icd_workbench.%I referencing old table as changed for each statement when (current_user <> ''icd_owner'') execute function icd_governed.wrote(%L)', t.name, what);
  end loop;
  create or replace trigger keep before update or delete on icd_governed.events for each row execute function icd_governed.keep();
  create or replace trigger keep_all before truncate on icd_governed.events for each statement execute function icd_governed.keep();
  create or replace trigger keep before update or delete on icd_governed.refused for each row execute function icd_governed.keep();
  create or replace trigger keep_all before truncate on icd_governed.refused for each statement execute function icd_governed.keep();
  -- Without this a view reads as its owner, whom row security does not hold.
  for t in select c.relname as name from pg_catalog.pg_class c where c.relkind = 'v' and c.relnamespace = 'icd_workbench'::regnamespace loop
    execute format('alter view icd_workbench.%I set (security_invoker = true)', t.name);
  end loop;

  -- Rights that were given before stay, but for those that lead past the rules: emptying a table, triggers, and more tables.
  for t in select c.oid::regclass as name, a.privilege_type as what, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a
    where c.relkind in ('r', 'v') and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and a.grantee <> c.relowner
      and (a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE') or a.privilege_type <> 'SELECT' and (c.relname = 'meta' or c.relnamespace = 'icd_governed'::regnamespace)) loop
    execute format('revoke %s on %s from %s cascade', t.what, t.name, t.whom);
  end loop;
  for t in select c.oid::regclass as name, k.attname as col, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom, a.privilege_type as what
    from pg_catalog.pg_attribute k join pg_catalog.pg_class c on c.oid = k.attrelid cross join lateral aclexplode(k.attacl) a where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and a.privilege_type <> 'SELECT' loop
    execute format('revoke %s (%I) on %s from %s cascade', t.what, t.col, t.name, t.whom);
  end loop;
  for t in select c.oid::regclass as name, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a where c.relkind = 'S' and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and a.grantee <> c.relowner loop
    execute format('revoke all on sequence %s from %s cascade', t.name, t.whom);
  end loop;
  for t in select n.nspname as name, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom from pg_catalog.pg_namespace n cross join lateral aclexplode(n.nspacl) a
    where n.nspname in ('icd_workbench', 'icd_governed') and a.grantee <> n.nspowner and a.privilege_type = 'CREATE' loop
    execute format('revoke create on schema %I from %s cascade', t.name, t.whom);
  end loop;
  for t in select distinct f.oid::regprocedure as name, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_catalog.pg_proc f cross join lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a where f.pronamespace = 'icd_governed'::regnamespace and a.grantee <> f.proowner loop
    execute format('revoke all on function %s from %s cascade', t.name, t.whom);
  end loop;

  grant usage on schema icd_workbench, icd_governed to icd_readers;
  grant select on all tables in schema icd_workbench, icd_governed to icd_readers;
  grant insert, update, delete on all tables in schema icd_workbench to icd_members;
  revoke insert, update, delete on icd_workbench.meta from icd_members;
  -- To everybody, as row security and the workbench ask for it in every project.
  grant usage on schema icd_governed to public;
  grant select on icd_governed.meta to public;
  grant execute on function icd_governed.shut(text), icd_governed.standing(text) to public;
  grant execute on function icd_governed.may(bigint, text, text), icd_governed.counting(bigint), icd_governed.problems(bigint), icd_governed.verify(bigint, bigint, text),
    icd_governed.commit(bigint, integer, json, json), icd_governed.approve(bigint, integer, text, integer, integer, text), icd_governed.revoke_approval(bigint, bigint, text),
    icd_governed.release(bigint, integer, text, integer, text, json, text, text), icd_governed.decide(bigint, text, json, text),
    icd_governed.set_policy(bigint, text[], boolean, text), icd_governed.set_right(bigint, name, text, text, boolean, text) to icd_readers;

  update icd_governed.meta set shape = icd_governed.shape();
  for g in select project_id from icd_governed.projects order by project_id loop
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'protected', (select json_build_object('tables', m.format, 'protection', n.format, 'shape', n.shape) from icd_workbench.meta m, icd_governed.meta n));
  end loop;
end $$;

select icd_governed.protect();
