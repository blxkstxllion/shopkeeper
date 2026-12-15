/** True only in the `vite build --mode android` bundle (see vite.config.ts). Covers the
 * handful of places that need a runtime check rather than a build-time module swap -
 * e.g. deciding whether to start the reminder-polling runtime or register notification
 * handling. Most code shouldn't need this at all: the @/api/* alias swap means feature
 * components and most of the api/*.ts surface never need to know which edition they're
 * running under. */
export const isAndroidEdition = import.meta.env.VITE_EDITION === 'android'

/** True for either local edition (desktop Offline Edition or this Android one) - no
 * server, no internet required, single owner. Several existing `VITE_EDITION ===
 * 'offline'` checks across the codebase (App.tsx, useOnlineStatus.ts, navigation.ts,
 * SettingsPage.tsx, tourSteps.ts, api-client.ts) mean "is this a local-only build", not
 * specifically "is this the desktop one" - prefer this constant over adding a second OR
 * condition at each of those call sites as Android wiring reaches them. */
export const isLocalEdition = import.meta.env.VITE_EDITION === 'offline' || isAndroidEdition
