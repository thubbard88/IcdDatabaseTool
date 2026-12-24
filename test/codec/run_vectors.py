"""Runs the test vectors of a bus against its Python codec: run_vectors.py <codec.py> <vectors.json>."""

import dataclasses
import importlib.util
import json
import sys


def load(path):
    spec = importlib.util.spec_from_file_location("codec", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["codec"] = module
    spec.loader.exec_module(module)
    return module


def result(codec, call):
    """What a call gives: its status, the field that was refused, and the result."""
    try:
        return "OK", None, call()
    except codec.WireError as e:
        return e.status.name, e.index, None


codec = load(sys.argv[1])
with open(sys.argv[2], encoding="utf-8") as file:
    frames = json.load(file)["frames"]
checked = wrong = 0
for frame in frames:
    name = frame["name"]
    word = frame["protocol"] == "ARINC 429"
    kinds = {f["name"]: f["value"]["kind"] for f in frame["fields"]}
    eng = getattr(codec, name + "_eng")

    def values(given):
        # Whole numbers above 2 to the power of 53, NaN and infinity are text in the file.
        return {k: float(v) if kinds.get(k) == "real" else int(v) if kinds.get(k) in ("integer", "enum") else v for k, v in given.items()}

    for vector in frame["vectors"]:
        data = vector.get("data")
        if data is not None:
            data = int(data, 16) if word else bytes.fromhex(data)
        checks = []
        if "encode" in vector:
            want = vector["encode"]
            checks.append(("encode", result(codec, lambda: getattr(codec, name + "_encode")(eng(**values(want["values"])))), (want["status"], want.get("field"), data)))
        if "decode" in vector:
            want = vector["decode"]
            back = values(want["values"]) if "values" in want else None
            status, field, got = result(codec, lambda: getattr(codec, name + "_decode")(data))
            got = None if got is None else dataclasses.asdict(got)
            checks.append(("decode", (status, field, got), (want["status"], want.get("field"), back)))
            if got is not None and [type(v) is bool for v in got.values()] != [type(back[k]) is bool for k in got]:
                checks.append(("types", got, back))
        for what, got, want in checks:
            checked += 1
            if got != want:
                wrong += 1
                print("%s: %s, %s: %r and not %r" % (name, vector["name"], what, got, want))
print("%d checked, %d wrong" % (checked, wrong))
