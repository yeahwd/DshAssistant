"""Independent semantic assertions against workspace.expected.json, not model prose."""
import json
import sys
from pathlib import Path
from docx import Document
from docx.oxml.ns import qn
from openpyxl import load_workbook
from pptx import Presentation


def verify(root, phase, cached=False, workbook_path=None):
    """Verify the requested edits, native objects and explicitly retained content."""
    expected = json.loads(Path(__file__).with_name('workspace.expected.json').read_text())
    target, keep = expected[phase], expected['unchanged']
    suffix = '-edited' if phase == 'edited' else ''
    document = Document(root / f'report{suffix}.docx')
    assert document.paragraphs[0].text == target['title']
    assert document.paragraphs[1].text == '项目：' + keep['project']
    assert document.paragraphs[1].runs[0].bold is True
    assert document.paragraphs[-1].text == keep['note']
    assert document.sections[0].header.paragraphs[0].text == keep['project']
    assert document.sections[0].footer.paragraphs[0].text == '第  页'
    assert len(document.element.xpath('.//w:br[@w:type="page"]')) == keep['pageBreaks']
    assert document.paragraphs[0].runs[0]._element.rPr.rFonts.get(qn('w:eastAsia')) == 'PingFang SC'
    assert [[cell.text for cell in row.cells] for row in document.tables[0].rows][1:] == [
        ['第一季度', '120', '80'], ['第二季度', '150', '90'], ['第三季度', '180', '110']]
    workbook_path = workbook_path or root / f'report{suffix}.xlsx'
    workbook = load_workbook(workbook_path, data_only=False)
    assert workbook.sheetnames == keep['sheets']
    sheet, notes = workbook.worksheets
    assert [sheet[f'B{i}'].value for i in range(2, 5)] == target['revenue']
    assert [sheet[f'C{i}'].value for i in range(2, 5)] == keep['costs']
    assert [sheet[f'D{i}'].value for i in range(2, 5)] == [f'=B{i}-C{i}' for i in range(2, 5)]
    assert sheet['B5'].value == '=SUM(B2:B4)' and sheet['D5'].value == '=SUM(D2:D4)'
    assert sheet['B2'].number_format == '0.00' and sheet['A1'].font.bold
    assert sheet.freeze_panes == 'A2'
    assert notes['A1'].value == keep['project'] and notes['A2'].value == keep['note']
    assert len(sheet._charts) == 1
    assert sheet._charts[0].series[0].val.numRef.f.endswith('$B$2:$B$4')
    presentation = Presentation(root / f'report{suffix}.pptx')
    assert len(presentation.slides) == keep['slides']
    first, second = presentation.slides
    assert first.shapes.title.text == target['title']
    assert first.notes_slide.notes_text_frame.text == keep['note']
    assert second.shapes.title.text == '保留说明'
    assert keep['note'] in [shape.text for shape in second.shapes if shape.has_text_frame]
    charts = [shape.chart for shape in first.shapes if shape.has_chart]
    assert len(charts) == 1 and list(charts[0].series[0].values) == keep['chartRevenue']
    assert len([shape for shape in second.shapes if shape.has_table]) == 1
    assert list(charts[0].plots[0].categories)[0].label == '第一季度'
    if cached:
        calculated = load_workbook(workbook_path, data_only=True).worksheets[0]
        assert [calculated[f'D{i}'].value for i in range(2, 5)] == target['profits']
        assert calculated['B5'].value == target['total'] and calculated['D5'].value == target['profitTotal']
    return {'phase': phase, 'nativeObjects': True, 'preservedContent': True, 'formulaCachesChecked': cached}


if __name__ == '__main__':
    workbook_path = sys.argv[sys.argv.index('--workbook') + 1] if '--workbook' in sys.argv else None
    print(json.dumps(verify(Path(sys.argv[1]), sys.argv[2], '--cached' in sys.argv[3:], workbook_path), ensure_ascii=False))
