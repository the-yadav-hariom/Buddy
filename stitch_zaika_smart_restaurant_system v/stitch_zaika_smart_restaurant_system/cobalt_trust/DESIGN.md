---
name: Cobalt Trust
colors:
  surface: '#faf8ff'
  surface-dim: '#d2d9f4'
  surface-bright: '#faf8ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f2f3ff'
  surface-container: '#eaedff'
  surface-container-high: '#e2e7ff'
  surface-container-highest: '#dae2fd'
  on-surface: '#131b2e'
  on-surface-variant: '#434655'
  inverse-surface: '#283044'
  inverse-on-surface: '#eef0ff'
  outline: '#737686'
  outline-variant: '#c3c6d7'
  surface-tint: '#0053db'
  primary: '#004ac6'
  on-primary: '#ffffff'
  primary-container: '#2563eb'
  on-primary-container: '#eeefff'
  inverse-primary: '#b4c5ff'
  secondary: '#006c49'
  on-secondary: '#ffffff'
  secondary-container: '#6cf8bb'
  on-secondary-container: '#00714d'
  tertiary: '#784b00'
  on-tertiary: '#ffffff'
  tertiary-container: '#996100'
  on-tertiary-container: '#ffeedd'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#dbe1ff'
  primary-fixed-dim: '#b4c5ff'
  on-primary-fixed: '#00174b'
  on-primary-fixed-variant: '#003ea8'
  secondary-fixed: '#6ffbbe'
  secondary-fixed-dim: '#4edea3'
  on-secondary-fixed: '#002113'
  on-secondary-fixed-variant: '#005236'
  tertiary-fixed: '#ffddb8'
  tertiary-fixed-dim: '#ffb95f'
  on-tertiary-fixed: '#2a1700'
  on-tertiary-fixed-variant: '#653e00'
  background: '#faf8ff'
  on-background: '#131b2e'
  surface-variant: '#dae2fd'
typography:
  display-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 40px
    fontWeight: '700'
    lineHeight: 48px
    letterSpacing: -0.02em
  display-lg-mobile:
    fontFamily: Plus Jakarta Sans
    fontSize: 32px
    fontWeight: '700'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 28px
    fontWeight: '600'
    lineHeight: 36px
    letterSpacing: -0.015em
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
  title-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 22px
  body-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
  label-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 14px
    fontWeight: '600'
    lineHeight: 20px
  label-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 12px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: 0.02em
  label-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.03em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  margin: 1.5rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
---

## Brand & Style

This design system is built for BUDDY, an enterprise AI security, HR operations, and facial recognition attendance platform. It serves HR administrators, security personnel, and employees interacting with daily check-in kiosks and operational dashboards.

The interface evokes **calm authority, operational clarity, and high trust**. By pairing a clean **Corporate / Modern** foundation with **Minimalism**, the UI eliminates visual noise so critical biometric statuses, attendance logs, and security alerts are immediately scannable.

## Colors

The palette is anchored in a high-trust light mode that prioritizes legibility and instant status recognition:

- **Canvas & Surfaces:** Use cool slate-tinted `#F8FAFC` for the primary application canvas and crisp `#FFFFFF` for elevated cards, modals, and data panels.
- **Text & Borders:** Deep navy-slate (`#0F172A`) serves as the primary ink for headings and body copy, paired with muted slate tones for secondary metadata. Subtle `1px` borders in `#E2E8F0` define structural boundaries without heavy visual weight.
- **Primary (`#2563EB`):** Electric cobalt/indigo drives primary actions, active navigation states, and focus rings.
- **Semantic Statuses:** Emerald green (`#10B981`) indicates verified identity and "Come In" attendance status. Amber (`#F59E0B`) signals "Waiting" or pending verification states.

## Typography

**Plus Jakarta Sans** is used across all typographic roles to balance geometric precision with approachable, human warmth.

- **Hierarchy:** Use `display-lg` (scaling down to `display-lg-mobile` on viewports under `640px`) for kiosk welcome screens and primary dashboard KPIs.
- **Operational Data:** `body-md` (`14px`) is the workhorse for attendance tables, HR records, and activity logs. Apply tabular numerals (`font-variant-numeric: tabular-nums`) on timestamps, confidence scores, and employee IDs to keep columns aligned.
- **Labels:** Use `label-md` and `label-sm` with subtle positive tracking for status badges, table headers, and form labels.

## Layout & Spacing

This design system uses a **12-column fluid grid** on desktop (`>= 1024px`) with `1rem` (`16px`) gutters and `1.5rem` (`24px`) outer margins, allowing dense HR tables and live camera feeds to scale cleanly across widescreen monitors.

- **Tablet (`640px – 1023px`):** Reflows to an 8-column grid, stacking secondary sidebars below primary operational views.
- **Mobile (`< 640px`):** Collapses to a 4-column grid with `1rem` outer margins. Multi-column metric cards stack vertically with `space-md` (`1rem`) gaps.
- **Component Rhythm:** Use `space-sm` (`0.5rem`) for tight groupings (icon-to-label, badge clusters), `space-md` (`1rem`) for standard card padding on compact views, and `space-lg` (`1.5rem`) for generous card interiors and section separation.

## Elevation & Depth

Hierarchy is established primarily through **tonal separation** and **low-contrast outlines** rather than heavy drop shadows:

- **Base & Surface:** Crisp `#FFFFFF` cards sit directly on the `#F8FAFC` slate canvas, framed by a `1px solid #E2E8F0` border.
- **Floating Elements:** Dropdowns, popovers, and modal dialogs use a subtle ambient shadow (`0 10px 25px -5px rgba(15, 23, 42, 0.08), 0 4px 10px -2px rgba(15, 23, 42, 0.04)`) paired with the `1px` `#E2E8F0` border to lift cleanly above the workspace.

## Shapes

A consistent **8px (`0.5rem`)** base radius (`roundedness: 2`) softens the enterprise interface without sacrificing structural precision.

- **Standard Controls & Cards:** Buttons, input fields, and data cards use `0.5rem` (`8px`) corners.
- **Nested Elements:** Inner containers, such as camera feed viewports or nested list items, step down to `0.375rem` (`6px`) or `0.25rem` (`4px`) to maintain concentric visual balance.
- **Status Chips:** Recognition badges ("Come In", "Waiting") use full pill rounding (`9999px`) to distinguish live status indicators from interactive buttons.

## Components

- **Buttons:** Primary actions use `#2563EB` fill with `#FFFFFF` text, `0.5rem` radius, and `label-lg` typography. Secondary actions use `#FFFFFF` fill with a `1px solid #E2E8F0` border and `#0F172A` text.
- **Status Chips:** Pill-shaped badges with `label-sm` uppercase or title-case text. "Come In" / Recognized uses a soft emerald tint (`#10B981` at 12% opacity) with `#047857` text; "Waiting" uses a soft amber tint (`#F59E0B` at 12% opacity) with `#B45309` text.
- **Cards:** `#FFFFFF` background, `1px solid #E2E8F0` border, `0.5rem` radius, and `space-lg` (`1.5rem`) internal padding.
- **Input Fields:** `0.5rem` radius, `#FFFFFF` background, `1px solid #E2E8F0` border, transitioning to a `2px` `#2563EB` focus ring on active input.
- **Lists & Attendance Rows:** Separated by `1px solid #E2E8F0` horizontal dividers with `space-md` vertical padding and hover states tinted `#F8FAFC`.
- **Checkboxes & Radio Buttons:** `1px solid #E2E8F0` border in rest state, filling with `#2563EB` and crisp white check/dot indicators when selected.
- **Biometric Camera Frame:** Dedicated `16:9` or `4:3` container with `0.5rem` radius, `1px solid #E2E8F0` outer frame, and a live bounding-box overlay colored `#10B981` upon recognition or `#F59E0B` while scanning.