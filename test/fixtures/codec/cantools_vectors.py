"""Makes cantools.json from reference.dbc. Bytes for the tests of the wire codecs that come from other people's code.

    python3 -m venv venv && venv/bin/pip install cantools==40.7.1
    venv/bin/python test/fixtures/codec/cantools_vectors.py
"""
import json
import pathlib

import cantools

here = pathlib.Path(__file__).parent
db = cantools.database.load_file(here / "reference.dbc")
cases = {
    "IntelMix": [
        dict(i_speed=0, i_temp=-10, i_level=0, i_count=0),
        dict(i_speed=511.9375, i_temp=245.75, i_level=134217727.5, i_count=15),
        dict(i_speed=123.4375, i_temp=-266, i_level=-134217728, i_count=5),
        dict(i_speed=0.0625, i_temp=-10.25, i_level=-0.5, i_count=1),
        dict(i_speed=300.5, i_temp=21.25, i_level=-1234567.5, i_count=10),
    ],
    "MotorolaMix": [
        dict(m_speed=0, m_temp=-10, m_level=0, m_count=0),
        dict(m_speed=511.9375, m_temp=245.75, m_level=134217727.5, m_count=15),
        dict(m_speed=123.4375, m_temp=-266, m_level=-134217728, m_count=5),
        dict(m_speed=0.0625, m_temp=-10.25, m_level=-0.5, m_count=1),
        dict(m_speed=300.5, m_temp=21.25, m_level=-1234567.5, m_count=10),
    ],
    "IntelLong": [
        dict(f_first=-(2**63), f_real=1.5, f_across=2**37 - 1, f_last=-128),
        dict(f_first=2**63 - 1, f_real=-0.15625, f_across=0x1234567890, f_last=127.875),
        dict(f_first=-2, f_real=0, f_across=1, f_last=-0.125),
    ],
}
out = []
for name, rows in cases.items():
    message = db.get_message_by_name(name)
    for values in rows:
        data = message.encode(values, padding=False)
        assert message.decode(data) == values
        # As text, because JSON readers round large whole numbers.
        out.append(dict(frame=name, values={k: str(v) for k, v in values.items()}, bytes=data.hex()))
(here / "cantools.json").write_text(json.dumps(dict(source=f"cantools {cantools.__version__}", vectors=out), indent=1) + "\n")
