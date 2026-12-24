function checkSimulinkExport(folder, target)
% CHECKSIMULINKEXPORT  Runs the MATLAB files that ICD Workbench made, and compares them with expected.json beside them.
%   checkSimulinkExport(folder, 'base') also compiles a minimal model with every bus object.
%   checkSimulinkExport(folder, 'dictionary') puts everything in a data dictionary.
%   Each needs a MATLAB process of its own: a type that a dictionary defines cannot be in the workspace as well.
%   Stops with an error at the first difference.
addpath(folder);
expected = jsondecode(fileread(fullfile(folder, 'expected.json')));
for k = 1:numel(expected)
    want = expected(k);
    make = str2func(want.name);
    before = evalin('base', 'who');
    icd = make();
    assert(isequal(before, evalin('base', 'who')), '%s changed the workspace without being asked.', want.name);
    assert(isequaln(icd, make()), '%s gives something else the second time.', want.name);
    for n = 1:numel(want.objects)
        o = want.objects(n);
        got = icd.(o.kind).(o.name);
        assert(isa(got, 'Simulink.Bus'), '%s is not a bus object.', o.name);
        assert(isequal({got.Elements.Name}, reshape(cellstr(o.elements), 1, [])), '%s has other elements.', o.name);
        assert(isequal({got.Elements.DataType}, reshape(cellstr(o.types), 1, [])), '%s has other types.', o.name);
    end
end
if strcmp(target, 'dictionary')
    inDictionary(folder, expected);
else
    inModel(expected);
end
fprintf('ICD Workbench export, %s: all checks passed in MATLAB %s\n', target, version);
end

function inDictionary(folder, expected)
% Twice for each: the second time everything is there already and has to be taken for the same.
file = fullfile(folder, 'icd.sldd');
for k = [1:numel(expected), 1:numel(expected)]
    feval(expected(k).name, file, 'both');
end
dictionary = Simulink.data.dictionary.open(file);
section = getSection(dictionary, 'Design Data');
for k = 1:numel(expected)
    for n = 1:numel(expected(k).objects)
        name = expected(k).objects(n).name;
        assert(exist(section, name) == 1, '%s is not in the dictionary.', name);
    end
end
close(dictionary);
end

function inModel(expected)
model = 'icd_minimal';
new_system(model);
closeModel = onCleanup(@() close_system(model, 0));
seen = {};
for k = 1:numel(expected)
    want = expected(k);
    feval(want.name, 'base', 'both');
    feval(want.name, 'base', 'both');
    for n = 1:numel(want.objects)
        name = want.objects(n).name;
        if ~any(strcmp(seen, name))
            seen{end+1} = name; %#ok<AGROW>
            at = 40 * numel(seen);
            add_block('simulink/Sources/In1', [model '/in_' name], 'OutDataTypeStr', ['Bus: ' name], 'Position', [30 at 60 at + 14]);
            add_block('simulink/Sinks/Out1', [model '/out_' name], 'Position', [200 at 230 at + 14]);
            add_line(model, ['in_' name '/1'], ['out_' name '/1']);
        end
    end
end
set_param(model, 'SimulationCommand', 'update');
fprintf('A model with %d bus objects compiles.\n', numel(seen));
% A name that is taken stops it, and what was there stays.
name = expected(1).objects(1).name;
assignin('base', name, 42);
try
    feval(expected(1).name, 'base');
    stopped = false;
catch why
    stopped = strcmp(why.identifier, 'icd:exists');
end
assert(stopped && isequal(evalin('base', name), 42), 'A name that is taken did not stop it.');
end
