do $$
begin
  if (select format from icd_governed.meta) is distinct from 1 then raise exception 'This step is for form 1 of the protection, and this database has another. Nothing was changed.'; end if;
end $$;

create or replace function icd_governed.shapes() returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $$ select $shapes$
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
  "symbolLists": {"list":{"same":"35"}},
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
  "realizations": {"list":{"must":{"id":"key","messageId":"text","bus":"text","title":"text","frames":{"list":{"when":{"has":"of"},"then":{"must":{"id":"key","of":"key"},"may":{"label":"text","address":"text","payloadBytes":"number","rateHz":"number","signalIds":{"list":"text"},"layout":{"same":"7"},"priority":"number","jitterMs":"number","code":{"must":{},"may":{"name":"text","bytes":"number","icdId":"text"}}}},"else":{"same":"9"}}}},"may":{"port":"key","encodingId":"key","aside":{"map":"any"},"example":"bool","rateNote":"text","note":"text","unassignedLayout":{"same":"7"},"channels":{"same":"11"}}}},
  "mappings": {"list":{"when":{"has":"discreteId"},"then":{"same":"21"},"else":{"all":[{"must":{"device":"key","signalId":"key","variable":"text","type":"text","requirement":"text"},"may":{"simulation":"text","unit":"text","subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"unassigned":"any","aside":{"map":"any"}}},"path"]}}},
  "discreteLinks": {"list":{"must":{"bus":"key","from":"text","to":"text","source":{"list":{"tuple":2}},"receiver":{"list":{"tuple":2}},"discretes":{"list":{"must":{"id":"key","name":"text","type":"text","activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]},"pins":"text","trueLabel":"text","falseLabel":"text"},"may":{}}}},"may":{}}},
  "connectors": {"list":{"must":{"dev":"key","ref":"key","type":"text","gender":{"oneOf":["pin","socket"]},"pins":{"map":{"tuple":5}}},"may":{}}},
  "connectorTypes": {"list":{"must":{"id":"key","label":"text","family":"text","standard":"text","shape":{"oneOf":["D","round","rect"]},"rows":{"list":"number"},"labels":{"oneOf":["numbers","letters","list"]}},"may":{"list":{"list":"text"}}}},
  "samplingMethods": {"list":{"must":{"id":"key","label":"text","summary":"text","delay":{"must":{"nominal":"number","worst":"number"},"may":{}},"error":{"must":{"order":"number","nominal":"number","worst":"number"},"may":{}}},"may":{}}},
  "deviceTypes": {"list":{"must":{"id":"key","name":"text","ports":{"list":{"must":{"id":"key","protocol":"key"},"may":{"variant":"text","direction":{"oneOf":["Transmit","Receive","Bidirectional"]},"rates":{"list":"number"},"electrical":"text","connectorPins":"text","capacity":"number","resource":"text"}}}},"may":{"manufacturer":"text","partNumber":"text","revision":"text","libraryIds":{"list":"key"},"portChanges":{"list":{"must":{"text":"text","reason":"text"},"may":{}}}}}},
  "busTypes": {"list":{"must":{"name":"key","base":"key","settings":{"list":{"must":{"name":"key"},"may":{"unit":"text","value":"text","description":"text"}}},"color":"text","fill":"text"},"may":{"description":"text","maxPayloadBytes":"number","overheadBits":"number","bitsPerByte":"number","address":{"must":{"kind":{"oneOf":["number","text","none"]}},"may":{"noun":"text","max":"number"}}}}},
  "requirementIds": {"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},
  "definitions": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"encodings":{"list":{"must":{"id":"key","frames":{"list":{"same":"9"}}},"may":{"name":"text"}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"26"},"description":"text","status":"text"}}}},
  "interfaces": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","typeIds":{"list":"text"},"outputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"definition":"key","encodings":{"list":"text"},"configurable":{"list":{"oneOf":["address","rate","layout"]}}},"may":{}}},"inputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"name":"text","accepts":{"list":"text"}},"may":{"minRateHz":"number","timeoutMs":"number","resolution":{"list":{"must":{"signalId":"key","value":"number"},"may":{}}},"configurable":{"list":{"oneOf":["address"]}}}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"26"},"description":"text"}}}},
  "subscriptions": {"list":{"must":{"id":"key","messageId":"key","device":"key"},"may":{"input":"key","bindings":{"list":{"must":{"realizationId":"key","port":"key"},"may":{}}}}}},
  "unplaced": {"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}},
  "roles": {"map":{"map":{"oneOf":["P","S",""]}}}
},
"integration": {
  "target": {"same":"32"},
  "signalBinding": {"same":"33"},
  "configuration": {"same":"34"},
  "symbolList": {"same":"35"}
},
"validation": {
  "must": {"errors":"number","warnings":"number"},
  "may": {"unassessed":"number","accepted":"number","reopened":"number","decisions":{"same":"36"}}
},
"releases": {
  "now": {"must":{"label":"key","state":{"oneOf":["Released","Superseded"]}},"may":{"format":"number","date":"text","id":"text","revision":"text","actor":"text","checksum":"text","generator":"text","validation":{"same":"37"},"approvals":{"same":"38"},"snapshot":{"same":"40"}}},
  "before": {"must":{"label":"key","state":{"oneOf":["Released","Superseded"]}},"may":{"format":"number","date":"text","id":"text","revision":"text","actor":"text","checksum":"text","generator":"text","validation":{"same":"37"},"approvals":{"same":"38"},"snapshot":{"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"list":{"must":{"id":"key","name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}}},"may":{"description":"text","status":"text"}}},"devices":{"same":"4"},"buses":{"same":"5"},"realizations":{"list":{"must":{"id":"key","messageId":"text","bus":"text","title":"text","frames":{"list":{"same":"10"}}},"may":{"example":"bool","rateNote":"text","note":"text","unassignedLayout":{"same":"7"},"channels":{"same":"11"},"layout":{"same":"7"},"code":{"must":{"id":"text","bytes":"number"},"may":{"name":"text","icdId":"text"}}}}},"roles":{"map":{"map":{"oneOf":["P","S",""]}}},"mappings":{"list":{"when":{"has":"discreteId"},"then":{"same":"21"},"else":{"must":{"device":"key","signalId":"key","variable":"text","type":"text","requirement":"text"},"may":{"simulation":"text","unit":"text"}}}},"discreteLinks":{"same":"22"},"connectors":{"same":"23"},"connectorTypes":{"same":"24"}},"may":{"samplingMethods":{"same":"29"},"deviceTypes":{"same":"30"},"busTypes":{"same":"31"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}}}}}}
},
"again": {
  "1": {"list":{"must":{"id":"key","name":"text","type":{"oneOf":["float","bool","enum","uint"]}},"may":{"description":"text","unit":"text","range":"text","resolution":"text","min":"number","max":"number","rateHz":"number","onChange":"bool","latencyMs":"number","endToEndMs":"number","accuracy":"number","bandwidthHz":"number","maxRate":"number","enumValues":{"list":{"must":{"value":"number","name":"text","meaning":"text"},"may":{"reserved":"bool"}}},"owner":"text","validWhen":"text","staleAfter":"text","valueOnLoss":"text","positiveDirection":"text","requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"retiredBy":"text","replaces":"text","libraryIds":{"list":"key"}}}},
  "2": {"list":{"must":{"id":"key","definition":"key"},"may":{"publisher":"key","output":"key","code":"text","publishersToSettle":{"list":"key"}}}},
  "3": {"all":[{"same":"4"},{"list":{"must":{"ports":{"list":{"must":{"id":"key"},"may":{"aside":{"map":"any"}}}}},"may":{"interfaceRevision":"key","redundancy":{"must":{"group":"text","channel":"text"},"may":{}},"strapped":{"list":{"must":{"input":"key","address":"text"},"may":{}}},"aside":{"map":"any"}}}}]},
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
  "20": {"list":{"when":{"has":"discreteId"},"then":{"same":"21"},"else":{"all":[{"must":{"device":"key","signalId":"key","variable":"text","type":"text","requirement":"text"},"may":{"simulation":"text","unit":"text","subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"unassigned":"any","aside":{"map":"any"}}},"path"]}}},
  "21": {"all":[{"must":{"device":"key","discreteId":{"like":"^[^|]+$"},"variable":"text"},"may":{"simulation":"text","aside":{"map":"any"}}},"subject",{"when":{"has":"type"},"then":{"oneOf":[]},"else":"any"},{"when":{"has":"unit"},"then":{"oneOf":[]},"else":"any"},{"when":{"has":"requirement"},"then":{"oneOf":[]},"else":"any"}]},
  "22": {"list":{"must":{"bus":"key","from":"text","to":"text","source":{"list":{"tuple":2}},"receiver":{"list":{"tuple":2}},"discretes":{"list":{"must":{"id":"key","name":"text","type":"text","activeState":{"oneOf":["Ground","Open"]},"unpoweredSource":{"oneOf":["Ground","Open"]},"pins":"text","trueLabel":"text","falseLabel":"text"},"may":{}}}},"may":{}}},
  "23": {"list":{"must":{"dev":"key","ref":"key","type":"text","gender":{"oneOf":["pin","socket"]},"pins":{"map":{"tuple":5}}},"may":{}}},
  "24": {"list":{"must":{"id":"key","label":"text","family":"text","standard":"text","shape":{"oneOf":["D","round","rect"]},"rows":{"list":"number"},"labels":{"oneOf":["numbers","letters","list"]}},"may":{"list":{"list":"text"}}}},
  "25": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","subsystemId":"text","signalIds":{"list":"text"},"requirements":{"list":{"must":{"id":"text","title":"text"},"may":{"url":"text"}}},"encodings":{"list":{"must":{"id":"key","frames":{"list":{"same":"9"}}},"may":{"name":"text"}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"26"},"description":"text","status":"text"}}}},
  "26": {"must":{"id":"key","label":"text","supplier":"text","hash":"text"},"may":{"source":"text"}},
  "27": {"list":{"revised":{"must":{"id":"key","label":"text","state":{"oneOf":["working","released"]},"name":"text","typeIds":{"list":"text"},"outputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"definition":"key","encodings":{"list":"text"},"configurable":{"list":{"oneOf":["address","rate","layout"]}}},"may":{}}},"inputs":{"list":{"must":{"id":"key","required":"bool","ports":{"list":"text"},"name":"text","accepts":{"list":"text"}},"may":{"minRateHz":"number","timeoutMs":"number","resolution":{"list":{"must":{"signalId":"key","value":"number"},"may":{}}},"configurable":{"list":{"oneOf":["address"]}}}}}},"may":{"released":{"must":{"by":"text","date":"text","checksum":"text"},"may":{}},"basedOn":"key","aside":{"map":"any"},"origin":{"same":"26"},"description":"text"}}}},
  "28": {"list":{"must":{"id":"key","messageId":"key","device":"key"},"may":{"input":"key","bindings":{"list":{"must":{"realizationId":"key","port":"key"},"may":{}}}}}},
  "29": {"list":{"must":{"id":"key","label":"text","summary":"text","delay":{"must":{"nominal":"number","worst":"number"},"may":{}},"error":{"must":{"order":"number","nominal":"number","worst":"number"},"may":{}}},"may":{}}},
  "30": {"list":{"must":{"id":"key","name":"text","ports":{"list":{"must":{"id":"key","protocol":"key"},"may":{"variant":"text","direction":{"oneOf":["Transmit","Receive","Bidirectional"]},"rates":{"list":"number"},"electrical":"text","connectorPins":"text","capacity":"number","resource":"text"}}}},"may":{"manufacturer":"text","partNumber":"text","revision":"text","libraryIds":{"list":"key"},"portChanges":{"list":{"must":{"text":"text","reason":"text"},"may":{}}}}}},
  "31": {"list":{"must":{"name":"key","base":"key","settings":{"list":{"must":{"name":"key"},"may":{"unit":"text","value":"text","description":"text"}}},"color":"text","fill":"text"},"may":{"description":"text","maxPayloadBytes":"number","overheadBits":"number","bitsPerByte":"number","address":{"must":{"kind":{"oneOf":["number","text","none"]}},"may":{"noun":"text","max":"number"}}}}},
  "32": {"when":{"like":{"id":"^ICD-TGT-000[12]$"}},"then":{"must":{"id":{"like":"^ICD-TGT-[0-9]+$"}},"may":{"key":"text","name":"text","kind":{"oneOf":["software","observer"]},"names":{"oneOf":["lru","target"]},"place":"number","description":"text","adapter":"text","retired":"bool"}},"else":{"must":{"id":{"like":"^ICD-TGT-[0-9]+$"},"key":"text","name":"text","kind":{"oneOf":["software","observer"]},"names":{"oneOf":["lru","target"]},"place":"number"},"may":{"description":"text","adapter":"text","retired":"bool"}}},
  "33": {"all":[{"must":{"id":{"like":"^ICD-BND-[0-9]+$"},"target":{"like":"^ICD-TGT-[0-9]+$"},"device":{"like":"^ICD-DEV-[0-9]+$"},"path":"key"},"may":{"subscriptionId":"key","frameId":{"like":"^[^|]+$"},"port":{"like":"^[^|]+$"},"signalId":"key","unassigned":"any","discreteId":"key","field":{"oneOf":["value"]},"type":"text","unit":"text","conversion":{"must":{"scale":"number","offset":"number"},"may":{}},"requirement":"text","note":"text","optional":"bool","point":{"oneOf":["variable","wire"]},"via":"text","sample":{"when":{"text":"update"},"then":"any","else":{"must":{"rateHz":"number"},"may":{}}},"alternates":{"list":"text"}}},"subject",{"when":{"has":"discreteId"},"then":"any","else":"path"}]},
  "34": {"must":{"id":{"like":"^ICD-CFG-[0-9]+$"},"name":"text","default":"key","lrus":{"map":"key"}},"may":{"observers":{"list":"key"}}},
  "35": {"must":{"id":{"like":"^ICD-TGT-[0-9]+$"},"file":"key","read":"text","symbols":{"list":{"must":{"name":"key"},"may":{"type":"text","access":{"oneOf":["read","write","both"]}}}}},"may":{}},
  "36": {"list":{"must":{"finding":"key","item":"text","text":"text","evidence":"text","reason":"text","reviewer":"text","date":"text"},"may":{}}},
  "37": {"must":{"errors":"number","warnings":"number"},"may":{"unassessed":"number","accepted":"number","reopened":"number","decisions":{"same":"36"}}},
  "38": {"must":{"given":{"same":"39"},"missing":{"list":"text"}},"may":{}},
  "39": {"list":{"must":{"role":"key","name":"text","date":"text","revision":"text","checksum":"text"},"may":{}}},
  "40": {"must":{"signals":{"same":"1"},"subsystems":{"list":{"must":{"id":"key","name":"text"},"may":{"collapsed":"bool"}}},"messages":{"same":"2"},"devices":{"same":"3"},"buses":{"same":"5"},"realizations":{"same":"6"},"mappings":{"same":"20"},"discreteLinks":{"same":"22"},"connectors":{"same":"23"},"connectorTypes":{"same":"24"},"definitions":{"same":"25"},"interfaces":{"same":"27"},"subscriptions":{"same":"28"}},"may":{"samplingMethods":{"same":"29"},"deviceTypes":{"same":"30"},"busTypes":{"same":"31"},"requirementIds":{"must":{"scheme":{"is":2}},"may":{"from":"key","codes":{"map":"key"}}},"unplaced":{"list":{"must":{"messageId":"text"},"may":{"device":"text","role":"text"}}}}}
}
}
$shapes$::jsonb $$;

create or replace function icd_governed.saved() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select from icd_governed.projects g where g.project_id = old.id) then
    if new.id <> old.id or new.name <> old.name then raise exception 'A governed project keeps its name.' using errcode = '42501'; end if;
    if new.format not in (1004, 1005, 1006) or new.format < old.format then raise exception 'A governed project stays one, and its form does not go back.' using errcode = '42501'; end if;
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
begin
  -- With an older view of the data than the lock gives, somebody's last change would be missing in what is sealed.
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  perform from icd_workbench.projects where id = p for update;
  if not found then raise exception 'There is no such project.'; end if;
  select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
  if not icd_governed.is_design(content) or not exists (select from icd_workbench.projects where id = p and format in (4, 5, 6))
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

create or replace function icd_governed.unreadable(p bigint) returns text language plpgsql stable set search_path = pg_catalog, pg_temp as $$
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
        when 'format' then x.id = 'integration' and coalesce(x.data ->> 'format' ~ '^[1-9][0-9]{0,8}$' and json_typeof(x.data -> 'format') = 'number' and (x.data ->> 'format')::integer <= 3 and icd_governed.sound(x.data), false)
        when 'symbolList' then case when length(x.data::text) > 20000000 or x.data ->> 'id' is distinct from x.id or not icd_governed.readable(x.data, known -> 'integration' -> x.kind) then false
          else x.data::jsonb - '{id,file,read,symbols}'::text[] = '{}' and not exists (select from json_array_elements(x.data -> 'symbols') s where s::jsonb - '{name,type,access}'::text[] <> '{}') end
        else known -> 'integration' -> x.kind is null and icd_governed.sound(x.data) or x.data ->> 'id' is not distinct from x.id and icd_governed.readable(x.data, known -> 'integration' -> x.kind) end limit 1;
  if bad is not null then return bad; end if;
  -- One that a release could name and would not find.
  select format('the row "%s" of the table dispositions', x.record) into bad from icd_workbench.dispositions x where x.project_id = p and (x.record is distinct from x.data ->> 'finding'
    or x.copy <> 0 and not exists (select from icd_workbench.dispositions y where y.project_id = p and y.record = x.record and y.copy = 0)) limit 1;
  if bad is not null then return bad; end if;
  bad := icd_governed.twice(p);
  return case when bad is not null then format('the LRU "%s", which is there twice, in the table devices', bad) end;
end $$;

create or replace function icd_governed.wrote() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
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
        on conflict (project_id, login_id) do update set login = excluded.login;
    end if;
  end loop;
  return null;
end $$;

update icd_governed.meta set format = 2;
select icd_governed.protect();
