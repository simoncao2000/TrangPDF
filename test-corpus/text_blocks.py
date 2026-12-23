"""Draws pages whose text blocks are known, and records those blocks as the labels the detector is graded on."""

import json
from pathlib import Path

LABELS = Path(__file__).parent / "text-blocks.json"

PROSE = (
    "The survey crew walked the northern transect twice each season and logged every species between the tide marks. "
    "Counts were checked against photographs the same evening, so a wrong entry seldom lasted longer than a day. "
    "Where the sand had moved, the crew placed a new stake and noted the distance from the old one."
)
SECOND = (
    "Results from the southern beaches were less steady. Two storms removed most of the lower shelf, and the counts "
    "that followed describe a different shore. We report them separately rather than smoothing the difference away."
)
THIRD = (
    "Volunteers kept the work going through the winter. Their notes, short and often wet, turned out to be the most "
    "reliable record we have of the weeks when the road was closed and nobody else could reach the site."
)


class Labelled:
    """A canvas that remembers which lines were drawn as one block."""

    def __init__(self, canvas):
        """Start the first page with no blocks."""
        self.c = canvas
        self.pages = [[]]

    def next_page(self):
        """Finish a page and start the next one."""
        self.c.showPage()
        self.pages.append([])

    def line(self, text, x, y, font="Helvetica", size=10, align="left"):
        """Draw a line that is a block of its own."""
        self.block([text], x, y, 0, font, size, align=align)

    def block(self, lines, x, y, leading, font="Helvetica", size=10, first=0, align="left", width=0):
        """Draw given lines as one block and return the baseline after it."""
        self.c.setFont(font, size)
        for index, text in enumerate(lines):
            left = x + (first if index == 0 else 0)
            if align == "center":
                self.c.drawCentredString(x, y, text)
            elif align == "right":
                self.c.drawRightString(x, y, text)
            elif align == "justify" and index < len(lines) - 1:
                room = width - (left - x) - self.c.stringWidth(text, font, size)
                run = self.c.beginText(left, y)
                run.setWordSpace(room / max(1, text.count(" ")))
                run.textOut(text)
                run.setWordSpace(0)
                self.c.drawText(run)
            else:
                self.c.drawString(left, y, text)
            y -= leading
        self.pages[-1].append(lines)
        return y

    def wrap(self, text, width, font="Helvetica", size=10, first=0):
        """Break text greedily at a width."""
        lines, current = [], ""
        for word in text.split():
            room = width - (first if not lines else 0)
            trial = f"{current} {word}".strip()
            if current and self.c.stringWidth(trial, font, size) > room:
                lines.append(current)
                current = word
            else:
                current = trial
        return [*lines, current]

    def paragraph(self, text, x, y, width, leading, font="Helvetica", size=10, first=0, align="left"):
        """Wrap and draw one paragraph and return the baseline after it."""
        lines = self.wrap(text, width, font, size, first)
        return self.block(lines, x, y, leading, font, size, first, align, width)

    def bullet(self, text, x, y, width, leading, font="Helvetica", size=10, mark="•"):
        """Draw a list item with a hanging indent and return the baseline after it."""
        hang = 1.4 * size
        lines = self.wrap(text, width - hang, font, size)
        self.c.setFont(font, size)
        self.c.drawString(x, y, mark)
        for index, line in enumerate(lines):
            self.c.drawString(x + hang, y - index * leading, line)
        self.pages[-1].append([f"{mark} {lines[0]}", *lines[1:]])
        return y - len(lines) * leading


def paper(p):
    """A two-column paper: spanning title, justified columns, first-line indents and no blank lines."""
    p.line("Shifting Shores: Ten Seasons of Tide Counts", 306, 730, "Times-Bold", 17, "center")
    p.line("L. Nguyen and M. Tran", 306, 708, "Times-Roman", 11, "center")
    for x in (54, 318):
        p.line("1 Introduction" if x == 54 else "2 Methods", x, 670, "Times-Bold", 12)
        y = p.paragraph(PROSE, x, 654, 240, 12, "Times-Roman", 10, align="justify")
        y = p.paragraph(SECOND, x, y, 240, 12, "Times-Roman", 10, first=12, align="justify")
        y = p.paragraph(THIRD, x, y, 240, 12, "Times-Roman", 10, first=12, align="justify")
        p.line("1.1 Sites" if x == 54 else "2.1 Counting", x, y - 10, "Times-BoldItalic", 10)
        p.paragraph(PROSE, x, y - 24, 240, 12, "Times-Roman", 10, align="justify")


def tables(p):
    """An unruled table, a ruled one with wrapped cells, and prose right above and below them."""
    y = p.paragraph(SECOND, 60, 730, 480, 14)
    rows = [("Site", "Season", "Count"), ("North", "Spring", "1204"), ("South", "Autumn", "987"), ("Bay", "Winter", "45")]
    y -= 12
    for index, row in enumerate(rows):
        for x, text in zip((60, 200, 340), row):
            p.line(text, x, y, "Helvetica-Bold" if index == 0 else "Helvetica")
        y -= 14
    y -= 20
    cells = [
        ("Quadrat", "A square frame dropped at random along the line to mark the area that is counted."),
        ("Transect", "A straight line across the shore, walked at the lowest tide of the month by two people."),
        ("Datum", "The fixed height every depth in this report is measured from."),
    ]
    p.c.setLineWidth(0.5)
    top = y + 14
    p.c.line(60, top, 420, top)
    for term, text in cells:
        p.line(term, 66, y)
        after = p.paragraph(text, 166, y, 246, 12)
        bottom = after + 6
        for x in (60, 160, 420):
            p.c.line(x, bottom, x, top)
        p.c.line(60, bottom, 420, bottom)
        top, y = bottom, bottom - 14
    p.paragraph(THIRD, 60, y - 16, 480, 14)


def invoice(p):
    """An invoice: address stacks, label and value pairs, amounts and a wrapped note."""
    p.line("INVOICE", 60, 730, "Helvetica-Bold", 20)
    for index, text in enumerate(("Mercury Freight Ltd", "18 Harbour Road", "Da Nang 550000", "Vietnam")):
        p.line(text, 60, 700 - 13 * index)
    for index, (label, value) in enumerate((("Invoice no.", "2041"), ("Date", "3 May 2026"), ("Due", "2 June 2026"))):
        p.line(label, 360, 700 - 13 * index)
        p.line(value, 540, 700 - 13 * index, align="right")
    y = 610
    for row in (("Description", "Qty", "Amount"), ("Boat hire, two days", "2", "$480.00"), ("Fuel", "1", "$75.50")):
        for x, text, align in zip((60, 400, 540), row, ("left", "right", "right")):
            p.line(text, x, y, align=align)
        y -= 16
    p.line("Total", 400, y - 8, "Helvetica-Bold", align="right")
    p.line("$555.50", 540, y - 8, "Helvetica-Bold", align="right")
    p.paragraph(
        "Please pay within thirty days by bank transfer and quote the invoice number. Late payments are charged "
        "interest at the rate set out in the hire agreement signed on the first of March.",
        60, y - 60, 480, 13,
    )


def slide(p):
    """A slide: a wrapped centred title, big wrapped bullets with sub-items, and a footer."""
    p.block(["What ten seasons of counting", "taught us about moving sand"], 306, 700, 34, "Helvetica-Bold", 28, align="center")
    y = 600
    for text in (
        "Shelves that look permanent can vanish in a single storm",
        "Volunteers catch what instruments miss",
        "Photographs settle arguments, so take one at every stake",
    ):
        y = p.bullet(text, 70, y, 470, 24, size=20) - 8
    for text in ("Date every photograph", "Keep the tide table in the frame when the light allows it, and note the wind"):
        y = p.bullet(text, 110, y, 380, 17, size=14, mark="–") - 4
    p.line("Coastal Fieldbook", 70, 60, size=9)
    p.line("12", 540, 60, size=9, align="right")


def letter(p):
    """A letter: ragged paragraphs with space between, one-and-a-half spacing, a picture with a caption."""
    p.line("3 May 2026", 72, 730, "Times-Roman", 12)
    p.line("Dear Ms Tran,", 72, 700, "Times-Roman", 12)
    y = 676
    for text in (PROSE, SECOND):
        y = p.paragraph(text, 72, y, 468, 18, "Times-Roman", 12) - 10
    p.c.setFillGray(0.8)
    p.c.rect(72, y - 80, 200, 80, stroke=0, fill=1)
    p.c.setFillGray(0)
    p.paragraph("Figure 1. The lower shelf before the first storm, seen from the road.", 72, y - 94, 200, 11, "Times-Italic", 9)
    y = p.paragraph(THIRD, 72, y - 140, 468, 18, "Times-Roman", 12) - 10
    p.line("Yours sincerely,", 72, y, "Times-Roman", 12)
    p.line("Lan Nguyen", 72, y - 40, "Times-Roman", 12)


def draw(canvas):
    """Draw every labelled page and write the labels next to the PDF."""
    p = Labelled(canvas)
    for index, page in enumerate((paper, tables, invoice, slide, letter)):
        if index:
            p.next_page()
        page(p)
    LABELS.write_text(json.dumps(p.pages, ensure_ascii=False, indent=1) + "\n")
