import { MediaQuery } from 'svelte/reactivity';

/** Max width for a viewport to be considered a mobile screen, in pixels */
export const MOBILE_BREAKPOINT = 600;

// TODO: make all callsites use a export const mobile = ... instead of having to instanciate their own
export const IsMobile = () => new MediaQuery(`max-width: ${MOBILE_BREAKPOINT}px`);
