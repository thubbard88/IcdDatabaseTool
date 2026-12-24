"""Makes legacy.xlsx, a workbook as somebody might have kept an ICD in before. All of it is invented.

It is written with openpyxl and not with the workbench, so that the reader is held against files of another make:
    python -m venv venv && venv/bin/pip install openpyxl && venv/bin/python legacy.py
"""
import datetime
import pathlib
from openpyxl import Workbook
from openpyxl.styles import Font

wb = Workbook()
s = wb.active
s.title = 'Interface Control'
s['A1'] = 'Fuel system interface control document'
s['A1'].font = Font(bold=True)
s.merge_cells('A1:F1')
s['A2'] = 'Issue 4'
rows = [
    ['Parameter Name', 'Data Type', 'Units', 'Min', 'Max', 'Refresh Period', 'Msg Name', 'CAN ID', 'Start Bit', 'No. of Bits', 'Raw Type', 'Scale Factor', 'Source LRU', 'Destination', 'Checked on'],
    # Row 5: complete
    ['Fuel Quantity Left', 'float', 'kg', 0, 4000, 100, 'FUEL_QTY', '2A0', 0, 16, 'u16', 0.1, 'FQC', 'EDU', datetime.date(2019, 5, 2)],
    # Row 6: no type
    ['Fuel Quantity Right', None, 'kg', 0, 4000, 100, 'FUEL_QTY', '2A0', 16, 16, 'u16', 0.1, 'FQC', 'EDU', None],
    # Row 7: a comma that can be a decimal point or part thousands
    ['Fuel Flow Left', 'real', 'kg/h', 0, '1,500', 50, 'FUEL_FLOW', '2A1', 0, 12, 'u16', 0.5, 'FQC', 'EDU', None],
    # Rows 8 and 9: one name twice, with other units
    ['Fuel Temp', 'float', 'degC', -55, 120, 1000, 'FUEL_TEMP', '2A2', 0, 8, 'i8', 1, 'FQC', 'EDU', None],
    ['Fuel Temp', 'float', 'K', 218, 393, 1000, 'FUEL_TEMP', '2A2', 8, 16, 'u16', 0.01, 'FQC', 'EDU', None],
    # Row 10: a type that is none, a formula that nobody worked out, and no width
    ['Fuel Pressure', 'float', 'kPa', 0, '=200*2', 100, 'FUEL_PRESS', '2A3', 0, 0, 'u12', 0.1, 'FQC', 'EDU', None],
    # Rows 11 and 12: two fields in one place
    ['Pump On', 'boolean', None, None, None, 200, 'PUMP', '2A4', 0, 1, 'u8', None, 'FQC', 'EDU', None],
    ['Pump Fault', 'boolean', None, None, None, 200, 'PUMP', '2A4', 0, 1, 'u8', None, 'FQC', 'EDU', None],
    # Row 13: beyond the end of the frame
    ['Fuel Density', 'float', 'kg/l', 0.7, 0.9, 1000, 'FUEL_DENS', '2A5', 60, 16, 'u16', 0.0001, 'FQC', 'EDU', None],
    # Row 14: a text that a spreadsheet must not run, and an unknown type
    ['Selector', 'BCD', None, None, None, 200, 'SELECT', '2A6', 0, 4, 'u8', None, 'FQC', 'EDU', None],
]
s.append([])
for r in rows:
    s.append(r)
n = wb.create_sheet('Revision log')
n.append(['Issue', 'Date'])
n.append([4, datetime.date(2019, 5, 2)])
n.sheet_state = 'hidden'
wb.properties.creator = ''
wb.save(pathlib.Path(__file__).with_name('legacy.xlsx'))
