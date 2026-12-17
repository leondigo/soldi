# Menefreghista — the direction

*Menefreghista* — couldn't-care-less. An aesthetic direction, not a product skin.

The whole idea is one tension: it **looks** like it doesn't care — three shouting primaries, a rounded cartoon font, borders far too thick, shadows with no blur at all — and then it behaves with complete precision. Careless surface, careful machine. If something you build here feels sloppy rather than deliberate, it has missed.

Three primaries. One rounded typeface. Black, white, one grey. As few elements as the screen can survive with. No cards. No borders except thick black ones. Buttons wear a cartoon drop shadow.

This direction defines **no imagery, no icon set and no logo** — on purpose. Those are the parts each project brings itself. What is here is the part that transfers.

Every value below exists as a CSS custom property in `menefreghista.css`.

---

## COLOUR

**A literal RYB triad and nothing else:** red `#FE2712`, blue `#0247FE`, yellow `#FEFE33`. Secondaries exist only as mixes of those: purple `#8601AF` (red+blue), green `#66B032` (blue+yellow), orange `#FB9902` (yellow+red). Everything else is black, white, and one grey ramp.

The rules that matter more than the hexes:

- **Full strength or nothing.** Never a tint, never an alpha, never a gradient — not once, anywhere.
- **One at a time.** A screen gets *one* primary in play. Six-colour compositions are a different design system.
- **Black is the interaction colour.** Not a hue. Buttons, focus, active states: black. This is what keeps three primaries from becoming a circus.
- **Red is rationed** to the single "do it" affordance on a screen, and to over-limit states. If two things on screen are red, one of them is wrong.
- **Backgrounds are flat white, or one flat primary.** No patterns, no textures, no noise, no photographic backdrops behind text.

*Optional flourish:* colour can be **rotated at random** — a hover or a page change picks a primary that isn't the previous one, so no two moments agree. It is characteristic, not compulsory; a project that picks one primary and keeps it is still fully in the system.

## TYPE

**One typeface: Helvetica Rounded LT Std**, shipped here as WOFF2 in two weights — Bold (700) and Black (800). There is no light weight and no regular; the system is heavy everywhere. Its rounded terminals are the reason everything else in the system is rounded.

- **Set tight and big.** Tracking `-0.03em` on display sizes. Headline figures want `clamp(2.6rem, 8vw, 5.5rem)` — genuinely large, not cautiously large.
- **UI is lowercase, always.** `home` · `close` · `done` · `previous`. Sentence case for prose, with no full stop on a one-liner.
- **UPPERCASE only for micro-labels** — `0.72rem` with `.06em` tracking. Nowhere else.
- **No exclamation marks.** Not in nudges, not in empty states, not in success messages.
- Content sits in a narrow centred measure (≈36ch desktop, 18ch mobile) so long lines never happen.

## SHAPE

- **Cards: there are none.** Blocks of content are held together by grid gap, not by a container. If you reach for a bordered, padded, shadowed box to group things, reach for spacing instead.
- **Borders are black and thick:** 4px for panels and for the `cartoon` button; 3px for other framed buttons, pills and the framed dialog. The only exception is a 1.5px grey hairline in form controls and tables.
- **Radii are generous and deliberately un-gridded:** 5, 8, 10, 12, 14, 18, 28px, plus 999px pills. **Copy these numbers; do not snap them to a 4px grid** — the slight irregularity is the point.
- **One shadow language: hard, black, offset, zero blur** — `2px 2px 0`, `3px 3px 0`, `4px 4px 0`, and `6px 6px 0` on hover. It is a cartoon shadow, matched to the rounded font. The single permitted soft shadow is under photography.
- **No blur, no glass, no transparency** — except a white `.8–.95` plate for something floating over content, and a black `.08–.12` wash for menu hover.

## INTERACTION

- **Hover lifts.** Framed things move `translate(-2px, -2px)` and deepen to the `6px 6px 0` shadow. Flat things darken one step. Nothing fades.
- **Press pushes in.** `translate(0, 0)` with the shadow collapsing to `2px 2px 0`. No ripples.
- **Four durations only:** `.1s linear`, `.15s` (press), `.18s ease` (colour), `.4s linear` (progress fill). No fade-ins, no springs, no parallax, no page transitions.
- Looping animation is essentially banned; a spinner on a genuinely pending action is the exception.

## LAYOUT

Full-bleed and pinned rather than columnar. Panes take the whole viewport; navigation bleeds past the page gutter; elements pin to viewport edges. The page gutter is `1.5rem`. Chrome is minimal to the point of rudeness — the tab bar *is* the header, with no logo or title above it.
