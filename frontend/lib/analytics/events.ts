/**
 * The product-analytics events the browser may send, mirrored from the
 * server's catalogue (backend/src/utils/analytics/catalogue.ts, client
 * events only). The server refuses anything else. A property is a number,
 * a boolean or one of a fixed list of words: never free text.
 * backend services/analytics/__checks__/analytics-catalogue.check.ts fails
 * when this list and the server's differ. No imports: the check reads it.
 */

export const CLIENT_EVENTS = {
  app_opened: {},
  invite_link_copied: { role: ['guest', 'producer'] },
} as const;

export type ClientEvent = keyof typeof CLIENT_EVENTS;

type ValueOf<S> = S extends 'number' ? number : S extends 'boolean' ? boolean : S extends readonly (infer U)[] ? U : never;

export type ClientEventProps<E extends ClientEvent> = { -readonly [K in keyof (typeof CLIENT_EVENTS)[E]]: ValueOf<(typeof CLIENT_EVENTS)[E][K]> };
