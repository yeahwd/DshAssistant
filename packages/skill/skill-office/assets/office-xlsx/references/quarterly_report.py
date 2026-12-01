"""Editable revenue workbook; calculated caches require office-recalculate."""
import json
import sys
from pathlib import Path
from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.styles import Font
from openpyxl.worksheet.page import PageMargins


def create_report(data, output):
    """Write formulas, a native chart and a retained notes sheet to a new file."""
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = '季度数据'
    sheet.append(['季度', '收入（万元）', '成本（万元）', '利润（万元）'])
    for row, item in enumerate(data['quarters'], 2):
        sheet.append([item['quarter'], item['revenue'], item['cost'], f'=B{row}-C{row}'])
    last = sheet.max_row
    sheet.append(['合计', f'=SUM(B2:B{last})', f'=SUM(C2:C{last})', f'=SUM(D2:D{last})'])
    for row in sheet:
        for cell in row:
            cell.font = Font(name=data['font'], bold=cell.row == 1)
            if cell.column > 1 and cell.row > 1:
                cell.number_format = '0.00'
    for column in 'ABCD':
        sheet.column_dimensions[column].width = 20
    sheet.freeze_panes = 'A2'
    chart = BarChart()
    chart.title, chart.y_axis.title = '季度收入', '万元'
    chart.add_data(Reference(sheet, min_col=2, min_row=1, max_row=last), titles_from_data=True)
    chart.set_categories(Reference(sheet, min_col=1, min_row=2, max_row=last))
    chart.width, chart.height = 20, 10
    sheet.add_chart(chart, 'A8')
    sheet.print_area = 'A1:H28'
    sheet.page_setup.orientation = 'landscape'
    sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
    sheet.page_setup.fitToWidth = sheet.page_setup.fitToHeight = 1
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_margins = PageMargins(left=0.3, right=0.3, top=0.3, bottom=0.3)
    notes = workbook.create_sheet('保留说明')
    notes['A1'], notes['A2'] = data['project'], data['note']
    notes['A2'].font = Font(name=data['font'])
    notes.column_dimensions['A'].width = 60
    with Path(output).open('xb') as stream:
        workbook.save(stream)


if __name__ == '__main__':
    create_report(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')), sys.argv[2])
