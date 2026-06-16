#!/usr/bin/env python3
"""
scripts/debug_flashcards.py
────────────────────────────────────────────────────────────────────────────────
Diagnostic tool: renders one PDF page, detects play diagram rectangles via
OpenCV contours, and annotates them so you can see exactly what the flashcard
extractor would crop.

Usage
─────
    python scripts/debug_flashcards.py <pdf_path> <page_number>

    <page_number>  1-indexed page number to inspect

Output
──────
    debug_page_<N>.png  — annotated image in the current directory
    Console output      — rectangle count + (x, y, w, h) for each

Annotations
───────────
    GREEN  = detected play-diagram rectangle
    YELLOW = OCR title-search region (5–90 px above the rectangle top edge)
"""

import sys
from pathlib import Path

# ── Dependency checks ─────────────────────────────────────────────────────────
try:
    import fitz  # PyMuPDF — no poppler required
except ImportError:
    sys.exit("ERROR: PyMuPDF not installed.  Run: pip install pymupdf")

try:
    import cv2
    import numpy as np
except ImportError:
    sys.exit("ERROR: opencv-python not installed.  Run: pip install opencv-python")

try:
    from PIL import Image
except ImportError:
    sys.exit("ERROR: Pillow not installed.  Run: pip install Pillow")


# ── Detection parameters (match process_playbook.py) ─────────────────────────
MIN_W_PX       = 300    # bounding-box minimum width
MIN_H_PX       = 200    # bounding-box minimum height
MIN_ASPECT     = 1.3    # width / height lower bound
MAX_ASPECT     = 4.0    # width / height upper bound
POLY_EPSILON   = 0.02   # fraction of arc length for approxPolyDP
TITLE_TOP      = 5      # px above rectangle top where OCR zone starts
TITLE_BOTTOM   = 90     # px above rectangle top where OCR zone ends

# Annotation colours (BGR)
COLOR_RECT  = (0,   220,   0)   # green  — play diagram rectangle
COLOR_TITLE = (0,   220, 220)   # yellow — title OCR region
LINE_THICK  = 3


# ── Helpers ───────────────────────────────────────────────────────────────────

def pil_to_bgr(img: Image.Image) -> np.ndarray:
    return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)


def detect_rectangles(bgr: np.ndarray) -> list[tuple[int, int, int, int]]:
    """
    Find contours that look like bordered play diagrams.

    Filtering rules (as specified):
      • bounding-box width  > MIN_W_PX
      • bounding-box height > MIN_H_PX
      • aspect ratio (w/h)  in [MIN_ASPECT, MAX_ASPECT]
      • approxPolyDP with epsilon = POLY_EPSILON * arcLength collapses to 4 pts

    Returns [(x, y, w, h), ...] sorted top→bottom then left→right.
    """
    gray   = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    _, bin_img = cv2.threshold(gray, 200, 255, cv2.THRESH_BINARY_INV)

    # Close small gaps so broken borders still form closed loops
    close_k = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    closed  = cv2.morphologyEx(bin_img, cv2.MORPH_CLOSE, close_k, iterations=2)

    contours, _ = cv2.findContours(
        closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )

    results: list[tuple[int, int, int, int]] = []
    for cnt in contours:
        # Approximate to polygon
        arc     = cv2.arcLength(cnt, True)
        epsilon = POLY_EPSILON * arc
        approx  = cv2.approxPolyDP(cnt, epsilon, True)

        # Must be a quadrilateral
        if len(approx) != 4:
            continue

        bx, by, bw, bh = cv2.boundingRect(cnt)

        # Size filters
        if bw <= MIN_W_PX or bh <= MIN_H_PX:
            continue

        # Aspect ratio filter
        ratio = bw / bh
        if not (MIN_ASPECT <= ratio <= MAX_ASPECT):
            continue

        results.append((bx, by, bw, bh))

    # Sort top→bottom (primary), left→right (secondary)
    results.sort(key=lambda r: (r[1] // 60, r[0]))
    return results


# ── Main ──────────────────────────────────────────────────────────────────────

def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(
            "Usage: python scripts/debug_flashcards.py <pdf_path> <page_number>"
        )

    pdf_path   = Path(sys.argv[1])
    try:
        page_num = int(sys.argv[2])
    except ValueError:
        sys.exit("ERROR: page_number must be an integer")

    if not pdf_path.exists():
        sys.exit(f"ERROR: File not found: {pdf_path}")
    if page_num < 1:
        sys.exit("ERROR: page_number must be >= 1")

    # ── Render the requested page via PyMuPDF (no poppler needed) ─
    print(f"Rendering page {page_num} of '{pdf_path.name}' at 300 DPI…")
    doc = fitz.open(str(pdf_path))
    if page_num > len(doc):
        sys.exit(f"ERROR: PDF only has {len(doc)} page(s), requested page {page_num}")

    page   = doc[page_num - 1]                           # 0-indexed
    matrix = fitz.Matrix(300 / 72, 300 / 72)             # 72 dpi → 300 dpi
    pix    = page.get_pixmap(matrix=matrix, alpha=False)
    img_arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
    bgr    = cv2.cvtColor(img_arr, cv2.COLOR_RGB2BGR)
    page_h, page_w = bgr.shape[:2]
    print(f"Page size: {page_w} × {page_h} px\n")

    # ── Detect rectangles ─────────────────────────────────────────
    rects = detect_rectangles(bgr)

    print(f"Rectangles found: {len(rects)}")
    for i, (x, y, w, h) in enumerate(rects, 1):
        ratio = w / h
        print(f"  [{i}]  x={x:>5}  y={y:>5}  w={w:>5}  h={h:>5}  "
              f"ratio={ratio:.2f}  "
              f"area={w*h:,} px²")

    # ── Annotate ──────────────────────────────────────────────────
    out = bgr.copy()
    for i, (x, y, w, h) in enumerate(rects, 1):
        # GREEN — detected play diagram rectangle
        cv2.rectangle(out, (x, y), (x + w, y + h), COLOR_RECT, LINE_THICK)
        cv2.putText(
            out, str(i),
            (x + 8, y + 36),
            cv2.FONT_HERSHEY_SIMPLEX, 1.2, COLOR_RECT, 3,
        )

        # YELLOW — OCR title-search zone (5–90 px above rectangle top)
        ty0 = max(0, y - TITLE_BOTTOM)
        ty1 = max(0, y - TITLE_TOP)
        cv2.rectangle(out, (x, ty0), (x + w, ty1), COLOR_TITLE, LINE_THICK)
        cv2.putText(
            out, "title zone",
            (x + 8, ty0 + 26),
            cv2.FONT_HERSHEY_SIMPLEX, 0.7, COLOR_TITLE, 2,
        )

    # ── Save output ───────────────────────────────────────────────
    out_path = Path(f"debug_page_{page_num}.png")
    cv2.imwrite(str(out_path), out)
    print(f"\nAnnotated image saved → {out_path.resolve()}")
    if not rects:
        print("\nNo rectangles detected.  Troubleshooting:")
        print("  • Try a different page number")
        print("  • The diagram borders may be very light — check the raw PDF")
        print("  • Relax MIN_W_PX / MIN_H_PX at the top of this script")
        print("  • The approxPolyDP epsilon (POLY_EPSILON) may be too strict —")
        print("    try raising it to 0.04 if borders are slightly curved/noisy")


if __name__ == "__main__":
    main()
