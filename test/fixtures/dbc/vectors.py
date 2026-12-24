"""Writes vectors.json: what cantools and canmatrix read in the DBC files here, and frames that cantools encodes.

The two have to agree with each other first. The tests then compare the workbench with vectors.json, so they need no
Python. To make it again, after a change to a file: pip install cantools==40.7.1 canmatrix==1.3.3; python vectors.py
"""
import json
import pathlib
import random

import canmatrix.formats
import cantools

HERE = pathlib.Path(__file__).parent


def number(x):
    x = float(x or 0)
    return int(x) if x.is_integer() else x


def by_cantools(db):
    return [{
        'id': m.frame_id, 'extended': m.is_extended_frame, 'name': m.name, 'bytes': m.length, 'fd': m.is_fd, 'senders': m.senders,
        'cycle': m.cycle_time or 0, 'comment': m.comment,
        'signals': [{
            'name': s.name, 'start': s.start, 'length': s.length, 'intel': s.byte_order == 'little_endian', 'signed': s.is_signed or s.is_float, 'float': s.is_float,
            'scale': number(s.scale), 'offset': number(s.offset), 'min': number(s.minimum), 'max': number(s.maximum), 'unit': s.unit or '', 'receivers': sorted(s.receivers),
            'values': sorted([int(k), str(v)] for k, v in (s.choices or {}).items()), 'comment': s.comment,
        } for s in sorted(m.signals, key=lambda s: s.name)],
    } for m in sorted(db.messages, key=lambda m: m.frame_id)]


def by_canmatrix(path, encoding):
    matrix = canmatrix.formats.loadp_flat(str(path), dbcImportEncoding=encoding, dbcImportCommentEncoding=encoding)
    return [{
        'id': f.arbitration_id.id, 'extended': f.arbitration_id.extended, 'name': f.name, 'bytes': f.size, 'fd': f.is_fd, 'senders': f.transmitters,
        'cycle': f.cycle_time, 'comment': f.comment,
        'signals': [{
            'name': s.name, 'start': s.get_startbit(bit_numbering=1), 'length': s.size, 'intel': s.is_little_endian, 'signed': s.is_signed or s.is_float, 'float': s.is_float,
            'scale': number(s.factor), 'offset': number(s.offset), 'min': number(s.min), 'max': number(s.max), 'unit': s.unit, 'receivers': sorted(s.receivers),
            'values': sorted([int(k), str(v)] for k, v in s.values.items()), 'comment': s.comment,
        } for s in sorted(f.signals, key=lambda s: s.name)],
    } for f in sorted(matrix.frames, key=lambda f: f.arbitration_id.id)]


def agree(name, ours, theirs):
    assert len(ours) == len(theirs)
    for a, b in zip(ours, theirs):
        assert len(a['signals']) == len(b['signals'])
        for x, y in [(a, b), *zip(a['signals'], b['signals'])]:
            for k in x:
                # canmatrix fills in the range the bits allow where a file has [0|0], leaves out a cycle time that is the
                # default of the attribute, and gives no comment as None or ''.
                if k == 'signals' or (k == 'cycle' and not y[k]) or (k in ('min', 'max') and x['min'] == x['max'] == 0):
                    continue
                assert (x[k] or None) == (y[k] or None), f"{name}: {a['name']} {x['name']} {k}: {x[k]!r} and {y[k]!r}"


def raw_values(s, rng):
    if s.is_float:
        return [0.0, 1.5, -2.25, rng.randrange(-8000, 8000) / 64]
    low = -(1 << (s.length - 1)) if s.is_signed else 0
    high = (1 << (s.length - 1 if s.is_signed else s.length)) - 1
    return [low, high, 1, rng.randint(low, high), rng.randint(low, high)]


def frames(db):
    """Raw counts, the engineering value of each, and the bytes. Beyond 53 bits a count is no exact number in JavaScript, and none here is."""
    rng = random.Random(185)
    out = []
    for m in sorted(db.messages, key=lambda m: m.frame_id):
        if not m.signals or m.is_multiplexed():
            continue
        choices = {s.name: raw_values(s, rng) for s in m.signals}
        for i in range(4):
            raw = {n: v[i] for n, v in choices.items()}
            data = m.encode(raw, scaling=False, strict=False)
            assert m.decode(data, scaling=False, decode_choices=False) == raw, (m.name, raw)
            out.append({'id': m.frame_id, 'data': data.hex(), 'raw': raw, 'values': {k: number(v) for k, v in m.decode(data, decode_choices=False).items()}})
    return out


def places():
    """Single values anywhere in 8 bytes, in both orders, with the bytes for each of their bits in turn."""
    rng = random.Random(1939)
    out = []
    while len(out) < 60:
        start, length, order = rng.randrange(64), rng.randint(1, 40), rng.choice(['little_endian', 'big_endian'])
        try:
            signal = cantools.database.can.Signal('S', start, length, byte_order=order)
            m = cantools.database.can.Message(1, 'M', 8, [signal], strict=True)
        except cantools.database.errors.Error:
            continue
        out.append([start, length, order == 'little_endian', [m.encode({'S': 1 << i}).hex() for i in range(length)]])
    return out


result = {}
for path in sorted(HERE.glob('*.dbc')):
    if path.name == 'awkward.dbc':
        continue
    encoding = 'cp1252'
    db = cantools.database.load_file(path, encoding=encoding)
    read = by_cantools(db)
    agree(path.name, read, by_canmatrix(path, encoding))
    result[path.stem] = {'nodes': sorted(n.name for n in db.nodes), 'messages': read, 'frames': frames(db)}
    print(path.name, len(read), 'messages,', len(result[path.stem]['frames']), 'frames')
result = {'files': result, 'places': places()}
(HERE / 'vectors.json').write_text(json.dumps(result, ensure_ascii=False) + '\n', encoding='utf-8')
