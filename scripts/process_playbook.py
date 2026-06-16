#!/usr/bin/env python3
"""
scripts/process_playbook.py
────────────────────────────────────────────────────────────────────────────────
Standalone script: processes a football playbook PDF into flashcard images.

FRONT of each card → the bordered play diagram, cropped to exactly the
                     rectangle bounds — no text, no padding.
BACK  of each card → the bold play title found 5–90 px above the rectangle.
                     Leading formation codes like "(20) " are stripped.

Supports two page layouts automatically:
  • 2 large plays stacked vertically
  • 4–5 smaller plays arranged in a grid

Usage
─────
    python scripts/process_playbook.py <pdf_path> [options]

    --output DIR    Output folder          (default: ./flashcards)
    --dpi    N      Render resolution      (default: 300)
    --pages  A-B    Page range, e.g. 2-8   (default: all pages)
    --debug         Save a debug.jpg per page showing detected rectangles
                    and the green title-search band above each one

Output structure
────────────────
    flashcards/
        flashcards.json          ← all cards: play_name + image_path
        page_001/
            play_01_front.png    ← cropped diagram  (flashcard FRONT)
            play_02_front.png
        page_002/
            ...

Dependencies
────────────
    pip install pdf2image opencv-python pytesseract Pillow
    System packages: tesseract-ocr  poppler-utils  (both required)
"""

import argparse
import json
import re
import sys
from pathlib import Path

import cv2
import numpy as np

try:
    from pdf2image import convert_from_path
except ImportError:
    sys.exit("ERROR: pdf2image not installed.  Run: pip install pdf2image")

try:
    from PIL import Image
except ImportError:
    sys.exit("ERROR: Pillow not installed.  Run: pip install Pillow")

try:
    import pytesseract
except ImportError:
    sys.exit("ERROR: pytesseract not installed.  Run: pip install pytesseract")


# ── Tunable detection parameters ─────────────────────────────────────────────

# A rectangle must cover at least / at most this fraction of the page to qualify
MIN_AREA_FRAC = 0.04
MAX_AREA_FRAC = 0.65

# Football diagrams are wider than tall — acceptable aspect ratio range (w / h)
MIN_ASPECT = 1.0
MAX_ASPECT = 4.0

# Smallest side allowed in pixels (150 px @ 300 DPI ≈ half an inch)
MIN_SIDE_PX = 150

# Vertical search window for the title text, measured from the rectangle top edge
TITLE_TOP_OFFSET    = 5    # px — start this far above the border
TITLE_BOTTOM_OFFSET = 90   # px — don't search further than this above

# IoU threshold for deduplication; raise to be more aggressive
DEDUP_IOU = 0.35

# Formation prefix pattern: "(20) ", "(110) ", etc.
FORMATION_RE = re.compile(r'^\s*\(\d+\)\s*')

# Tesseract configs
OCR_LINE  = '--oem 3 --psm 7'   # single text line
OCR_BLOCK = '--oem 3 --psm 6'   # uniform text block (fallback)


# ── Image conversion helpers ──────────────────────────────────────────────────

def _pil_to_bgr(img: Image.Image) -> np.ndarray:
    return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)


def _bgr_to_pil(arr: np.ndarray) -> Image.Image:
    return Image.fromarray(cv2.cvtColor(arr, cv2.COLOR_BGR2RGB))


# ── Rectangle detection ───────────────────────────────────────────────────────

def detect_play_rects(bgr: np.ndarray) -> list[tuple[int, int, int, int]]:
    """
    Locate bordered play diagram rectangles on a page.

    Strategy:
      1. Binarise (dark ink → white on black).
      2. Morphologically isolate long horizontal lines and long vertical lines.
      3. Combine them — this leaves only the rectangular borders, removing the
         diagonal routes and player markers that live inside the diagrams.
      4. Dilate to close small gaps, then find outer contours.
      5. Apply area, aspect-ratio, side-length and four-edge-presence filters.
      6. Deduplicate overlapping candidates.

    Returns [(x, y, w, h), ...] sorted top→bottom, left→right.
    """
    page_h, page_w = bgr.shape[:2]
    page_area = page_h * page_w
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)

    # Binarise: dark lines become white pixels
    _, binary = cv2.threshold(gray, 200, 255, cv2.THRESH_BINARY_INV)

    # Horizontal lines: kernel spans ~2 % of page width
    h_len = max(30, page_w // 50)
    horiz = cv2.morphologyEx(
        binary,
        cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_RECT, (h_len, 1)),
    )

    # Vertical lines: kernel spans ~2 % of page height
    v_len = max(30, page_h // 50)
    vert = cv2.morphologyEx(
        binary,
        cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_RECT, (1, v_len)),
    )

    # Merge and dilate to connect line endpoints at corners
    combined = cv2.add(horiz, vert)
    combined = cv2.dilate(
        combined,
        cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7)),
        iterations=2,
    )

    contours, _ = cv2.findContours(
        combined, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )

    candidates: list[tuple[int, int, int, int]] = []
    for cnt in contours:
        bx, by, bw, bh = cv2.boundingRect(cnt)
        area = bw * bh

        # Area filter
        if area < page_area * MIN_AREA_FRAC:
            continue
        if area > page_area * MAX_AREA_FRAC:
            continue

        # Side-length filter
        if bw < MIN_SIDE_PX or bh < MIN_SIDE_PX:
            continue

        # Aspect ratio: diagrams are landscape-oriented
        if not (MIN_ASPECT <= bw / bh <= MAX_ASPECT):
            continue

        # Four-edge-presence check: lines must exist on ALL four borders,
        # otherwise it might be a single horizontal or vertical line.
        roi = combined[by : by + bh, bx : bx + bw]
        edge_t = cv2.countNonZero(roi[:6,   :  ]) > bw * 0.25
        edge_b = cv2.countNonZero(roi[-6:,  :  ]) > bw * 0.25
        edge_l = cv2.countNonZero(roi[:,   :6  ]) > bh * 0.25
        edge_r = cv2.countNonZero(roi[:,  -6:  ]) > bh * 0.25
        if not (edge_t and edge_b and edge_l and edge_r):
            continue

        candidates.append((bx, by, bw, bh))

    # Remove overlapping duplicates (keep the larger of any overlapping pair)
    candidates = _dedup_rects(candidates)

    # Sort: row-major order (top→bottom rows of ~60 px bands, then left→right)
    candidates.sort(key=lambda r: (r[1] // 60, r[0]))
    return candidates


def _dedup_rects(rects: list[tuple]) -> list[tuple]:
    """Keep the larger rectangle when two overlap more than DEDUP_IOU."""
    rects = sorted(rects, key=lambda r: r[2] * r[3], reverse=True)
    kept: list[tuple] = []
    for rx, ry, rw, rh in rects:
        dominated = False
        for kx, ky, kw, kh in kept:
            inter_w = max(0, min(rx + rw, kx + kw) - max(rx, kx))
            inter_h = max(0, min(ry + rh, ky + kh) - max(ry, ky))
            inter   = inter_w * inter_h
            union   = rw * rh + kw * kh - inter
            if union > 0 and inter / union > DEDUP_IOU:
                dominated = True
                break
        if not dominated:
            kept.append((rx, ry, rw, rh))
    return kept


# ── Title extraction ──────────────────────────────────────────────────────────

def extract_title(bgr: np.ndarray, rect: tuple[int, int, int, int]) -> str:
    """
    OCR the region 5–90 px directly above a play rectangle to find the title.

    The search region is constrained to the rectangle's horizontal span so we
    never bleed into a neighbouring play's title or the page-corner category
    word (e.g. "DIVE", "ISO") that some playbooks place in the top-right.
    """
    x, y, w, h = rect
    img_h, img_w = bgr.shape[:2]

    y0 = max(0, y - TITLE_BOTTOM_OFFSET)
    y1 = max(0, y - TITLE_TOP_OFFSET)
    if y1 <= y0:
        return ''

    # Clip horizontally to the diagram's own column
    x0 = max(0, x)
    x1 = min(img_w, x + w)

    roi = bgr[y0:y1, x0:x1]
    pil_roi = _bgr_to_pil(roi)

    # 2× upscale improves Tesseract accuracy on bold-at-300-DPI text
    pil_roi = pil_roi.resize(
        (pil_roi.width * 2, pil_roi.height * 2),
        Image.LANCZOS,
    )

    text = pytesseract.image_to_string(pil_roi, config=OCR_LINE).strip()
    if len(text) < 4:
        text = pytesseract.image_to_string(pil_roi, config=OCR_BLOCK).strip()

    return _clean_title(text)


def _clean_title(raw: str) -> str:
    """Normalise raw OCR output into a clean play name."""
    text = re.sub(r'[\r\n]+', ' ', raw)
    text = re.sub(r'\s+', ' ', text).strip()

    # Strip leading formation code: "(20) GUN RIGHT …" → "GUN RIGHT …"
    text = FORMATION_RE.sub('', text).strip()

    # Discard results with fewer than 3 alphanumeric characters (OCR garbage)
    if sum(c.isalpha() or c.isdigit() for c in text) < 3:
        return ''

    return text


# ── Per-page processing ───────────────────────────────────────────────────────

def process_page(
    pil_img: Image.Image,
    page_num: int,
    page_out: Path,
    debug: bool = False,
) -> list[dict]:
    """
    Detect play diagrams on one page, crop them, extract their titles.
    Saves one PNG per play.  Returns a list of flashcard dicts.
    """
    bgr   = _pil_to_bgr(pil_img)
    rects = detect_play_rects(bgr)

    if not rects:
        print(f"  page {page_num:>3}: 0 diagrams detected — skipping")
        return []

    print(f"  page {page_num:>3}: {len(rects)} diagram(s)")

    if debug:
        _write_debug(bgr, rects, page_out)

    cards: list[dict] = []
    for idx, rect in enumerate(rects, 1):
        x, y, w, h = rect

        # ── FRONT: crop exactly the bordered rectangle ─────────────
        diagram = bgr[y : y + h, x : x + w]
        front_path = page_out / f"play_{idx:02d}_front.png"
        cv2.imwrite(str(front_path), diagram)

        # ── BACK: bold title above the rectangle ───────────────────
        title = extract_title(bgr, rect)
        if title:
            print(f"           play {idx}: \"{title}\"")
        else:
            title = f"Play {idx} — page {page_num}"
            print(f"           play {idx}: (no title detected) → \"{title}\"")

        cards.append({
            "play_name":  title,
            "image_path": str(front_path),
            "page":       page_num,
            "play_index": idx,
        })

    return cards


def _write_debug(bgr: np.ndarray, rects: list, out: Path) -> None:
    """Write debug.jpg with detected rects and title-search bands annotated."""
    dbg = bgr.copy()
    for x, y, w, h in rects:
        # Red rectangle = detected diagram border
        cv2.rectangle(dbg, (x, y), (x + w, y + h), (0, 0, 220), 4)
        # Green band = OCR search zone for the play title
        ty0 = max(0, y - TITLE_BOTTOM_OFFSET)
        ty1 = max(0, y - TITLE_TOP_OFFSET)
        cv2.rectangle(dbg, (x, ty0), (x + w, ty1), (0, 200, 0), 2)
    cv2.imwrite(
        str(out / "debug.jpg"), dbg, [cv2.IMWRITE_JPEG_QUALITY, 85]
    )


# ── CLI entry point ───────────────────────────────────────────────────────────

def main() -> None:
    ap = argparse.ArgumentParser(
        description="Generate flashcards from a football playbook PDF.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("pdf",           help="Path to the playbook PDF")
    ap.add_argument("--output",      default="./flashcards", help="Output directory")
    ap.add_argument("--dpi",   type=int, default=300, help="Render DPI (default 300)")
    ap.add_argument("--pages",       help="Page range, e.g. '1-10' or '3'")
    ap.add_argument("--debug", action="store_true",
                    help="Save debug.jpg per page with detections drawn")
    args = ap.parse_args()

    pdf_path = Path(args.pdf)
    if not pdf_path.exists():
        sys.exit(f"ERROR: PDF not found: {pdf_path}")

    out_dir = Path(args.output)
    out_dir.mkdir(parents=True, exist_ok=True)

    # Parse page range
    first_page = last_page = None
    if args.pages:
        m = re.fullmatch(r'(\d+)(?:-(\d+))?', args.pages.strip())
        if not m:
            sys.exit("ERROR: --pages must be a number or range like '2-8'")
        first_page = int(m.group(1))
        last_page  = int(m.group(2)) if m.group(2) else first_page

    print(f"PDF:    {pdf_path}")
    print(f"Output: {out_dir}")
    print(f"DPI:    {args.dpi}")
    if args.pages:
        print(f"Pages:  {args.pages}")
    print()

    # Render PDF → PIL images
    print("Rendering PDF pages…")
    render_kw: dict = {"dpi": args.dpi}
    if first_page:
        render_kw["first_page"] = first_page
    if last_page:
        render_kw["last_page"]  = last_page
    pages = convert_from_path(str(pdf_path), **render_kw)
    print(f"Rendered {len(pages)} page(s).\n")

    start      = first_page or 1
    all_cards: list[dict] = []

    for i, pil_img in enumerate(pages):
        page_num = start + i
        page_dir = out_dir / f"page_{page_num:03d}"
        page_dir.mkdir(exist_ok=True)
        all_cards.extend(process_page(pil_img, page_num, page_dir, debug=args.debug))

    # Write master JSON
    json_path = out_dir / "flashcards.json"
    with open(json_path, "w", encoding="utf-8") as fh:
        json.dump(all_cards, fh, indent=2, ensure_ascii=False)

    print()
    print("─" * 56)
    print(f"Generated {len(all_cards)} flashcard(s).")
    print(f"  Fronts → {out_dir}/page_NNN/play_NN_front.png")
    print(f"  Data   → {json_path}")

    if not all_cards:
        print()
        print("Troubleshooting tips:")
        print("  • Run with --debug to visualise what OpenCV detects")
        print("  • Diagrams must have a solid visible rectangular border")
        print("  • Try lowering MIN_AREA_FRAC if small diagrams are missed")
        print("  • Try raising MAX_AREA_FRAC if large diagrams are skipped")
        print("  • Adjust MIN_ASPECT / MAX_ASPECT for unusually shaped pages")


if __name__ == "__main__":
    main()
