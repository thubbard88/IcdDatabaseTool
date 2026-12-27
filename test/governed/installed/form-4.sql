do $$
begin
  if (select format from icd_governed.meta) is distinct from 3 then raise exception 'This step is for form 3 of the protection, and this database has another. Nothing was changed.'; end if;
end $$;
-- They are made anew below, and take more than before.
drop function icd_governed.set_policy(bigint, text[], boolean, text);
drop function icd_governed.release(bigint, integer, text, integer, text, json, text, text);
-- From here on only the server writes this part. No governed project has a release policy yet, so nothing by that name says one.
alter table icd_workbench.project_parts disable trigger wrote_gone;
delete from icd_workbench.project_parts where name = 'releasePolicy' and project_id in (select project_id from icd_governed.projects);
alter table icd_workbench.project_parts enable trigger wrote_gone;

alter table icd_governed.projects add column release_policy json, add column policy_sum text, add constraint projects_policy_check check ((release_policy is null) = (policy_sum is null));

alter table icd_governed.rights drop constraint rights_what_check, add constraint rights_what_check check (what in ('read', 'edit', 'review', 'release', 'manage', 'check'));

-- The accounts that an administrator named as checkers, once for the database. By name and number, as a right is. No user reads this table.
create table icd_governed.checkers (
  login name primary key,
  login_id oid not null,
  named_by text not null,
  named_at timestamptz not null default now(),
  reason text not null,
  last_seen timestamptz
);

-- The report of each check, to the letter. The event of the same number says what it is about, and holds its sum. Rows are only ever added.
create table icd_governed.evidence (
  project_id bigint not null references icd_governed.projects,
  number bigint not null,
  report json not null,
  primary key (project_id, number)
);

select set_config('icd_governed.counted', (icd_governed.shapes() -> 'design')::text, true);

create or replace function icd_governed.shapes() returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $$ select $shapes$
{
"closed": ["history","committed","baselines","baseline","baselineLabel","approvalRecords","dispositions","approvals","missingApprovals","oldNames","releasePolicy"],
"needed": ["baselineLabel","baseline","nextRelease","approvals","commitDraft","history","baselines","signals","subsystems","messages","devices","buses","realizations","mappings","discreteLinks","connectors","connectorTypes","definitions","interfaces","subscriptions"],
"design": ["signals","subsystems","messages","devices","buses","realizations","mappings","discreteLinks","connectors","connectorTypes","samplingMethods","deviceTypes","busTypes","requirementIds","sourceNeeds","definitions","interfaces","subscriptions","unplaced"],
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
  "committed": {"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"same":"2"},"devices":{"same":"3"},"buses":{"same":"5"},"realizations":{"same":"6"},"mappings":{"same":"24"},"discreteLinks":{"same":"26"},"connectors":{"same":"27"},"connectorTypes":{"same":"29"},"definitions":{"same":"30"},"interfaces":{"same":"32"},"subscriptions":{"same":"33"}},"may":{"samplingMethods":{"same":"34"},"deviceTypes":{"same":"35"},"busTypes":{"same":"36"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},"sourceNeeds":{"same":"37"},"unplaced":{"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}}}},
  "dispositions": {"list":{"must":{"finding":"key","item":"text","text":"text","evidence":"text","reason":"text","reviewer":"text","date":"text"},"may":{}}},
  "removedIds": {"map":"text"},
  "approvalRecords": {"list":{"must":{"role":"key","name":"text","date":"text","revision":"text","checksum":"text"},"may":{"policy":"text"}}},
  "targets": {"list":{"same":"38"}},
  "signalBindings": {"list":{"same":"39"}},
  "configurations": {"list":{"same":"40"}},
  "symbolLists": {"list":{"same":"41"}},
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
  "definitions": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"encodings":{"list":{"must":{"id":"key","frames":{"list":{"same":"9"}}},"may":{"name":"text"}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"31"},"description":"text","status":"text"}}}},
  "interfaces": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","typeIds":{"list":"text"},"outputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"definition":"key","encodings":{"list":"text"},"configurable":{"list":{"oneOf":["address","rate","layout"]}}},"may":{}}},"inputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"name":"text","accepts":{"list":"text"}},"may":{"minRateHz":"number","timeoutMs":"number","resolution":{"list":{"must":{"signalId":"key","value":"number"},"may":{}}},"configurable":{"list":{"oneOf":["address"]}}}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"31"},"description":"text","hardware":{"must":{},"may":{"connectors":{"list":{"must":{"id":"key","name":"text","configurable":{"list":"text"},"ref":"text","type":"text","gender":{"oneOf":["pin","socket"]},"pins":{"map":{"must":{"name":"text","direction":"text"},"may":{"port":"key","use":"text"}}}},"may":{}}},"discretes":{"list":{"must":{"id":"key","name":"text","configurable":{"list":"text"},"port":"key","side":{"oneOf":["source","receiver"]},"modes":{"list":{"must":{"id":"key","name":"text","rows":{"list":{"tuple":2}}},"may":{}}},"wires":{"list":{"must":{"id":"key","name":"text"},"may":{"activeState":{"oneOf":["Ground","Open"]},"unpowered":{"oneOf":["Ground","Open"]},"contact":{"must":{"connector":"key","pin":"text"},"may":{}}}}}},"may":{}}},"analog":{"list":{"must":{"id":"key","name":"text","configurable":{"list":"text"},"port":"key","side":{"oneOf":["source","receiver"]},"modes":{"list":{"must":{"id":"key","name":"text","quantity":{"oneOf":["voltage","current"]},"end":{"must":{"kind":{"oneOf":["converter","direct"]},"wiring":{"oneOf":["single-ended","differential"]}},"may":{"converter":{"same":"14"},"range":{"must":{"low":"number","high":"number"},"may":{}},"impedanceOhm":{"same":"15"},"errors":{"same":"16"},"filter":{"same":"19"},"pins":{"same":"21"},"responseMs":{"same":"20"},"updateRateHz":"number","transferMs":{"same":"20"},"convertMs":{"same":"20"},"settleMs":{"same":"20"},"clamp":"bool","unpowered":{"oneOf":["zero","open"]},"complianceV":{"same":"15"},"sampleRateHz":"number","trigger":{"oneOf":["free-running","software"]},"channelsInScan":"number","muxMs":{"same":"20"},"acquireMs":{"same":"20"},"senseOhm":{"same":"15"},"openInput":{"oneOf":["low","high","floating"]},"invalidBelow":"number","invalidAbove":"number","onInvalid":"text"}}},"may":{"scaling":{"must":{"signalId":"key","engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}}}}}},"may":{}}}}},"supplierSheets":{"list":{"must":{"port":"key","document":"text","revision":"text","file":"text","sheet":"text","sum":"text","date":"text","rows":{"list":"text"}},"may":{"left":{"list":{"must":{"row":"number","name":"text","says":"text","reason":"text"},"may":{"id":"text","page":"text"}}}}}}}}}},
  "subscriptions": {"list":{"must":{"id":"key","messageId":"key","device":"key"},"may":{"input":"key","bindings":{"list":{"must":{"realizationId":"key","port":"key"},"may":{}}}}}},
  "unplaced": {"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}},
  "roles": {"map":{"map":{"oneOf":["P","S",""]}}},
  "needs": {"list":"key"}
},
"integration": {
  "target": {"same":"38"},
  "signalBinding": {"same":"39"},
  "configuration": {"same":"40"},
  "symbolList": {"same":"41"}
},
"validation": {
  "must": {"errors":"number","warnings":"number"},
  "may": {"unassessed":"number","accepted":"number","reopened":"number","decisions":{"same":"42"}}
},
"releases": {
  "now": {"must":{"label":"key","state":{"oneOf":["Released","Superseded"]}},"may":{"format":"number","date":"text","id":"text","revision":"text","actor":"text","checksum":"text","generator":"text","validation":{"same":"43"},"approvals":{"same":"44"},"snapshot":{"same":"46"},"policy":{"must":{"number":"number","checksum":"text","effective":"any"},"may":{}},"evaluation":{"same":"47"},"checked":{"same":"48"}}},
  "before": {"must":{"label":"key","state":{"oneOf":["Released","Superseded"]}},"may":{"format":"number","date":"text","id":"text","revision":"text","actor":"text","checksum":"text","generator":"text","validation":{"same":"43"},"approvals":{"same":"44"},"snapshot":{"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"list":{"must":{"id":"key","name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}}},"may":{"description":"text","status":"text"}}},"devices":{"same":"4"},"buses":{"same":"5"},"realizations":{"list":{"must":{"id":"key","messageId":"text","bus":"text","title":"text","frames":{"list":{"same":"10"}}},"may":{"example":"bool","rateNote":"text","note":"text","unassignedLayout":{"same":"7"},"channels":{"list":{"must":{"id":"key","signalId":"text","quantity":{"oneOf":["voltage","current"]},"source":{"same":"13"},"receivers":{"list":{"same":"23"}}},"may":{"description":"text","scaling":{"must":{"engLow":"number","engHigh":"number","elecLow":"number","elecHigh":"number"},"may":{}},"cable":{"must":{},"may":{"description":"text","resistanceOhm":{"same":"15"}}},"code":{"must":{},"may":{"name":"text"}}}}},"layout":{"same":"7"},"code":{"must":{"id":"text","bytes":"number"},"may":{"name":"text","icdId":"text"}}}}},"roles":{"map":{"map":{"oneOf":["P","S",""]}}},"mappings":{"list":{"when":{"has":"discreteId"},"then":{"same":"25"},"else":{"must":{"device":"key","signalId":"key","variable":"text","type":"text","requirement":"text"},"may":{"simulation":"text","unit":"text"}}}},"discreteLinks":{"list":{"must":{"bus":"key","from":"text","to":"text","source":{"list":{"tuple":2}},"receiver":{"list":{"tuple":2}},"discretes":{"list":{"must":{"id":"key","name":"text","type":"text","activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]},"pins":"text","trueLabel":"text","falseLabel":"text"},"may":{}}}},"may":{}}},"connectors":{"list":{"same":"28"}},"connectorTypes":{"same":"29"}},"may":{"samplingMethods":{"same":"34"},"deviceTypes":{"same":"35"},"busTypes":{"same":"36"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},"sourceNeeds":{"same":"37"}}},"policy":{"must":{"number":"number","checksum":"text","effective":"any"},"may":{}},"evaluation":{"same":"47"},"checked":{"same":"48"}}}
},
"policy": {
  "levels": ["report","settle","block"],
  "rules": [["approvals",["report","block"]],["receivers",["report","settle","block"]],["bindings",["report","settle","block"]],["unassessed",["report","block"]],["estimated",["report","block"]],["open",["report","block"]],["coverage",["report","settle"]],["retired",["report","settle"]],["warnings",["report","settle"]]],
  "files": ["pins","requirements","latency","c-headers","cpp-headers","c-codecs","python-codecs","wireshark","simulink","simulation"],
  "presets": [["development",{"approvals":"report","receivers":"report","bindings":"report","unassessed":"report","estimated":"report","open":"report","coverage":"report","retired":"report","warnings":"report"},[]],["integration",{"approvals":"block","receivers":"settle","bindings":"report","unassessed":"block","estimated":"report","open":"report","coverage":"settle","retired":"report","warnings":"report"},["c-headers","cpp-headers"]],["controlled",{"approvals":"block","receivers":"settle","bindings":"settle","unassessed":"block","estimated":"block","open":"report","coverage":"settle","retired":"settle","warnings":"settle"},["pins","requirements","latency","c-headers","cpp-headers"]]]
},
"reports": {
  "report": {"must":{"policy":{"must":{"number":"number","preset":"key","checksum":"key"},"may":{}},"candidate":{"must":{"revision":"text","checksum":"key"},"may":{}},"base":"any","result":{"oneOf":["passes","blocked"]},"reasons":{"list":{"must":{"key":"key","rule":{"oneOf":["approvals","receivers","bindings","unassessed","estimated","open","coverage","retired","warnings","files","errors","standing","recheck","policy"]},"effect":{"oneOf":["blocks","reported","optional","accepted"]},"nature":{"oneOf":["failing","unassessed"]},"item":"text","text":"text","mend":"text"},"may":{"place":{"must":{"screen":{"like":"^[a-zA-Z]{1,40}$"}},"may":{"param":"text","target":{"map":"text"}}}}}}},"may":{"validation":{"same":"43"}}},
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
  "38": {"when":{"like":{"id":"^ICD-TGT-000[12]$"}},"then":{"must":{"id":{"like":"^ICD-TGT-[0-9]+$"}},"may":{"key":"text","name":"text","kind":{"oneOf":["software","observer"]},"names":{"oneOf":["lru","target"]},"place":"number","description":"text","adapter":"text","retired":"bool"}},"else":{"must":{"id":{"like":"^ICD-TGT-[0-9]+$"},"key":"text","name":"text","kind":{"oneOf":["software","observer"]},"names":{"oneOf":["lru","target"]},"place":"number"},"may":{"description":"text","adapter":"text","retired":"bool"}}},
  "39": {"all":[{"must":{"id":{"like":"^ICD-BND-[0-9]+$"},"target":{"like":"^ICD-TGT-[0-9]+$"},"device":{"like":"^ICD-DEV-[0-9]+$"},"path":"key"},"may":{"subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"signalId":"key","unassigned":"any","discreteId":"key","field":{"oneOf":["value"]},"type":"text","unit":"text","conversion":{"must":{"scale":"number","offset":"number"},"may":{}},"requirement":"text","note":"text","optional":"bool","point":{"oneOf":["variable","wire"]},"via":"text","sample":{"when":{"text":"update"},"then":"any","else":{"must":{"rateHz":"number"},"may":{}}},"alternates":{"list":"text"}}},"subject",{"when":{"has":"discreteId"},"then":"any","else":"path"}]},
  "40": {"must":{"id":{"like":"^ICD-CFG-[0-9]+$"},"name":"text","default":"key","lrus":{"map":"key"}},"may":{"observers":{"list":"key"}}},
  "41": {"must":{"id":{"like":"^ICD-TGT-[0-9]+$"},"file":"key","read":"text","symbols":{"list":{"must":{"name":"key"},"may":{"type":"text","access":{"oneOf":["read","write","both"]}}}}},"may":{}},
  "42": {"list":{"must":{"finding":"key","item":"text","text":"text","evidence":"text","reason":"text","reviewer":"text","date":"text"},"may":{}}},
  "43": {"must":{"errors":"number","warnings":"number"},"may":{"unassessed":"number","accepted":"number","reopened":"number","decisions":{"same":"42"}}},
  "44": {"must":{"given":{"same":"45"},"missing":{"list":"text"}},"may":{}},
  "45": {"list":{"must":{"role":"key","name":"text","date":"text","revision":"text","checksum":"text"},"may":{"policy":"text"}}},
  "46": {"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"same":"2"},"devices":{"same":"3"},"buses":{"same":"5"},"realizations":{"same":"6"},"mappings":{"same":"24"},"discreteLinks":{"same":"26"},"connectors":{"same":"27"},"connectorTypes":{"same":"29"},"definitions":{"same":"30"},"interfaces":{"same":"32"},"subscriptions":{"same":"33"}},"may":{"samplingMethods":{"same":"34"},"deviceTypes":{"same":"35"},"busTypes":{"same":"36"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},"sourceNeeds":{"same":"37"},"unplaced":{"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}}}},
  "47": {"must":{"result":{"oneOf":["passes","blocked"]},"reasons":{"list":"any"}},"may":{}},
  "48": {"when":{"has":"name"},"then":{"must":{"name":"text","date":"text","version":"text","sha256":"text","event":"number"},"may":{}},"else":"any"}
}
}
$shapes$::jsonb $$;

-- No sum for a project that already holds a part which comes to the design with this form: settle() names whose that is.
update icd_governed.tally t set held = null where exists (select from jsonb_array_elements_text(icd_governed.shapes() -> 'design') k join icd_workbench.project_parts x on x.project_id = t.project_id
  where not current_setting('icd_governed.counted')::jsonb ? k and (x.name = k or x.name = 'committed' and x.value::jsonb ? k));

-- What the functions below share. Nobody but they may use these ---------------------------------

-- Locks the project. Every action changes this row, so one that began before another ended is turned away and starts over.
-- The row of the workbench comes first, as a save has it already when it gets here.
create or replace function icd_governed.take(p bigint) returns icd_governed.projects language sql set search_path = pg_catalog, pg_temp as $$
  select from icd_workbench.projects where id = p for share;
  update icd_governed.projects set events = events + 1 where project_id = p returning *
$$;
-- Only for an account with a right in the project: nobody else holds it up, or adds to its events.
create or replace function icd_governed.enter(p bigint) returns icd_governed.projects language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
begin
  if icd_governed.may(p, 'read') then select * into s from icd_governed.take(p); end if;
  return s;
end $$;

-- What a record in the release policy has too much, or too little. There are no defaults: every field is written.
create function icd_governed.fields_error(v json, fields text[]) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce((select format('The release policy has %s, which this version does not know.', to_json(k)) from json_object_keys(v) with ordinality x (k, n) where k <> all (fields) order by n limit 1),
    (select format('The release policy lacks "%s".', k) from unnest(fields) with ordinality x (k, n) where v -> k is null order by n limit 1))
$$;

-- Why a release policy cannot be read, in the words of the program, or null.
create function icd_governed.policy_error(v json) returns text language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  known jsonb := icd_governed.shapes() -> 'policy';
  x record;
  said json;
  bad text;
  given jsonb;
begin
  if v is null or json_typeof(v) <> 'object' then return 'The release policy is not a record.'; end if;
  if length(v::text) > 10000 then return 'The release policy is longer than a governed project takes.'; end if;
  if not icd_governed.sound(v) then return 'The release policy holds something that cannot be kept, such as a key that is there twice.'; end if;
  -- The form first: a newer one may well have keys of its own.
  said := v -> 'form';
  if said is not null and (case when json_typeof(said) = 'number' then (said #>> '{}')::numeric <> 1 else true end) then return format('The release policy has form %s, which this version does not know.', said); end if;
  bad := icd_governed.fields_error(v, '{form,number,preset,rules,files,recheck}');
  if bad is not null then return bad; end if;
  said := v -> 'number';
  if (case when json_typeof(said) = 'number' then (said #>> '{}')::numeric <> trunc((said #>> '{}')::numeric) or (said #>> '{}')::numeric not between 1 and 9007199254740991 else true end) then
    return '"number" in the release policy must be a whole number of 1 or more.';
  end if;
  said := v -> 'preset';
  if json_typeof(said) <> 'string' or said #>> '{}' <> 'own' and not exists (select from jsonb_array_elements(known -> 'presets') p where p ->> 0 = said #>> '{}') then return format('The release policy has %s for "preset", which this version does not know.', said); end if;
  if json_typeof(v -> 'rules') <> 'object' then return '"rules" in the release policy must be a record.'; end if;
  bad := icd_governed.fields_error(v -> 'rules', array(select r ->> 0 from jsonb_array_elements(known -> 'rules') with ordinality q (r, n) order by n));
  if bad is not null then return bad; end if;
  for x in select r ->> 0 as rule, r -> 1 as can from jsonb_array_elements(known -> 'rules') with ordinality q (r, n) order by n loop
    said := v -> 'rules' -> x.rule;
    if json_typeof(said) <> 'string' or not known -> 'levels' ? (said #>> '{}') then return format('The release policy has %s for "%s", which this version does not know.', said, x.rule); end if;
    if not x.can ? (said #>> '{}') then
      return format('The release policy has %s for "%s". It can only be %s.', said, x.rule, (select string_agg(format('"%s"', c), ' or ' order by n) from jsonb_array_elements_text(x.can) with ordinality q (c, n)));
    end if;
  end loop;
  if json_typeof(v -> 'files') <> 'array' then return '"files" in the release policy must be a list.'; end if;
  select f into said from json_array_elements(v -> 'files') with ordinality q (f, n) where json_typeof(f) <> 'string' or not known -> 'files' ? (f #>> '{}') order by n limit 1;
  if said is not null then return format('The release policy has %s for "files", which this version does not know.', said); end if;
  said := v -> 'recheck';
  if json_typeof(said) not in ('null', 'object') then return '"recheck" in the release policy must be null or a record.'; end if;
  if json_typeof(said) = 'object' then
    bad := icd_governed.fields_error(said, '{version,sha256}');
    if bad is not null then return bad; end if;
    if json_typeof(said -> 'version') <> 'string' or length(said ->> 'version') > 200 or not icd_governed.visible(said ->> 'version') then return '"version" in the release policy must be the version of the checker.'; end if;
    if json_typeof(said -> 'sha256') <> 'string' or said ->> 'sha256' !~ '^[0-9a-f]{64}$' then return '"sha256" in the release policy must be a SHA-256 in lower-case hex.'; end if;
  end if;
  -- The name of a preset says what its values are.
  select p into given from jsonb_array_elements(known -> 'presets') p where p ->> 0 = v ->> 'preset';
  if given is not null then
    select string_agg(format('"%s"', d.what), ', ' order by d.n) into bad from (
      select r ->> 0 as what, n from jsonb_array_elements(known -> 'rules') with ordinality q (r, n) where v -> 'rules' ->> (r ->> 0) <> given -> 1 ->> (r ->> 0)
      union all select 'files', 1000 where not ((v -> 'files')::jsonb @> (given -> 2) and (v -> 'files')::jsonb <@ (given -> 2))) d;
    if bad is not null then return format('The release policy names the preset %s but has other values in %s.', v -> 'preset', bad); end if;
  end if;
  return null;
end $$;

-- The record as it is kept, with the number of the rules: every field in one order, and each kind of file once.
create function icd_governed.policy_record(v json, no integer) returns json language sql immutable set search_path = pg_catalog, pg_temp as $$
  select json_build_object('form', 1, 'number', no, 'preset', v -> 'preset',
    'rules', (select json_object_agg(r ->> 0, v -> 'rules' -> (r ->> 0) order by n) from jsonb_array_elements(icd_governed.shapes() -> 'policy' -> 'rules') with ordinality q (r, n)),
    'files', (select coalesce(json_agg(f order by n), '[]') from jsonb_array_elements_text(icd_governed.shapes() -> 'policy' -> 'files') with ordinality q (f, n) where (v -> 'files')::jsonb ? f),
    'recheck', case when json_typeof(v -> 'recheck') = 'object' then json_build_object('version', v -> 'recheck' -> 'version', 'sha256', v -> 'recheck' -> 'sha256') end)
$$;

-- What a release is judged by, and what the checksum of a policy is of. The same as effectivePolicy() in src/core/releasePolicy.ts: without
-- the number, and with the approvals that are asked for.
create function icd_governed.effective_policy(v json, roles text[], allow_self boolean) returns json language sql immutable set search_path = pg_catalog, pg_temp as $$
  select json_build_object('form', v -> 'form', 'preset', v -> 'preset', 'rules', v -> 'rules', 'files', v -> 'files', 'recheck', v -> 'recheck', 'approvals', to_json(roles), 'selfApproval', allow_self) where v is not null
$$;

-- A record with the fields of a second one behind its own. Nothing is added where there is no second one, so that the first stays to the letter.
create function icd_governed.joined(v json, more json) returns json language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when more is null then v else (left(v::text, -1) || ',' || substr(more::text, 2))::json end
$$;

-- The names for what a design and the changes of a commit hold.
create function icd_governed.asks(design jsonb, changes jsonb) returns text[] language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array_remove(array[
    case when jsonb_path_exists(design, '$.sourceNeeds') or jsonb_path_exists(changes, '$[*] ? (@.path[0] == "sourceNeeds")') then 'sources' end,
    case when jsonb_path_exists(design, '$.interfaces[*].revisions[*].supplierSheets') or jsonb_path_exists(changes, '$[*] ? (@.path[0] == "interfaces" && (@.path[4] == "supplierSheets" || exists (@.before.**.supplierSheets) || exists (@.after.**.supplierSheets)))') then 'supplier-source' end,
    case when jsonb_path_exists(design, '$ ? (exists (@.interfaces[*].revisions[*].hardware) || exists (@.connectors[*].use) || exists (@.discreteLinks[*].sourceUse) || exists (@.discreteLinks[*].receiverUse) || exists (@.discreteLinks[*].discretes[*].fromWire) || exists (@.discreteLinks[*].discretes[*].toWire) || exists (@.realizations[*].channels[*].source.use) || exists (@.realizations[*].channels[*].receivers[*].use))') or jsonb_path_exists(changes, '$[*] ? (@.path[0] == "connectors" && (@.path[2] == "use" || exists (@.before.use) || exists (@.after.use) || exists (@.before[*].use) || exists (@.after[*].use)) || (@.path[0] == "interfaces" || @.path[0] == "discreteLinks" || @.path[0] == "realizations") && (exists (@.path[2 to last] ? (@ == "hardware")) || exists (@.path[2 to last] ? (@ == "use")) || exists (@.path[2 to last] ? (@ == "sourceUse")) || exists (@.path[2 to last] ? (@ == "receiverUse")) || exists (@.path[2 to last] ? (@ == "fromWire")) || exists (@.path[2 to last] ? (@ == "toWire")) || exists (@.before.**.hardware) || exists (@.after.**.hardware) || exists (@.before.**.use) || exists (@.after.**.use) || exists (@.before.**.sourceUse) || exists (@.after.**.sourceUse) || exists (@.before.**.receiverUse) || exists (@.after.**.receiverUse) || exists (@.before.**.fromWire) || exists (@.after.**.fromWire) || exists (@.before.**.toWire) || exists (@.after.**.toWire)))') then 'shared-hardware' end
  ], null)
$$;

-- Whether a record of the project holds what a name stands for: the committed design, a release or a commit.
create function icd_governed.recorded(p bigint, need text) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'committed' and need = any (icd_governed.asks(x.value::jsonb, null)))
    or exists (select from icd_workbench.baselines x where x.project_id = p and need = any (icd_governed.asks((x.data -> 'snapshot')::jsonb, null)))
    or exists (select from icd_workbench.history x where x.project_id = p and need = any (icd_governed.asks(null, (x.data -> 'changes')::jsonb)))
$$;

-- Whether a project holds what a name in "needs" stands for: in the working copy, in what is committed, in a release or in a commit. Null for a name that is not known here.
create function icd_governed.has_need(p bigint, need text) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select case need
    when 'release-policy' then exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'releasePolicy')
    when 'sources' then exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'sourceNeeds') or icd_governed.recorded(p, need)
    when 'supplier-source' then exists (select from icd_workbench.interface_revisions x where x.project_id = p and x.data -> 'revision' -> 'supplierSheets' is not null) or icd_governed.recorded(p, need)
    when 'shared-hardware' then exists (select from icd_workbench.interface_revisions x where x.project_id = p and x.data -> 'revision' -> 'hardware' is not null)
      or exists (select from icd_workbench.connectors x where x.project_id = p and x.data -> 'use' is not null)
      or exists (select from icd_workbench.discrete_links x where x.project_id = p and jsonb_path_exists(x.data::jsonb, '$ ? (exists (@.sourceUse) || exists (@.receiverUse) || exists (@.discretes[*].fromWire) || exists (@.discretes[*].toWire))'))
      or exists (select from icd_workbench.realizations x where x.project_id = p and jsonb_path_exists(x.data::jsonb, '$.channels[*] ? (exists (@.source.use) || exists (@.receivers[*].use))')) or icd_governed.recorded(p, need)
  end
$$;

-- When a transaction ends: a name that came has something that it stands for, and what needs a name has it. Without an argument it looks at the names.
create function icd_governed.needed() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  p bigint := new.project_id;
  bad text;
begin
  if not exists (select from icd_governed.projects g where g.project_id = p) then return null; end if;
  if tg_nargs = 0 then
    select n into bad from json_array_elements_text(case when json_typeof(new.value) = 'array' then new.value else '[]' end) n where icd_governed.has_need(p, n) is false
      and (tg_op = 'INSERT' or not (old.project_id = p and old.name = 'needs' and json_typeof(old.value) = 'array' and old.value::jsonb ? n)) limit 1;
    if bad is not null then raise exception 'The project says that it needs "%", and holds nothing of that.', bad using errcode = '22023'; end if;
  elsif not exists (select from icd_workbench.project_parts y where y.project_id = p and y.name = 'needs' and json_typeof(y.value) = 'array' and y.value::jsonb ? tg_argv[0]) then
    raise exception 'The project holds something that earlier versions of ICD Workbench do not know, and does not say so. It needs the name "%".', tg_argv[0] using errcode = '22023';
  end if;
  if not exists (select from icd_workbench.projects w where w.id = p and w.format % 1000 >= 7) then
    raise exception 'A project that says what it needs has the form 7.' using errcode = '22023';
  end if;
  return null;
end $$;

do $$
declare
  g record;
  held json;
begin
  alter table icd_workbench.project_parts disable trigger user;
  alter table icd_workbench.projects disable trigger user;
  for g in select project_id from icd_governed.projects order by project_id loop
    select json_agg(n order by o) into held from unnest(array['release-policy', 'sources', 'supplier-source', 'shared-hardware']) with ordinality x (n, o) where icd_governed.has_need(g.project_id, n);
    if held is null then
      delete from icd_workbench.project_parts where project_id = g.project_id and name = 'needs';
    else
      perform icd_governed.put_part(g.project_id, 'needs', held);
      update icd_workbench.projects set format = format - format % 1000 + 7 where id = g.project_id and format % 1000 < 7;
    end if;
  end loop;
  alter table icd_workbench.project_parts enable trigger user;
  alter table icd_workbench.projects enable trigger user;
end $$;

-- The first number in a value that is not written as the workbench writes it, such as 2.0 for 2, or null. What stands between quotes is left out.
create function icd_governed.misspelled(v json) returns text language sql immutable set search_path = pg_catalog, pg_temp set extra_float_digits = 1 as $$
  with whole as materialized (select v::text as t),
  -- Only what could be another spelling: with an exponent, a zero at the end, as -0, very small, or longer than 15 digits.
  written as (select distinct m[1] as w from whole, regexp_matches(t, '(?:^|[,:[])\s*(-0|-?[0-9.]+[Ee][-+0-9]+|-?[0-9]+\.[0-9]*0|-?0\.000000[0-9]+|-?[0-9][0-9.]{15,})(?=[]},\s]|$)', 'g') m),
  -- What is so small that it would be read as 0 has no other way to be written.
  read as (select w, case when w::numeric = 0 or abs(w::numeric) >= 4.94065645841246e-324 then w::float8 end as f from written),
  -- Without an exponent between 1e-6 and 1e21, and with one beyond that, without a zero in front of it.
  meant as (select w, case when f = 0 then '0' when abs(f) >= 1e-6 and abs(f) < 1e21 then f::text::numeric::text else replace(f::text, 'e-0', 'e-') end as m,
    case when abs(f) >= 1e21 then '^-?[1-9](\.[0-9]*[1-9])?e\+[1-9][0-9]*$' when abs(f) < 1e-6 and f <> 0 then '^-?[1-9](\.[0-9]*[1-9])?e-[1-9][0-9]*$' else '^-?(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$' end as form from read),
  -- Halfway between two numbers the program can do with fewer digits than the server.
  other as materialized (select w from meant where w is distinct from m and not coalesce(w ~ form and length(regexp_replace(regexp_replace(w, 'e.*|[-.]', '', 'g'), '^0+|0+$', '', 'g')) < length(regexp_replace(regexp_replace(m, 'e.*|[-.]', '', 'g'), '^0+|0+$', '', 'g')), false))
  -- Taking out what stands between quotes takes the longest, so that is done only where such a number was found.
  select w from other where w = any ((select array(select m[1] from whole, regexp_matches(regexp_replace(t, '"(?:[^"\\]|\\.)*"', '""', 'g'), '-?[0-9][-+.0-9Ee]*', 'g') m))::text[])
  order by w limit 1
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

-- Whether an account, by name and number, was named as a checker and is still there.
create function icd_governed.is_checker(who name, who_id oid) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (select from icd_governed.checkers c join pg_catalog.pg_roles a on a.oid = c.login_id and a.rolname = c.login where c.login = who and c.login_id = who_id)
$$;

-- Who else can take on an account that signs in, and how it came to that: whoever belongs to its role, directly or by way of others, and also
-- who may only give it on. Then two names can stand for one person. Administrators, who can make and change accounts, are not named.
create function icd_governed.takers(who oid) returns table (login name, steps text) language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select a.rolname, array_to_string((icd_governed.way(a.oid, who))[2:], '; ') from pg_catalog.pg_roles a
  where exists (select from pg_catalog.pg_auth_members m where m.roleid = who) and a.rolcanlogin and a.oid <> who and pg_has_role(a.oid, who, 'member')
    and not exists (select from pg_catalog.pg_roles g where (g.rolsuper or g.rolcreaterole) and pg_has_role(a.oid, g.oid, 'member'))
  order by a.rolname
$$;

-- What a checker can do beside checking, in words that begin with "it", or null. Whoever is above the rules is found by above_by().
create function icd_governed.does_more(who name, who_id oid) returns text language sql stable set search_path = pg_catalog, pg_temp as $$
  select case when pg_has_role(who_id, to_regrole('icd_members')::oid, 'member') then 'it belongs to icd_members, and so can edit'
    when exists (select from icd_governed.rights r where r.login = who and r.what <> 'check') then 'it has another right in a governed project'
    else (select 'it can take on the account ' || a.rolname from pg_catalog.pg_roles a where a.rolcanlogin and a.oid <> who_id and pg_has_role(who_id, a.oid, 'member') order by a.rolname limit 1) end
$$;

-- For the administrator, once for the database: names an account as a checker, or ends that. Only then can a project manager give it the right to
-- check. To end it also takes that right away in each project. It locks the projects in the order that every act has, and each gets an event.
create function icd_governed.name_checker(who name, named boolean, reason text) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  a pg_catalog.pg_roles;
  bad text;
  g record;
  its_number oid;
begin
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  -- The checker first, while no project is held: to_check() writes to this row, and its transaction can stay open.
  perform from icd_governed.checkers c where c.login = who for update;
  perform from icd_workbench.projects w where w.id in (select s.project_id from icd_governed.projects s) order by w.id for share;
  perform from icd_governed.projects s order by s.project_id for update;
  if who is null or named is null or icd_governed.blank(reason) or length(reason) > 10000 then raise exception 'Name an account, say whether it is a checker, and give a reason of at most 10,000 characters. Nothing was changed.'; end if;
  if named then
    select * into a from pg_catalog.pg_roles r where r.rolname = who;
    if a.oid is null or not a.rolcanlogin then raise exception 'There is no account % that can sign in. Nothing was changed.', who; end if;
    bad := coalesce(icd_governed.above_by(a.oid), icd_governed.does_more(a.rolname, a.oid), case when not pg_has_role(a.oid, to_regrole('icd_readers')::oid, 'member') then 'it does not belong to icd_readers' end,
      (select format('%s can take it on (%s)', t.login, t.steps) from icd_governed.takers(a.oid) t limit 1));
    if bad is not null then raise exception 'The account % cannot be a checker, which reads and does nothing else: %. Nothing was changed.', who, bad; end if;
    its_number := a.oid;
    insert into icd_governed.checkers as c (login, login_id, named_by, reason) values (who, a.oid, session_user, name_checker.reason)
      on conflict (login) do update set last_seen = case when c.login_id = excluded.login_id then c.last_seen end, login_id = excluded.login_id, named_by = excluded.named_by, named_at = excluded.named_at, reason = excluded.reason;
  else
    delete from icd_governed.checkers c where c.login = who returning c.login_id into its_number;
    if not found then raise exception 'The account % is not named as a checker. Nothing was changed.', who; end if;
  end if;
  for g in select s.project_id from icd_governed.projects s order by s.project_id loop
    if not named then
      delete from icd_governed.rights r where r.project_id = g.project_id and r.login = who and r.what = 'check';
      if found then
        perform icd_governed.take(g.project_id);
        perform icd_governed.record(g.project_id, 'right', json_build_object('to', who, 'toId', its_number::bigint, 'right', 'check', 'role', '', 'given', false, 'reason', reason));
      end if;
    end if;
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'checker', json_build_object('to', who, 'toId', its_number::bigint, 'given', named, 'reason', reason));
  end loop;
end $$;

-- The last release, which the coverage is held against, as the program reads it. No row before the first one.
create function icd_governed.last_release(p bigint) returns table (label text, sum text) language sql stable set search_path = pg_catalog, pg_temp as $$
  select b.record, coalesce(b.data ->> 'checksum', '') from icd_workbench.baselines b
  where b.project_id = p and (b.record, b.copy) = (select x.record, x.copy from icd_workbench.baselines x where x.project_id = p order by x.position, x.record collate "C", x.copy limit 1)
$$;

-- Each check that was recorded: whether it is about the project as it is now, and whether it counts. For that its account has the right to check,
-- is named as a checker, and neither was given, taken or said anew since. What an account said before that does not come back with the right.
create function icd_governed.checks(p bigint) returns table (number bigint, data json, fits boolean, counts boolean) language sql stable set search_path = pg_catalog, pg_temp as $$
  select e.number, e.data, f.fits, f.fits and icd_governed.holds(p, e.login::name, (e.data ->> 'loginId')::oid, 'check') and icd_governed.is_checker(e.login::name, (e.data ->> 'loginId')::oid)
    and not exists (select from icd_governed.events r where r.project_id = p and r.number > e.number and (r.action = 'checker' or r.action = 'right' and r.data ->> 'right' = 'check') and (r.data ->> 'to' = e.login or r.data ->> 'toId' = e.data ->> 'loginId'))
  from icd_governed.projects s left join lateral icd_governed.last_release(p) l on true join icd_governed.events e on e.project_id = s.project_id and e.action = 'check'
    cross join lateral (select ((e.data ->> 'commit')::integer = s.commit_no and e.data ->> 'checksum' = s.checksum and (e.data ->> 'decisions')::integer = s.decisions_no
      and (e.data ->> 'policy')::integer = s.policy_no and e.data ->> 'policySum' = s.policy_sum
      and e.data -> 'base' ->> 'label' is not distinct from l.label and e.data -> 'base' ->> 'checksum' is not distinct from l.sum) is true) f (fits)
  where s.project_id = p
$$;

-- The newest check of the project as it is now, whoever made it, by the number of its event. It need not have passed. Null where it does not
-- count: then a new check is needed, and no older one takes its place.
create function icd_governed.fitting_evidence(p bigint) returns bigint language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select x.number from (select c.number, c.counts from icd_governed.checks(p) c where c.fits order by c.number desc limit 1) x where x.counts and icd_governed.may(p, 'read')
$$;

-- What blocks in a report, as "2 things that block a release: a, b", with the first three by name. Null where nothing does.
create function icd_governed.blocking(report json) returns text language sql stable set search_path = pg_catalog, pg_temp as $$
  select format('%s: %s%s', case count(*) when 1 then '1 thing that blocks a release' else count(*) || ' things that block a release' end,
    string_agg(left(coalesce(nullif(r ->> 'item', ''), r ->> 'key'), 200), ', ' order by n) filter (where n <= 3), case when count(*) > 3 then format(' and %s more', count(*) - 3) else '' end)
  from (select r, row_number() over (order by place) as n from json_array_elements(report -> 'reasons') with ordinality q (r, place) where r ->> 'effect' = 'blocks') b having count(*) > 0
$$;

-- Why the second check does not let a project be released. Null where it does, and where the release policy asks for none.
create function icd_governed.recheck_says(p bigint) returns text language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  c record;
  seen timestamptz;
begin
  select * into s from icd_governed.projects x where x.project_id = p;
  if json_typeof(s.release_policy -> 'recheck') is distinct from 'object' then return null; end if;
  select x.data, v.report into c from icd_governed.checks(p) x left join icd_governed.evidence v on v.project_id = p and v.number = x.number where x.number = icd_governed.fitting_evidence(p);
  if found then
    if (c.data ->> 'passed')::boolean then return null; end if;
    return format('The independent check of %s found %s.', s.revision, icd_governed.blocking(c.report));
  end if;
  select e.login::name as login, (x.data ->> 'loginId')::oid as id into c from icd_governed.checks(p) x join icd_governed.events e on e.project_id = p and e.number = x.number where x.fits order by x.number desc limit 1;
  if found then
    return case when icd_governed.holds(p, c.login, c.id, 'check') and icd_governed.is_checker(c.login, c.id) then
      format('The account that checked %s was named as a checker, or given the right to check, anew since. Run the check again: icd-checker --project "%s".', s.revision, (select w.name from icd_workbench.projects w where w.id = p))
      else format('The account that checked %s may not do so any more. Run the check with another one.', s.revision) end;
  end if;
  select x.data into c from icd_governed.checks(p) x order by x.number desc limit 1;
  if found then
    return format('The last independent check was of %s. %s changed since.', c.data ->> 'revision', case
      when (c.data ->> 'commit')::integer <> s.commit_no or c.data ->> 'checksum' <> s.checksum then 'The design'
      when (c.data ->> 'policy')::integer <> s.policy_no or c.data ->> 'policySum' <> s.policy_sum then 'The policy'
      when (c.data ->> 'decisions')::integer <> s.decisions_no then 'The accepted warnings' else 'The last release' end);
  end if;
  select max(k.last_seen) into seen from icd_governed.checkers k join icd_governed.rights r on r.login = k.login and r.login_id = k.login_id where r.project_id = p and r.what = 'check';
  return format('%s has not been checked independently. ', s.revision) || case when seen is null then 'The checker has never been here. Ask the administrator of the database.'
    else format('The checker was last seen on %s. Run it again: icd-checker --project "%s".', to_char(seen at time zone 'UTC', 'YYYY-MM-DD HH24:MI "UTC"'), (select w.name from icd_workbench.projects w where w.id = p)) end;
end $$;

-- Whether what the checks found counts an error. One always blocks a release.
create function icd_governed.counts_errors(found json) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(case when json_typeof(found -> 'errors') = 'number' then (found ->> 'errors')::numeric > 0 end, false)
$$;
-- Why a report cannot be taken for a project as it is now, or null. Whether it is right is not looked into: the server cannot run the checks.
create function icd_governed.report_error(p bigint, report json) returns text language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  l record;
begin
  if report is null or json_typeof(report) = 'null' then return 'Say what the checks found by the release policy of this project.'; end if;
  if length(report::text) > 20000000 then return 'A report can have at most 20,000,000 characters.'; end if;
  if not icd_governed.readable(report, icd_governed.shapes() -> 'reports' -> 'report') then return 'The report is not one that ICD Workbench can read.'; end if;
  select * into s from icd_governed.projects x where x.project_id = p;
  select x.label, x.sum into l from (select 1) o left join icd_governed.last_release(p) x on true;
  return case
    when report -> 'candidate' ->> 'checksum' is distinct from s.checksum or report -> 'candidate' ->> 'revision' is distinct from s.revision then 'The report is about another design.'
    when (report -> 'policy' ->> 'number')::numeric is distinct from s.policy_no or report -> 'policy' ->> 'checksum' is distinct from s.policy_sum or report -> 'policy' ->> 'preset' is distinct from s.release_policy ->> 'preset' then 'The report goes by another release policy.'
    when json_typeof(report -> 'base') is distinct from case when l.label is null then 'null' else 'object' end or report -> 'base' ->> 'label' is distinct from l.label or report -> 'base' ->> 'checksum' is distinct from l.sum then 'The report was held against another last release.'
    when (report ->> 'result' = 'blocked') <> (icd_governed.blocking(report) is not null) then 'The report has another result than its reasons give.'
    when icd_governed.counts_errors(report -> 'validation') and icd_governed.blocking(report) is null then 'The report counts errors, and names nothing that blocks a release.' end;
end $$;

-- For a checker: the projects that ask for its check, with the number of the check that counts there, if there is one. It notes the time, also where
-- there is nothing to do. It takes no lock on a project, and does not wait where an administrator is at work on the same checker.
create function icd_governed.to_check() returns json language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if system_user is null or not icd_governed.is_checker(session_user, (select r.oid from pg_catalog.pg_roles r where r.rolname = session_user)) then return json_build_object('ok', false, 'why', 'This account is not a checker.'); end if;
  update icd_governed.checkers c set last_seen = clock_timestamp() where c.login in (select x.login from icd_governed.checkers x where x.login = session_user for update skip locked);
  return json_build_object('ok', true, 'projects', (select coalesce(json_agg(json_build_object('project', s.project_id, 'name', w.name, 'commit', s.commit_no, 'revision', s.revision, 'checksum', s.checksum, 'policy', s.policy_no, 'decisions', s.decisions_no,
      'recheck', s.release_policy -> 'recheck', 'evidence', icd_governed.fitting_evidence(s.project_id)) order by s.project_id), '[]')
    from icd_governed.projects s join icd_workbench.projects w on w.id = s.project_id where icd_governed.may(s.project_id, 'check') and json_typeof(s.release_policy -> 'recheck') = 'object'));
end $$;

-- Records what a checker found, passed or not. The same report for the same state gives back the number of the one that is there.
create function icd_governed.record_check(p bigint, seen_commit integer, seen_checksum text, seen_policy integer, seen_decisions integer, checker json, report json) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  asked json;
  wrong text;
  why text;
  content json;
  results json;
  seal text;
  passed boolean;
  its_number bigint;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'check') then return icd_governed.refused_act(p, 'check', 'This account may not record a check.'); end if;
  begin
    s := icd_governed.enter(p);
    wrong := (select string_agg(x, ' ') from icd_governed.problems(p) x);
    asked := s.release_policy -> 'recheck';
    select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
    why := case
      when s.project_id is null or not icd_governed.may(p, 'check') then 'This account may not record a check.'
      when wrong is not null then 'The database is not set up safely: ' || wrong
      when not icd_governed.is_checker(session_user, (select r.oid from pg_catalog.pg_roles r where r.rolname = session_user)) then 'This account may not record a check.'
      when json_typeof(asked) is distinct from 'object' then 'The release policy of this project asks for no independent check.'
      when length(checker::text) > 10000 or not icd_governed.readable(checker, icd_governed.shapes() -> 'reports' -> 'checker') then 'Say which checker this is, with its "version" and its "sha256".'
      when checker ->> 'version' <> asked ->> 'version' then format('This project asks for checker %s, and this is %s.', asked ->> 'version', checker ->> 'version')
      when checker ->> 'sha256' <> asked ->> 'sha256' then format('This project asks for checker %s with the SHA-256 %s, and this one has %s.', asked ->> 'version', asked ->> 'sha256', checker ->> 'sha256')
      when seen_commit is distinct from s.commit_no or seen_checksum is distinct from s.checksum then 'The committed design is not the one that was checked.'
      when seen_policy is distinct from s.policy_no then 'The rules changed.'
      when seen_decisions is distinct from s.decisions_no then 'The accepted warnings changed.'
      when icd_governed.checksum(content) is distinct from s.checksum then 'The committed design was changed without a commit.'
    end;
    why := coalesce(why, icd_governed.report_error(p, report));
    if why is not null then perform icd_governed.refuse(why); end if;
    -- A release takes these from here, so they are held to what a release takes.
    results := report -> 'validation';
    why := case
      when results is null then 'The report does not say what the checks found, in "validation".'
      when length((results::jsonb - 'decisions')::text) > 1000000 or (select count(*) > count(distinct x ->> 'finding') from json_array_elements(coalesce(results -> 'decisions', '[]')) x) then 'What the checks found is longer than a release takes.'
      when exists (select from json_array_elements(coalesce(results -> 'decisions', '[]')) x where not exists (select from icd_workbench.dispositions d where d.project_id = p and d.record = x ->> 'finding' and d.copy = 0)) then 'What the checks found names a warning that nobody accepted.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    passed := icd_governed.blocking(report) is null;
    seal := icd_governed.sum_of(report::text);
    its_number := (select c.number from icd_governed.checks(p) c where c.number = icd_governed.fitting_evidence(p) and c.data ->> 'seal' = seal);
    if its_number is not null then raise exception using errcode = 'ICD02', message = its_number::text; end if;
    its_number := icd_governed.record(p, 'check', json_build_object('commit', s.commit_no, 'revision', s.revision, 'checksum', s.checksum, 'policy', s.policy_no, 'policySum', s.policy_sum, 'decisions', s.decisions_no,
      'base', (select json_build_object('label', l.label, 'checksum', l.sum) from icd_governed.last_release(p) l), 'checker', json_build_object('version', checker -> 'version', 'sha256', checker -> 'sha256'), 'passed', passed, 'seal', seal));
    insert into icd_governed.evidence (project_id, number, report) values (p, its_number, report);
    return json_build_object('ok', true, 'event', its_number, 'passed', passed);
  exception
    when sqlstate 'ICD02' then return json_build_object('ok', true, 'event', sqlerrm::bigint, 'passed', passed);
    when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'check', sqlerrm);
  end;
end $$;

-- The content comes from the database and not from the caller. What the checks found is what the caller says: the server cannot run them.
create function icd_governed.release(p bigint, seen_commit integer, seen_checksum text, seen_policy integer, release_label text, validation json, generator text, next_label text default null, evaluation json default null) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  wrong text;
  why text;
  missing text;
  content json;
  body json;
  says text;
  same text;
  checked bigint;
  report json;
  more json;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'release') then return icd_governed.refused_act(p, 'release', 'This account may not release.'); end if;
  begin
    s := icd_governed.enter(p);
    wrong := (select string_agg(x, ' ') from icd_governed.problems(p) x);
    release_label := btrim(release_label);
    select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
    select string_agg(r, ', ') into missing from unnest(s.required) r where r not in (select c.role from icd_governed.counting(p) c);
    if json_typeof(s.release_policy -> 'recheck') = 'object' then
      says := icd_governed.recheck_says(p);
      if says is null then
        checked := icd_governed.fitting_evidence(p);
        select v.report into report from icd_governed.evidence v where v.project_id = p and v.number = checked;
        validation := report -> 'validation';
      end if;
    elsif s.release_policy is not null then
      report := evaluation;
      says := coalesce(icd_governed.report_error(p, report), format('By the release policy %s has ', s.revision) || icd_governed.blocking(report) || '.',
        case when icd_governed.counts_errors(validation) then 'What the checks found counts errors, and an error always blocks a release.' end);
    end if;
    -- The same approvals are for the same commit, rules and accepted warnings.
    if s.release_policy is not null and missing is null then
      select e.data ->> 'label' into same from icd_governed.events e where e.project_id = p and e.action = 'release' and e.number = (select max(x.number) from icd_governed.events x where x.project_id = p and x.action = 'release')
        and array(select a::bigint from json_array_elements_text(e.data -> 'approvals') a order by 1) = array(select c.number from icd_governed.counting(p) c order by 1);
    end if;
    why := case
      when s.project_id is null or not icd_governed.may(p, 'release') then 'This account may not release.'
      when wrong is not null then 'The database is not set up safely: ' || wrong
      when seen_commit is distinct from s.commit_no or seen_checksum is distinct from s.checksum then 'The committed design is not the one that was looked at.'
      when seen_policy is distinct from s.policy_no then 'The rules for approvals changed.'
      when missing is not null then 'These approvals are missing: ' || missing || '.'
      when same is not null then format('Nothing has changed since the last release, %s.', same)
      when says is not null then says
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
    if s.release_policy is not null then
      more := json_build_object('policy', json_build_object('number', s.policy_no, 'checksum', s.policy_sum, 'effective', icd_governed.effective_policy(s.release_policy, s.required, s.self_approval)),
        'evaluation', (select json_object_agg(key, value order by place) from json_each(report) with ordinality v (key, value, place) where key <> 'validation'),
        'checked', (select json_build_object('name', e.login, 'date', e.at, 'version', e.data -> 'checker' ->> 'version', 'sha256', e.data -> 'checker' ->> 'sha256', 'event', e.number) from icd_governed.events e where e.project_id = p and e.number = checked));
      body := icd_governed.joined(body, more);
      more := json_build_object('policySum', s.policy_sum, 'check', checked);
    end if;
    insert into icd_workbench.baselines (project_id, record, position, data) select p, release_label, coalesce(min(position), 0) - 1, body from icd_workbench.baselines where project_id = p;
    perform icd_governed.put_part(p, 'baseline', to_json(release_label));
    perform icd_governed.put_part(p, 'baselineLabel', to_json('Baseline ' || release_label || ' + working copy'));
    if next_label <> '' then perform icd_governed.put_part(p, 'nextRelease', to_json(next_label)); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'release', icd_governed.joined(json_build_object('label', release_label, 'commit', s.commit_no, 'revision', s.revision, 'checksum', s.checksum,
      'policy', s.policy_no, 'decisions', s.decisions_no, 'approvals', (select json_agg(c.number) from icd_governed.counting(p) c), 'seal', icd_governed.sum_of(body::text)), more)));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'release', sqlerrm);
  end;
end $$;

-- What a governed project does not take in a release policy that can be read, or null.
create function icd_governed.policy_refused(v json) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when v -> 'rules' ->> 'approvals' <> 'block' then 'A governed project is not released without its approvals. "approvals" in its release policy can only be "block".' end
$$;

-- Writes the record where the workbench reads it, with the name of what is in the project now. Null takes it away.
create function icd_governed.hold_policy(p bigint, v json) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if v is null then
    delete from icd_workbench.project_parts where project_id = p and name = 'releasePolicy';
    return;
  end if;
  perform icd_governed.put_part(p, 'releasePolicy', v);
  if not exists (select from icd_workbench.project_parts where project_id = p and name = 'needs' and json_typeof(value) = 'array' and value::jsonb ? 'release-policy') then
    -- Only names that are known here are carried on.
    perform icd_governed.put_part(p, 'needs', (select json_agg(x order by n) from (select x, n from icd_workbench.project_parts c cross join lateral json_array_elements_text(case when json_typeof(c.value) = 'array' then c.value else '[]' end) with ordinality y (x, n) where c.project_id = p and c.name = 'needs' and icd_governed.has_need(p, x) is not null
      union all select 'release-policy', 1000000) y));
  end if;
  update icd_workbench.projects set format = format - format % 1000 + 7 where id = p and format % 1000 < 7;
end $$;

-- "policy" is the new release policy. JSON null takes it away. Without it, the one that is there stays. The number in it is given here.
-- "seen_policy" is the number of the rules that the caller looked at. It has to be there, so that nobody sets aside what somebody else set meanwhile.
create function icd_governed.set_policy(p bigint, roles text[], allow_self boolean, reason text, policy json default null, seen_policy integer default null) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  why text;
  rules json;
  rules_sum text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'manage') then return icd_governed.refused_act(p, 'policy', 'This account may not change the rules.'); end if;
  begin
    -- The row of the project can get another form below. So it is locked for that at once, before the row that every act locks.
    if json_typeof(policy) = 'object' then perform from icd_workbench.projects where id = p for no key update; end if;
    s := icd_governed.enter(p);
    why := case
      when s.project_id is null or not icd_governed.may(p, 'manage') then 'This account may not change the rules.'
      when length(reason) > 10000 then 'A reason can have at most 10,000 characters.'
      when not icd_governed.are_roles(roles) or allow_self is null or icd_governed.blank(reason) then 'Name at least one approval and at most 50, each by another name of at most at most 200 characters and without characters that cannot be seen, and give a reason.'
      when seen_policy is null then 'Say which rules were looked at, by their number, in "seen_policy".'
      when seen_policy <> s.policy_no then 'The rules were changed by somebody else meanwhile. Look at them, and change them again.'
    end;
    if why is null and json_typeof(policy) <> 'null' then why := coalesce(icd_governed.policy_error(policy), icd_governed.policy_refused(policy)); end if;
    if why is not null then perform icd_governed.refuse(why); end if;
    rules := case when policy is null then s.release_policy when json_typeof(policy) <> 'null' then policy end;
    if rules is not null then
      rules := icd_governed.policy_record(rules, s.policy_no + 1);
      rules_sum := icd_governed.checksum(icd_governed.effective_policy(rules, roles, allow_self));
    end if;
    update icd_governed.projects set policy_no = policy_no + 1, required = roles, self_approval = allow_self, release_policy = rules, policy_sum = rules_sum where project_id = p;
    perform icd_governed.put_part(p, 'approvals', to_json(roles));
    if rules is not null or s.release_policy is not null then perform icd_governed.hold_policy(p, rules); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'policy', icd_governed.joined(json_build_object('policy', s.policy_no + 1, 'required', roles, 'selfApproval', allow_self,
      'before', icd_governed.joined(json_build_object('required', s.required, 'selfApproval', s.self_approval), case when s.release_policy is not null then json_build_object('releasePolicy', s.release_policy) end), 'reason', reason),
      case when rules is not null then json_build_object('releasePolicy', rules, 'policySum', rules_sum) end)));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'policy', sqlerrm);
  end;
end $$;

create or replace function icd_governed.set_right(p bigint, who name, wanted text, as_role text, give boolean, reason text) returns json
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
      when who is null or give is null or icd_governed.blank(reason) or wanted is null or wanted not in ('read', 'edit', 'review', 'release', 'manage', 'check') or (wanted = 'review') <> (as_role <> '') or length(as_role) > 200 then 'Say which right, and why.'
      when give and as_role <> '' and not icd_governed.visible(as_role) then 'The name of the approval holds a character that cannot be seen.'
      when not give and not exists (select from icd_governed.rights r where r.project_id = p and r.login = who and r.what = wanted and r.role = as_role) then 'The account does not have this right.'
      when give and (a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid)) then 'This account cannot have rights here.'
      when give and wanted = 'check' and not icd_governed.is_checker(who, a.oid) then 'Only an account that the administrator of the database named as a checker can have this right.'
      when give and wanted = 'check' and icd_governed.does_more(who, a.oid) is not null then 'This account cannot check, as a checker can do nothing else: ' || icd_governed.does_more(who, a.oid) || '.'
      when give and wanted <> 'check' and exists (select from icd_governed.checkers c where c.login = who) then 'This account is a checker, and a checker can have no other right.'
      when not give and wanted = 'manage' and not exists (select from icd_governed.rights r join pg_catalog.pg_roles x on x.oid = r.login_id and x.rolname = r.login
        where r.project_id = p and r.what = 'manage' and r.login <> who and x.rolcanlogin and coalesce(x.rolvaliduntil > now(), true) and not icd_governed.above(x.oid)) then 'A governed project needs a project manager. Give someone else that right first.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    delete from icd_governed.rights r where r.project_id = p and r.login = who and r.what = wanted and r.role = as_role;
    if give then insert into icd_governed.rights values (p, who, a.oid, wanted, as_role); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'right', icd_governed.joined(json_build_object('to', who, 'toId', a.oid::bigint, 'right', wanted, 'role', as_role, 'given', give, 'reason', reason), case when give and wanted = 'check' then (select json_build_object('named', json_build_object('by', c.named_by, 'at', to_char(c.named_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'reason', c.reason)) from icd_governed.checkers c where c.login = who) end)));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'right', sqlerrm);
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
    if tg_argv[0] = 'author' then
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

create or replace function icd_governed.saved() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select from icd_governed.projects g where g.project_id = old.id) then
    if new.id <> old.id or new.name <> old.name then raise exception 'A governed project keeps its name.' using errcode = '42501'; end if;
    if new.format not in (1004, 1005, 1006, 1007) or new.format < old.format then raise exception 'A governed project stays one, and its form does not go back.' using errcode = '42501'; end if;
    new.saved_by := session_user;
    new.saved_at := now();
  end if;
  return new;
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
    union all select n, 1000000 + o from unnest(array['release-policy', 'sources', 'supplier-source', 'shared-hardware']) with ordinality y (n, o) where icd_governed.has_need(p, n) and not exists (select from icd_workbench.project_parts y where y.project_id = p and y.name = 'needs' and json_typeof(y.value) = 'array' and y.value::jsonb ? n)) x;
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

-- For the workbench: how a governed project stands for the account that asks. Null for another project, and for one it may not read.
create or replace function icd_governed.standing(project_name text) returns json
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select json_build_object('format', (select format from icd_governed.meta), 'project', s.project_id, 'events', s.events, 'commit', s.commit_no, 'policy', s.policy_no, 'decisions', s.decisions_no,
    'mayEdit', icd_governed.may(s.project_id, 'edit'), 'account', session_user, 'required', s.required, 'selfApproval', s.self_approval,
    'rights', (select coalesce(json_agg(json_build_object('right', r.what, 'role', r.role) order by r.what, r.role), '[]') from icd_governed.rights r where r.project_id = s.project_id and r.login = session_user and icd_governed.may(s.project_id, r.what, r.role)),
    'revision', s.revision, 'releasePolicy', s.release_policy, 'policySum', s.policy_sum,
    -- Null where no second check is asked for. "says" is what a release waits for, and null once a check that counts has passed.
    'recheck', case when json_typeof(s.release_policy -> 'recheck') = 'object' then json_build_object('says', icd_governed.recheck_says(s.project_id), 'evidence', icd_governed.fitting_evidence(s.project_id),
      'checkers', (select coalesce(json_agg(json_build_object('account', k.login, 'seen', to_char(k.last_seen at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) order by k.login), '[]') from icd_governed.checkers k join icd_governed.rights r on r.login = k.login and r.login_id = k.login_id where r.project_id = s.project_id and r.what = 'check'),
      'last', (select json_build_object('event', e.number, 'name', e.login, 'date', e.at, 'revision', e.data ->> 'revision', 'passed', e.data -> 'passed', 'checker', e.data -> 'checker') from icd_governed.events e where e.project_id = s.project_id and e.action = 'check' order by e.number desc limit 1)) end,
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
create or replace function icd_governed.verify(p bigint, known_number bigint default null, known_sum text default null) returns setof text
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
  union all select 'What the project shows as its release policy is not the one that holds.' from icd_governed.projects s left join icd_workbench.project_parts x on x.project_id = p and x.name = 'releasePolicy'
    where s.project_id = p and icd_governed.may(p, 'read') and (x.value::text is distinct from s.release_policy::text or x.name is not null and s.release_policy is null)
  union all select 'The release policy is not the one that was last set.' from icd_governed.projects s where s.project_id = p and exists (select from mine)
    and (s.release_policy::text is distinct from (select data ->> 'releasePolicy' from mine where action in ('policy', 'governed') order by number desc limit 1)
      or s.policy_sum is distinct from icd_governed.checksum(icd_governed.effective_policy(s.release_policy, s.required, s.self_approval)))
  union all select format('The report of event %s was changed or removed.', c.number) from mine c left join icd_governed.evidence v on v.project_id = p and v.number = c.number
    where c.action = 'check' and (v.report is null or icd_governed.sum_of(v.report::text) is distinct from c.data ->> 'seal')
  union all select format('The report %s was added without an event.', v.number) from icd_governed.evidence v where v.project_id = p and icd_governed.may(p, 'read') and not exists (select from mine where number = v.number and action = 'check')
$$;

-- All that the protection rests on, as one sum: the tables, triggers, rules, policies and functions, and who may call them.
create or replace function icd_governed.shape() returns text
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
    -- Rights to a whole table of the protection.
    union all select format('right %s to %s of %s', a.privilege_type, c.oid::regclass, case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a
      where (c.relnamespace = 'icd_governed'::regnamespace or c.relnamespace = 'icd_workbench'::regnamespace and c.relname = 'meta') and c.relkind = 'r' and a.grantee <> c.relowner and a.privilege_type <> 'SELECT'
    -- And any right to the one that nobody reads.
    union all select format('right %s to %s of %s', a.privilege_type, x.what, case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end) from (select relacl as acl, 'tally' as what, relowner from pg_catalog.pg_class where oid = 'icd_governed.tally'::regclass
      union all select k.attacl, 'tally.' || k.attname, c.relowner from pg_catalog.pg_attribute k join pg_catalog.pg_class c on c.oid = k.attrelid where c.oid = 'icd_governed.tally'::regclass) x cross join lateral aclexplode(x.acl) a where a.grantee <> x.relowner and a.privilege_type = 'SELECT'
    union all select format('right %s to %s of %s', a.privilege_type, x.what, case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end) from (select relacl as acl, 'checkers' as what, relowner from pg_catalog.pg_class where oid = 'icd_governed.checkers'::regclass
      union all select k.attacl, 'checkers.' || k.attname, c.relowner from pg_catalog.pg_attribute k join pg_catalog.pg_class c on c.oid = k.attrelid where c.oid = 'icd_governed.checkers'::regclass) x cross join lateral aclexplode(x.acl) a where a.grantee <> x.relowner and a.privilege_type = 'SELECT'
    union all select format('function %s %s %s', pg_get_functiondef(f.oid), pg_get_userbyid(f.proowner),
      (select string_agg(case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end || a.is_grantable, ',' order by case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end collate "C") from aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a))
      from pg_catalog.pg_proc f where f.pronamespace in (select oid from spaces) and f.prokind = 'f')
  select icd_governed.sum_of(string_agg(x, chr(10) order by x collate "C")) from parts
$$;

-- What in the setup would let someone past the rules, in one project, with what to do about it. For the administrator, who has no right in
-- a project: users ask problems(). Approvals and releases are refused while there is anything. Reading and editing go on.
create or replace function icd_governed.faults(p bigint) returns setof text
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
    union all select 'The role icd_owner has rights that it must not have. An administrator of the database takes them away: icd_owner is no superuser, and does not pass row security, make accounts or replicate.'
      from pg_catalog.pg_roles where rolname = 'icd_owner' and (rolsuper or rolbypassrls or rolcreaterole or rolreplication)
    union all select distinct format('%s may write to %s, which is for the protection alone%s. An administrator of the database takes that right away.', case when a.grantee = 0 then 'Everybody' else pg_get_userbyid(a.grantee)::text end, c.oid::regclass, case when a.grantor = c.relowner then '' else ', granted by ' || pg_get_userbyid(a.grantor) end) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a
      where (c.relnamespace = 'icd_governed'::regnamespace or c.relnamespace = 'icd_workbench'::regnamespace and c.relname = 'meta') and c.relkind = 'r' and a.grantee <> c.relowner and a.privilege_type <> 'SELECT'
    union all select format('Trigger %s of %s is switched off in ordinary sessions.', t.tgname, c.relname) from pg_catalog.pg_trigger t join mine c on c.oid = t.tgrelid where not t.tgisinternal and t.tgenabled = 'R'
    union all select 'The triggers do not run in this session, as session_replication_role is replica. An administrator of the database sets it back to origin.' where current_setting('session_replication_role') = 'replica'
    -- The functions here rest on what the server itself calls by these names.
    union all select 'An account other than that of the server can add to the schema pg_catalog. An administrator of the database takes that right away.' where exists (
      select from pg_catalog.pg_namespace n cross join lateral aclexplode(n.nspacl) a where n.nspname = 'pg_catalog' and a.grantee <> n.nspowner and a.privilege_type = 'CREATE')
    union all select distinct format('Something in the schema pg_catalog belongs to %s, who is no superuser. An administrator of the database looks at it, and removes it or takes it over.', r.rolname)
      from (select nspowner from pg_catalog.pg_namespace where nspname = 'pg_catalog'
        union select proowner from pg_catalog.pg_proc where pronamespace = 'pg_catalog'::regnamespace
        union select oprowner from pg_catalog.pg_operator where oprnamespace = 'pg_catalog'::regnamespace
        union select typowner from pg_catalog.pg_type where typnamespace = 'pg_catalog'::regnamespace
        union select relowner from pg_catalog.pg_class where relnamespace = 'pg_catalog'::regnamespace
        union select collowner from pg_catalog.pg_collation where collnamespace = 'pg_catalog'::regnamespace
        union select conowner from pg_catalog.pg_conversion where connamespace = 'pg_catalog'::regnamespace
        union select opcowner from pg_catalog.pg_opclass where opcnamespace = 'pg_catalog'::regnamespace
        union select opfowner from pg_catalog.pg_opfamily where opfnamespace = 'pg_catalog'::regnamespace
        union select cfgowner from pg_catalog.pg_ts_config where cfgnamespace = 'pg_catalog'::regnamespace
        union select dictowner from pg_catalog.pg_ts_dict where dictnamespace = 'pg_catalog'::regnamespace) o (owner)
      join pg_catalog.pg_roles r on r.oid = o.owner where not r.rolsuper
    union all select format('%s has a right here and is above the rules: %s. An administrator of the database takes that away, or gives this person a second account for work in the project.', x.login, x.why)
      from (select r.login, icd_governed.above_by(r.login_id) as why from icd_governed.rights r where r.project_id = p group by r.login, r.login_id) x where x.why is not null
    union all select format('The working copy holds edits that nobody is noted for, made while the protection did not run or before it looked for them. Commits wait as well. An administrator of the database finds out who may have made them, and names those accounts: select icd_governed.settle(%s, array[''...''], ''why'');', p)
      -- It reads the tables as icd_owner. One that belongs to somebody else is named above.
      where case when exists (select from mine where relkind = 'r' and pg_get_userbyid(relowner) <> 'icd_owner') then false else icd_governed.unnoted(p) end
    union all select 'The number of the form of this project was set back, so that older versions could open it. An administrator of the database adds 1000 to it.' from icd_workbench.projects x join icd_governed.projects g on g.project_id = x.id where x.id = p and x.format < 1000
    union all select format('It is not known who %s with the number %s is here, an author of what is not released yet. %s, and %s. An administrator of the database says whose account it is: select * from icd_governed.confirm(%L, ''why''); Find out first who it was.',
        x.login, x.id, case when n.oid is null then format('Nobody here has the name %s', x.login) else format('The name %s has the number %s here', n.rolname, n.oid) end, case when i.oid is null then format('nobody the number %s', x.id) else format('the number %s belongs to %s', i.oid, i.rolname) end,
        json_build_array(json_build_object('name', x.login, 'number', x.id, 'is', '...')))
      from icd_governed.projects s cross join lateral icd_governed.strangers(p, false) x left join pg_catalog.pg_roles n on n.rolname::text = x.login left join pg_catalog.pg_roles i on i.oid::bigint = x.id where s.project_id = p and not s.self_approval
    union all select format('%s may check here, and is not named as a checker of this database. An administrator of the database names it: select icd_governed.name_checker(%L, true, ''why''); Or a project manager takes that right away.', r.login, r.login)
      from icd_governed.rights r join pg_catalog.pg_roles a on a.rolname = r.login and a.oid = r.login_id where r.project_id = p and r.what = 'check' and not icd_governed.is_checker(r.login, r.login_id)
    union all select format('%s checks here, and a checker can do nothing else: %s. An administrator of the database, or a project manager, takes that away.', x.login, x.why)
      from (select r.login, icd_governed.does_more(r.login, r.login_id) as why from icd_governed.rights r join pg_catalog.pg_roles a on a.rolname = r.login and a.oid = r.login_id where r.project_id = p and r.what = 'check') x where x.why is not null
    union all select format('%s can take on the account %s, which has a right here (%s). So two names can stand for one person. An administrator of the database takes that away.', t.login, x.login, t.steps)
      from (select distinct r.login, a.oid from icd_governed.rights r join pg_catalog.pg_roles a on a.rolname = r.login and a.oid = r.login_id where r.project_id = p) x cross join lateral icd_governed.takers(x.oid) t
    union all select distinct format('The account %s is not the one the right was given to.', r.login) from icd_governed.rights r
      where r.project_id = p and not exists (select from pg_catalog.pg_roles a where a.rolname = r.login and a.oid = r.login_id))
  select x from found
$$;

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

update icd_governed.meta set format = 4;
select icd_governed.protect();
