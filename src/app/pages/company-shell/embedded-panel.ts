import { InjectionToken } from '@angular/core';

/** Provided (true) by a page that hosts the Leads or Cold calls page only for
 * its details sidebar (e.g. the pipeline). The hosted page then skips its own
 * list, filters and URL handling, shows nothing but the sidebar and tells the
 * host when it closes or changes something. */
export const EMBEDDED_PANEL = new InjectionToken<boolean>('EMBEDDED_PANEL');
