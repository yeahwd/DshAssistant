"""Editable two-slide report with native chart, table and speaker notes."""
import json
import sys
from pathlib import Path
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches, Pt


def create_report(data, output):
    """Write a new presentation; preserve the data separately for later edits."""
    presentation = Presentation()
    presentation.slide_width, presentation.slide_height = Inches(13.333), Inches(7.5)
    first = presentation.slides.add_slide(presentation.slide_layouts[5])
    first.shapes.title.text = data['title']
    values = CategoryChartData()
    values.categories = [item['quarter'] for item in data['quarters']]
    values.add_series('收入（万元）', [item['revenue'] for item in data['quarters']])
    chart = first.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED,
                                  Inches(1), Inches(1.7), Inches(11), Inches(4.8), values).chart
    chart.category_axis.tick_labels.font.name = data['font']
    chart.value_axis.tick_labels.font.name = data['font']
    first.notes_slide.notes_text_frame.text = data['note']
    second = presentation.slides.add_slide(presentation.slide_layouts[5])
    second.shapes.title.text = '保留说明'
    box = second.shapes.add_textbox(Inches(1), Inches(1.6), Inches(11), Inches(1))
    box.text_frame.text = data['note']
    table = second.shapes.add_table(len(data['quarters']) + 1, 3, Inches(1), Inches(3), Inches(11), Inches(2.5)).table
    for cell, text in zip(table.rows[0].cells, ['季度', '收入（万元）', '成本（万元）']):
        cell.text = text
    for row, item in zip(list(table.rows)[1:], data['quarters']):
        for cell, value in zip(row.cells, [item['quarter'], item['revenue'], item['cost']]):
            cell.text = str(value)
    for slide in presentation.slides:
        frames = [shape.text_frame for shape in slide.shapes if shape.has_text_frame]
        frames += [cell.text_frame for shape in slide.shapes if shape.has_table for row in shape.table.rows for cell in row.cells]
        for frame in frames:
            for paragraph in frame.paragraphs:
                for run in paragraph.runs:
                    run.font.name = data['font']
                    run.font.size = Pt(24)
    with Path(output).open('xb') as stream:
        presentation.save(stream)


if __name__ == '__main__':
    create_report(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')), sys.argv[2])
