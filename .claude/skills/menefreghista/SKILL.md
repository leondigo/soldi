---
name: menefreghista
description: Apply the Menefreghista aesthetic — an RYB primary triad, one rounded bold typeface, thick black borders, hard zero-blur cartoon shadows, no cards. Use when styling or restyling any UI, component, page, deck or document in this house style, or when asked to "make it look menefreghista".
---

# Menefreghista

An aesthetic direction, not a component library. *Menefreghista* means couldn't-care-less: the
surface looks careless — three shouting primaries, a rounded cartoon font, borders far too
thick, shadows with no blur — and the machine underneath is exact. Careless look, careful
behaviour. If a result feels sloppy rather than deliberate, it has missed.

## How to use this skill

1. **Read `direction.md` first.** It is the actual system: the colour, type, shape,
   interaction and layout rules. They are prescriptive — follow them literally, especially
   the prohibitions, which are what hold the look together.
2. **Install the tokens.** Copy `menefreghista.css` and `fonts/` into the project (e.g.
   `src/styles/` and `public/fonts/`), fix the two `@font-face` `url()` paths to match
   where the fonts landed, and import the stylesheet once at the app root. Every rule in
   `direction.md` has a `var(--*)` token in that file.
3. **Adapt, don't paste.** `components.md` documents eight primitives with their exact
   geometry and their React source. Reimplement them in whatever the project already uses —
   Vue, Svelte, Tailwind, plain CSS, SwiftUI. Match the *numbers*; ignore the React.
   `example.html` is the same eight in plain HTML/CSS with no framework — open it in a
   browser to see the intended result, and use it as the port target for non-React stacks.
4. **Follow the host codebase's conventions** for file layout, naming and state. This skill
   governs how things look and feel, nothing else.

## Applying it to an existing project

Work outside-in and stop early rather than converting everything:

- **Typeface and colour first.** Swapping to Helvetica Rounded and cutting the palette down
  to the triad plus black/white/grey does most of the visual work on its own.
- **Then strip.** This system removes more than it adds. Delete card containers, soft grey
  shadows, gradients, tints, blur/glass, borders that are not black, and fade transitions.
  A screen that looks *emptier* after conversion is converting correctly.
- **Then the primitives** — buttons, tabs, inputs, dialogs — from `components.md`.
- **Leave data-dense areas calmer.** Tables, charts and settings keep black as their only
  interaction colour and use the primaries sparingly, or not at all.

## Hard rules, worth repeating

- Colour at **full strength or not at all** — never a tint, an alpha, or a gradient.
- **One primary in play per screen.** Black is the interaction colour, not a hue.
- **Red is rationed** to the single "do it" action and to over-limit states.
- **No cards.** Group with spacing, never with a bordered padded box.
- **Every shadow is hard, black, offset, zero blur.** The only soft shadow is under photography.
- **Radii are un-gridded** (5/8/10/12/14/18/28/999) — copy them, don't round them to a 4px grid.
- **UI text is lowercase**, tracking is tight, and there are no exclamation marks anywhere.
- **No blur, no glass, no fade-ins, no springs, no parallax, no page transitions.**

## Licensing note

Helvetica Rounded LT Std is a **licensed commercial typeface**. The WOFF/WOFF2 files here are
included for the owner's own projects. If the work ships somewhere that licence does not
cover, keep every other rule and substitute another heavy rounded geometric sans — the
`--font-core` fallback stack already degrades to Helvetica/Arial.
