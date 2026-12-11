import Constants from 'expo-constants';

import type { Role } from './types';

// One codebase, three builds (APP_VARIANT in app.config.js / eas.json):
//   - unset      -> 'all': today's combined app, passenger + service provider (unchanged workflow)
//   - passenger  -> "MTUK Nagar Ride": passenger-only app
//   - driver     -> "MTUK Captain": service-provider-only app
export type AppVariant = 'all' | Role;

const raw = (Constants.expoConfig?.extra as { appVariant?: string } | undefined)?.appVariant;

export const appVariant: AppVariant = raw === 'passenger' || raw === 'driver' ? raw : 'all';

// The only role this build serves, or null when it serves both.
export const variantRole: Role | null = appVariant === 'all' ? null : appVariant;

export const isCaptainApp = appVariant === 'driver';

export const appName = isCaptainApp ? 'MTUK Captain' : 'MTUK Nagar Ride';

export const PASSENGER_PACKAGE = 'com.mohdanas786.eride';
export const CAPTAIN_PACKAGE = 'com.mohdanas786.eride.captain';

// Can an account with this role use this build?
export function roleAllowed(role: Role): boolean {
  return variantRole === null || variantRole === role;
}

// Play Store page of the app that serves the given role.
export function storeUrlFor(role: Role): string {
  const id = role === 'driver' ? CAPTAIN_PACKAGE : PASSENGER_PACKAGE;
  return `https://play.google.com/store/apps/details?id=${id}`;
}
