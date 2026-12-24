/**
 * The tables a PostgreSQL database needs, and which collection goes in which.
 * Every identifier in a query comes from here; none is ever built from data.
 *
 * Each collection has a table with one row per record. `data` holds the record
 * as the workbench knows it, field for field, and is the only column that is
 * written with content. The columns after it are worked out from `data` by the
 * database itself, for queries: they cannot disagree with it, a new field is
 * kept before it has a column, and a column can be added or changed without
 * touching a record. There are no keys between the tables, because a project
 * may hold a reference that leads nowhere; Checks reports those.
 */

export const SCHEMA = 'icd_workbench';

/** How a collection lies in its table: a list has a row per element, a map a row per key. */
export type Form = 'list' | 'map';

/** Project key → its table. Any other part of a project is one value in `project_parts`, so a new one needs nothing here. */
export const TABLES: Record<string, { table: string; form: Form }> = {
  signals: { table: 'signals', form: 'list' },
  subsystems: { table: 'subsystems', form: 'list' },
  messages: { table: 'messages', form: 'list' },
  devices: { table: 'devices', form: 'list' },
  deviceTypes: { table: 'device_types', form: 'list' },
  buses: { table: 'buses', form: 'list' },
  busTypes: { table: 'bus_types', form: 'list' },
  realizations: { table: 'realizations', form: 'list' },
  roles: { table: 'message_roles', form: 'map' },
  mappings: { table: 'software_mappings', form: 'list' },
  discreteLinks: { table: 'discrete_links', form: 'list' },
  connectors: { table: 'connectors', form: 'list' },
  connectorTypes: { table: 'connector_types', form: 'list' },
  samplingMethods: { table: 'sampling_methods', form: 'list' },
  dispositions: { table: 'dispositions', form: 'list' },
  approvalRecords: { table: 'approval_records', form: 'list' },
  history: { table: 'history', form: 'list' },
  baselines: { table: 'baselines', form: 'list' },
  lastChanged: { table: 'last_changed', form: 'map' },
};

type Column = [name: string, field: string, type?: 'double precision' | 'boolean'];

const recordTable = (table: string, columns: Column[] = []) => `create table ${SCHEMA}.${table} (
  project_id bigint not null references ${SCHEMA}.projects (id) on delete cascade,
  record text not null,
  copy integer not null default 0,
  position double precision not null,
  data json not null,
${columns.map(([name, field, type]) => `  ${name} ${type ?? 'text'} generated always as (${type ? `(data ->> '${field}')::${type}` : `data ->> '${field}'`}) stored,\n`).join('')}  primary key (project_id, record, copy)
);`;

/** Takes a list out of a record. Nothing when it is absent. */
const each = (list: string, as: string) => `cross join lateral json_array_elements(case when json_typeof(${list}) = 'array' then ${list} else '[]' end) with ordinality as ${as}`;

/**
 * Form 1 of the tables. Databases hold it already, so it is never edited: a
 * later form is one more entry in STEPS, which takes a database on from the
 * form before.
 */
const FORM_1 = `create schema if not exists ${SCHEMA};

-- One row: the form of these tables. A version of the workbench that knows only older forms leaves the database alone.
create table ${SCHEMA}.meta (
  only_row boolean primary key default true check (only_row),
  format integer not null
);

-- "format" is the form of the project's records, which is numbered separately.
create table ${SCHEMA}.projects (
  id bigint generated always as identity primary key,
  name text not null unique,
  format integer not null,
  saved_at timestamptz not null default now(),
  saved_by text not null default current_user
);

-- What a project consists of. kind "value": it is in "value". "list" and "map": it has a table of its own.
create table ${SCHEMA}.project_parts (
  project_id bigint not null references ${SCHEMA}.projects (id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('value', 'list', 'map')),
  value json,
  primary key (project_id, name),
  check ((kind = 'value') = (value is not null))
);

-- In the tables below, "record" tells the records of a project apart, "copy" is above 0 only when
-- two have the same key, and "position" gives their order. "data" is the record.
${[
  recordTable('signals', [['id', 'id'], ['name', 'name'], ['type', 'type'], ['unit', 'unit'], ['min_value', 'min', 'double precision'], ['max_value', 'max', 'double precision'],
    ['rate_hz', 'rateHz', 'double precision'], ['latency_ms', 'latencyMs', 'double precision'], ['accuracy', 'accuracy', 'double precision'], ['bandwidth_hz', 'bandwidthHz', 'double precision'],
    ['owner', 'owner'], ['retired_by', 'retiredBy'], ['description', 'description']]),
  recordTable('subsystems', [['id', 'id'], ['name', 'name']]),
  recordTable('messages', [['id', 'id'], ['name', 'name'], ['subsystem_id', 'subsystemId'], ['description', 'description']]),
  recordTable('devices', [['id', 'id'], ['title', 'title'], ['type_id', 'typeId'], ['supplier', 'supplier'], ['hardware_part', 'hardwarePart'], ['software_part', 'softwarePart'], ['assurance_level', 'assuranceLevel']]),
  recordTable('device_types', [['id', 'id'], ['name', 'name'], ['manufacturer', 'manufacturer'], ['part_number', 'partNumber'], ['revision', 'revision']]),
  recordTable('buses', [['id', 'id'], ['name', 'name'], ['protocol', 'protocol'], ['kind', 'kind'], ['bit_rate', 'bitRate', 'double precision'], ['load_limit_pct', 'loadLimitPct', 'double precision']]),
  recordTable('bus_types', [['name', 'name'], ['base', 'base'], ['description', 'description']]),
  recordTable('realizations', [['id', 'id'], ['message_id', 'messageId'], ['bus', 'bus'], ['title', 'title'], ['example', 'example', 'boolean']]),
  recordTable('message_roles'),
  recordTable('software_mappings', [['device', 'device'], ['signal_id', 'signalId'], ['variable', 'variable'], ['type', 'type'], ['requirement', 'requirement'], ['simulation', 'simulation']]),
  recordTable('discrete_links', [['bus', 'bus'], ['from_device', 'from'], ['to_device', 'to']]),
  recordTable('connectors', [['device', 'dev'], ['ref', 'ref'], ['type', 'type'], ['gender', 'gender']]),
  recordTable('connector_types', [['id', 'id'], ['label', 'label'], ['family', 'family'], ['standard', 'standard']]),
  recordTable('sampling_methods', [['id', 'id'], ['label', 'label']]),
  recordTable('dispositions', [['finding', 'finding'], ['item', 'item'], ['reason', 'reason'], ['reviewer', 'reviewer'], ['date', 'date']]),
  recordTable('approval_records', [['role', 'role'], ['name', 'name'], ['date', 'date'], ['revision', 'revision'], ['checksum', 'checksum']]),
  recordTable('history', [['rev', 'rev'], ['commit_id', 'id'], ['author', 'author'], ['date', 'date'], ['request', 'request'], ['message', 'message']]),
  recordTable('baselines', [['label', 'label'], ['state', 'state'], ['date', 'date'], ['revision', 'revision'], ['actor', 'actor'], ['checksum', 'checksum']]),
  recordTable('last_changed', [['changed_by', 'by'], ['changed_at', 'at']]),
].join('\n\n')}

-- Lists inside records, unfolded for queries.
create view ${SCHEMA}.message_signals as
  select m.project_id, m.id as message_id, s.value #>> '{}' as signal_id, s.ordinality as place
  from ${SCHEMA}.messages m ${each("m.data -> 'signalIds'", 's')};

create view ${SCHEMA}.routing as
  select r.project_id, r.record as message_id, d.key as device, d.value as role
  from ${SCHEMA}.message_roles r cross join lateral json_each_text(r.data) d;

create view ${SCHEMA}.ports as
  select d.project_id, d.id as device, p.value ->> 'name' as name, p.value ->> 'bus' as bus, p.value ->> 'role' as role, p.value ->> 'portId' as port_type
  from ${SCHEMA}.devices d ${each("d.data -> 'ports'", 'p')};

create view ${SCHEMA}.frames as
  select r.project_id, r.id as realization_id, r.message_id, r.bus, f.value ->> 'id' as id, f.value ->> 'label' as label, f.value ->> 'address' as address,
    (f.value ->> 'rateHz')::double precision as rate_hz, (f.value ->> 'payloadBytes')::double precision as payload_bytes, f.value as data
  from ${SCHEMA}.realizations r ${each("r.data -> 'frames'", 'f')};

create view ${SCHEMA}.frame_fields as
  select f.project_id, f.id as frame_id, x.value ->> 'name' as name, x.value ->> 'signalId' as signal_id, f.data -> 'layout' ->> 'unit' as unit,
    (x.value ->> 'start')::double precision as start, (x.value ->> 'len')::double precision as length
  from ${SCHEMA}.frames f ${each("f.data -> 'layout' -> 'fields'", 'x')};

insert into ${SCHEMA}.meta (format) values (1);
`;

/** What a reference to a device or bus is called: by ID, or by name in a project that is still in format 1. Null when nothing has it. */
const called = (table: 'devices' | 'buses', ref: string, project: string) => `(select coalesce(x.name, x.id) from ${SCHEMA}.${table} x
    where x.project_id = ${project} and (x.id = case when ${ref} like 'id:%' then substr(${ref}, 4) else ${ref} end or x.name = ${ref})
    order by x.name = ${ref}, x.position, x.copy limit 1)`;

/**
 * Form 2, for records that refer to devices and buses by ID (format 2 of the
 * project). It adds the names that go with the IDs, for queries. The views keep
 * the columns they had, and with them the rights that were given to them.
 */
const FORM_2 = `alter table ${SCHEMA}.devices
  add column name text generated always as (data ->> 'name') stored,
  add column code text generated always as (data ->> 'code') stored;
alter table ${SCHEMA}.buses
  add column code text generated always as (data ->> 'code') stored;

create or replace view ${SCHEMA}.routing as
  select r.project_id, r.record as message_id, d.key as device, d.value as role,
    ${called('devices', 'd.key', 'r.project_id')} as device_name
  from ${SCHEMA}.message_roles r cross join lateral json_each_text(r.data) d;

create or replace view ${SCHEMA}.ports as
  select d.project_id, d.id as device, p.value ->> 'name' as name, p.value ->> 'bus' as bus, p.value ->> 'role' as role, p.value ->> 'portId' as port_type,
    coalesce(d.name, d.id) as device_name,
    ${called('buses', "(p.value ->> 'bus')", 'd.project_id')} as bus_name
  from ${SCHEMA}.devices d ${each("d.data -> 'ports'", 'p')};

create or replace view ${SCHEMA}.frames as
  select r.project_id, r.id as realization_id, r.message_id, r.bus, f.value ->> 'id' as id, f.value ->> 'label' as label, f.value ->> 'address' as address,
    (f.value ->> 'rateHz')::double precision as rate_hz, (f.value ->> 'payloadBytes')::double precision as payload_bytes, f.value as data,
    ${called('buses', 'r.bus', 'r.project_id')} as bus_name
  from ${SCHEMA}.realizations r ${each("r.data -> 'frames'", 'f')};

update ${SCHEMA}.meta set format = 2;
`;

/** STEPS[n] takes the tables from form n to form n + 1, and records that. Form 0 is a database without them. */
export const STEPS = [FORM_1, FORM_2];

/** The form of the tables this version knows. */
export const TABLES_FORMAT = STEPS.length;

/** What an administrator can run by hand, in one transaction, on a database whose tables are in this form. */
export const setUpScript = (from = 0) => `begin;\n\n${STEPS.slice(from).join('\n')}\ncommit;\n`;
