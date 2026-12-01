/**
 * Keeps the app unlocked across the automatic reload that applies a new
 * version (service-worker update). Just before that reload — and only if the
 * app is currently unlocked — a one-time marker is written to sessionStorage
 * (wiped when the app is closed). On the next boot it is read once, deleted,
 * and honoured only if it is younger than RESUME_TTL_MS.
 */
const RESUME_KEY = 'paisa.resume';
const RESUME_TTL_MS = 10_000;

let unlocked = false;

export function setUnlockedForResume(value: boolean): void {
  unlocked = value;
}

export function markResumeIfUnlocked(): void {
  if (!unlocked) return;
  try {
    sessionStorage.setItem(RESUME_KEY, String(Date.now()));
  } catch {
    // Storage unavailable: the reload simply shows the lock screen.
  }
}

function consumeResumeMarker(): boolean {
  try {
    const raw = sessionStorage.getItem(RESUME_KEY);
    sessionStorage.removeItem(RESUME_KEY);
    if (!raw) return false;
    const age = Date.now() - Number(raw);
    return Number.isFinite(age) && age >= 0 && age < RESUME_TTL_MS;
  } catch {
    return false;
  }
}

/** Read once at module load (not in a React initializer, which StrictMode runs twice). */
export const resumedAfterUpdate = consumeResumeMarker();
