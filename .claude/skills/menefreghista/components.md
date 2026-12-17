# The eight primitives

These are the only components the system defines — the ones where getting the border, shadow
and press behaviour right by hand is fiddly. Everything else (layout, data display,
navigation beyond tabs) you compose straight from the tokens.

**Reimplement these in whatever the host project uses.** The React below is reference, not a
dependency — what matters is the geometry, the state behaviour and the exact numbers. Every
value resolves from `menefreghista.css`.

---

## Shared behaviour

Two interaction patterns cover almost everything:

**Framed things** (`cartoon` buttons, CloseButton, `framed` Modal) — white fill, a thick black
border (**4px** on `cartoon`, **3px** on CloseButton and `framed` Modal), hard offset shadow:

| state | transform | shadow |
| --- | --- | --- |
| rest | none | `2px 2px 0` |
| hover | `translate(-2px,-2px)` | `6px 6px 0` |
| press | `translate(0,0)` | `2px 2px 0` |

Transition `transform .15s, box-shadow .15s`. The lift and the deeper shadow must move
together — the object is rising off the page, so the shadow grows as it lifts.

**Flat things** (default/primary buttons, tabs, icon buttons) — no border, no shadow; hover
darkens the fill one step (`#f4f4f5→#e4e4e7`, `#0a0a0a→#2a2a2a`) over `.18s ease`. No
transforms, no opacity fades.

---

## Button

Five variants. `cartoon` is the brand voice; the other four are the working clothes.

- **`default`** — grey `#f4f4f5` fill, body text, 8px radius. The everyday button.
- **`primary`** — near-black `#0a0a0a` fill, white text, 8px radius. One per view.
- **`danger`** — grey fill, red text, 1.5px red border, 8px radius.
- **`linklike`** — no fill, no padding box, muted text, `.82rem`; darkens to body on hover.
- **`cartoon`** — white fill, **4px** black border, **18px** radius, hard shadow, lowercase,
  and the full lift/press behaviour. This is the one that carries the aesthetic; use it for
  moments, not for form footers.

Sizes: `sm` `.4rem/.55rem` at `.82rem` · `md` `.5rem/.85rem` at `.85rem` · `lg`
`.65rem/1rem` at `1rem`. Disabled is `opacity:.35` and a default cursor — never a greyed
fill. Font weight 600 throughout; `cartoon` inherits the font's own weight.

## IconButton

A bare glyph in a **pill** (`999px`) hit area, `1.3rem`, `.35rem/.55rem` padding.
Transparent at rest with muted text; on hover the pill fills grey and the glyph goes to body
colour. Takes `title` (also used as `aria-label` — required, since there is no visible
text) and `spin` for a pending state, which is the only looping animation allowed.

## CloseButton

A framed thing, label `close` (lowercase, never an ✕ glyph unless space is genuinely gone),
`.5rem/.8rem`, 3px black border, **10px** radius, full lift/press. `sticky` pins it to the
top of a scrolling panel. Its own label is the affordance — it does not need an icon.

## Tabs

**The system's primary chrome.** Full-bleed row of equal-width tabs: inactive tabs form one
contiguous near-black stripe, the active tab is knocked out to white so it reads as the sheet
below coming through. The clever part is the corners: the tab *before* the active one rounds
its bottom-**right** by 14px and the tab *after* rounds its bottom-**left** — the corner
belongs to the black neighbour, not to the active tab, so the white tab appears to sit in a
notch. At the ends of the row the active tab rounds its own outer corner instead.

Labels are lowercase, weight 800, `clamp(.95rem, 2.4vw, 1.15rem)`, tracking `-.01em`,
padding `.7rem .5rem .85rem`. Optional `actions` slot holds IconButtons at the right.

**This bar is the header.** No logo, no title, no breadcrumb above it. Resist adding one.

## Field

Label above control. The label is a `.78rem` muted micro-label; `hint` appears in
parentheses beside it; `error` renders red below. `row` lays label and control inline for
checkboxes.

Exports a **`FieldControl` style object** which must be applied to the actual `input` /
`select` / `textarea` — the wrapper does not style its children. That object is
white fill, **1.5px grey border**, 8px radius, `.5rem/.6rem`, `.9rem`. Form controls and
tables are **the only place in the system where a thin grey border is allowed**.

## Tag

Small pill, `.7rem`, `.1rem/.4rem`, 5px radius, weight 600. The background stays neutral
grey and the **tone lives in the text colour** — a tag is never a filled colour chip.
Tones: `neutral` (default) · `info` · `good` · `warn` · `bad`. All five are contrast-checked
against the grey track; if you add a tone, check it too.

## ProgressBar

12px pill track, grey fill, 1.5px hairline border, black bar. `pct` clamps to 0–100; `over`
turns the fill red for past-the-limit states. No label, no percentage text, no stripes, no
animation on the fill beyond the `.4s linear` width transition.

## Modal / ModalActions

Two treatments, and the choice is editorial:

- **`sheet`** — the quiet one. 1.5px black frame, 14px radius, no shadow, `rgba(0,0,0,.4)`
  backdrop. For forms and anything read carefully.
- **`framed`** — the loud one. 3px black border, 18px radius, hard `4px 4px 0` shadow, and
  **no backdrop dimming at all** — the page stays fully legible behind it. For brand moments.

Both cap at `90vh` with internal scroll, default `max-width:420px`, and close on backdrop
click. `ModalActions` is the footer row — flex, `.4rem` gap; push buttons right with a
`flex:1` spacer. Two equal ways out, phrased as verbs, never "OK/Cancel".

---

# Reference source

## Button

```jsx
import React from "react";

const base = {
  fontFamily: "var(--font-core)",
  fontWeight: 600,
  cursor: "pointer",
  border: "none",
  textAlign: "center",
};

const variants = {
  default: { background: "var(--surface-sunken)", color: "var(--text-body)", borderRadius: "var(--radius-sm)" },
  primary: { background: "var(--ink)", color: "var(--white)", borderRadius: "var(--radius-sm)" },
  danger: { background: "var(--surface-sunken)", color: "var(--bad)", border: "1.5px solid var(--bad)", borderRadius: "var(--radius-sm)" },
  linklike: { background: "none", color: "var(--text-muted)", padding: "0 0.2rem", fontSize: "var(--text-small)" },
  cartoon: {
    background: "var(--white)",
    color: "var(--black)",
    border: "var(--border-heaviest)",
    borderRadius: "var(--radius-xl)",
    boxShadow: "var(--shadow-lg)",
    textTransform: "lowercase",
    transition: "var(--transition-press)",
  },
};

const hovers = {
  default: { background: "#e4e4e7" },
  primary: { background: "#2a2a2a" },
  danger: { background: "var(--bad)", color: "var(--white)" },
  linklike: { color: "var(--text-body)" },
  cartoon: { transform: "var(--lift-hover)", boxShadow: "var(--shadow-hover)" },
};

const sizes = {
  sm: { padding: "0.4rem 0.55rem", fontSize: "var(--text-small)" },
  md: { padding: "0.5rem 0.85rem", fontSize: "0.85rem" },
  lg: { padding: "0.65rem 1rem", fontSize: "var(--text-md)" },
};

export function Button({ variant = "default", size = "md", disabled, children, style, ...rest }) {
  const [hover, setHover] = React.useState(false);
  const [press, setPress] = React.useState(false);
  const cartoon = variant === "cartoon";
  return (
    <button
      disabled={disabled}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => { setHover(false); setPress(false); }}
      onMouseDown={() => setPress(true)}
      onMouseUp={() => setPress(false)}
      style={{
        ...base,
        ...(variant === "linklike" ? {} : sizes[size]),
        ...variants[variant],
        ...(hover && !disabled ? hovers[variant] : null),
        ...(press && cartoon ? { transform: "var(--press)", boxShadow: "var(--shadow-sm)" } : null),
        ...(disabled ? { opacity: 0.35, cursor: "default" } : null),
        ...style,
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
```

## IconButton

```jsx
import React from "react";

export function IconButton({ children, spin, title, style, ...rest }) {
  const [hover, setHover] = React.useState(false);
  return (
    <button
      title={title}
      aria-label={title}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        background: hover ? "var(--surface-sunken)" : "transparent",
        border: "none",
        color: hover ? "var(--text-body)" : "var(--text-muted)",
        fontFamily: "var(--font-core)",
        fontSize: "1.3rem",
        lineHeight: 1,
        padding: "0.35rem 0.55rem",
        borderRadius: "var(--radius-pill)",
        cursor: "pointer",
        animation: spin ? "ds-spin 1s linear infinite" : undefined,
        ...style,
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
```

## CloseButton

```jsx
import React from "react";

export function CloseButton({ label = "close", sticky, style, ...rest }) {
  const [hover, setHover] = React.useState(false);
  const [press, setPress] = React.useState(false);
  return (
    <button
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => { setHover(false); setPress(false); }}
      onMouseDown={() => setPress(true)}
      onMouseUp={() => setPress(false)}
      style={{
        fontFamily: "var(--font-core)",
        padding: "0.5rem 0.8rem",
        background: "var(--white)",
        color: "var(--black)",
        border: "var(--border-heavy)",
        boxShadow: press ? "var(--shadow-sm)" : hover ? "var(--shadow-hover)" : "var(--shadow-sm)",
        borderRadius: "var(--radius-md)",
        transform: press ? "var(--press)" : hover ? "var(--lift-hover)" : "none",
        transition: "var(--transition-press)",
        cursor: "pointer",
        justifySelf: "end",
        ...(sticky ? { position: "sticky", top: "0.2rem", zIndex: 2 } : null),
        ...style,
      }}
      {...rest}
    >
      {label}
    </button>
  );
}
```

## Tabs

```jsx
import React from "react";

/** Folder tabs — the system's primary chrome. Inactive tabs are a contiguous black
 *  stripe; the active tab is white (it blends into the sheet) and its black neighbours
 *  round their near corner outward — the corner belongs to the neighbour, not to the
 *  active tab. Full-bleed: this bar IS the header, there is no title above it. */
export function Tabs({ tabs, value, onChange, actions, style }) {
  const activeIndex = tabs.findIndex((t) => t.id === value);
  return (
    <div style={{ display: "flex", alignItems: "stretch", gap: 0, ...style }}>
      <div style={{ display: "flex", flex: 1, gap: 0 }}>
        {tabs.map((t, i) => {
          const active = i === activeIndex;
          const beforeActive = i === activeIndex - 1;
          const afterActive = i === activeIndex + 1;
          return (
            <Tab
              key={t.id}
              active={active}
              radius={{
                borderBottomLeftRadius: active && i === 0 ? "var(--radius-lg)" : afterActive ? "var(--radius-lg)" : 0,
                borderBottomRightRadius: active && i === tabs.length - 1 ? "var(--radius-lg)" : beforeActive ? "var(--radius-lg)" : 0,
              }}
              onClick={() => onChange && onChange(t.id)}
            >
              {t.label}
            </Tab>
          );
        })}
      </div>
      {actions ? (
        <div style={{ display: "flex", gap: "0.25rem", alignItems: "center", paddingRight: "0.5rem" }}>{actions}</div>
      ) : null}
    </div>
  );
}

function Tab({ active, radius, children, onClick }) {
  const [hover, setHover] = React.useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        flex: 1,
        textAlign: "center",
        background: active ? "var(--white)" : hover ? "#2a2a2a" : "var(--ink)",
        color: active ? "var(--text-body)" : "var(--white)",
        border: "none",
        padding: "0.7rem 0.5rem 0.85rem",
        fontFamily: "var(--font-core)",
        fontSize: "clamp(0.95rem, 2.4vw, 1.15rem)",
        fontWeight: "var(--weight-black)",
        letterSpacing: "-0.01em",
        textTransform: "lowercase",
        cursor: "pointer",
        ...radius,
      }}
    >
      {children}
    </button>
  );
}
```

## Field

```jsx
import React from "react";

export const FieldControl = {
  background: "var(--white)",
  color: "var(--text-body)",
  border: "var(--border-thin)",
  borderRadius: "var(--radius-sm)",
  padding: "0.5rem 0.6rem",
  fontSize: "var(--text-body-size)",
  fontFamily: "var(--font-core)",
};

/** Label above control, grey micro-label, hairline-bordered input. The only place
 *  in the system where a thin grey border is allowed. */
export function Field({ label, hint, error, row, children, style }) {
  return (
    <label
      style={{
        display: "flex",
        flexDirection: row ? "row" : "column",
        alignItems: row ? "center" : "stretch",
        gap: row ? "0.4rem" : "0.25rem",
        marginBottom: "0.75rem",
        fontFamily: "var(--font-core)",
        fontSize: "0.78rem",
        color: "var(--text-muted)",
        ...style,
      }}
    >
      <span>
        {label}
        {hint ? <span style={{ color: "var(--text-muted)" }}> ({hint})</span> : null}
      </span>
      {children}
      {error ? <span style={{ color: "var(--bad)", fontSize: "0.8rem" }}>{error}</span> : null}
    </label>
  );
}
```

## Tag

```jsx
import React from "react";

const TONES = {
  neutral: "var(--grey-600)",
  info: "var(--blue)",
  good: "var(--good)",
  warn: "var(--warn)",
  bad: "var(--bad)",
};

/** Small grey pill with coloured text. The tag is never a filled colour chip —
 *  the background stays neutral and the tone lives in the label. */
export function Tag({ children, tone = "neutral", style }) {
  return (
    <span
      style={{
        fontFamily: "var(--font-core)",
        fontSize: "0.7rem",
        padding: "0.1rem 0.4rem",
        borderRadius: "var(--radius-xs)",
        background: "var(--surface-sunken)",
        color: TONES[tone] || TONES.neutral,
        fontWeight: 600,
        ...style,
      }}
    >
      {children}
    </span>
  );
}
```

## ProgressBar

```jsx
import React from "react";

/** Thin pill progress bar with a hairline border and a black fill. */
export function ProgressBar({ pct = 0, over, style }) {
  return (
    <div style={{ height: 12, background: "var(--surface-sunken)", border: "var(--border-thin)", borderRadius: "var(--radius-pill)", overflow: "hidden", ...style }}>
      <div style={{ height: "100%", width: `${Math.max(0, Math.min(100, pct))}%`, background: over ? "var(--bad)" : "var(--ink)" }} />
    </div>
  );
}
```

## Modal

```jsx
import React from "react";

/** Two dialog treatments:
 *  - `sheet`: quiet — 1.5px black frame, 14px radius, dimmed backdrop. For forms
 *    and anything the user will read carefully.
 *  - `framed`: loud — 3px black frame, big radius, hard cartoon shadow, and NO
 *    dimmed backdrop, so the page stays legible behind it. For brand moments. */
export function Modal({ children, title, variant = "sheet", width = 420, onClose, style }) {
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 50,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1rem",
        background: variant === "sheet" ? "rgba(0,0,0,0.4)" : "transparent",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "var(--white)",
          color: "var(--text-body)",
          fontFamily: "var(--font-core)",
          border: variant === "sheet" ? "1.5px solid var(--ink)" : "var(--border-heavy)",
          borderRadius: variant === "sheet" ? "var(--radius-lg)" : "var(--radius-xl)",
          boxShadow: variant === "sheet" ? "none" : "var(--shadow-lg)",
          padding: variant === "sheet" ? "1.25rem" : "1.1rem 1.25rem 1.25rem",
          width: "100%",
          maxWidth: width,
          maxHeight: "90vh",
          overflowY: "auto",
          ...style,
        }}
      >
        {title ? <h2 style={{ margin: "0 0 1rem", fontSize: "1.1rem", fontWeight: "var(--weight-black)" }}>{title}</h2> : null}
        {children}
      </div>
    </div>
  );
}

/** Right-aligned action row for a Modal footer. */
export function ModalActions({ children }) {
  return <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", alignItems: "center", marginTop: "0.5rem" }}>{children}</div>;
}
```
