/**
 * The part of every script that is the same. No text of a project goes in here. Only interfaces that MathWorks documents
 * are used; docs/simulink.md names them.
 */
export const RUNTIME = `
function b = makeBus(text, elements)
b = Simulink.Bus;
b.Description = text;
b.Elements = [elements{:}];
end

function e = makeElement(name, type, unit, low, high, text)
e = Simulink.BusElement;
e.Name = name;
e.DataType = type;
e.Dimensions = 1;
e.Complexity = 'real';
e.Unit = unit;
e.Min = low;
e.Max = high;
e.Description = text;
end

function rows = makeRows(names, values)
rows = cell2struct(values, names, 2);
end

function needSimulink()
try
    b = Simulink.Bus; %#ok<NASGU>
catch why
    error('icd:noSimulink', '%s', ['These definitions need Simulink, which could not be used: ' why.message]);
end
end

function define(icd, target, kind)
% Everything is compared before anything is added.
if ~(ischar(target) || (isstring(target) && isscalar(target))) || ~(ischar(kind) || (isstring(kind) && isscalar(kind)))
    error('icd:usage', '%s', 'Give the target and the kind as text.');
end
target = char(target);
buses = struct();
if any(strcmp(kind, {'values', 'both'}))
    buses = addFields(buses, icd.values);
end
if any(strcmp(kind, {'raw', 'both'}))
    buses = addFields(buses, icd.raw);
end
if ~any(strcmp(kind, {'values', 'raw', 'both'}))
    error('icd:usage', '%s', 'The kind is ''values'', ''raw'' or ''both''.');
end
enums = usedEnums(buses, icd.enums);
if ~icd.meta.ready
    warning('icd:incomplete', '%s', ['These definitions are not complete. Not for integration. See the top of ' mfilename '.m.']);
end
if strcmp(target, 'base')
    intoBase(buses, enums);
elseif numel(target) > 5 && strcmpi(target(end-4:end), '.sldd')
    intoDictionary(target, buses, enums);
else
    error('icd:usage', '%s', 'The target is ''base'' or the name of a data dictionary that ends in .sldd.');
end
end

function a = addFields(a, b)
names = fieldnames(b);
for k = 1:numel(names)
    a.(names{k}) = b.(names{k});
end
end

function used = usedEnums(buses, enums)
used = struct();
names = fieldnames(buses);
for k = 1:numel(names)
    elements = buses.(names{k}).Elements;
    for n = 1:numel(elements)
        type = elements(n).DataType;
        if strncmp(type, 'Enum: ', 6)
            used.(type(7:end)) = enums.(type(7:end));
        end
    end
end
end

function intoBase(buses, enums)
busNames = fieldnames(buses);
enumNames = fieldnames(enums);
clash = {};
newBuses = {};
newEnums = {};
for k = 1:numel(busNames)
    name = busNames{k};
    if classExists(name)
        clash{end+1} = name; %#ok<AGROW>
    elseif ~inBase(name)
        newBuses{end+1} = name; %#ok<AGROW>
    elseif ~sameBus(evalin('base', name), buses.(name))
        clash{end+1} = name; %#ok<AGROW>
    end
end
for k = 1:numel(enumNames)
    name = enumNames{k};
    if inBase(name)
        clash{end+1} = name; %#ok<AGROW>
    elseif ~classExists(name)
        newEnums{end+1} = name; %#ok<AGROW>
    elseif ~sameEnumClass(name, enums.(name))
        clash{end+1} = name; %#ok<AGROW>
    end
end
stopOn(clash, 'MATLAB');
for k = 1:numel(newEnums)
    e = enums.(newEnums{k});
    Simulink.defineIntEnumType(newEnums{k}, e.members, e.values, 'Description', e.description, 'AddClassNameToEnumNames', true);
end
for k = 1:numel(newBuses)
    assignin('base', newBuses{k}, buses.(newBuses{k}));
end
end

function intoDictionary(file, buses, enums)
busNames = fieldnames(buses);
enumNames = fieldnames(enums);
isNew = exist(file, 'file') ~= 2;
section = [];
if ~isNew
    dictionary = Simulink.data.dictionary.open(file);
    done = onCleanup(@() close(dictionary));
    if dictionary.HasUnsavedChanges
        error('icd:unsaved', '%s', [file ' has changes that are not saved. Save or discard them first. Nothing was added.']);
    end
    section = getSection(dictionary, 'Design Data');
end
clash = {};
newBuses = {};
newEnums = {};
for k = 1:numel(busNames)
    name = busNames{k};
    if isNew || ~exist(section, name)
        newBuses{end+1} = name; %#ok<AGROW>
    elseif ~sameBus(getValue(getEntry(section, name)), buses.(name))
        clash{end+1} = name; %#ok<AGROW>
    end
end
for k = 1:numel(enumNames)
    name = enumNames{k};
    if ~isNew && exist(section, name)
        if ~isequal(getValue(getEntry(section, name)), enumDefinition(enums.(name)))
            clash{end+1} = name; %#ok<AGROW>
        end
    elseif classExists(name)
        % Two definitions of one type, inside and outside of the dictionary, would stop every model that uses it.
        clash{end+1} = [name ' (outside of the dictionary)']; %#ok<AGROW>
    else
        newEnums{end+1} = name; %#ok<AGROW>
    end
end
stopOn(clash, file);
if isNew
    dictionary = Simulink.data.dictionary.create(file);
    done = onCleanup(@() close(dictionary));
    section = getSection(dictionary, 'Design Data');
end
if isempty(newBuses) && isempty(newEnums)
    return
end
try
    for k = 1:numel(newEnums)
        addEntry(section, newEnums{k}, enumDefinition(enums.(newEnums{k})));
    end
    for k = 1:numel(newBuses)
        addEntry(section, newBuses{k}, buses.(newBuses{k}));
    end
    saveChanges(dictionary);
catch why
    discardChanges(dictionary);
    rethrow(why);
end
end

function stopOn(names, where)
if ~isempty(names)
    error('icd:exists', '%s', ['Nothing was added. ' where ' already has something else named ' strjoin(names, ', ') '. Rename or remove it there, or use another data dictionary.']);
end
end

function yes = inBase(name)
yes = evalin('base', ['exist(''' name ''', ''var'')']) == 1;
end

function yes = classExists(name)
yes = ~isempty(meta.class.fromName(name));
end

function yes = sameBus(a, b)
yes = isa(a, 'Simulink.Bus') && isscalar(a) && numel(a.Elements) == numel(b.Elements) ...
    && sameProperties(a, b, {'Description', 'DataScope', 'HeaderFile', 'Alignment'});
if yes
    for k = 1:numel(b.Elements)
        yes = yes && sameProperties(a.Elements(k), b.Elements(k), ...
            {'Name', 'DataType', 'Dimensions', 'DimensionsMode', 'Complexity', 'Unit', 'Min', 'Max', 'Description'});
    end
end
end

function yes = sameProperties(a, b, names)
yes = true;
for k = 1:numel(names)
    yes = yes && isequal(a.(names{k}), b.(names{k}));
end
end

function yes = sameEnumClass(name, e)
try
    [members, names] = enumeration(name);
    yes = isequal(reshape(names, 1, []), e.members) && isequal(reshape(double(members), 1, []), e.values);
catch
    yes = false;
end
end

function d = enumDefinition(e)
d = Simulink.data.dictionary.EnumTypeDefinition;
for k = 1:numel(e.members)
    appendEnumeral(d, e.members{k}, e.values(k), '');
end
% The one that a new definition starts with.
removeEnumeral(d, 1);
d.Description = e.description;
d.AddClassNameToEnumNames = true;
end
`;
