/*
 * While someone speaks to GleamSuite nothing else here makes a sound: it would be heard along with them, and an iPhone
 * has to be told that the microphone may be used before it is.
 */
type Hears = (busy: boolean) => void;
const all = new Set<Hears>();
export const micIs = (busy: boolean) => all.forEach((fn) => fn(busy));
export const onMic = (fn: Hears) => void all.add(fn);
