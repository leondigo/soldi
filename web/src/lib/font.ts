// Which font the app actually ended up with (see --font-core in app.css).
//
// The Helvetica Rounded files are the owner's licence and never published, so
// other installs use a font already on the device: Helvetica Rounded or SF Pro
// Rounded if there, else Arial Rounded MT Bold (Macs, PCs with Office). Arial
// Rounded runs wide, so when it is the one in use the app tightens the letter
// spacing a little. CSS can't ask "which font in the list won?", hence this check.

/** Is a font with this name installed and visible to the page? It is if text set
 *  in it measures differently from the browser's own generic fonts. */
export function hasLocalFont(family: string): boolean {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return false;
  const probe = 'mmmmmmmmmmlli1WQ@#rounded';
  const width = (stack: string) => {
    ctx.font = `700 72px ${stack}`;
    return ctx.measureText(probe).width;
  };
  return ['monospace', 'serif', 'sans-serif'].some((generic) => width(`"${family}", ${generic}`) !== width(generic));
}

/** Did the app's own Helvetica Rounded files load (the owner's build)? */
function bundledHelveticaLoaded(): boolean {
  for (const face of document.fonts) {
    if (face.family.replace(/["']/g, '') === 'Helvetica Rounded' && face.status === 'loaded') return true;
  }
  return false;
}

/** The fonts that win over Arial Rounded, as the page can see them. `ui-rounded`
 *  is how Safari names SF Pro Rounded on Apple devices. */
const PREFERRED = ['Helvetica Rounded LT Std', 'Helvetica Rounded', 'SF Pro Rounded', 'ui-rounded'];

export function usesArialRounded(preferred: string[] = PREFERRED): boolean {
  if (bundledHelveticaLoaded()) return false;
  if (preferred.some(hasLocalFont)) return false;
  return hasLocalFont('Arial Rounded MT Bold');
}

/** Run once at start-up: after the app's own fonts have loaded or failed. */
export function markFallbackFont(): void {
  document.fonts.ready.then(() => {
    document.documentElement.classList.toggle('font-arial-rounded', usesArialRounded());
  });
}
