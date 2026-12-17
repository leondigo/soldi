// Which tour is playing, and which step. One shared state so anything can start
// a tour (Help page, the `?` key, later the Getting started checklist) and the
// overlay in App.svelte plays it.
import { tourById, type Tour } from './tours';

export const tour = $state<{ current: Tour | null; step: number }>({ current: null, step: 0 });

export function startTour(id: string) {
  const t = tourById(id);
  if (!t) return;
  tour.current = t;
  tour.step = 0;
}

export function nextStep() {
  if (!tour.current) return;
  if (tour.step < tour.current.steps.length - 1) tour.step += 1;
  else endTour();
}

export function prevStep() {
  if (tour.step > 0) tour.step -= 1;
}

export function endTour() {
  tour.current = null;
  tour.step = 0;
}
