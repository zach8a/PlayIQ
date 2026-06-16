# Dual-Crop Flashcard Creation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace unreliable auto-cropping with an interactive dual-crop tool that lets coaches manually draw front (diagram) and back (name) crop boxes on each PDF page before saving flashcards.

**Architecture:** A full-screen crop overlay replaces the auto-extraction step in the existing 3-step wizard. The overlay renders each PDF page (or image) on a canvas, draws two resizable/draggable crop boxes (green = front, blue = back), and lets the coach confirm or skip each page. Confirmed cards collect into `_fcWizardCards[]` exactly as before, so Step 3 (review + save) is unchanged. No backend changes required.

**Tech Stack:** Vanilla JS, PDF.js (already loaded at v3.11.174), HTML5 Canvas, inline CSS

---

## File Map

| File | Action | What changes |
|------|---------|-------------|
| `frontend/coach-dashboard.html` | Modify | Replace `wizardStep2Next()` + add crop tool overlay HTML/JS (~lines 4115–4199) |

Only one file changes. The crop tool is entirely self-contained JS + inline HTML injected into the DOM.

---

## Existing System Context (read before editing)

- **Lines 3661–4265**: entire flashcard system in `coach-dashboard.html`
- **`wizardStep2Next()`** (~line 4115): currently calls `_extractPlaysFromPdf()` then `renderWizardStep3()`
- **`_fcWizardCards[]`**: array of `{front_image_url, front_label, back_text}` — consumed unchanged by `saveFlashcardSet()`
- **`renderWizardStep3()`**: review screen — unchanged, still the final step
- **PDF.js worker**: already set at line 3672
- **`/api/playbook/file/${entryId}`**: URL to stream the file for PDF.js

---

## Crop Tool Design

```
┌─────────────────────────────────────────────────────────────────┐
│  ✕   "Week 5 Plays"  —  Page 2 of 8  (Entry 1 of 2)           │
├──────────────────────────────────┬──────────────────────────────┤
│                                  │  MODE                        │
│   [CANVAS: rendered PDF page]    │  ● Front  ○ Back             │
│                                  │  (click a box or radio)      │
│   ┌──────────────────┐  ┌──────┐ │                              │
│   │  Front of Card   │  │Back  │ │  ROTATION                    │
│   │  (green fill)    │  │(blue)│ │    ↺  Rotate Left            │
│   │                  │  │      │ │    ↻  Rotate Right           │
│   └──────────────────┘  └──────┘ │                              │
│                                  │  PREVIEW                     │
│   [drag / resize handles shown]  │  [front thumb] [back thumb]  │
│                                  │                              │
│                                  │  [Skip Page] [Add Card →]    │
│                                  │  Progress: 3 cards added     │
└──────────────────────────────────┴──────────────────────────────┘
```

**Crop boxes:**
- Front: `rgba(0,180,80,0.15)` fill, `2px solid #16a34a` border, label "Front of Card" in top-left
- Back: `rgba(37,99,235,0.15)` fill, `2px solid #2563eb` border, label "Back of Card" in top-left
- Active box: brighter fill, thicker border, 8 resize handles (corners + edge midpoints)
- Inactive box: dimmer, no handles

**Resize handles:** 8 small squares (7×7px) at corners and edge midpoints of the active box. Cursor changes to match direction (`nw-resize`, `ne-resize`, etc.).

**Drag logic:**
- Click inside active box → drag whole box
- Click handle → resize from that edge/corner
- Click inactive box → switch active box
- Click outside both boxes → no action

---

## Task 1: Build the Crop Tool Overlay HTML

**Files:**
- Modify: `frontend/coach-dashboard.html` (append before `</script>` closing tag, around line 4263)

This task adds the HTML injection function and the static CSS for the crop overlay. No interaction logic yet.

- [ ] **Step 1: Find insertion point**

  Open `coach-dashboard.html`. Locate the line near 4263:
  ```
  function openFlashcardViewerModal(cards, title) {
  ```
  All new code goes just before this function.

- [ ] **Step 2: Add crop tool state variables**

  Insert after the existing `_pdfPagesCache` declaration (~line 3669):

  ```js
  // ── Dual-Crop Tool State ──────────────────────────────────────
  let _cropQueue       = [];   // [{entryId, entryTitle, pageNum, totalPages, isPdf, imageUrl}]
  let _cropQueueIdx    = 0;    // current position in queue
  let _cropRotation    = 0;    // 0 | 90 | 180 | 270
  let _cropPageCanvas  = null; // offscreen canvas at full DPI (source pixels)
  let _cropScale       = 1;    // display canvas / source canvas scale factor
  let _cropFront       = null; // {x,y,w,h} in source pixel coords
  let _cropBack        = null; // {x,y,w,h} in source pixel coords
  let _cropActiveBox   = 'front'; // 'front' | 'back'
  let _cropDrag        = null; // {type:'move'|'resize', handle, startX,startY, origBox}
  let _cropPdfDoc      = {};   // entryId -> pdfjsLib document
  ```

- [ ] **Step 3: Add `_openCropOverlay()` — injects overlay HTML**

  ```js
  function _openCropOverlay() {
    let ov = document.getElementById('fc-crop-overlay');
    if (ov) ov.remove();
    ov = document.createElement('div');
    ov.id = 'fc-crop-overlay';
    ov.style.cssText = [
      'position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:3000',
      'display:flex;flex-direction:column;font-family:var(--font-body,system-ui)',
    ].join(';');
    ov.innerHTML = `
      <div id="fcc-header" style="
        display:flex;align-items:center;gap:16px;padding:12px 20px;
        background:rgba(0,0,0,0.6);color:#fff;flex-shrink:0;border-bottom:1px solid rgba(255,255,255,0.1);
      ">
        <button onclick="closeCropOverlay()" style="background:none;border:none;color:#fff;font-size:20px;cursor:pointer;line-height:1;">✕</button>
        <div style="flex:1;min-width:0;">
          <div id="fcc-title" style="font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></div>
          <div id="fcc-page-label" style="font-size:11px;color:rgba(255,255,255,0.6);margin-top:1px;"></div>
        </div>
        <div id="fcc-progress-label" style="font-size:12px;color:rgba(255,255,255,0.5);white-space:nowrap;"></div>
      </div>

      <div style="flex:1;display:flex;overflow:hidden;">

        <!-- Canvas area (left 70%) -->
        <div id="fcc-canvas-wrap" style="
          flex:1;position:relative;overflow:hidden;
          display:flex;align-items:center;justify-content:center;
          background:#1a1a1a;cursor:crosshair;
        ">
          <canvas id="fcc-display-canvas" style="display:block;max-width:100%;max-height:100%;image-rendering:pixelated;"></canvas>
          <canvas id="fcc-overlay-canvas" style="
            position:absolute;top:50%;left:50%;
            pointer-events:all;cursor:default;
          "></canvas>
        </div>

        <!-- Controls panel (right ~280px) -->
        <div id="fcc-panel" style="
          width:280px;flex-shrink:0;background:#1e1e1e;color:#fff;
          display:flex;flex-direction:column;border-left:1px solid rgba(255,255,255,0.1);
          overflow-y:auto;
        ">

          <!-- Mode -->
          <div style="padding:16px;border-bottom:1px solid rgba(255,255,255,0.08);">
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:rgba(255,255,255,0.4);margin-bottom:10px;">Select Box</div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              <label id="fcc-front-label" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;cursor:pointer;border:2px solid #16a34a;background:rgba(22,163,74,0.15);">
                <input type="radio" name="fcc-mode" value="front" checked onchange="setCropActiveBox('front')" style="accent-color:#16a34a;">
                <span style="font-size:13px;font-weight:600;color:#4ade80;">Front of Card</span>
                <span style="font-size:10px;color:rgba(255,255,255,0.4);margin-left:auto;">Diagram</span>
              </label>
              <label id="fcc-back-label" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;cursor:pointer;border:2px solid rgba(255,255,255,0.15);background:rgba(255,255,255,0.04);">
                <input type="radio" name="fcc-mode" value="back" onchange="setCropActiveBox('back')" style="accent-color:#2563eb;">
                <span style="font-size:13px;font-weight:600;color:#60a5fa;">Back of Card</span>
                <span style="font-size:10px;color:rgba(255,255,255,0.4);margin-left:auto;">Name</span>
              </label>
            </div>
          </div>

          <!-- Rotation -->
          <div style="padding:16px;border-bottom:1px solid rgba(255,255,255,0.08);">
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:rgba(255,255,255,0.4);margin-bottom:10px;">Rotation</div>
            <div style="display:flex;gap:8px;">
              <button onclick="rotateCrop(-90)" style="flex:1;padding:10px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:8px;color:#fff;font-size:18px;cursor:pointer;" title="Rotate Left">↺</button>
              <button onclick="rotateCrop(90)"  style="flex:1;padding:10px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:8px;color:#fff;font-size:18px;cursor:pointer;" title="Rotate Right">↻</button>
            </div>
          </div>

          <!-- Preview -->
          <div style="padding:16px;border-bottom:1px solid rgba(255,255,255,0.08);">
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:rgba(255,255,255,0.4);margin-bottom:10px;">Preview</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <div>
                <div style="font-size:10px;color:#4ade80;margin-bottom:4px;font-weight:600;">FRONT</div>
                <canvas id="fcc-prev-front" style="width:100%;aspect-ratio:4/3;border-radius:6px;background:#111;border:1px solid rgba(22,163,74,0.4);display:block;"></canvas>
              </div>
              <div>
                <div style="font-size:10px;color:#60a5fa;margin-bottom:4px;font-weight:600;">BACK</div>
                <canvas id="fcc-prev-back" style="width:100%;aspect-ratio:4/3;border-radius:6px;background:#111;border:1px solid rgba(37,99,235,0.4);display:block;"></canvas>
              </div>
            </div>
          </div>

          <!-- Back label override -->
          <div style="padding:16px;border-bottom:1px solid rgba(255,255,255,0.08);">
            <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:rgba(255,255,255,0.4);margin-bottom:8px;">Back Text (optional)</div>
            <input id="fcc-back-text" type="text" placeholder="Play name — leave blank to use back image" style="
              width:100%;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.15);
              border-radius:8px;padding:8px 10px;color:#fff;font-size:12px;font-family:inherit;
              box-sizing:border-box;
            ">
          </div>

          <!-- Spacer -->
          <div style="flex:1;"></div>

          <!-- Actions -->
          <div style="padding:16px;display:flex;flex-direction:column;gap:8px;">
            <button id="fcc-add-btn" onclick="cropAddCard()" style="
              padding:12px;background:#16a34a;border:none;border-radius:10px;
              color:#fff;font-size:14px;font-weight:700;cursor:pointer;font-family:inherit;
            ">Add Card →</button>
            <button onclick="cropSkipPage()" style="
              padding:10px;background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.12);
              border-radius:10px;color:rgba(255,255,255,0.6);font-size:13px;cursor:pointer;font-family:inherit;
            ">Skip Page</button>
            <div id="fcc-card-count" style="text-align:center;font-size:11px;color:rgba(255,255,255,0.35);margin-top:4px;"></div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(ov);
  }
  ```

- [ ] **Step 4: Verify overlay renders** — temporarily call `_openCropOverlay()` from browser console, confirm the dark overlay + two-panel layout appears.

---

## Task 2: Page Rendering Engine

**Files:**
- Modify: `frontend/coach-dashboard.html` (add functions after Task 1 code)

- [ ] **Step 1: Add `_cropLoadAndRenderPage(item)`**

  ```js
  // item = {entryId, pageNum, isPdf, imageUrl}
  async function _cropLoadAndRenderPage(item) {
    const displayCanvas = document.getElementById('fcc-display-canvas');
    const overlayCanvas = document.getElementById('fcc-overlay-canvas');
    if (!displayCanvas) return;

    displayCanvas.getContext('2d').clearRect(0, 0, displayCanvas.width, displayCanvas.height);

    if (item.isPdf) {
      // Load (or reuse) the PDF document
      if (!_cropPdfDoc[item.entryId]) {
        _cropPdfDoc[item.entryId] = await pdfjsLib.getDocument(`/api/playbook/file/${item.entryId}`).promise;
      }
      const pdf  = _cropPdfDoc[item.entryId];
      const page = await pdf.getPage(item.pageNum);

      // Render at 2× scale for sharpness
      const viewport = page.getViewport({ scale: 2.0, rotation: _cropRotation });
      const offscreen = document.createElement('canvas');
      offscreen.width  = viewport.width;
      offscreen.height = viewport.height;
      await page.render({ canvasContext: offscreen.getContext('2d'), viewport }).promise;
      _cropPageCanvas = offscreen;
    } else {
      // Image entry: draw image to offscreen canvas
      await new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const off = document.createElement('canvas');
          off.width  = img.naturalWidth;
          off.height = img.naturalHeight;
          off.getContext('2d').drawImage(img, 0, 0);
          _cropPageCanvas = off;
          resolve();
        };
        img.onerror = reject;
        img.src = item.imageUrl;
      });
    }

    _cropFitToDisplay();
    _cropInitBoxes();
    _cropRedraw();
    _cropUpdatePreview();
  }
  ```

- [ ] **Step 2: Add `_cropFitToDisplay()`**

  Fits the offscreen canvas into the display canvas, computing `_cropScale`.

  ```js
  function _cropFitToDisplay() {
    const wrap  = document.getElementById('fcc-canvas-wrap');
    const dc    = document.getElementById('fcc-display-canvas');
    const oc    = document.getElementById('fcc-overlay-canvas');
    if (!_cropPageCanvas || !wrap) return;

    const maxW = wrap.clientWidth  - 32;
    const maxH = wrap.clientHeight - 32;
    const srcW = _cropPageCanvas.width;
    const srcH = _cropPageCanvas.height;
    _cropScale = Math.min(maxW / srcW, maxH / srcH, 1);

    const dw = Math.round(srcW * _cropScale);
    const dh = Math.round(srcH * _cropScale);

    dc.width  = dw; dc.height = dh;
    dc.style.width  = dw + 'px'; dc.style.height = dh + 'px';
    oc.width  = dw; oc.height = dh;
    oc.style.width  = dw + 'px'; oc.style.height = dh + 'px';
    // Center the overlay over the display canvas.
    // Note: the overlay has top:50%;left:50% in its CSS, so we offset by half its own size.
    // Do NOT also add transform:translate(-50%,-50%) on the element — that would double-offset.
    oc.style.marginLeft = (-dw / 2) + 'px';
    oc.style.marginTop  = (-dh / 2) + 'px';

    // Draw source into display canvas
    dc.getContext('2d').drawImage(_cropPageCanvas, 0, 0, srcW, srcH, 0, 0, dw, dh);
  }
  ```

- [ ] **Step 3: Add rotation handler**

  ```js
  async function rotateCrop(deg) {
    _cropRotation = ((_cropRotation + deg) % 360 + 360) % 360;
    const item = _cropQueue[_cropQueueIdx];
    await _cropLoadAndRenderPage(item);
  }
  ```

---

## Task 3: Interactive Crop Boxes

**Files:**
- Modify: `frontend/coach-dashboard.html` (add after Task 2)

- [ ] **Step 1: Add `_cropInitBoxes()`**

  Sets sensible default box positions on first load. Front = left 65% of page. Back = right 30%.

  ```js
  function _cropInitBoxes() {
    const sw = _cropPageCanvas.width, sh = _cropPageCanvas.height;
    // Only reset boxes on first load — preserve positions across rotation calls.
    if (!_cropFront || !_cropBack) {
      _cropFront = { x: Math.round(sw * 0.02),  y: Math.round(sh * 0.02),
                     w: Math.round(sw * 0.63),  h: Math.round(sh * 0.96) };
      _cropBack  = { x: Math.round(sw * 0.67),  y: Math.round(sh * 0.02),
                     w: Math.round(sw * 0.29),  h: Math.round(sh * 0.40) };
    }
    // Note: rotation changes canvas dimensions (portrait↔landscape), so existing box
    // coords may extend outside the new canvas bounds. They will be clamped on crop.
  }
  ```

- [ ] **Step 2: Add `_cropRedraw()`**

  Draws both boxes on the overlay canvas. Active box gets full opacity + handles; inactive gets dimmed.

  ```js
  function _cropRedraw() {
    const oc = document.getElementById('fcc-overlay-canvas');
    if (!oc || !_cropPageCanvas) return;
    const ctx = oc.getContext('2d');
    ctx.clearRect(0, 0, oc.width, oc.height);
    _drawCropBox(ctx, _cropFront, 'front', _cropActiveBox === 'front');
    _drawCropBox(ctx, _cropBack,  'back',  _cropActiveBox === 'back');
  }

  function _drawCropBox(ctx, box, type, active) {
    if (!box) return;
    const s   = _cropScale;
    const x   = box.x * s, y = box.y * s, w = box.w * s, h = box.h * s;
    const color = type === 'front' ? '#16a34a' : '#2563eb';
    const fill  = type === 'front' ? 'rgba(0,180,80,0.13)' : 'rgba(37,99,235,0.13)';
    const alpha = active ? 1 : 0.45;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = color;
    ctx.lineWidth = active ? 2.5 : 1.5;
    ctx.setLineDash(active ? [] : [6, 3]);
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

    // Label
    ctx.fillStyle = active ? color : 'rgba(255,255,255,0.5)';
    ctx.font = `bold ${Math.max(11, Math.round(14 * s))}px system-ui`;
    ctx.fillText(type === 'front' ? 'Front of Card' : 'Back of Card', x + 8, y + 20 * s);

    // Resize handles (only on active box)
    if (active) {
      const hs = 7;
      const handles = _getHandlePositions(x, y, w, h);
      handles.forEach(([hx, hy]) => {
        ctx.fillStyle = '#fff';
        ctx.fillRect(hx - hs/2, hy - hs/2, hs, hs);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([]);
        ctx.strokeRect(hx - hs/2, hy - hs/2, hs, hs);
      });
    }
    ctx.restore();
  }

  function _getHandlePositions(x, y, w, h) {
    const mx = x + w / 2, my = y + h / 2;
    return [
      [x,      y     ], [mx,     y     ], [x + w, y     ],
      [x,      my    ],                   [x + w, my    ],
      [x,      y + h ], [mx,     y + h ], [x + w, y + h ],
    ];
  }
  ```

- [ ] **Step 3: Add mouse event wiring in `_cropAttachEvents()`**

  ```js
  function _cropAttachEvents() {
    const oc = document.getElementById('fcc-overlay-canvas');
    if (!oc) return;
    oc.onmousedown  = _cropMouseDown;
    oc.onmousemove  = _cropMouseMove;
    oc.onmouseup    = _cropMouseUp;
    oc.onmouseleave = _cropMouseUp;
    // Touch events
    oc.ontouchstart  = e => { e.preventDefault(); _cropMouseDown(_touchToMouse(e)); };
    oc.ontouchmove   = e => { e.preventDefault(); _cropMouseMove(_touchToMouse(e)); };
    oc.ontouchend    = e => { e.preventDefault(); _cropMouseUp(); };
  }

  function _touchToMouse(e) {
    const t = e.touches[0] || e.changedTouches[0];
    return { clientX: t.clientX, clientY: t.clientY };
  }
  ```

- [ ] **Step 4: Add `_cropMouseDown(e)`**

  Hit-test: handle → resize; inside box → move; other box → switch active; else no-op.

  ```js
  function _cropMouseDown(e) {
    const oc   = document.getElementById('fcc-overlay-canvas');
    if (!oc) return;
    const rect = oc.getBoundingClientRect();
    const mx   = e.clientX - rect.left;
    const my   = e.clientY - rect.top;
    const s    = _cropScale;

    // Helper: is point inside box?
    function insideBox(b) {
      return b && mx >= b.x*s && mx <= (b.x+b.w)*s && my >= b.y*s && my <= (b.y+b.h)*s;
    }
    // Helper: which handle is nearest (returns null if none within 10px)
    function nearHandle(b) {
      if (!b) return null;
      const x = b.x*s, y = b.y*s, w = b.w*s, h = b.h*s;
      const handles = _getHandlePositions(x, y, w, h);
      const names = ['nw','n','ne','w','e','sw','s','se'];
      for (let i = 0; i < handles.length; i++) {
        if (Math.hypot(mx - handles[i][0], my - handles[i][1]) <= 10)
          return names[i];
      }
      return null;
    }

    const activeBox = _cropActiveBox === 'front' ? _cropFront : _cropBack;
    const inactiveId = _cropActiveBox === 'front' ? 'back' : 'front';
    const inactiveBox = inactiveId === 'front' ? _cropFront : _cropBack;

    // 1. Check handle on active box
    const handle = nearHandle(activeBox);
    if (handle) {
      _cropDrag = { type: 'resize', handle, startX: mx, startY: my,
                    origBox: { ...activeBox } };
      return;
    }
    // 2. Inside active box → move
    if (insideBox(activeBox)) {
      _cropDrag = { type: 'move', startX: mx, startY: my, origBox: { ...activeBox } };
      return;
    }
    // 3. Click inactive box → switch active
    if (insideBox(inactiveBox)) {
      setCropActiveBox(inactiveId);
    }
  }
  ```

- [ ] **Step 5: Add `_cropMouseMove(e)` and `_cropMouseUp()`**

  ```js
  function _cropMouseMove(e) {
    if (!_cropDrag) { _cropUpdateCursor(e); return; }
    const oc   = document.getElementById('fcc-overlay-canvas');
    if (!oc) return;
    const rect = oc.getBoundingClientRect();
    const mx   = e.clientX - rect.left;
    const my   = e.clientY - rect.top;
    const s    = _cropScale;
    const sw   = _cropPageCanvas.width, sh = _cropPageCanvas.height;
    const dx   = (mx - _cropDrag.startX) / s;
    const dy   = (my - _cropDrag.startY) / s;
    const ob   = _cropDrag.origBox;
    let b = { ...ob };
    const MIN = 40;

    if (_cropDrag.type === 'move') {
      b.x = Math.max(0, Math.min(sw - b.w, ob.x + dx));
      b.y = Math.max(0, Math.min(sh - b.h, ob.y + dy));
    } else {
      // Resize by handle
      const h = _cropDrag.handle;
      if (h.includes('w')) { const nx = Math.min(ob.x + ob.w - MIN, ob.x + dx); b.w = ob.x + ob.w - nx; b.x = nx; }
      if (h.includes('e')) { b.w = Math.max(MIN, ob.w + dx); }
      if (h.includes('n')) { const ny = Math.min(ob.y + ob.h - MIN, ob.y + dy); b.h = ob.y + ob.h - ny; b.y = ny; }
      if (h.includes('s')) { b.h = Math.max(MIN, ob.h + dy); }
      // Clamp to page bounds
      if (b.x < 0) { b.w += b.x; b.x = 0; }
      if (b.y < 0) { b.h += b.y; b.y = 0; }
      if (b.x + b.w > sw) b.w = sw - b.x;
      if (b.y + b.h > sh) b.h = sh - b.y;
    }

    if (_cropActiveBox === 'front') _cropFront = b; else _cropBack = b;
    _cropRedraw();
    _cropUpdatePreview();
  }

  function _cropMouseUp() {
    _cropDrag = null;
  }

  function _cropUpdateCursor(e) {
    const oc = document.getElementById('fcc-overlay-canvas');
    if (!oc) return;
    const rect  = oc.getBoundingClientRect();
    const mx    = e.clientX - rect.left, my = e.clientY - rect.top;
    const s     = _cropScale;
    const activeBox = _cropActiveBox === 'front' ? _cropFront : _cropBack;
    if (!activeBox) return;
    const x = activeBox.x*s, y = activeBox.y*s, w = activeBox.w*s, h = activeBox.h*s;
    const handles = _getHandlePositions(x, y, w, h);
    const cursors = ['nw-resize','n-resize','ne-resize','w-resize','e-resize','sw-resize','s-resize','se-resize'];
    for (let i = 0; i < handles.length; i++) {
      if (Math.hypot(mx - handles[i][0], my - handles[i][1]) <= 10) {
        oc.style.cursor = cursors[i]; return;
      }
    }
    const inside = mx >= x && mx <= x+w && my >= y && my <= y+h;
    oc.style.cursor = inside ? 'move' : 'default';
  }
  ```

- [ ] **Step 6: Add `setCropActiveBox(type)`**

  ```js
  function setCropActiveBox(type) {
    _cropActiveBox = type;
    const fl = document.getElementById('fcc-front-label');
    const bl = document.getElementById('fcc-back-label');
    if (fl) { fl.style.borderColor = type === 'front' ? '#16a34a' : 'rgba(255,255,255,0.15)';
              fl.style.background  = type === 'front' ? 'rgba(22,163,74,0.15)' : 'rgba(255,255,255,0.04)'; }
    if (bl) { bl.style.borderColor = type === 'back'  ? '#2563eb' : 'rgba(255,255,255,0.15)';
              bl.style.background  = type === 'back'  ? 'rgba(37,99,235,0.15)' : 'rgba(255,255,255,0.04)'; }
    // Sync radio button
    const radio = document.querySelector(`input[name="fcc-mode"][value="${type}"]`);
    if (radio) radio.checked = true;
    _cropRedraw();
  }
  ```

- [ ] **Step 7: Verify drag and resize** — open crop tool in browser, drag each box around, pull resize handles. Both boxes should move independently. Cursor should change on handles.

---

## Task 4: Preview Generation

**Files:**
- Modify: `frontend/coach-dashboard.html` (add after Task 3)

- [ ] **Step 1: Add `_cropUpdatePreview()`**

  Crops both boxes from `_cropPageCanvas` into the two small preview canvases.

  ```js
  function _cropUpdatePreview() {
    _cropDrawPreview('fcc-prev-front', _cropFront);
    _cropDrawPreview('fcc-prev-back',  _cropBack);
  }

  function _cropDrawPreview(canvasId, box) {
    const pc = document.getElementById(canvasId);
    if (!pc || !_cropPageCanvas || !box) return;
    // Set canvas resolution to a reasonable thumbnail size
    const THUMB_W = 200, THUMB_H = 150;
    pc.width  = THUMB_W;
    pc.height = THUMB_H;
    const ctx = pc.getContext('2d');
    ctx.clearRect(0, 0, THUMB_W, THUMB_H);
    // Letterbox the crop region into the thumbnail
    const srcAspect = box.w / box.h;
    const dstAspect = THUMB_W / THUMB_H;
    let dw, dh, dx, dy;
    if (srcAspect > dstAspect) {
      dw = THUMB_W; dh = Math.round(THUMB_W / srcAspect);
      dx = 0; dy = Math.round((THUMB_H - dh) / 2);
    } else {
      dh = THUMB_H; dw = Math.round(THUMB_H * srcAspect);
      dy = 0; dx = Math.round((THUMB_W - dw) / 2);
    }
    ctx.drawImage(_cropPageCanvas, box.x, box.y, box.w, box.h, dx, dy, dw, dh);
  }
  ```

---

## Task 5: Queue, Add Card, Skip, and Close

**Files:**
- Modify: `frontend/coach-dashboard.html` (add after Task 4)

- [ ] **Step 1: Add `startCropTool(selectedEntries)`**

  Builds the queue from selected entries, handling multi-page PDFs.

  ```js
  async function startCropTool(selectedEntries) {
    _cropQueue    = [];
    _cropQueueIdx = 0;
    _cropRotation = 0;
    _cropPdfDoc   = {};
    // NOTE: do NOT reset _fcWizardCards here — wizardStep2Next() already added
    // placeholder cards for non-croppable entries before calling startCropTool().

    // Show a quick loading screen while we probe PDF page counts
    document.getElementById('fc-wizard-body').innerHTML = `
      <div style="text-align:center;padding:40px 24px;">
        <div class="spinner" style="margin:0 auto 16px;"></div>
        <div style="font-size:14px;color:var(--text-muted);">Preparing crop tool…</div>
      </div>`;
    document.getElementById('fc-wizard-footer').innerHTML = '';

    for (const e of selectedEntries) {
      if (e.file_category === 'pdf') {
        try {
          if (!_cropPdfDoc[e.id]) {
            _cropPdfDoc[e.id] = await pdfjsLib.getDocument(`/api/playbook/file/${e.id}`).promise;
          }
          const numPages = _cropPdfDoc[e.id].numPages;
          for (let p = 1; p <= numPages; p++) {
            _cropQueue.push({ entryId: e.id, entryTitle: e.title, pageNum: p, totalPages: numPages, isPdf: true });
          }
        } catch (err) {
          console.warn('Could not probe PDF pages for', e.title, err);
          _cropQueue.push({ entryId: e.id, entryTitle: e.title, pageNum: 1, totalPages: 1, isPdf: true });
        }
      } else if (e.file_category === 'image' && e.file_url) {
        _cropQueue.push({ entryId: e.id, entryTitle: e.title, pageNum: 1, totalPages: 1, isPdf: false,
                          imageUrl: e.file_url || `/api/playbook/file/${e.id}` });
      }
    }

    if (!_cropQueue.length) {
      alert('No croppable pages found in selected entries (PDF or image files only).');
      renderWizardStep2();
      return;
    }

    _openCropOverlay();
    await _cropLoadPage(_cropQueueIdx);
  }
  ```

- [ ] **Step 2: Add `_cropLoadPage(idx)`**

  Loads the page at `idx`, updates header labels, wires events.

  ```js
  async function _cropLoadPage(idx) {
    if (idx >= _cropQueue.length) {
      // All pages done — go to review step
      closeCropOverlay();
      if (_fcWizardCards.length === 0) {
        alert('No cards were added. Please crop at least one page.');
        _openCropOverlay();
        _cropQueueIdx = 0;
        await _cropLoadPage(0);
        return;
      }
      renderWizardStep3();
      return;
    }

    _cropQueueIdx = idx;
    _cropRotation = 0; // reset rotation per page
    const item = _cropQueue[idx];

    // Update header
    const titleEl = document.getElementById('fcc-title');
    const pageEl  = document.getElementById('fcc-page-label');
    const progEl  = document.getElementById('fcc-progress-label');
    const countEl = document.getElementById('fcc-card-count');
    if (titleEl) titleEl.textContent = item.entryTitle;
    if (pageEl)  pageEl.textContent  = item.totalPages > 1
      ? `Page ${item.pageNum} of ${item.totalPages}`
      : 'Single page';
    if (progEl)  progEl.textContent  = `Item ${idx + 1} / ${_cropQueue.length}`;
    if (countEl) countEl.textContent = _fcWizardCards.length
      ? `${_fcWizardCards.length} card${_fcWizardCards.length !== 1 ? 's' : ''} added so far`
      : '';

    // Clear back text input
    const btEl = document.getElementById('fcc-back-text');
    if (btEl) btEl.value = '';

    // Reset active box to front
    _cropActiveBox = 'front';
    setCropActiveBox('front');

    // Render
    await _cropLoadAndRenderPage(item);
    _cropAttachEvents();
  }
  ```

- [ ] **Step 3: Add `cropAddCard()`**

  Crops both boxes from `_cropPageCanvas`, creates a card, advances queue.

  ```js
  async function cropAddCard() {
    if (!_cropPageCanvas || !_cropFront || !_cropBack) return;

    function cropToDataUrl(box) {
      const cc = document.createElement('canvas');
      const bx = Math.max(0, Math.round(box.x));
      const by = Math.max(0, Math.round(box.y));
      const bw = Math.min(_cropPageCanvas.width  - bx, Math.max(1, Math.round(box.w)));
      const bh = Math.min(_cropPageCanvas.height - by, Math.max(1, Math.round(box.h)));
      cc.width = bw; cc.height = bh;
      cc.getContext('2d').drawImage(_cropPageCanvas, bx, by, bw, bh, 0, 0, bw, bh);
      return cc.toDataURL('image/jpeg', 0.88);
    }

    const frontDataUrl = cropToDataUrl(_cropFront);
    const backDataUrl  = cropToDataUrl(_cropBack);
    const backTextInput = document.getElementById('fcc-back-text');
    const backText = backTextInput?.value.trim() || '';

    const item = _cropQueue[_cropQueueIdx];
    const pageTag = item.totalPages > 1 ? ` (p.${item.pageNum})` : '';

    _fcWizardCards.push({
      entry_id:       item.entryId,
      front_image_url: frontDataUrl,
      front_label:    item.entryTitle + pageTag,
      back_text:      backText || item.entryTitle + pageTag,
      back_image_url: backDataUrl,   // extra field — stored but not sent to backend (use back_text or back image)
      is_pdf:         item.isPdf,
      page_num:       item.pageNum,
    });

    await _cropLoadPage(_cropQueueIdx + 1);
  }
  ```

- [ ] **Step 4: Add `cropSkipPage()` and `closeCropOverlay()`**

  ```js
  async function cropSkipPage() {
    await _cropLoadPage(_cropQueueIdx + 1);
  }

  function closeCropOverlay() {
    const ov = document.getElementById('fc-crop-overlay');
    if (ov) ov.remove();
  }
  ```

---

## Task 6: Wire into Wizard

**Files:**
- Modify: `frontend/coach-dashboard.html` — `wizardStep2Next()` function (~line 4115)

- [ ] **Step 1: Read current `wizardStep2Next()` (~lines 4115–4200)**

  Current code auto-extracts via `_extractPlaysFromPdf()`. Replace with call to `startCropTool()`.

- [ ] **Step 2: Replace `wizardStep2Next()` body**

  ```js
  async function wizardStep2Next() {
    if (!_fcWizardSelected.length) { alert('Select at least one entry.'); return; }

    const selectedEntries = _fcWizardSelected.map(id => _allPlaybookEntries.find(x => x.id === id));

    // Non-croppable entries (video, doc, etc.) become placeholder cards immediately
    const nonCroppable = selectedEntries.filter(e => e.file_category !== 'pdf' && e.file_category !== 'image');
    nonCroppable.forEach(e => {
      _fcWizardCards.push({
        entry_id: e.id,
        front_image_url: null,
        front_label: e.title,
        back_text: e.title,
        is_pdf: false,
        page_num: null,
      });
    });

    const croppable = selectedEntries.filter(e => e.file_category === 'pdf' || e.file_category === 'image');

    if (!croppable.length) {
      // Only non-croppable entries — go straight to review
      renderWizardStep3();
      return;
    }

    // Launch crop tool for PDF/image entries
    // The wizard modal stays open underneath; crop overlay sits on top at z-index 3000
    await startCropTool(croppable);
  }
  ```

- [ ] **Step 3: Verify wizard flow** — Step 1 → set title & source → Step 2 → select a PDF entry → Next → crop tool opens as dark overlay → crop front and back boxes → Add Card → moves to next page → after last page, crop tool closes and wizard Step 3 (review) appears.

---

## Task 7: Step 3 Review — Show Back Image

**Files:**
- Modify: `frontend/coach-dashboard.html` — `renderWizardStep3()` (~line 4202)

Step 3 currently shows a single thumbnail (front) + name input. We need to also show the back crop thumbnail since the back is now an image, not just text.

- [ ] **Step 1: Read current `renderWizardStep3()` card HTML** (~lines 4216–4224)

- [ ] **Step 2: Update card HTML to show both front + back thumbnails**

  Change the card row from a single `<img>` to two side-by-side thumbnails:

  ```js
  // Replace the existing template literal inside renderWizardStep3 map:
  return `
    <div style="display:flex;align-items:center;gap:12px;border:1px solid var(--border);border-radius:12px;padding:12px 14px;background:#fff;">
      <div style="display:flex;flex-direction:column;gap:4px;flex-shrink:0;">
        <div style="font-size:9px;font-weight:700;text-transform:uppercase;color:#16a34a;letter-spacing:.04em;">FRONT</div>
        ${c.front_image_url
          ? `<img src="${c.front_image_url}" style="width:100px;height:72px;object-fit:contain;border-radius:6px;background:#f3f4f6;border:1px solid #e5e7eb;" onerror="this.style.display='none'">`
          : `<div style="width:100px;height:72px;background:#f3f4f6;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:22px;">🃏</div>`}
      </div>
      ${c.back_image_url ? `
      <div style="display:flex;flex-direction:column;gap:4px;flex-shrink:0;">
        <div style="font-size:9px;font-weight:700;text-transform:uppercase;color:#2563eb;letter-spacing:.04em;">BACK</div>
        <img src="${c.back_image_url}" style="width:80px;height:72px;object-fit:contain;border-radius:6px;background:#f3f4f6;border:1px solid #e5e7eb;" onerror="this.style.display='none'">
      </div>` : ''}
      <div style="flex:1;min-width:0;">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted);margin-bottom:4px;">Card ${i + 1}${locTag}</div>
        <input type="text" value="${c.back_text.replace(/"/g,'&quot;')}" placeholder="Enter play name…"
          onchange="_fcWizardCards[${i}].back_text=this.value;this.style.borderColor='var(--border)';this.style.background='#fff';"
          style="width:100%;border:1px solid var(--border);border-radius:8px;padding:7px 10px;font-size:13px;font-family:inherit;background:#fff;">
        <div style="font-size:10px;color:var(--text-muted);margin-top:4px;">Overrides the back-of-card text</div>
      </div>
      <button onclick="_fcWizardCards.splice(${i},1);renderWizardStep3();" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:13px;padding:4px;" title="Remove card"><i class="fa-solid fa-trash"></i></button>
    </div>`;
  ```

  Also add a "← Redo Crop" button to the footer alongside the existing Back/Save buttons:
  ```js
  document.getElementById('fc-wizard-footer').innerHTML = `
    <button class="btn btn-secondary" onclick="renderWizardStep2()">← Back</button>
    <button class="btn btn-secondary" onclick="_fcWizardCards=[];wizardStep2Next()">↺ Redo Crop</button>
    <button class="btn btn-primary" id="fc-save-btn" onclick="saveFlashcardSet()"><i class="fa-solid fa-floppy-disk"></i> Save Set</button>`;
  ```

- [ ] **Step 3: Verify Step 3 cards** — after adding cards in crop tool, Step 3 shows front + back thumbnails side by side, with a text input for the back label.

---

## Task 8: Window Resize Handling

**Files:**
- Modify: `frontend/coach-dashboard.html` (add near event listeners)

When the window resizes, the display canvas needs to re-fit.

- [ ] **Step 1: Add resize handler**

  ```js
  window.addEventListener('resize', () => {
    if (document.getElementById('fc-crop-overlay') && _cropPageCanvas) {
      _cropFitToDisplay();
      _cropRedraw();
      _cropUpdatePreview();
    }
  });
  ```

---

## Task 9: Clean Up Old Auto-Extract Code

**Files:**
- Modify: `frontend/coach-dashboard.html`

The auto-extract functions (`_extractPlaysFromPdf`, `_detectPageLayout`, `_fixedGridLayout`, `_clusterItems`, `_clusterRegion`) are no longer called. Remove them to reduce file size.

- [ ] **Step 1: Delete these functions** (~lines 3689–3898):
  - `_clusterItems()`
  - `_clusterRegion()`
  - `_detectPageLayout()`
  - `_fixedGridLayout()`
  - `_extractPlaysFromPdf()`

  Keep: `_pdfThumbCache`, `_pdfPagesCache`, `_renderPdfThumb()` (still used for Step 2 entry thumbnails)

- [ ] **Step 2: Remove the "auto-detect" info banner** in `renderWizardStep2()` (~lines 4084–4088)

  ```html
  <!-- Delete this whole block: -->
  ${hasPdfEntries ? `
  <div style="...">
    <i ...></i><strong>Layout auto-detected per page.</strong> ...
  </div>` : ''}
  ```

  Replace with:
  ```js
  ${hasPdfEntries ? `
  <div style="margin-top:14px;padding:12px 16px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;font-size:13px;color:#1d4ed8;">
    <i class="fa-solid fa-crop" style="margin-right:6px;"></i>
    <strong>Manual crop tool.</strong> You'll draw crop boxes to select exactly which part of each page becomes the front and back of each flashcard.
  </div>` : ''}
  ```

---

## Verification Checklist

```
1. Start server:
   cd /Users/zacharyochoa/PlayIQ/backend
   node server.js

2. Login as coach_smith at http://localhost:3001

3. Navigate to Study panel → "Create Flashcards"

4. Step 1: Select "Playbooks", enter title, click Next

5. Step 2: Check a PDF entry, click Next
   ✓ Crop tool overlay opens (dark background, two-panel layout)
   ✓ PDF page renders in left canvas
   ✓ Two crop boxes visible (green Front, blue Back)
   ✓ Header shows entry name + page number

6. Interact with Front box:
   ✓ Drag to reposition
   ✓ Pull corner handles to resize
   ✓ Preview canvas (top-right FRONT) updates in real time
   ✓ Cursor changes to move/resize on hover

7. Click Back box / select "Back of Card" radio:
   ✓ Back box becomes active (blue border thickens, handles appear)
   ✓ Front box dims
   ✓ Preview canvas (BACK) updates

8. Click Rotate Right ↻:
   ✓ Page re-renders at 90° rotation
   ✓ Crop boxes reset to defaults

9. Click "Add Card →":
   ✓ Card count increments ("1 card added so far")
   ✓ Moves to next page (or closes overlay if last page)

10. Click "Skip Page":
    ✓ Advances to next page without adding a card

11. After all pages:
    ✓ Crop overlay closes
    ✓ Wizard Step 3 appears
    ✓ Each card shows FRONT thumbnail (green label) + BACK thumbnail (blue label)
    ✓ Text input for play name pre-filled with entry title
    ✓ "Redo Crop" button available

12. Click "Save Set":
    ✓ Set appears in Study panel grid
    ✓ Open set → flashcard viewer shows correct front images

13. Browser console: no JS errors throughout
```

---

## Notes for Implementer

- **PDF.js worker** is already initialized at line 3672 — do not re-set it.
- **`_cropPageCanvas`** is the full-DPI offscreen source. Never draw on it — only read from it with `drawImage`.
- **Coordinates**: All `_cropFront` / `_cropBack` box coords are in **source (offscreen) pixel space**. Multiply by `_cropScale` to get display canvas coords for drawing. Divide by `_cropScale` for the reverse.
- **`saveFlashcardSet()`** sends `front_image_url` and `back_text` to the backend — `back_image_url` is only used in Step 3 review preview, not persisted. If you want to persist the back image, add `back_image_url` to the backend insert. For now keep it as `back_text` only to avoid breaking the DB schema.
- **Touch support**: `ontouchstart/move/end` events added in `_cropAttachEvents()` — test on mobile if possible.
- **No `pdfjsLib` guard needed** — it's loaded synchronously via CDN before the script block runs; if unavailable, an error alert is acceptable.
