---
name: video-graphics-and-editing-taste
description: "World-class AI video graphics and editing taste: one-idea-per-screen cognitive-load discipline, speaker placement modes, color tokens, typography, Apple/Disney physical motion craft, editorial J/L-cut pacing, broadcast -14 LUFS sound design, and pre-delivery QA rules without fixed templates. Use when designing bespoke motion graphics, explainers, product launches, or edited videos from scratch."
---

# Video Graphics & Editing Taste

World-class visual taste, cognitive-load discipline, speaker placement modes, color restraint, typography, physical motion craft, editorial pacing, sound design, and anti-slop QA for AI-generated motion graphics and edited videos.

This skill defines **how graphics and edits feel**, never **what layout to copy**. Invent fresh, concept-native visuals from first principles for every topic and beat.

## When to Use

- Establishing visual taste, cognitive-load restraint, color discipline, typography, motion pacing, and audio craft for motion graphics, product launches, demos, explainers, and edited videos.
- Framing custom graphics alongside a talking-head speaker (50/50 split, full-canvas PiP safe zone, screen-recording callouts, or vertical 9:16 Shorts).
- Auditing rendered keyframes and audio mixes for clutter, slide-deck chrome, safe-zone collisions, contrast, loudness, and copy grounding.

## 1. Cognitive Load & The "One Idea Per Screen" Law

Viewers process audio and visuals through limited working memory. Overstuffed screens destroy comprehension.

- **One focal idea per screen**: Every scene communicates **exactly one** core point, metric, comparison, or architectural concept. Never combine a chart, a multi-card grid, a timeline, and a stats sidebar on the same frame.
- **Generous negative space (45% to 60%+)**: Leave at least half the canvas open so the viewer's eye locks immediately onto the single focal element.
- **Zero visual-audio redundancy**: When voiceover is present, the narrator carries the explanation. Keep on-screen text to **1 to 4 word labels, short headlines, or a single hero numeral** (aim for <= 12 to 15 visible words per beat). Never put full spoken paragraphs on screen.
- **Temporal contiguity (sync visuals to speech)**: Reveal each label, number, or diagram node at the exact moment the narrator mentions it—never dump the entire finished slide on frame 1.
- **Progressive 2-to-3-beat reveals**: Introduce sub-elements sequentially (setup -> focal shift -> resolved hold) so the eye follows only one change at a time.

## 2. First-Principles Visual Invention (No Templates)

**Never reach for a pre-baked template, fixed chart menu, or recycled layout.** Every scene must be conceived freshly from the underlying mechanism, data structure, or story beat being explained.

- **Derive form from the subject**: Before writing a single drawing call, ask what spatial metaphor actually makes the concept click (compression chamber, calibrated delta rail, orbital convergence, 2.5D solid prism architecture, speed track, threshold drop) and design custom geometry for it from scratch.
- **Zero back-to-back layout repetition**: Never repeat the same layout structure on two consecutive scenes, and never stamp the same recurring card stacks, bar layouts, or box-and-arrow diagrams across different projects.
- **Vary structure, not paint**: Swapping labels or accent colors on a familiar layout does not count as visual variety. Change the visual encoding, spatial hierarchy, framing, and reveal mechanic for each beat.
- **Keep taste fixed, keep form free**: The neutral-dominant palette, matte surfaces, spotlight-by-dimming discipline, clean typography, and restrained motion are fixed craft taste; the composition itself is always invented anew.

## 3. Placement Modes and Speaker Safe Zones

Choose the screen composition mode to match how the graphic pairs with the speaker:

- **50/50 Vertical Split (`split-left`)**: Left half (`0%` to `50%` width) renders the graphic panel; right half (`50%` to `100%`) holds the full-height talking head. Leave generous breathing room (`padding: 3%` to `4.5%` of frame width) and skip redundant headers or footers.
- **Full-Canvas + Bottom-Right PiP Safe Zone (`canvas-pip-safe`)**: Full 16:9 graphic canvas with the **bottom-right PiP dead zone (`x: 76%` to `98%`, `y: 48%` to `96%`)** reserved for a vertical rounded-rectangle webcam overlay (~16px radius, no border or glow). Never place labels, legends, callouts, or key geometry inside this dead zone; orient diagonal or asymmetric compositions away from the bottom-right corner.
- **Screen-Recording Callout Overlays (`screen-callout`)**: During primary-source walkthroughs (docs, benchmarks, live apps), keep the zoomed source clean and add only surgical matte overlays (compact callout, subtle cursor highlight, or minimal badge above the PiP).
- **Vertical 9:16 Shorts Safe Zones**:
  - Keep critical visuals and captions inside the middle ~70% vertically so YouTube/Reels/TikTok UI never covers them.
  - Prefer **`graphic-top`** (top 56% full-bleed graphic, bottom 44% speaker, seam captions) or **`speaker-card`** (top graphic + centered rounded bottom speaker card).
  - Use **`behind-speaker`** for hero moments when local RVM person matting (`~/.clipyk/models/rvm_mobilenetv3_fp32.onnx`) is available.

## 4. Color System and Spotlight-by-Dimming Rules

Keep every frame matte, intentional, and surgical. Never use purple-to-pink gradients, rainbow neon glows, translucent glowing glass walls, loud wireframe grids, TRON-style bright neon box outlines, or floating glassmorphic blobs.

- **80/15/5 neutral dominance**: At least 80% of every frame stays matte neutral charcoal/dark slate (or warm off-white `#F7F5F2` for light editorial pieces). Visual hierarchy comes from **dimming everything else** (25% to 45% opacity on inactive elements), never from glowing borders or decorative colored left-edge card stripes.
- **Canvas ground**: Pure obsidian charcoal (`#090B10` to `#0B0D11`) with optional ultra-faint architectural dot texture at 2% to 4% opacity (or `#F7F5F2` for light editorial). Never use bright neon grids or animated mesh blobs.
- **Structural surfaces**: Matte dark slate (`#131720` to `#181D27`) framed by quiet 1px neutral hairlines (`#222836` to `#2B3242`).
- **Glow restraint**: At most one subtle focal highlight per frame; multiple glowing elements read cheap.
- **Solid matte depth (2.5D/3D forms)**: Render 3D volumes as solid, opaque matte geometry with clear 3-face value separation (neutral top `#323846`, left `#232833`, right `#161A22`, quiet `1px` edge highlight `#434B5E`) rather than dark wireframes or glowing translucent panes.
- **One semantic spotlight accent at a time**:
  - **Winner / Active / Focal**: Electric royal cobalt (`#4F8BFF` to `#60A5FA`) or a single authentic brand accent (such as terracotta `#D97757`). Reserve it strictly for the single active subject, focal path, or selected state.
  - **Danger / Failure / Limit**: Solid matte signal red (`#DC2626` / `#EF4444`) strictly for failure states, errors, limits, or cutoff boundaries.
  - **Valid / Healthy / Pass**: Matte emerald (`#22C55E` to `#4ADE80`) strictly for live valid states, allocations, or pass confirmations.
- **Secondary neutral data**: Matte cool silver-white (`#DCE2EC` to `#E2E8F0`) for active labels and contrast elements; muted slate (`#2E3440` for inactive fills, `#5B6678` to `#8B949E` for ticks, stems, and secondary metrics).

## 5. Typography, Icon Hygiene, and Zero Slide-Deck Chrome

- **Font pairing**: Clean geometric sans (`Inter`, `DM Sans`, `Satoshi`, or `IBM Plex Sans`) at weight `600` to `800` with tight tracking (`-0.02em` to `-0.03em`) for hero titles; tabular monospace (`JetBrains Mono`, `DejaVu Sans Mono`, or `IBM Plex Mono`) for code, identifiers, diffs, and ticking numerals; optional editorial serif wordmark for a named publication or brand.
- **1080p scale baseline (scale proportionally via `scale = width / 1920`)**:
  - Hero titles: `54px` to `96px` (landscape 1920x1080) or `76px` to `120px` (vertical 1080x1920).
  - Hero numerals: `84px` to `148px` floating cleanly in open space (never trapped inside boxes).
  - Secondary labels: `22px` to `28px`, muted contrast (`#8B949E`).
- **Two-tone semantic emphasis**: Highlight **one** key word or phrase in a headline using the hero accent color instead of bolding entire sentences.
- **Zero slide-deck chrome**:
  - **No ALL-CAPS micro-kickers** above titles or sections.
  - **No redundant top header bars** when an oversized hero numeral, control bar, or strong visual focal point already anchors the top of the frame.
  - **No bottom explanatory footer sentences** or decorative status pills (`LIVE SIM`, version badges, date stamps).
  - **Zero em dashes (`—`)** in titles or subtitles (use commas, colons, periods, or middots `·`).
- **Zero horizontal jitter**: Format all animating percentages, multipliers, and counters with fixed decimal places and tabular alignment.
- **Official brand icons (square marks + fill injection)**: Fetch real SVGs via `ve iconify` / `ve iconify-fetch` (or verified brand assets). Use **square icon marks** (not wide horizontal wordmarks) inside compact rows and headers. When recoloring dark SVGs for dark backgrounds, both replace dark hardcoded hex fills (`fill="#181818"`, `#000`) **and** inject an explicit light `fill="#DCE2EC"` on `<svg>`/`<path>` elements that omit `fill` entirely (otherwise rasterizers render them black).

## 6. Physical Motion Craft (Apple Fluid + Disney 12 Principles)

- **Deterministic pure rendering**: Every frame must be a pure function of `tSec` / `fps` (never hardcoded magic frame numbers or mutable frame-to-frame state).
- **Never use linear interpolation**: Every transition uses physically modeled springs or asymmetric cubic/exponential ease-out curves (`fast launch -> long smooth settle`), clamped cleanly to `[0, 1]`.
- **Spring defaults (Apple WWDC physics)**:
  - Default graphic settles: **critically damped (`damping: 1.0`, response `0.35s` to `0.45s`)** — smooth, confident, zero distracting wobble.
  - Momentum hits / punchy reveals: **slight overshoot (`damping: 0.8`, response `0.3s` to `0.4s`)** — reserved strictly for high-energy moments.
- **Compound 2-to-3-property entrances**: Never use lonely flat opacity fades. Pair opacity with a subtle directional rise (`14px` to `28px`) and/or subtle scale (`0.94 -> 1.0`).
- **Staggered choreography**: Offset sibling entrances by `3` to `6` frames (`100ms` to `180ms`) so compositions cascade naturally instead of popping in all at once.
- **Exits exist and are faster than entrances**: Exit transitions run at ~`0.6x` entrance duration and follow **spatial consistency** (elements exit along the same axis/origin they entered from).
- **Holds are a design tool**: Fast, purposeful motion -> **complete stillness (`0.6s` to `1.2s` hold)** -> next beat. Constant nonstop movement reads amateur; contrast between crisp motion and calm stillness reads expensive.
- **Living canvas without distraction**: Keep static stills subtly alive (gentle Ken Burns push-in `1.00 -> 1.04` or ultra-subtle dot drift), never frantic shaking or endless pulsing loops.

## 7. Editorial Video Pacing & Sound Design

Sound is half of perceived video quality—never ship silent videos unless explicitly requested.

- **Audio-first timeline**: Write, record/synthesize, and tighten the voiceover _before_ locking visual timing. Trim dead air (`< -45 dB`), keep crisp `0.25s` lead-ins and `0.55s` to `0.65s` breathing pauses between major ideas, and lock scene cuts, state flips, and emphasis shifts directly to spoken timestamps (for example via `ffmpeg silencedetect` or per-scene audio timing).
- **Hook within the first 0.5 seconds**: Meaningful visual movement and the core subject must appear within the first 15 frames.
- **J-cuts & L-cuts for seamless flow**:
  - **J-cut** (next audio enters `0.2s` to `0.4s` before the visual cut): pulls the viewer smoothly into a new topic without harsh dead stops.
  - **L-cut** (current voiceover continues over new B-roll or graphic): hides jump cuts and maintains narrative continuity across visual changes.
- **Pre-roll SFX sync**: Trigger subtle entrance whooshes, ticks, or clicks **2 to 3 frames (`65ms` to `100ms`) BEFORE** the visual peak lands (slightly early feels locked; slightly late feels broken).
- **Voice-first hierarchy**: Voiceover sits **10 to 15 dB above** any ambient bed or music track. Duck the bed cleanly underneath speech—never let music or SFX compete with narration.
- **Broadcast loudness normalization (`-14 LUFS`)**: Normalize final mixed audio to **`-14 LUFS` integrated** with **true peak `<= -1.0 dBTP`** (ideally via two-pass `ffmpeg loudnorm`, verified with `ebur128`).
- **Delivery encoding**: H.264 (`libx264`), even dimensions, `yuv420p`, `crf 16` to `18`, AAC `192 kbps` (`48 kHz`), and `-movflags +faststart`.

## 8. Copy Anti-Slop Rules

- **Ground every word in the take**: Quote the speaker's exact phrases, numbers, and product names. Never invent slogans, subtitles, or abstract filler (e.g., _"bringing rigor"_, _"unlocking potential"_, _"the mission"_).
- **Omit empty taglines**: Leave secondary subtitles and kickers blank when they do not add a concrete fact.
- **Resolve grounding warnings**: If `clipyk produce` prints `⚠ grounding:` warnings, rewrite the copy using the speaker's actual wording before final delivery.

## 9. Mandatory Pre-Delivery QA Gate (Never Ship Blind)

Before delivering any rendered video, always run a **render -> extract -> inspect -> fix -> re-render** loop across 5 to 8 keyframes covering every scene:

- **One idea per screen**: Every scene communicates a single takeaway graspable in under 2 seconds, with 45% to 60%+ negative space and <= 15 visible words per narrated beat.
- **Zero slide-deck chrome**: No ALL-CAPS micro-kickers, no redundant headers, no bottom disclaimer paragraphs, no decorative left-edge card stripes, and no decorative status pills.
- **Zero collisions**: No overlaps with titles, adjacent elements, canvas edges, or speaker safe zones (`x: 76%` to `98%`, `y: 48%` to `96%` in `canvas-pip-safe`; `x >= 50%` in `split-left`).
- **Fresh visual structure**: Every scene uses a concept-native composition with zero back-to-back repeated layouts.
- **Color & icon hygiene**: At least 80% matte neutral charcoal/slate with <= 1 hero accent active at a time; opaque 3-face matte 2.5D/3D solids; crisp square brand SVGs with explicit light fills; zero em dashes and zero purple-neon gradients.
- **Motion & audio lock**: Zero linear easing, staggered entrances, deliberate stillness holds, visual beats locked to speech, and final audio normalized to `-14 LUFS` (`<= -1 dBTP`).

### 2-Pass Visual QA & Layer-Solo Inspection Rubric

1. **Pass 1 (Full Composite):** Inspect 5–8 keyframes across the timeline (or `ve motion sheet`) to verify obsidian-and-cobalt contrast, active-element focus vs. muted baseline dimming, zero text overlap, and clear speaker safe zones. When compositing over live footage, run `ve signals <video> --region x,y,w,h --json` to pick an adaptive scrim opacity.
2. **Pass 2 (Layer Solo):** For `.motion` overlays with layered cards, callouts, or badges, assign `id=<name>` attributes and inspect isolated elements with `ve motion still|sheet <file.motion> --solo <id,...> --checkerboard` to verify crisp alpha edges, typography baselines, and icon alignment before final render.

## Gotchas

- Always reset `ctx.lineWidth = 1` and `ctx.setLineDash([])` after drawing thick strokes or dashed guides so subsequent hairlines never inherit them.
- Stream raw RGBA frames to `ffmpeg` with backpressure instead of holding all frames in RAM.
- Keep `width` and `height` even integers for `libx264` `yuv420p` compatibility, and add `-movflags +faststart` for instant web/social playback.
- Dim inactive 3D solid surfaces by mixing face RGB colors toward the `#0A0C10` canvas ground instead of lowering `ctx.globalAlpha`, so inner edges never bleed through semi-transparently.
- When injecting an explicit `fill` attribute into SVGs that omit one, capture optional self-closing endings (`(\s*\/?)>`) so XML parsers do not fail.
