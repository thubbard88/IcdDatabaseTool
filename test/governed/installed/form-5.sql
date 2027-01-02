do $$
begin
  if (select format from icd_governed.meta) is distinct from 4 then raise exception 'This step is for form 4 of the protection, and this database has another. Nothing was changed.'; end if;
end $$;

-- Whether each part of a block of software, or of a type of one, has an ID that begins with that of what it is in, and each action of a chart
-- sets a port of its own block. It is called once for each of them, so unlike fits() it has a path of its own.
create function icd_governed.own_parts(v jsonb) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  with found (kind, id, start) as (
    select 'ICD-BLK-', x ->> 'id', (v ->> 'id') || '-P' from pg_catalog.jsonb_path_query(v, '$.ports[*]') x
    union all select 'ICD-BLK-', y ->> 'id', (x ->> 'id') || '-A' from pg_catalog.jsonb_path_query(v, '$.ports[*]') x cross join lateral pg_catalog.jsonb_path_query(x, '$.call.parameters[*]') y
    union all select 'ICD-BLK-', y ->> 'id', (x ->> 'id') || '-B' from pg_catalog.jsonb_path_query(v, '$.ports[*]') x cross join lateral pg_catalog.jsonb_path_query(x, '$.icd[*]') y
    union all select 'ICD-BLK-', x ->> 'id', (v ->> 'id') || '-S' from pg_catalog.jsonb_path_query(v, '$.chart.states[*]') x
    union all select 'ICD-BLK-', z.id, z.start from pg_catalog.jsonb_path_query(v, '$.chart.states[*]') x cross join lateral pg_catalog.jsonb_path_query(x, '$.entry[*]') y
      cross join lateral (values (y ->> 'id', (x ->> 'id') || '-A'), (y ->> 'port', (v ->> 'id') || '-P')) z (id, start)
    union all select 'ICD-BLK-', z.id, z.start from pg_catalog.jsonb_path_query(v, '$.chart.states[*]') x cross join lateral pg_catalog.jsonb_path_query(x, '$.during[*]') y
      cross join lateral (values (y ->> 'id', (x ->> 'id') || '-A'), (y ->> 'port', (v ->> 'id') || '-P')) z (id, start)
    union all select 'ICD-BLK-', z.id, z.start from pg_catalog.jsonb_path_query(v, '$.chart.states[*]') x cross join lateral pg_catalog.jsonb_path_query(x, '$.exit[*]') y
      cross join lateral (values (y ->> 'id', (x ->> 'id') || '-A'), (y ->> 'port', (v ->> 'id') || '-P')) z (id, start)
    union all select 'ICD-BLK-', x ->> 'id', (v ->> 'id') || '-T' from pg_catalog.jsonb_path_query(v, '$.chart.transitions[*]') x
    union all select 'ICD-BLK-', x ->> 'id', (v ->> 'id') || '-E' from pg_catalog.jsonb_path_query(v, '$.logic.elements[*]') x
    union all select 'ICD-BTY-', x ->> 'id', (v ->> 'id') || '-M' from pg_catalog.jsonb_path_query(v, '$.members[*]') x
    union all select 'ICD-BTY-', x ->> 'id', (v ->> 'id') || '-V' from pg_catalog.jsonb_path_query(v, '$.values[*]') x)
  select not exists (select from found where kind = pg_catalog.left(v ->> 'id', 8)
    and (pg_catalog.left(id, pg_catalog.length(start)) = start and pg_catalog.substr(id, pg_catalog.length(start) + 1) ~ '^[0-9]{6}$') is not true)
$$;

-- Whether a value has a shape. Has no path of its own, as that would be set again for each value: only functions that have one call it.
create or replace function icd_governed.fits(v jsonb, s jsonb) returns boolean language plpgsql immutable as $$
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
      when 'ownParts' then icd_governed.own_parts(v)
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

select set_config('icd_governed.counted', (icd_governed.shapes() -> 'design')::text, true);

create or replace function icd_governed.shapes() returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $$ select $shapes$
{
"closed": ["history","committed","baselines","baseline","baselineLabel","approvalRecords","dispositions","approvals","missingApprovals","oldNames","releasePolicy"],
"needed": ["baselineLabel","baseline","nextRelease","approvals","commitDraft","history","baselines","signals","subsystems","messages","devices","buses","realizations","mappings","discreteLinks","connectors","connectorTypes","definitions","interfaces","subscriptions"],
"design": ["signals","subsystems","messages","devices","buses","realizations","mappings","discreteLinks","connectors","connectorTypes","samplingMethods","deviceTypes","busTypes","requirementIds","sourceNeeds","blocks","blockTypes","definitions","interfaces","subscriptions","unplaced"],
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
  "committed": {"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"same":"2"},"devices":{"same":"3"},"buses":{"same":"5"},"realizations":{"same":"6"},"mappings":{"same":"24"},"discreteLinks":{"same":"26"},"connectors":{"same":"27"},"connectorTypes":{"same":"29"},"definitions":{"same":"30"},"interfaces":{"same":"32"},"subscriptions":{"same":"33"}},"may":{"samplingMethods":{"same":"34"},"deviceTypes":{"same":"35"},"busTypes":{"same":"36"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},"sourceNeeds":{"same":"37"},"blocks":{"same":"38"},"blockTypes":{"same":"40"},"unplaced":{"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}}}},
  "blockPlaces": {"list":{"must":{"id":"key","at":{"map":{"must":{"x":"number","y":"number"},"may":{}}}},"may":{}}},
  "blockSettings": {"must":{},"may":{"sourceRoot":"text","generatedFolder":"text","bazel":{"is":false},"bazelVisibility":{"list":"text"},"tests":{"is":false},"requirementFiles":{"list":"text"},"requirementBlocks":{"list":"text"},"requirementLevels":{"must":{"by":{"oneOf":["id","file"]},"high":{"list":"text"},"low":{"list":"text"}},"may":{}},"retiredStatuses":{"list":"text"}}},
  "dispositions": {"list":{"must":{"finding":"key","item":"text","text":"text","evidence":"text","reason":"text","reviewer":"text","date":"text"},"may":{}}},
  "removedIds": {"map":"text"},
  "approvalRecords": {"list":{"must":{"role":"key","name":"text","date":"text","revision":"text","checksum":"text"},"may":{"policy":"text"}}},
  "targets": {"list":{"same":"41"}},
  "signalBindings": {"list":{"same":"42"}},
  "configurations": {"list":{"same":"43"}},
  "symbolLists": {"list":{"same":"44"}},
  "integrationNewer": "number",
  "lastChanged": {"map":{"must":{"by":"text","at":"text"},"may":{"content":"text"}}},
  "missingApprovals": {"oneOf":["warn","block"]},
  "library": {"must":{"namespace":"key","supplier":"text"},"may":{}},
  "oldNames": {"must":{"devices":{"map":"key"},"buses":{"map":"key"}},"may":{}},
  "signals": {"list":{"must":{"id":"key","name":"text","type":{"oneOf":["float","bool","enum","uint"]}},"may":{"description":"text","unit":"text","range":"text","resolution":"text","min":"number","max":"number","rateHz":"number","onChange":"bool","latencyMs":"number","endToEndMs":"number","accuracy":"number","bandwidthHz":"number","maxRate":"number","enumValues":{"list":{"must":{"value":"number","name":"text","meaning":"text"},"may":{"reserved":"bool"}}},"owner":"text","validWhen":"text","staleAfter":"text","valueOnLoss":"text","positiveDirection":"text","requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"retiredBy":"text","replaces":"text","libraryIds":{"list":"key"}}}},
  "subsystems": {"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},
  "messages": {"list":{"must":{"id":"key","definition":"key"},"may":{"publisher":"key","output":"key","code":"text","publishersToSettle":{"list":"key"}}}},
  "devices": {"all":[{"same":"4"},{"list":{"must":{"ports":{"list":{"must":{"id":"key"},"may":{"aside":{"map":"any"}}}}},"may":{"interfaceRevision":"key","redundancy":{"must":{"group":"text","channel":"text"},"may":{}},"strapped":{"list":{"must":{"input":"key","address":"text"},"may":{}}},"aside":{"map":"any"}}}}]},
  "buses": {"list":{"must":{"name":"key","id":"key","protocol":"key","kind":"text","settings":{"list":{"tuple":2}},"color":"text","fill":"text","diagram":{"must":{"kind":{"oneOf":["bar","link","stub"]}},"may":{"x":"number","y":"number","w":"number","route":{"oneOf":["over","straight"]}}}},"may":{"bitRate":"number","loadLimitPct":"number","draft":"bool"}}},
  "realizations": {"list":{"must":{"id":"key","messageId":"text","bus":"text","title":"text","frames":{"list":{"when":{"has":"of"},"then":{"must":{"id":"key","of":"key"},"may":{"label":"text","address":"text","payloadBytes":"number","rateHz":"number","signalIds":{"list":"text"},"layout":{"same":"7"},"priority":"number","jitterMs":"number","code":{"must":{},"may":{"name":"text","bytes":"number","icdId":"text"}}}},"else":{"same":"9"}}}},"may":{"port":"key","encodingId":"key","aside":{"map":"any"},"example":"bool","rateNote":"text","note":"text","unassignedLayout":{"same":"7"},"channels":{"list":{"when":{"has":"quantity"},"then":{"must":{"id":"key","signalId":"text","quantity":{"oneOf":["voltage","current"]},"source":{"when":{"has":"use"},"then":{"same":"11"},"else":{"same":"13"}},"receivers":{"same":"22"}},"may":{"description":"text","scaling":{"must":{"engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}},"cable":{"must":{},"may":{"description":"text","resistanceOhm":{"same":"15"}}},"code":{"must":{},"may":{"name":"text"}}}},"else":{"must":{"id":"key","signalId":"text","source":{"when":{"has":"use"},"then":{"same":"11"},"else":{"must":{"use":{"same":"12"}},"may":{}}},"receivers":{"same":"22"}},"may":{"description":"text","scaling":{"must":{"engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}},"cable":{"must":{},"may":{"description":"text","resistanceOhm":{"same":"15"}}},"code":{"must":{},"may":{"name":"text"}}}}}}}}},
  "mappings": {"list":{"when":{"has":"discreteId"},"then":{"same":"25"},"else":{"all":[{"must":{"device":"key","signalId":"key","variable":"text","type":"text","requirement":"text"},"may":{"simulation":"text","unit":"text","subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"unassigned":"any","aside":{"map":"any"}}},"path"]}}},
  "discreteLinks": {"list":{"must":{"bus":"key","from":"text","to":"text","source":{"list":{"tuple":2}},"receiver":{"list":{"tuple":2}},"discretes":{"list":{"when":{"has":"fromWire"},"then":{"must":{"id":"key","name":"text","type":"text","pins":"text","trueLabel":"text","falseLabel":"text","fromWire":"key"},"may":{"activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]},"toWire":"key"}},"else":{"must":{"id":"key","name":"text","type":"text","pins":"text","trueLabel":"text","falseLabel":"text","activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]}},"may":{"toWire":"key"}}}}},"may":{"sourceUse":{"same":"12"},"receiverUse":{"same":"12"}}}},
  "connectors": {"list":{"when":{"has":"use"},"then":{"must":{"dev":"key","ref":"key","use":{"same":"12"},"pins":{"map":{"tuple":5}}},"may":{}},"else":{"same":"28"}}},
  "connectorTypes": {"list":{"must":{"id":"key","label":"text","family":"text","standard":"text","shape":{"oneOf":["D","round","rect"]},"rows":{"list":"number"},"labels":{"oneOf":["numbers","letters","list"]}},"may":{"list":{"list":"text"}}}},
  "samplingMethods": {"list":{"must":{"id":"key","label":"text","summary":"text","delay":{"must":{"nominal":"number","worst":"number"},"may":{}},"error":{"must":{"order":"number","nominal":"number","worst":"number"},"may":{}}},"may":{}}},
  "deviceTypes": {"list":{"must":{"id":"key","name":"text","ports":{"list":{"must":{"id":"key","protocol":"key"},"may":{"variant":"text","direction":{"oneOf":["Transmit","Receive","Bidirectional"]},"rates":{"list":"number"},"electrical":"text","connectorPins":"text","capacity":"number","resource":"text"}}}},"may":{"manufacturer":"text","partNumber":"text","revision":"text","libraryIds":{"list":"key"},"portChanges":{"list":{"must":{"text":"text","reason":"text"},"may":{}}}}}},
  "busTypes": {"list":{"must":{"name":"key","base":"key","settings":{"list":{"must":{"name":"key"},"may":{"unit":"text","value":"text","description":"text"}}},"color":"text","fill":"text"},"may":{"description":"text","maxPayloadBytes":"number","overheadBits":"number","bitsPerByte":"number","address":{"must":{"kind":{"oneOf":["number","text","none"]}},"may":{"noun":"text","max":"number"}}}}},
  "requirementIds": {"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},
  "sourceNeeds": {"list":{"must":{"id":"key","signalId":"key","receiver":"key","nominal":"number","minimum":"number"},"may":{"separateBuses":"bool","losses":{"list":{"oneOf":["lru","bus","connection"]}},"own":{"list":{"must":{"device":"key","reason":"text"},"may":{}}}}}},
  "blocks": {"list":{"all":[{"must":{"id":{"like":"^ICD-BLK-[0-9]{6}$"},"name":"text","kind":{"oneOf":["parent","code","chart","logic"]},"ports":{"list":{"must":{"id":"key","name":"text","place":"number","direction":{"oneOf":["in","out"]}},"may":{"type":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}},"from":"key","calls":"key","call":{"must":{"parameters":{"list":{"must":{"id":"key","name":"text","place":"number","type":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}},"direction":{"oneOf":["in","out"]}},"may":{}}}},"may":{"returns":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}}}},"optional":{"is":true},"delayed":{"is":true},"rateChange":{"is":true},"passesOn":"key","initial":"text","description":"text","icd":{"list":{"must":{"id":"key"},"may":{"lru":"key","signal":"key","message":"key","discrete":"key"}}}}}}},"may":{"description":"text","parent":"key","lrus":{"list":"key"},"rateHz":"number","startStep":"number","order":"number","source":{"must":{"form":{"oneOf":["function","class"]}},"may":{"path":"text","symbol":"text","target":"text"}},"chart":{"must":{"states":{"list":{"must":{"id":"key","name":"text"},"may":{"description":"text","outer":"key","start":"key","entry":{"same":"39"},"during":{"same":"39"},"exit":{"same":"39"}}}},"transitions":{"list":{"must":{"id":"key","from":"key","to":"key","order":"number"},"may":{"description":"text","condition":"text","units":{"map":"text"}}}}},"may":{"start":"key"}},"logic":{"must":{"elements":{"list":{"must":{"id":"key","kind":"text"},"may":{"name":"text","description":"text","from":{"map":"key"},"inputs":"number","op":{"oneOf":["==","!=","<","<=",">",">="]},"value":{"list":"text"},"tolerance":"text","type":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}},"start":"text","wins":{"oneOf":["reset","set"]},"edge":{"oneOf":["rising","falling","both"]},"time":{"must":{"value":"number","unit":{"oneOf":["ms","s"]}},"may":{}}}}}},"may":{}},"lowLevel":{"list":{"must":{"id":"key"},"may":{"title":"text","url":"text"}}},"highLevel":{"list":{"must":{"id":"key"},"may":{"title":"text","url":"text"}}}}},"ownParts","any"]}},
  "blockTypes": {"list":{"all":[{"must":{"id":{"like":"^ICD-BTY-[0-9]{6}$"},"name":"text","kind":{"oneOf":["struct","enum","opaque"]}},"may":{"description":"text","members":{"list":{"must":{"id":"key","name":"text","place":"number","type":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}}},"may":{"initial":"text"}}},"base":"text","values":{"list":{"must":{"id":"key","name":"text","place":"number","number":"text"},"may":{"description":"text"}}},"header":"text","cppName":"text","target":"text","initial":"text"}},"ownParts"]}},
  "definitions": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"encodings":{"list":{"must":{"id":"key","frames":{"list":{"same":"9"}}},"may":{"name":"text"}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"31"},"description":"text","status":"text"}}}},
  "interfaces": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","typeIds":{"list":"text"},"outputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"definition":"key","encodings":{"list":"text"},"configurable":{"list":{"oneOf":["address","rate","layout"]}}},"may":{}}},"inputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"name":"text","accepts":{"list":"text"}},"may":{"minRateHz":"number","timeoutMs":"number","resolution":{"list":{"must":{"signalId":"key","value":"number"},"may":{}}},"configurable":{"list":{"oneOf":["address"]}}}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"31"},"description":"text","hardware":{"must":{},"may":{"connectors":{"list":{"must":{"id":"key","name":"text","configurable":{"list":"text"},"ref":"text","type":"text","gender":{"oneOf":["pin","socket"]},"pins":{"map":{"must":{"name":"text","direction":"text"},"may":{"port":"key","use":"text"}}}},"may":{}}},"discretes":{"list":{"must":{"id":"key","name":"text","configurable":{"list":"text"},"port":"key","side":{"oneOf":["source","receiver"]},"modes":{"list":{"must":{"id":"key","name":"text","rows":{"list":{"tuple":2}}},"may":{}}},"wires":{"list":{"must":{"id":"key","name":"text"},"may":{"activeState":{"oneOf":["Ground","Open"]},"unpowered":{"oneOf":["Ground","Open"]},"contact":{"must":{"connector":"key","pin":"text"},"may":{}}}}}},"may":{}}},"analog":{"list":{"must":{"id":"key","name":"text","configurable":{"list":"text"},"port":"key","side":{"oneOf":["source","receiver"]},"modes":{"list":{"must":{"id":"key","name":"text","quantity":{"oneOf":["voltage","current"]},"end":{"must":{"kind":{"oneOf":["converter","direct"]},"wiring":{"oneOf":["single-ended","differential"]}},"may":{"converter":{"same":"14"},"range":{"must":{"low":"number","high":"number"},"may":{}},"impedanceOhm":{"same":"15"},"errors":{"same":"16"},"filter":{"same":"19"},"pins":{"same":"21"},"responseMs":{"same":"20"},"updateRateHz":"number","transferMs":{"same":"20"},"convertMs":{"same":"20"},"settleMs":{"same":"20"},"clamp":"bool","unpowered":{"oneOf":["zero","open"]},"complianceV":{"same":"15"},"sampleRateHz":"number","trigger":{"oneOf":["free-running","software"]},"channelsInScan":"number","muxMs":{"same":"20"},"acquireMs":{"same":"20"},"senseOhm":{"same":"15"},"openInput":{"oneOf":["low","high","floating"]},"invalidBelow":"number","invalidAbove":"number","onInvalid":"text"}}},"may":{"scaling":{"must":{"signalId":"key","engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}}}}}},"may":{}}}}},"supplierSheets":{"list":{"must":{"port":"key","document":"text","revision":"text","file":"text","sheet":"text","sum":"text","date":"text","rows":{"list":"text"}},"may":{"left":{"list":{"must":{"row":"number","name":"text","says":"text","reason":"text"},"may":{"id":"text","page":"text"}}}}}}}}}},
  "subscriptions": {"list":{"must":{"id":"key","messageId":"key","device":"key"},"may":{"input":"key","bindings":{"list":{"must":{"realizationId":"key","port":"key"},"may":{}}}}}},
  "unplaced": {"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}},
  "roles": {"map":{"map":{"oneOf":["P","S",""]}}},
  "needs": {"list":"key"}
},
"integration": {
  "target": {"same":"41"},
  "signalBinding": {"same":"42"},
  "configuration": {"same":"43"},
  "symbolList": {"same":"44"}
},
"validation": {
  "must": {"errors":"number","warnings":"number"},
  "may": {"unassessed":"number","accepted":"number","reopened":"number","decisions":{"same":"45"}}
},
"releases": {
  "now": {"must":{"label":"key","state":{"oneOf":["Released","Superseded"]}},"may":{"format":"number","date":"text","id":"text","revision":"text","actor":"text","checksum":"text","generator":"text","validation":{"same":"46"},"approvals":{"same":"47"},"snapshot":{"same":"49"},"policy":{"must":{"number":"number","checksum":"text","effective":"any"},"may":{}},"evaluation":{"same":"50"},"checked":{"same":"51"}}},
  "before": {"must":{"label":"key","state":{"oneOf":["Released","Superseded"]}},"may":{"format":"number","date":"text","id":"text","revision":"text","actor":"text","checksum":"text","generator":"text","validation":{"same":"46"},"approvals":{"same":"47"},"snapshot":{"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"list":{"must":{"id":"key","name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}}},"may":{"description":"text","status":"text"}}},"devices":{"same":"4"},"buses":{"same":"5"},"realizations":{"list":{"must":{"id":"key","messageId":"text","bus":"text","title":"text","frames":{"list":{"same":"10"}}},"may":{"example":"bool","rateNote":"text","note":"text","unassignedLayout":{"same":"7"},"channels":{"list":{"must":{"id":"key","signalId":"text","quantity":{"oneOf":["voltage","current"]},"source":{"same":"13"},"receivers":{"list":{"same":"23"}}},"may":{"description":"text","scaling":{"must":{"engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}},"cable":{"must":{},"may":{"description":"text","resistanceOhm":{"same":"15"}}},"code":{"must":{},"may":{"name":"text"}}}}},"layout":{"same":"7"},"code":{"must":{"id":"text","bytes":"number"},"may":{"name":"text","icdId":"text"}}}}},"roles":{"map":{"map":{"oneOf":["P","S",""]}}},"mappings":{"list":{"when":{"has":"discreteId"},"then":{"same":"25"},"else":{"must":{"device":"key","signalId":"key","variable":"text","type":"text","requirement":"text"},"may":{"simulation":"text","unit":"text"}}}},"discreteLinks":{"list":{"must":{"bus":"key","from":"text","to":"text","source":{"list":{"tuple":2}},"receiver":{"list":{"tuple":2}},"discretes":{"list":{"must":{"id":"key","name":"text","type":"text","activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]},"pins":"text","trueLabel":"text","falseLabel":"text"},"may":{}}}},"may":{}}},"connectors":{"list":{"same":"28"}},"connectorTypes":{"same":"29"}},"may":{"samplingMethods":{"same":"34"},"deviceTypes":{"same":"35"},"busTypes":{"same":"36"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},"sourceNeeds":{"same":"37"},"blocks":{"same":"38"},"blockTypes":{"same":"40"}}},"policy":{"must":{"number":"number","checksum":"text","effective":"any"},"may":{}},"evaluation":{"same":"50"},"checked":{"same":"51"}}}
},
"policy": {
  "levels": ["report","settle","block"],
  "rules": [["approvals",["report","block"]],["receivers",["report","settle","block"]],["bindings",["report","settle","block"]],["unassessed",["report","block"]],["estimated",["report","block"]],["open",["report","block"]],["coverage",["report","settle"]],["retired",["report","settle"]],["warnings",["report","settle"]]],
  "files": ["pins","requirements","latency","c-headers","cpp-headers","c-codecs","python-codecs","wireshark","simulink","simulation"],
  "presets": [["development",{"approvals":"report","receivers":"report","bindings":"report","unassessed":"report","estimated":"report","open":"report","coverage":"report","retired":"report","warnings":"report"},[]],["integration",{"approvals":"block","receivers":"settle","bindings":"report","unassessed":"block","estimated":"report","open":"report","coverage":"settle","retired":"report","warnings":"report"},["c-headers","cpp-headers"]],["controlled",{"approvals":"block","receivers":"settle","bindings":"settle","unassessed":"block","estimated":"block","open":"report","coverage":"settle","retired":"settle","warnings":"settle"},["pins","requirements","latency","c-headers","cpp-headers"]]]
},
"reports": {
  "report": {"must":{"policy":{"must":{"number":"number","preset":"key","checksum":"key"},"may":{}},"candidate":{"must":{"revision":"text","checksum":"key"},"may":{}},"base":"any","result":{"oneOf":["passes","blocked"]},"reasons":{"list":{"must":{"key":"key","rule":{"oneOf":["approvals","receivers","bindings","unassessed","estimated","open","coverage","retired","warnings","files","errors","standing","recheck","policy"]},"effect":{"oneOf":["blocks","reported","optional","accepted"]},"nature":{"oneOf":["failing","unassessed"]},"item":"text","text":"text","mend":"text"},"may":{"place":{"must":{"screen":{"like":"^[a-zA-Z]{1,40}$"}},"may":{"param":"text","target":{"map":"text"}}}}}}},"may":{"validation":{"same":"46"}}},
  "checker": {"must":{"version":"key","sha256":{"like":"^[0-9a-f]{64}$"}},"may":{}}
},
"again": {
  "1": {"list":{"must":{"id":"key","name":"text","type":{"oneOf":["float","bool","enum","uint"]}},"may":{"description":"text","unit":"text","range":"text","resolution":"text","min":"number","max":"number","rateHz":"number","onChange":"bool","latencyMs":"number","endToEndMs":"number","accuracy":"number","bandwidthHz":"number","maxRate":"number","enumValues":{"list":{"must":{"value":"number","name":"text","meaning":"text"},"may":{"reserved":"bool"}}},"owner":"text","validWhen":"text","staleAfter":"text","valueOnLoss":"text","positiveDirection":"text","requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"retiredBy":"text","replaces":"text","libraryIds":{"list":"key"}}}},
  "2": {"list":{"must":{"id":"key","definition":"key"},"may":{"publisher":"key","output":"key","code":"text","publishersToSettle":{"list":"key"}}}},
  "3": {"all":[{"same":"4"},{"list":{"must":{"ports":{"list":{"must":{"id":"key"},"may":{"aside":{"map":"any"}}}}},"may":{"interfaceRevision":"key","redundancy":{"must":{"group":"text","channel":"text"},"may":{}},"strapped":{"list":{"must":{"input":"key","address":"text"},"may":{}}},"aside":{"map":"any"}}}}]},
  "4": {"list":{"all":[{"when":{"like":{"id":"^ICD-DEV-[0-9]+$"}},"then":{"when":{"has":"name"},"then":{"must":{"name":"key"},"may":{"code":"text"}},"else":"any"},"else":"any"},{"must":{"id":"key","title":"text","ports":{"list":{"must":{"name":"text","bus":"text"},"may":{"role":{"oneOf":["Transmitter","Receiver"]},"portId":"text"}}},"diagram":{"must":{"x":"number","y":"number"},"may":{}}},"may":{"subsystemId":"text","typeId":"text","supplier":"text","hardwarePart":"text","softwarePart":"text","assuranceLevel":"text","power":{"map":"text"},"sampling":{"must":{"method":"text"},"may":{"rateHz":"number"}}}}]}},
  "5": {"list":{"must":{"name":"key","id":"key","protocol":"key","kind":"text","settings":{"list":{"tuple":2}},"color":"text","fill":"text","diagram":{"must":{"kind":{"oneOf":["bar","link","stub"]}},"may":{"x":"number","y":"number","w":"number","route":{"oneOf":["over","straight"]}}}},"may":{"bitRate":"number","loadLimitPct":"number","draft":"bool"}}},
  "6": {"list":{"must":{"id":"key","messageId":"text","bus":"text","title":"text","frames":{"list":{"when":{"has":"of"},"then":{"must":{"id":"key","of":"key"},"may":{"label":"text","address":"text","payloadBytes":"number","rateHz":"number","signalIds":{"list":"text"},"layout":{"same":"7"},"priority":"number","jitterMs":"number","code":{"must":{},"may":{"name":"text","bytes":"number","icdId":"text"}}}},"else":{"same":"9"}}}},"may":{"port":"key","encodingId":"key","aside":{"map":"any"},"example":"bool","rateNote":"text","note":"text","unassignedLayout":{"same":"7"},"channels":{"list":{"when":{"has":"quantity"},"then":{"must":{"id":"key","signalId":"text","quantity":{"oneOf":["voltage","current"]},"source":{"when":{"has":"use"},"then":{"same":"11"},"else":{"same":"13"}},"receivers":{"same":"22"}},"may":{"description":"text","scaling":{"must":{"engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}},"cable":{"must":{},"may":{"description":"text","resistanceOhm":{"same":"15"}}},"code":{"must":{},"may":{"name":"text"}}}},"else":{"must":{"id":"key","signalId":"text","source":{"when":{"has":"use"},"then":{"same":"11"},"else":{"must":{"use":{"same":"12"}},"may":{}}},"receivers":{"same":"22"}},"may":{"description":"text","scaling":{"must":{"engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}},"cable":{"must":{},"may":{"description":"text","resistanceOhm":{"same":"15"}}},"code":{"must":{},"may":{"name":"text"}}}}}}}}},
  "7": {"must":{"unit":{"oneOf":["bit","byte"]},"total":"number","perRow":"number","major":"number","reversed":"bool","origin":"number","colLeft":"text","colRight":"text","tickNote":"text","fields":{"list":{"must":{"tag":"text","name":"text","start":"number","len":"number","color":"text","detail":"text"},"may":{"signalId":"text","code":{"when":"list","then":{"list":{"same":"8"}},"else":{"same":"8"}}}}}},"may":{"frame":"text","byteOrder":{"oneOf":["little","big"]},"bitNumbering":{"oneOf":["lsb0","msb0"]}}},
  "8": {"must":{"name":"text","value":"text","raw":"text"},"may":{"unit":"text","scale":"number","offset":"number","startBit":"number","bitLength":"number","signalId":"text","invalid":{"list":"number"},"reserved":{"list":{"must":{"from":"number","to":"number"},"may":{}}}}},
  "9": {"all":[{"same":"10"},{"must":{"id":"key"},"may":{}}]},
  "10": {"must":{"rateHz":"number"},"may":{"id":"key","label":"text","address":"text","payloadBytes":"number","signalIds":{"list":"text"},"layout":{"same":"7"},"code":{"must":{},"may":{"name":"text","bytes":"number","icdId":"text"}},"priority":"number","jitterMs":"number"}},
  "11": {"must":{"device":"key","use":{"same":"12"}},"may":{"description":"text"}},
  "12": {"must":{"of":"key"},"may":{"mode":"key","own":{"list":{"must":{"field":"key","value":"any","reason":"text"},"may":{}}}}},
  "13": {"must":{"device":"key","kind":{"oneOf":["converter","direct"]},"wiring":{"oneOf":["single-ended","differential"]}},"may":{"port":"text","description":"text","converter":{"same":"14"},"range":{"must":{"low":"number","high":"number"},"may":{}},"impedanceOhm":{"same":"15"},"errors":{"same":"16"},"filter":{"same":"19"},"pins":{"same":"21"},"responseMs":{"same":"20"},"updateRateHz":"number","transferMs":{"same":"20"},"convertMs":{"same":"20"},"settleMs":{"same":"20"},"clamp":"bool","unpowered":{"oneOf":["zero","open"]},"complianceV":{"same":"15"}}},
  "14": {"must":{"bits":"number","coding":{"oneOf":["unsigned","twos-complement"]}},"may":{"description":"text"}},
  "15": {"must":{"value":"number","basis":{"oneOf":["datasheet","measured","assumed"]}},"may":{"ref":"text"}},
  "16": {"must":{},"may":{"offset":{"same":"17"},"gain":{"same":"17"},"linearity":{"same":"17"},"dnl":{"same":"17"},"reference":{"same":"17"},"noise":{"same":"17"},"offsetDrift":{"same":"18"},"gainDrift":{"same":"18"},"referenceDrift":{"same":"18"},"tempC":{"must":{"min":"number","max":"number","statedAt":"number"},"may":{}},"enob":{"same":"15"}}},
  "17": {"must":{"value":"number","basis":{"oneOf":["datasheet","measured","assumed"]},"unit":{"oneOf":["LSB","%FS","ppmFS","abs"]}},"may":{"ref":"text"}},
  "18": {"must":{"value":"number","basis":{"oneOf":["datasheet","measured","assumed"]},"unit":{"oneOf":["LSB/°C","ppmFS/°C","abs/°C"]}},"may":{"ref":"text"}},
  "19": {"must":{"response":{"oneOf":["none","butterworth","other"]}},"may":{"order":"number","cutoffHz":{"same":"15"},"delayMs":{"same":"20"},"requiredRejectionDb":{"same":"15"}}},
  "20": {"must":{"worst":"number","basis":{"oneOf":["datasheet","measured","assumed"]}},"may":{"nominal":"number","ref":"text"}},
  "21": {"must":{"connector":"text","high":"text"},"may":{"low":"text","shield":"text"}},
  "22": {"list":{"when":{"has":"use"},"then":{"same":"11"},"else":{"same":"23"}}},
  "23": {"must":{"device":"key","kind":{"oneOf":["converter","direct"]},"wiring":{"oneOf":["single-ended","differential"]}},"may":{"port":"text","description":"text","converter":{"same":"14"},"range":{"must":{"low":"number","high":"number"},"may":{}},"impedanceOhm":{"same":"15"},"errors":{"same":"16"},"filter":{"same":"19"},"pins":{"same":"21"},"responseMs":{"same":"20"},"sampleRateHz":"number","trigger":{"oneOf":["free-running","software"]},"channelsInScan":"number","muxMs":{"same":"20"},"acquireMs":{"same":"20"},"convertMs":{"same":"20"},"transferMs":{"same":"20"},"senseOhm":{"same":"15"},"openInput":{"oneOf":["low","high","floating"]},"invalidBelow":"number","invalidAbove":"number","onInvalid":"text"}},
  "24": {"list":{"when":{"has":"discreteId"},"then":{"same":"25"},"else":{"all":[{"must":{"device":"key","signalId":"key","variable":"text","type":"text","requirement":"text"},"may":{"simulation":"text","unit":"text","subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"unassigned":"any","aside":{"map":"any"}}},"path"]}}},
  "25": {"all":[{"must":{"device":"key","discreteId":{"like":"^[^|]+$"},"variable":"text"},"may":{"simulation":"text","aside":{"map":"any"}}},"subject",{"when":{"has":"type"},"then":{"oneOf":[]},"else":"any"},{"when":{"has":"unit"},"then":{"oneOf":[]},"else":"any"},{"when":{"has":"requirement"},"then":{"oneOf":[]},"else":"any"}]},
  "26": {"list":{"must":{"bus":"key","from":"text","to":"text","source":{"list":{"tuple":2}},"receiver":{"list":{"tuple":2}},"discretes":{"list":{"when":{"has":"fromWire"},"then":{"must":{"id":"key","name":"text","type":"text","pins":"text","trueLabel":"text","falseLabel":"text","fromWire":"key"},"may":{"activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]},"toWire":"key"}},"else":{"must":{"id":"key","name":"text","type":"text","pins":"text","trueLabel":"text","falseLabel":"text","activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]}},"may":{"toWire":"key"}}}}},"may":{"sourceUse":{"same":"12"},"receiverUse":{"same":"12"}}}},
  "27": {"list":{"when":{"has":"use"},"then":{"must":{"dev":"key","ref":"key","use":{"same":"12"},"pins":{"map":{"tuple":5}}},"may":{}},"else":{"same":"28"}}},
  "28": {"must":{"dev":"key","ref":"key","type":"text","gender":{"oneOf":["pin","socket"]},"pins":{"map":{"tuple":5}}},"may":{}},
  "29": {"list":{"must":{"id":"key","label":"text","family":"text","standard":"text","shape":{"oneOf":["D","round","rect"]},"rows":{"list":"number"},"labels":{"oneOf":["numbers","letters","list"]}},"may":{"list":{"list":"text"}}}},
  "30": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"encodings":{"list":{"must":{"id":"key","frames":{"list":{"same":"9"}}},"may":{"name":"text"}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"31"},"description":"text","status":"text"}}}},
  "31": {"must":{"id":"key","label":"text","supplier":"text","hash":"text"},"may":{"source":"text"}},
  "32": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","typeIds":{"list":"text"},"outputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"definition":"key","encodings":{"list":"text"},"configurable":{"list":{"oneOf":["address","rate","layout"]}}},"may":{}}},"inputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"name":"text","accepts":{"list":"text"}},"may":{"minRateHz":"number","timeoutMs":"number","resolution":{"list":{"must":{"signalId":"key","value":"number"},"may":{}}},"configurable":{"list":{"oneOf":["address"]}}}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"31"},"description":"text","hardware":{"must":{},"may":{"connectors":{"list":{"must":{"id":"key","name":"text","configurable":{"list":"text"},"ref":"text","type":"text","gender":{"oneOf":["pin","socket"]},"pins":{"map":{"must":{"name":"text","direction":"text"},"may":{"port":"key","use":"text"}}}},"may":{}}},"discretes":{"list":{"must":{"id":"key","name":"text","configurable":{"list":"text"},"port":"key","side":{"oneOf":["source","receiver"]},"modes":{"list":{"must":{"id":"key","name":"text","rows":{"list":{"tuple":2}}},"may":{}}},"wires":{"list":{"must":{"id":"key","name":"text"},"may":{"activeState":{"oneOf":["Ground","Open"]},"unpowered":{"oneOf":["Ground","Open"]},"contact":{"must":{"connector":"key","pin":"text"},"may":{}}}}}},"may":{}}},"analog":{"list":{"must":{"id":"key","name":"text","configurable":{"list":"text"},"port":"key","side":{"oneOf":["source","receiver"]},"modes":{"list":{"must":{"id":"key","name":"text","quantity":{"oneOf":["voltage","current"]},"end":{"must":{"kind":{"oneOf":["converter","direct"]},"wiring":{"oneOf":["single-ended","differential"]}},"may":{"converter":{"same":"14"},"range":{"must":{"low":"number","high":"number"},"may":{}},"impedanceOhm":{"same":"15"},"errors":{"same":"16"},"filter":{"same":"19"},"pins":{"same":"21"},"responseMs":{"same":"20"},"updateRateHz":"number","transferMs":{"same":"20"},"convertMs":{"same":"20"},"settleMs":{"same":"20"},"clamp":"bool","unpowered":{"oneOf":["zero","open"]},"complianceV":{"same":"15"},"sampleRateHz":"number","trigger":{"oneOf":["free-running","software"]},"channelsInScan":"number","muxMs":{"same":"20"},"acquireMs":{"same":"20"},"senseOhm":{"same":"15"},"openInput":{"oneOf":["low","high","floating"]},"invalidBelow":"number","invalidAbove":"number","onInvalid":"text"}}},"may":{"scaling":{"must":{"signalId":"key","engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}}}}}},"may":{}}}}},"supplierSheets":{"list":{"must":{"port":"key","document":"text","revision":"text","file":"text","sheet":"text","sum":"text","date":"text","rows":{"list":"text"}},"may":{"left":{"list":{"must":{"row":"number","name":"text","says":"text","reason":"text"},"may":{"id":"text","page":"text"}}}}}}}}}},
  "33": {"list":{"must":{"id":"key","messageId":"key","device":"key"},"may":{"input":"key","bindings":{"list":{"must":{"realizationId":"key","port":"key"},"may":{}}}}}},
  "34": {"list":{"must":{"id":"key","label":"text","summary":"text","delay":{"must":{"nominal":"number","worst":"number"},"may":{}},"error":{"must":{"order":"number","nominal":"number","worst":"number"},"may":{}}},"may":{}}},
  "35": {"list":{"must":{"id":"key","name":"text","ports":{"list":{"must":{"id":"key","protocol":"key"},"may":{"variant":"text","direction":{"oneOf":["Transmit","Receive","Bidirectional"]},"rates":{"list":"number"},"electrical":"text","connectorPins":"text","capacity":"number","resource":"text"}}}},"may":{"manufacturer":"text","partNumber":"text","revision":"text","libraryIds":{"list":"key"},"portChanges":{"list":{"must":{"text":"text","reason":"text"},"may":{}}}}}},
  "36": {"list":{"must":{"name":"key","base":"key","settings":{"list":{"must":{"name":"key"},"may":{"unit":"text","value":"text","description":"text"}}},"color":"text","fill":"text"},"may":{"description":"text","maxPayloadBytes":"number","overheadBits":"number","bitsPerByte":"number","address":{"must":{"kind":{"oneOf":["number","text","none"]}},"may":{"noun":"text","max":"number"}}}}},
  "37": {"list":{"must":{"id":"key","signalId":"key","receiver":"key","nominal":"number","minimum":"number"},"may":{"separateBuses":"bool","losses":{"list":{"oneOf":["lru","bus","connection"]}},"own":{"list":{"must":{"device":"key","reason":"text"},"may":{}}}}}},
  "38": {"list":{"all":[{"must":{"id":{"like":"^ICD-BLK-[0-9]{6}$"},"name":"text","kind":{"oneOf":["parent","code","chart","logic"]},"ports":{"list":{"must":{"id":"key","name":"text","place":"number","direction":{"oneOf":["in","out"]}},"may":{"type":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}},"from":"key","calls":"key","call":{"must":{"parameters":{"list":{"must":{"id":"key","name":"text","place":"number","type":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}},"direction":{"oneOf":["in","out"]}},"may":{}}}},"may":{"returns":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}}}},"optional":{"is":true},"delayed":{"is":true},"rateChange":{"is":true},"passesOn":"key","initial":"text","description":"text","icd":{"list":{"must":{"id":"key"},"may":{"lru":"key","signal":"key","message":"key","discrete":"key"}}}}}}},"may":{"description":"text","parent":"key","lrus":{"list":"key"},"rateHz":"number","startStep":"number","order":"number","source":{"must":{"form":{"oneOf":["function","class"]}},"may":{"path":"text","symbol":"text","target":"text"}},"chart":{"must":{"states":{"list":{"must":{"id":"key","name":"text"},"may":{"description":"text","outer":"key","start":"key","entry":{"same":"39"},"during":{"same":"39"},"exit":{"same":"39"}}}},"transitions":{"list":{"must":{"id":"key","from":"key","to":"key","order":"number"},"may":{"description":"text","condition":"text","units":{"map":"text"}}}}},"may":{"start":"key"}},"logic":{"must":{"elements":{"list":{"must":{"id":"key","kind":"text"},"may":{"name":"text","description":"text","from":{"map":"key"},"inputs":"number","op":{"oneOf":["==","!=","<","<=",">",">="]},"value":{"list":"text"},"tolerance":"text","type":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}},"start":"text","wins":{"oneOf":["reset","set"]},"edge":{"oneOf":["rising","falling","both"]},"time":{"must":{"value":"number","unit":{"oneOf":["ms","s"]}},"may":{}}}}}},"may":{}},"lowLevel":{"list":{"must":{"id":"key"},"may":{"title":"text","url":"text"}}},"highLevel":{"list":{"must":{"id":"key"},"may":{"title":"text","url":"text"}}}}},"ownParts","any"]}},
  "39": {"list":{"must":{"id":"key","port":"key","value":"text"},"may":{"unit":"text"}}},
  "40": {"list":{"all":[{"must":{"id":{"like":"^ICD-BTY-[0-9]{6}$"},"name":"text","kind":{"oneOf":["struct","enum","opaque"]}},"may":{"description":"text","members":{"list":{"must":{"id":"key","name":"text","place":"number","type":{"must":{"base":"key"},"may":{"length":"number","unit":"text"}}},"may":{"initial":"text"}}},"base":"text","values":{"list":{"must":{"id":"key","name":"text","place":"number","number":"text"},"may":{"description":"text"}}},"header":"text","cppName":"text","target":"text","initial":"text"}},"ownParts"]}},
  "41": {"when":{"like":{"id":"^ICD-TGT-000[12]$"}},"then":{"must":{"id":{"like":"^ICD-TGT-[0-9]+$"}},"may":{"key":"text","name":"text","kind":{"oneOf":["software","observer"]},"names":{"oneOf":["lru","target"]},"place":"number","description":"text","adapter":"text","retired":"bool"}},"else":{"must":{"id":{"like":"^ICD-TGT-[0-9]+$"},"key":"text","name":"text","kind":{"oneOf":["software","observer"]},"names":{"oneOf":["lru","target"]},"place":"number"},"may":{"description":"text","adapter":"text","retired":"bool"}}},
  "42": {"all":[{"must":{"id":{"like":"^ICD-BND-[0-9]+$"},"target":{"like":"^ICD-TGT-[0-9]+$"},"device":{"like":"^ICD-DEV-[0-9]+$"},"path":"key"},"may":{"subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"signalId":"key","unassigned":"any","discreteId":"key","field":{"oneOf":["value"]},"type":"text","unit":"text","conversion":{"must":{"scale":"number","offset":"number"},"may":{}},"requirement":"text","note":"text","optional":"bool","point":{"oneOf":["variable","wire"]},"via":"text","sample":{"when":{"text":"update"},"then":"any","else":{"must":{"rateHz":"number"},"may":{}}},"alternates":{"list":"text"}}},"subject",{"when":{"has":"discreteId"},"then":"any","else":"path"}]},
  "43": {"must":{"id":{"like":"^ICD-CFG-[0-9]+$"},"name":"text","default":"key","lrus":{"map":"key"}},"may":{"observers":{"list":"key"}}},
  "44": {"must":{"id":{"like":"^ICD-TGT-[0-9]+$"},"file":"key","read":"text","symbols":{"list":{"must":{"name":"key"},"may":{"type":"text","access":{"oneOf":["read","write","both"]}}}}},"may":{}},
  "45": {"list":{"must":{"finding":"key","item":"text","text":"text","evidence":"text","reason":"text","reviewer":"text","date":"text"},"may":{}}},
  "46": {"must":{"errors":"number","warnings":"number"},"may":{"unassessed":"number","accepted":"number","reopened":"number","decisions":{"same":"45"}}},
  "47": {"must":{"given":{"same":"48"},"missing":{"list":"text"}},"may":{}},
  "48": {"list":{"must":{"role":"key","name":"text","date":"text","revision":"text","checksum":"text"},"may":{"policy":"text"}}},
  "49": {"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"same":"2"},"devices":{"same":"3"},"buses":{"same":"5"},"realizations":{"same":"6"},"mappings":{"same":"24"},"discreteLinks":{"same":"26"},"connectors":{"same":"27"},"connectorTypes":{"same":"29"},"definitions":{"same":"30"},"interfaces":{"same":"32"},"subscriptions":{"same":"33"}},"may":{"samplingMethods":{"same":"34"},"deviceTypes":{"same":"35"},"busTypes":{"same":"36"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},"sourceNeeds":{"same":"37"},"blocks":{"same":"38"},"blockTypes":{"same":"40"},"unplaced":{"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}}}},
  "50": {"must":{"result":{"oneOf":["passes","blocked"]},"reasons":{"list":"any"}},"may":{}},
  "51": {"when":{"has":"name"},"then":{"must":{"name":"text","date":"text","version":"text","sha256":"text","event":"number"},"may":{}},"else":"any"}
}
}
$shapes$::jsonb $$;

-- No sum for a project that already holds a part which comes to the design with this form: settle() names whose that is.
update icd_governed.tally t set held = null where exists (select from jsonb_array_elements_text(icd_governed.shapes() -> 'design') k join icd_workbench.project_parts x on x.project_id = t.project_id
  where not current_setting('icd_governed.counted')::jsonb ? k and (x.name = k or x.name = 'committed' and x.value::jsonb ? k));

-- The names for what a design and the changes of a commit hold.
create or replace function icd_governed.asks(design jsonb, changes jsonb) returns text[] language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array_remove(array[
    case when jsonb_path_exists(design, '$.sourceNeeds') or jsonb_path_exists(changes, '$[*] ? (@.path[0] == "sourceNeeds")') then 'sources' end,
    case when jsonb_path_exists(design, '$.interfaces[*].revisions[*].supplierSheets') or jsonb_path_exists(changes, '$[*] ? (@.path[0] == "interfaces" && (@.path[4] == "supplierSheets" || exists (@.before.**.supplierSheets) || exists (@.after.**.supplierSheets)))') then 'supplier-source' end,
    case when jsonb_path_exists(design, '$ ? (exists (@.interfaces[*].revisions[*].hardware) || exists (@.connectors[*].use) || exists (@.discreteLinks[*].sourceUse) || exists (@.discreteLinks[*].receiverUse) || exists (@.discreteLinks[*].discretes[*].fromWire) || exists (@.discreteLinks[*].discretes[*].toWire) || exists (@.realizations[*].channels[*].source.use) || exists (@.realizations[*].channels[*].receivers[*].use))') or jsonb_path_exists(changes, '$[*] ? (@.path[0] == "connectors" && (@.path[2] == "use" || exists (@.before.use) || exists (@.after.use) || exists (@.before[*].use) || exists (@.after[*].use)) || (@.path[0] == "interfaces" || @.path[0] == "discreteLinks" || @.path[0] == "realizations") && (exists (@.path[2 to last] ? (@ == "hardware")) || exists (@.path[2 to last] ? (@ == "use")) || exists (@.path[2 to last] ? (@ == "sourceUse")) || exists (@.path[2 to last] ? (@ == "receiverUse")) || exists (@.path[2 to last] ? (@ == "fromWire")) || exists (@.path[2 to last] ? (@ == "toWire")) || exists (@.before.**.hardware) || exists (@.after.**.hardware) || exists (@.before.**.use) || exists (@.after.**.use) || exists (@.before.**.sourceUse) || exists (@.after.**.sourceUse) || exists (@.before.**.receiverUse) || exists (@.after.**.receiverUse) || exists (@.before.**.fromWire) || exists (@.after.**.fromWire) || exists (@.before.**.toWire) || exists (@.after.**.toWire)))') then 'shared-hardware' end,
    case when jsonb_path_exists(design, '$ ? (exists (@.blocks[*]) || exists (@.blockTypes[*]) || exists (@.blockPlaces[*].at.*) || exists (@.blockSettings.*))') or jsonb_path_exists(changes, '$[*] ? (@.path[0] == "blocks" || @.path[0] == "blockTypes" || @.path[0] == "blockPlaces" || @.path[0] == "blockSettings")') then 'software-blocks' end
  ], null)
$$;

-- Whether a project holds what a name in "needs" stands for: in the working copy, in what is committed, in a release or in a commit. Null for a name that is not known here.
create or replace function icd_governed.has_need(p bigint, need text) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select case need
    when 'release-policy' then exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'releasePolicy')
    when 'sources' then exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'sourceNeeds') or icd_governed.recorded(p, need)
    when 'supplier-source' then exists (select from icd_workbench.interface_revisions x where x.project_id = p and x.data -> 'revision' -> 'supplierSheets' is not null) or icd_governed.recorded(p, need)
    when 'shared-hardware' then exists (select from icd_workbench.interface_revisions x where x.project_id = p and x.data -> 'revision' -> 'hardware' is not null)
      or exists (select from icd_workbench.connectors x where x.project_id = p and x.data -> 'use' is not null)
      or exists (select from icd_workbench.discrete_links x where x.project_id = p and jsonb_path_exists(x.data::jsonb, '$ ? (exists (@.sourceUse) || exists (@.receiverUse) || exists (@.discretes[*].fromWire) || exists (@.discretes[*].toWire))'))
      or exists (select from icd_workbench.realizations x where x.project_id = p and jsonb_path_exists(x.data::jsonb, '$.channels[*] ? (exists (@.source.use) || exists (@.receivers[*].use))')) or icd_governed.recorded(p, need)
    when 'software-blocks' then exists (select from icd_workbench.project_parts x where x.project_id = p and case x.name when 'blocks' then jsonb_path_exists(x.value::jsonb, '$[*]') when 'blockTypes' then jsonb_path_exists(x.value::jsonb, '$[*]') when 'blockPlaces' then jsonb_path_exists(x.value::jsonb, '$[*].at.*') when 'blockSettings' then jsonb_path_exists(x.value::jsonb, '$.*') end) or icd_governed.recorded(p, need)
    else case when need like 'logic-element-_%' then exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'blocks' and jsonb_path_exists(x.value::jsonb, '$[*].logic.elements[*] ? (@.kind == $k)', jsonb_build_object('k', substr(need, 15))))
      or exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'committed' and jsonb_path_exists(x.value::jsonb, '$.blocks[*].logic.elements[*] ? (@.kind == $k)', jsonb_build_object('k', substr(need, 15))))
      or exists (select from icd_workbench.baselines x where x.project_id = p and jsonb_path_exists((x.data -> 'snapshot')::jsonb, '$.blocks[*].logic.elements[*] ? (@.kind == $k)', jsonb_build_object('k', substr(need, 15))))
      or exists (select from icd_workbench.history x where x.project_id = p and jsonb_path_exists((x.data -> 'changes')::jsonb, '$[*] ? (@.path[0] == "blocks" && (exists (@.before.**.elements[*] ? (@.kind == $k)) || exists (@.after.**.elements[*] ? (@.kind == $k)) || exists (@.path[*] ? (@ == "elements")) && (exists (@.before[*] ? (@.kind == $k)) || @.path[last] == "kind" && @.before == $k || exists (@.after[*] ? (@.kind == $k)) || @.path[last] == "kind" && @.after == $k)))', jsonb_build_object('k', substr(need, 15)))) end
  end
$$;

do $$
declare
  g record;
begin
  alter table icd_workbench.project_parts disable trigger user;
  alter table icd_workbench.projects disable trigger user;
  for g in select project_id as p from icd_governed.projects order by project_id loop
    if icd_governed.has_need(g.p, 'software-blocks') and not exists (select from icd_workbench.project_parts y where y.project_id = g.p and y.name = 'needs' and json_typeof(y.value) = 'array' and y.value::jsonb ? 'software-blocks') then
      perform icd_governed.put_part(g.p, 'needs', (select json_agg(n order by o) from (select n, o from icd_workbench.project_parts x cross join lateral json_array_elements_text(case when json_typeof(x.value) = 'array' then x.value else '[]' end) with ordinality y (n, o) where x.project_id = g.p and x.name = 'needs'
        union all select 'software-blocks', 1000000) x));
      update icd_workbench.projects set format = format - format % 1000 + 7 where id = g.p and format % 1000 < 7;
    end if;
  end loop;
  alter table icd_workbench.project_parts enable trigger user;
  alter table icd_workbench.projects enable trigger user;
end $$;

-- Whether the software of a design is not as the workbench reads it: a list that is not in the order of its IDs, or an empty list of blocks or types.
create function icd_governed.unordered(design jsonb) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select design -> 'blocks' = '[]' is true or design -> 'blockTypes' = '[]' is true or exists (
    select from unnest('{"$.blocks","$.blocks[*].lrus","$.blocks[*].ports","$.blocks[*].ports[*].icd","$.blocks[*].ports[*].call.parameters","$.blocks[*].chart.states","$.blocks[*].chart.states[*].entry","$.blocks[*].chart.states[*].during","$.blocks[*].chart.states[*].exit","$.blocks[*].chart.transitions","$.blocks[*].logic.elements","$.blocks[*].lowLevel","$.blocks[*].highLevel","$.blockTypes","$.blockTypes[*].members","$.blockTypes[*].values"}'::jsonpath[]) a (place) cross join lateral jsonb_path_query(design, a.place) l (held)
      cross join lateral (select y.id, lag(y.id) over (order by y.n) as before from (select coalesce(x ->> 'id', x #>> '{}'), n from jsonb_array_elements(case when jsonb_typeof(l.held) = 'array' then l.held else '[]' end) with ordinality z (x, n)) y (id, n)) w
    -- The program and the server order characters beyond the first 65536 in two ways, so those are left alone.
    where w.before collate "C" > w.id collate "C" and w.before || w.id !~ E'[\U00010000-\U0010FFFF]')
$$;

create or replace function icd_governed.commit(p bigint, made_on integer, history_record json, content json) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  why text;
  now_sum text;
  was json;
  who json;
  noted json;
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
      when icd_governed.unnoted(p) then 'The project holds edits that nobody is noted for. An administrator of the database settles that first. The page "Protection, rights and events" says how.'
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
      when exists (select from unnest(icd_governed.asks(content::jsonb, (history_record -> 'changes')::jsonb)) n where not exists (select from icd_workbench.project_parts y where y.project_id = p and y.name = 'needs' and json_typeof(y.value) = 'array' and y.value::jsonb ? n)) then 'The commit holds something that earlier versions of ICD Workbench do not know, and the project does not say so in what it needs.'
      when icd_governed.misspelled(content) is not null then format('The design holds the number %s. ICD Workbench writes it in another way, and would find another checksum.', left(icd_governed.misspelled(content), 40))
      when icd_governed.unordered(content::jsonb) then 'The design holds software as blocks in another order than ICD Workbench writes, or an empty list of it. ICD Workbench would find another checksum.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    history_record := icd_governed.signed(history_record, 'author', 'date');
    insert into icd_workbench.history (project_id, record, position, data)
      select p, history_record ->> 'id', coalesce(min(position), 0) - 1, history_record from icd_workbench.history where project_id = p;
    perform icd_governed.put_part(p, 'committed', content);
    select json_agg(json_build_object('login', login, 'loginId', id) order by id) into who from (select login::text, login_id::bigint as id from icd_governed.contributors where project_id = p
      union select rolname::text, oid::bigint from pg_catalog.pg_roles where rolname = session_user) c;
    select json_agg(json_build_object('login', c.login, 'loginId', c.login_id::bigint, 'firstAfter', coalesce(c.first_after, 0), 'lastAfter', coalesce(c.last_after, 0)) order by c.login_id, c.login) into noted from icd_governed.contributors c where c.project_id = p;
    -- Whoever wrote something that this commit leaves out is an author of a later one. Nobody can add to them meanwhile: see wrote().
    if exists (select from icd_governed.contributors where project_id = p) and icd_governed.checksum(icd_governed.working(p)) = now_sum then
      delete from icd_governed.contributors where project_id = p;
    end if;
    update icd_governed.projects set commit_no = commit_no + 1, revision = history_record ->> 'rev', checksum = now_sum where project_id = p;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'commit', json_build_object('commit', s.commit_no + 1, 'id', history_record ->> 'id',
      'revision', history_record ->> 'rev', 'before', s.checksum, 'after', now_sum, 'authors', who, 'noted', noted, 'seal', icd_governed.sum_of(history_record::text))));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'commit', sqlerrm);
  end;
end $$;

create or replace function icd_governed.wrote() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  touched bigint[] := '{}';
  p bigint;
  known jsonb := icd_governed.shapes();
  bad text;
  its_key uuid;
  more numeric := 0;
  beside boolean := false;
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
      if exists (select from icd_workbench.projects w where w.id = p and w.format % 1000 >= 7) and not exists (select from icd_workbench.project_parts y where y.project_id = p and y.name = 'needs' and json_typeof(y.value) = 'array') then
        raise exception 'ICD Workbench could not open the project without its part %.', 'needs' using errcode = '22023';
      end if;
      if tg_op <> 'INSERT' then
        select n into bad from changed x cross join lateral json_array_elements_text(case when json_typeof(x.value) = 'array' then x.value else '[]' end) n where x.project_id = p and x.name = 'needs' and not exists (select from icd_workbench.project_parts y where y.project_id = p and y.name = 'needs' and json_typeof(y.value) = 'array' and y.value::jsonb ? n) limit 1;
        if bad is not null then raise exception 'The project keeps the name "%" in what it needs, as what that stands for may still be asked for.', bad using errcode = '22023'; end if;
      end if;
      if tg_op = 'INSERT' then
        select n into bad from arrived x cross join lateral json_array_elements_text(case when json_typeof(x.value) = 'array' then x.value else '[]' end) n where x.project_id = p and x.name = 'needs' and icd_governed.has_need(p, n) is null limit 1;
      elsif tg_op = 'UPDATE' then
        select n into bad from arrived x cross join lateral json_array_elements_text(case when json_typeof(x.value) = 'array' then x.value else '[]' end) n where x.project_id = p and x.name = 'needs' and icd_governed.has_need(p, n) is null
          and not exists (select from changed c where c.project_id = p and c.name = 'needs' and json_typeof(c.value) = 'array' and c.value::jsonb ? n) limit 1;
      end if;
      if bad is not null then raise exception 'The project would hold "%", made by a newer version of ICD Workbench. The protection of this database does not know what that is, so it does not take it.', bad using errcode = '22023'; end if;
      -- One that gets another name counts under both. By itself for each: with an insert there is no table "changed" to ask.
      beside := true;
      if tg_op <> 'INSERT' then beside := not exists (select from changed x where x.project_id = p and x.name not in ('blockPlaces', 'blockSettings')); end if;
      if tg_op <> 'DELETE' then beside := beside and not exists (select from arrived x where x.project_id = p and x.name not in ('blockPlaces', 'blockSettings')); end if;
      if tg_op <> 'DELETE' then
        select x.name into bad from arrived x where x.project_id = p and not case x.kind when 'value' then known -> 'parts' -> x.name is null and icd_governed.sound(x.value) or icd_governed.readable(x.value, known -> 'parts' -> x.name)
          else x.kind is not distinct from known -> 'tables' -> x.name ->> 'form' end limit 1;
      end if;
    elsif tg_table_name = 'integration_records' then
      if tg_op <> 'DELETE' then
        select x.id into bad from arrived x where x.project_id = p and not case x.kind
        when 'format' then x.id = 'integration' and coalesce(x.data ->> 'format' ~ '^[1-9][0-9]{0,8}$' and json_typeof(x.data -> 'format') = 'number' and (x.data ->> 'format')::integer <= 3 and icd_governed.sound(x.data), false)
        when 'symbolList' then case when length(x.data::text) > 20000000 or x.data ->> 'id' is distinct from x.id or not icd_governed.readable(x.data, known -> 'integration' -> x.kind) then false
          else x.data::jsonb - '{id,file,read,symbols}'::text[] = '{}' and not exists (select from json_array_elements(x.data -> 'symbols') s where s::jsonb - '{name,type,access}'::text[] <> '{}') end
        else known -> 'integration' -> x.kind is null and icd_governed.sound(x.data) or x.data ->> 'id' is not distinct from x.id and icd_governed.readable(x.data, known -> 'integration' -> x.kind) end limit 1;
        if bad is null and exists (select from icd_workbench.integration_records l where l.project_id = p and l.kind = 'symbolList') and not exists (select from icd_workbench.integration_records f where f.project_id = p and f.kind = 'format' and case when f.kind = 'format' then (f.data ->> 'format')::integer end >= 3) then
          raise exception 'A list of names needs integration data in format 3.' using errcode = '22023';
        end if;
      end if;
      -- By itself: with an insert there is no table "changed" to ask.
      if bad is null and tg_op <> 'INSERT' then
        if exists (select from changed x where x.project_id = p and x.kind = 'format' and not exists (select from icd_workbench.integration_records f where f.project_id = p and f.kind = 'format' and f.id = x.id
          and (case when f.kind = 'format' then (f.data ->> 'format')::integer end >= case when x.kind = 'format' then (x.data ->> 'format')::integer end or case when x.kind = 'format' then (x.data ->> 'format')::integer end = 3 and not exists (select from icd_workbench.integration_records l where l.project_id = p and l.kind = 'symbolList')
            and (case when f.kind = 'format' then (f.data ->> 'format')::integer end = 2 or not exists (select from icd_workbench.integration_records b where b.project_id = p and b.kind = 'signalBinding' and coalesce(b.data -> 'frameId', b.data -> 'port', b.data -> 'unassigned', b.data -> 'discreteId') is not null))))) then
          raise exception 'The format of the integration data does not go back while something in it needs it.' using errcode = '22023';
        end if;
      end if;
    elsif tg_op = 'DELETE' then null;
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
    if tg_argv[0] = 'author' and not beside then
      insert into icd_governed.contributors (project_id, login_id, login) select p, oid, rolname from pg_catalog.pg_roles where rolname = session_user
        on conflict (project_id, login_id, login) do update set login = excluded.login;
      update icd_governed.contributors c set first_after = coalesce(c.first_after, s.events), last_after = s.events from icd_governed.projects s where s.project_id = p and c.project_id = p and c.login = session_user and c.login_id = (select oid from pg_catalog.pg_roles where rolname = session_user);
      -- What the design in the working copy adds up to goes along with each change that is seen here, and with no other. See unnoted().
      select t.key into its_key from icd_governed.tally t where t.project_id = p;
      more := 0;
      if tg_table_name = 'project_parts' then
        if tg_op <> 'DELETE' then more := more + (select coalesce(sum(icd_governed.mark(its_key, 'project_parts', x.name, 0, 0, x.kind || ':' || coalesce(x.value::text, ''))), 0) from arrived x where x.project_id = p and known -> 'design' @> to_jsonb(x.name)); end if;
        if tg_op <> 'INSERT' then more := more - (select coalesce(sum(icd_governed.mark(its_key, 'project_parts', x.name, 0, 0, x.kind || ':' || coalesce(x.value::text, ''))), 0) from changed x where x.project_id = p and known -> 'design' @> to_jsonb(x.name)); end if;
      elsif exists (select from jsonb_each(known -> 'tables') k where known -> 'design' @> to_jsonb(k.key) and k.value ->> 'table' is not null and k.value ->> 'table' = tg_table_name) then
        if tg_op <> 'DELETE' then more := more + (select coalesce(sum(icd_governed.mark(its_key, tg_table_name, x.record, x.copy, x.position, x.data::text)), 0) from arrived x where x.project_id = p); end if;
        if tg_op <> 'INSERT' then more := more - (select coalesce(sum(icd_governed.mark(its_key, tg_table_name, x.record, x.copy, x.position, x.data::text)), 0) from changed x where x.project_id = p); end if;
      end if;
      if more <> 0 then update icd_governed.tally t set held = t.held + more where t.project_id = p; end if;
    end if;
  end loop;
  return null;
end $$;

create or replace function icd_governed.govern(p bigint, manager name, roles text[], allow_self boolean, reason text) returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  content json;
  a pg_catalog.pg_roles;
  bad text;
  rules json;
  held json;
begin
  -- With an older view of the data than the lock gives, somebody's last change would be missing in what is sealed.
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  perform from icd_workbench.projects where id = p for update;
  if not found then raise exception 'There is no such project.'; end if;
  if p > coalesce(pg_sequence_last_value(pg_get_serial_sequence('icd_workbench.projects', 'id')::regclass), 0) then raise exception 'The number of this project does not come from the server. Make a copy with "ICD Workbench: Copy Project", and govern that one. Nothing was changed.'; end if;
  select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
  if not icd_governed.is_design(content) or not exists (select from icd_workbench.projects where id = p and format in (4, 5, 6, 7))
    or not exists (select from icd_workbench.project_parts where project_id = p and name = 'oldNames')
    or exists (select from jsonb_array_elements_text(icd_governed.shapes() -> 'needed') k where not exists (select from icd_workbench.project_parts where project_id = p and name = k)) then
    raise exception 'This project is of an older form, or was not stored by this version. Open it in ICD Workbench and save it first.';
  end if;
  -- Of a record that cannot be read nobody could open the project, and nobody could take it out any more.
  bad := icd_governed.unreadable(p);
  if bad is not null then raise exception 'ICD Workbench could not read %. Mend or remove it first. Nothing was changed.', bad; end if;
  if not icd_governed.are_roles(roles) or allow_self is null or icd_governed.blank(reason) then raise exception 'Name at least one approval, say whether people may approve their own work, and give a reason.'; end if;
  select * into a from pg_catalog.pg_roles r where r.rolname = manager;
  if a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid) then raise exception 'The account % cannot be the project manager: it does not exist, cannot sign in, or is above the rules%.', manager, coalesce(': ' || icd_governed.above_by(a.oid), ''); end if;
  if exists (select from icd_governed.checkers c where c.login = manager) then raise exception 'The account % is a checker, and a checker can have no other right. Name another project manager. Nothing was changed.', manager; end if;
  select n into bad from icd_workbench.project_parts x cross join lateral json_array_elements_text(case when json_typeof(x.value) = 'array' then x.value else '[]' end) n where x.project_id = p and x.name = 'needs' and icd_governed.has_need(p, n) is null limit 1;
  if bad is not null then raise exception 'The project says that it needs "%", made by a newer version of ICD Workbench. The protection of this database does not know what that is. Nothing was changed.', bad; end if;
  select value into rules from icd_workbench.project_parts where project_id = p and name = 'releasePolicy';
  if json_typeof(rules) = 'null' then rules := null; end if;
  if rules is not null then
    bad := coalesce(icd_governed.policy_error(rules), icd_governed.policy_refused(rules));
    if bad is not null then raise exception '% Change the release policy of the project first. Nothing was changed.', bad; end if;
    rules := icd_governed.policy_record(rules, 1);
  end if;
  -- The parts that say where the records are. One that is not there yet would leave the records unread.
  insert into icd_workbench.project_parts (project_id, name, kind) select p, x, 'list' from unnest('{history,baselines,dispositions,approvalRecords}'::text[]) x on conflict (project_id, name) do nothing;
  if exists (select from icd_workbench.project_parts where project_id = p and name in ('history', 'baselines', 'dispositions', 'approvalRecords') and kind <> 'list') then raise exception 'The records of this project are not stored as lists. It cannot be governed.'; end if;
  -- Before it is governed: from then on these are closed, to an administrator as well.
  perform icd_governed.put_part(p, 'approvals', to_json(roles));
  perform icd_governed.put_part(p, 'missingApprovals', '"block"');
  if rules is null then delete from icd_workbench.project_parts where project_id = p and name = 'releasePolicy'; else perform icd_governed.hold_policy(p, rules); end if;
  select json_agg(n order by o) into held from (select n, o from icd_workbench.project_parts x cross join lateral json_array_elements_text(case when json_typeof(x.value) = 'array' then x.value else '[]' end) with ordinality y (n, o) where x.project_id = p and x.name = 'needs'
    union all select n, 1000000 + o from unnest(array['release-policy', 'sources', 'supplier-source', 'shared-hardware', 'software-blocks']) with ordinality y (n, o) where icd_governed.has_need(p, n) and not exists (select from icd_workbench.project_parts y where y.project_id = p and y.name = 'needs' and json_typeof(y.value) = 'array' and y.value::jsonb ? n)) x;
  if held is not null then
    perform icd_governed.put_part(p, 'needs', held);
    update icd_workbench.projects set format = 7 where id = p and format < 7;
  end if;
  -- A version of the workbench that does not know governed projects leaves one with this number alone.
  update icd_workbench.projects set format = format + 1000 where id = p;
  insert into icd_governed.projects (project_id, events, revision, checksum, required, self_approval)
    values (p, 1, coalesce((select data ->> 'rev' from icd_workbench.history where project_id = p order by position limit 1), 'r0'), icd_governed.checksum(content), roles, allow_self);
  insert into icd_governed.rights values (p, manager, a.oid, 'manage', '');
  perform icd_governed.record(p, 'governed', icd_governed.joined((select row_to_json(x) from (select reason, manager, 1 as commit, 1 as policy, roles as required, allow_self as "selfApproval",
    (select checksum from icd_governed.projects where project_id = p) as after, false as verified,
    (select coalesce(json_agg(json_build_object('in', o.t, 'record', o.record, 'copy', o.copy, 'seal', icd_governed.sum_of(o.data::text)) order by o.t, o.record, o.copy), '[]') from (
      select 'history' as t, record, copy, data from icd_workbench.history where project_id = p
      union all select 'baselines', record, copy, data from icd_workbench.baselines where project_id = p
      union all select 'approval_records', record, copy, data from icd_workbench.approval_records where project_id = p
      union all select 'dispositions', record, copy, data from icd_workbench.dispositions where project_id = p) o) as earlier) x), case when rules is not null then json_build_object('releasePolicy', rules) end));
  insert into icd_governed.tally (project_id) values (p);
  update icd_governed.tally set held = icd_governed.tallied(p) where project_id = p;
  if rules is not null then update icd_governed.projects set release_policy = rules, policy_sum = icd_governed.checksum(icd_governed.effective_policy(rules, roles, allow_self)) where project_id = p; end if;
end $$;

-- Sets up owners, row security, triggers and rights on the tables that are there. It has to run again when a new form of them
-- brings more: the workbench does that in the same transaction. Each governed project then gets an event.
create or replace function icd_governed.protect() returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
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
    elsif t.name = 'checkers' then
      execute format('create policy seen on %s.%I for select using (false)', t.s, t.name);
      continue;
    end if;
    execute format('create policy seen on %s.%I for select using (not %I <@ (select icd_governed.shut(''read'')))', t.s, t.name, case when t.s::text = 'icd_workbench' and t.name = 'projects' then 'id' else 'project_id' end);
    continue when t.s::text = 'icd_governed' or t.name = 'meta';
    editable := case
      when t.name = 'projects' then 'not id <@ (select icd_governed.shut(''edit''))'
      when t.name in ('history', 'baselines', 'approval_records', 'dispositions') then 'not project_id <@ (select icd_governed.shut(''none''))'
      -- A part says in which form a collection is held, so whoever writes the row "baselines" decides what is read as the releases.
      when t.name = 'project_parts' then 'not project_id <@ (select icd_governed.shut(''none'')) or not project_id <@ (select icd_governed.shut(''edit''))
        and name not in (' || closed || ')'
      else 'not project_id <@ (select icd_governed.shut(''edit''))' end;
    execute format('create policy added on icd_workbench.%I for insert with check (%s)', t.name, editable);
    execute format('create policy changed on icd_workbench.%I for update using (%s) with check (%s)', t.name, editable, editable);
    execute format('create policy removed on icd_workbench.%I for delete using (%s)', t.name, case when t.name = 'projects' then 'not id <@ (select icd_governed.shut(''none''))' else editable end);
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
  create or replace trigger keep before update or delete on icd_governed.evidence for each row execute function icd_governed.keep();
  create or replace trigger keep_all before truncate on icd_governed.evidence for each statement execute function icd_governed.keep();
  -- Without this a view reads as its owner, whom row security does not hold.
  for t in select c.relname as name from pg_catalog.pg_class c where c.relkind = 'v' and c.relnamespace = 'icd_workbench'::regnamespace loop
    execute format('create or replace view icd_workbench.%I as %s', t.name, pg_get_viewdef(format('icd_workbench.%I', t.name)::regclass));
    execute format('alter view icd_workbench.%I set (security_invoker = true)', t.name);
  end loop;
  drop trigger if exists needs_named on icd_workbench.project_parts;
  create constraint trigger needs_named after insert or update on icd_workbench.project_parts deferrable initially deferred for each row when (current_user <> 'icd_owner' and new.name = 'needs') execute function icd_governed.needed();
  drop trigger if exists needs_sources on icd_workbench.project_parts;
  create constraint trigger needs_sources after insert or update on icd_workbench.project_parts deferrable initially deferred for each row when (current_user <> 'icd_owner' and new.name = 'sourceNeeds') execute function icd_governed.needed('sources');
  drop trigger if exists needs_supplier_source on icd_workbench.interface_revisions;
  create constraint trigger needs_supplier_source after insert or update on icd_workbench.interface_revisions deferrable initially deferred for each row when (current_user <> 'icd_owner' and new.data -> 'revision' -> 'supplierSheets' is not null) execute function icd_governed.needed('supplier-source');
  drop trigger if exists needs_shared_hardware on icd_workbench.interface_revisions;
  create constraint trigger needs_shared_hardware after insert or update on icd_workbench.interface_revisions deferrable initially deferred for each row when (current_user <> 'icd_owner' and new.data -> 'revision' -> 'hardware' is not null) execute function icd_governed.needed('shared-hardware');
  drop trigger if exists needs_shared_hardware on icd_workbench.connectors;
  create constraint trigger needs_shared_hardware after insert or update on icd_workbench.connectors deferrable initially deferred for each row when (current_user <> 'icd_owner' and new.data -> 'use' is not null) execute function icd_governed.needed('shared-hardware');
  drop trigger if exists needs_shared_hardware on icd_workbench.discrete_links;
  create constraint trigger needs_shared_hardware after insert or update on icd_workbench.discrete_links deferrable initially deferred for each row when (current_user <> 'icd_owner' and jsonb_path_exists(new.data::jsonb, '$ ? (exists (@.sourceUse) || exists (@.receiverUse) || exists (@.discretes[*].fromWire) || exists (@.discretes[*].toWire))')) execute function icd_governed.needed('shared-hardware');
  drop trigger if exists needs_shared_hardware on icd_workbench.realizations;
  create constraint trigger needs_shared_hardware after insert or update on icd_workbench.realizations deferrable initially deferred for each row when (current_user <> 'icd_owner' and jsonb_path_exists(new.data::jsonb, '$.channels[*] ? (exists (@.source.use) || exists (@.receivers[*].use))')) execute function icd_governed.needed('shared-hardware');
  drop trigger if exists needs_software_blocks on icd_workbench.project_parts;
  create constraint trigger needs_software_blocks after insert or update on icd_workbench.project_parts deferrable initially deferred for each row when (current_user <> 'icd_owner' and case new.name when 'blocks' then jsonb_path_exists(new.value::jsonb, '$[*]') when 'blockTypes' then jsonb_path_exists(new.value::jsonb, '$[*]') when 'blockPlaces' then jsonb_path_exists(new.value::jsonb, '$[*].at.*') when 'blockSettings' then jsonb_path_exists(new.value::jsonb, '$.*') end) execute function icd_governed.needed('software-blocks');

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
  for t in select distinct case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a where c.oid = 'icd_governed.tally'::regclass and a.grantee <> c.relowner loop
    execute format('revoke all on icd_governed.tally from %s cascade', t.whom);
  end loop;
  for t in select distinct case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a where c.oid = 'icd_governed.checkers'::regclass and a.grantee <> c.relowner loop
    execute format('revoke all on icd_governed.checkers from %s cascade', t.whom);
  end loop;
  grant insert, update, delete on all tables in schema icd_workbench to icd_members;
  revoke insert, update, delete on icd_workbench.meta from icd_members;
  -- To everybody, as row security and the workbench ask for it in every project.
  grant usage on schema icd_governed to public;
  grant select on icd_governed.meta to public;
  grant execute on function icd_governed.shut(text), icd_governed.standing(text) to public;
  grant execute on function icd_governed.may(bigint, text, text), icd_governed.counting(bigint), icd_governed.problems(bigint), icd_governed.verify(bigint, bigint, text),
    icd_governed.commit(bigint, integer, json, json), icd_governed.approve(bigint, integer, text, integer, integer, text), icd_governed.revoke_approval(bigint, bigint, text),
    icd_governed.release(bigint, integer, text, integer, text, json, text, text, json), icd_governed.decide(bigint, text, json, text),
    icd_governed.set_policy(bigint, text[], boolean, text, json, integer), icd_governed.set_right(bigint, name, text, text, boolean, text),
    icd_governed.to_check(), icd_governed.record_check(bigint, integer, text, integer, integer, json, json), icd_governed.fitting_evidence(bigint) to icd_readers;

  update icd_governed.meta set shape = icd_governed.shape();
  for g in select project_id from icd_governed.projects order by project_id loop
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'protected', (select json_build_object('tables', m.format, 'protection', n.format, 'shape', n.shape) from icd_workbench.meta m, icd_governed.meta n));
  end loop;
end $$;

update icd_governed.meta set format = 5;
select icd_governed.protect();
