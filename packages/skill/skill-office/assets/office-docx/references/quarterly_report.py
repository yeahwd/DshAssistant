"""Editable two-page report; run with a JSON data path and a new output path."""
import json
import sys
from pathlib import Path
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt


def create_report(data, output):
    """Write a report without replacing an existing file; fonts must be installed."""
    document = Document()
    section = document.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.left_margin = section.right_margin = Cm(2.2)
    style = document.styles['Normal']
    style.font.name, style.font.size = data['font'], Pt(11)
    style.element.get_or_add_rPr().get_or_add_rFonts().set(qn('w:eastAsia'), data['font'])
    document.add_heading(data['title'], 0)
    paragraph = document.add_paragraph()
    paragraph.add_run('项目：').bold = True
    paragraph.add_run(data['project'])
    table = document.add_table(rows=1, cols=3)
    table.style = 'Table Grid'
    for cell, text in zip(table.rows[0].cells, ['季度', '收入（万元）', '成本（万元）']):
        cell.text = text
    for item in data['quarters']:
        for cell, value in zip(table.add_row().cells, [item['quarter'], item['revenue'], item['cost']]):
            cell.text = str(value)
    document.add_page_break()
    document.add_heading('保留说明', 1)
    document.add_paragraph(data['note'])
    section.header.paragraphs[0].text = data['project']
    footer = section.footer.paragraphs[0]
    footer.add_run('第 ')
    field = OxmlElement('w:fldSimple')
    field.set(qn('w:instr'), 'PAGE')
    footer._p.append(field)
    footer.add_run(' 页')
    # Theme heading fonts can override the normal style's CJK family.
    for paragraph in [*document.paragraphs, *section.header.paragraphs, *section.footer.paragraphs,
                      *(p for row in table.rows for cell in row.cells for p in cell.paragraphs)]:
        for run in paragraph.runs:
            run.font.name = data['font']
            run._element.get_or_add_rPr().get_or_add_rFonts().set(qn('w:eastAsia'), data['font'])
    with Path(output).open('xb') as stream:
        document.save(stream)


if __name__ == '__main__':
    create_report(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')), sys.argv[2])
