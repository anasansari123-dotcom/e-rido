import AsyncStorage from '@react-native-async-storage/async-storage';
import type { User } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import {
  acceptOpenRide,
  advanceServerRide,
  cancelServerRide,
  changeServerRideType,
  createRide,
  listMyRides,
  listOpenRides,
  getProvider,
  savePassenger,
  saveProvider,
  NO_INTERNET_MESSAGE,
  type BookedRide,
} from '../utils/api';
import { supabase } from '../utils/supabase';
import { roleAllowed, variantRole } from './app-variant';
import {
  canDriverAccept,
  driverCapacity,
  expireStaleRides,
  isDriverOpen,
  isPassengerOpen,
  isRideExpired,
  normalizePhone,
  type DriverCapacity,
} from './data';
import type { Account, PublicAccount, Ride, RideStatus, RideType, Role, SignupInput } from './types';
import { unregisterPushToken } from './push-notifications';
import { goOffline } from './share-location';

// v2: earlier builds cached sample accounts and rides under eride.v1; a new key leaves them behind.
const STORAGE_KEY = 'eride.v2';

type Persisted = {
  version: 1;
  accounts: Account[];
  sessionId: string | null;
  rides: Ride[];
  dismissed: Record<string, string[]>;
  online: boolean;
};

type State = Persisted & { ready: boolean };

type Result = { ok: true; pendingOtp?: boolean; pendingProfile?: boolean } | { ok: false; error: string };

type RideBooking = {
  pickup: string;
  pickupArea: string;
  pickupLat: number;
  pickupLng: number;
  drop: string;
  dropArea: string;
  dropLat: number;
  dropLng: number;
  rideType: RideType;
  seats: number;
};

type StoreValue = {
  ready: boolean;
  user: PublicAccount | null;
  online: boolean;
  passengerRides: Ride[];
  activePassengerRide: Ride | null;
  // Requests this driver can accept now (a sharing trip with free seats still gets sharing requests).
  incoming: Ride[];
  // The driver's first open trip; activeDriverRides has all of them (several on a sharing trip).
  activeDriverRide: Ride | null;
  activeDriverRides: Ride[];
  capacity: DriverCapacity;
  driverRides: Ride[];
  rideById: (id: string) => Ride | null;
  login: (email: string, password: string, role: Role) => Promise<Result>;
  sendEmailOtp: (email: string, kind?: 'login' | 'signup', role?: Role) => Promise<Result>;
  verifyEmailOtp: (email: string, code: string, role: Role, mode?: 'login' | 'signup') => Promise<Result>;
  signup: (input: SignupInput) => Promise<Result>;
  // Passenger edits their own name and mobile number (drivers change details through MTUK).
  updateProfile: (input: { name: string; phone: string }) => Promise<Result>;
  logout: () => void;
  bookRide: (input: RideBooking) => Promise<{ ok: true; ride: Ride } | { ok: false; error: string }>;
  acceptRide: (id: string) => Promise<Result>;
  declineRide: (id: string) => void;
  advanceRide: (id: string, otp?: string) => Promise<Result>;
  cancelRide: (id: string, reason?: string) => Promise<Result>;
  changeRideType: (id: string, rideType: RideType, seats: number) => Promise<Result>;
  refreshRides: () => Promise<Result>;
  setOnline: (value: boolean) => void;
};

const StoreContext = createContext<StoreValue | null>(null);

function fresh(): Persisted {
  return {
    version: 1,
    accounts: [],
    sessionId: null,
    rides: [],
    dismissed: {},
    online: true,
  };
}

function toPublic(account: Account): PublicAccount {
  const { password: _password, ...rest } = account;
  return rest;
}

function textMeta(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function profileFromUser(user: User): Account {
  const meta = user.user_metadata ?? {};
  return {
    id: user.id,
    name: textMeta(meta.name) || 'MTUK user',
    phone: textMeta(meta.phone),
    email: user.email ?? '',
    password: '',
    role: meta.role === 'driver' ? 'driver' : 'passenger',
    vehicleNumber: textMeta(meta.vehicle_number) || undefined,
    vehicleModel: textMeta(meta.vehicle_model) || undefined,
    verified: meta.verified === true,
  };
}

function isSignupIncomplete(user: User) {
  const meta = user.user_metadata ?? {};
  if (meta.signup_incomplete === true) return true;
  return textMeta(meta.name).trim().length < 2;
}

function bookedToRide(ride: BookedRide): Ride {
  return {
    id: ride.id,
    passengerId: ride.passengerId,
    passengerName: ride.passengerName,
    passengerPhone: ride.passengerPhone,
    driverId: ride.driverId,
    driverName: ride.driverName,
    driverPhone: ride.driverPhone,
    vehicleNumber: ride.vehicleNumber,
    vehicleModel: ride.vehicleModel,
    pickup: ride.pickup,
    pickupArea: ride.pickupArea,
    pickupLat: ride.pickupLat,
    pickupLng: ride.pickupLng,
    drop: ride.drop,
    dropArea: ride.dropArea,
    dropLat: ride.dropLat,
    dropLng: ride.dropLng,
    fare: ride.fare,
    promo: ride.promo || undefined,
    listFare: typeof ride.listFare === 'number' ? ride.listFare : undefined,
    distanceKm: ride.distanceKm,
    minutes: ride.minutes,
    rideType: ride.rideType === 'private' || ride.rideType === 'sharing' ? ride.rideType : undefined,
    seats: typeof ride.seats === 'number' && ride.seats > 0 ? ride.seats : undefined,
    status: ride.status as RideStatus,
    otp: ride.otp,
    createdAt: ride.createdAt,
    acceptedAt: ride.acceptedAt,
    arrivedAt: ride.arrivedAt,
    startedAt: ride.startedAt,
    completedAt: ride.completedAt,
    cancelledAt: ride.cancelledAt,
    updatedAt: ride.updatedAt,
  };
}

function mergeRides(local: Ride[], server: Ride[]) {
  if (server.length === 0) return expireStaleRides(local);
  const serverIds = new Set(server.map((ride) => ride.id));
  return expireStaleRides([...server, ...local.filter((ride) => !serverIds.has(ride.id))]);
}

async function withProviderStatus(account: Account): Promise<Account> {
  if (account.role !== 'driver') return account;
  const result = await getProvider();
  if (!result.ok || !result.data.provider) return { ...account, verified: false };
  const provider = result.data.provider;
  return {
    ...account,
    name: provider.name || account.name,
    phone: provider.phone || account.phone,
    vehicleNumber: provider.vehicle_number || account.vehicleNumber,
    vehicleModel: provider.vehicle_model || account.vehicleModel,
    verified: provider.verification_status === 'approved',
  };
}

function upsertAccount(accounts: Account[], account: Account) {
  const index = accounts.findIndex(
    (item) => item.id === account.id || item.email.toLowerCase() === account.email.toLowerCase(),
  );
  if (index === -1) return [...accounts, account];
  const next = accounts.slice();
  next[index] = { ...accounts[index], ...account, password: '' };
  return next;
}

function isNetworkMessage(text: string) {
  return (
    text.includes('network request failed') ||
    text.includes('failed to fetch') ||
    text.includes('fetch failed') ||
    text.includes('network error') ||
    text.includes('networkerror') ||
    text.includes('load failed') ||
    text.includes('timed out') ||
    text.includes('timeout') ||
    text.includes('aborted')
  );
}

// Runs a Supabase auth call; a thrown network error becomes a friendly message, not a crash.
async function guarded(run: () => Promise<Result>): Promise<Result> {
  try {
    return await run();
  } catch (error) {
    return { ok: false, error: authError(error instanceof Error ? error.message : '') };
  }
}

function authError(message: string) {
  const text = message.toLowerCase();
  if (!text.trim()) return 'Something went wrong. Please try again.';
  if (isNetworkMessage(text)) return NO_INTERNET_MESSAGE;
  if (text.includes('504') || text.includes('502') || text.includes('503') || text.includes('gateway')) {
    return 'The server is busy right now. Please try again in a moment.';
  }
  if (text.includes('invalid login')) return 'Email or password does not match.';
  if (text.includes('email not confirmed')) return 'Confirm your email first, then sign in.';
  if (text.includes('already registered')) return 'This email is already registered. Try signing in.';
  if (text.includes('rate limit')) {
    return 'Too many attempts. Please wait a while and try again.';
  }
  if (text.includes('signups not allowed')) {
    return 'No account found for this email. Create one first.';
  }
  if (text.includes('sending magic link') || text.includes('sending confirmation') || text.includes('error sending')) {
    return 'Email could not be sent. Check Gmail SMTP: sender must be your Gmail, and the password must be a 16-character App Password.';
  }
  if (text.includes('token has expired') || text.includes('otp_expired') || ((text.includes('invalid') || text.includes('expired')) && (text.includes('token') || text.includes('otp')))) {
    return 'That OTP is invalid or expired. Send a new one.';
  }
  if (text.includes('password')) return 'Use at least 6 characters.';
  return message;
}

function isPersisted(value: unknown): value is Persisted {
  if (!value || typeof value !== 'object') return false;
  const record = value as Persisted;
  return record.version === 1 && Array.isArray(record.accounts) && Array.isArray(record.rides);
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>({ ...fresh(), ready: false });
  const [openRequests, setOpenRequests] = useState<Ride[]>([]);
  const stateRef = useRef(state);
  const openRequestsRef = useRef(openRequests);

  useEffect(() => {
    openRequestsRef.current = openRequests;
  }, [openRequests]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    let alive = true;
    Promise.all([AsyncStorage.getItem(STORAGE_KEY), supabase.auth.getSession()])
      .then(([raw, sessionResult]) => {
        if (!alive) return;
        let base = fresh();
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (isPersisted(parsed)) {
            base = {
              ...parsed,
              rides: expireStaleRides(parsed.rides),
              dismissed: parsed.dismissed ?? {},
              online: parsed.online ?? true,
            };
          }
        }
        const sessionUser = sessionResult.data.session?.user;
        if (!sessionUser || isSignupIncomplete(sessionUser)) {
          setState({ ...base, sessionId: null, ready: true });
          return;
        }
        const account = profileFromUser(sessionUser);
        setState({
          ...base,
          accounts: upsertAccount(base.accounts, account),
          sessionId: account.id,
          ready: true,
        });
        if (account.role === 'passenger') {
          savePassenger({ name: account.name, phone: account.phone, email: account.email }).catch(() => {});
        }
        if (account.role === 'driver') {
          const persist = account.vehicleNumber
            ? saveProvider({
                name: account.name,
                phone: account.phone,
                email: account.email,
                vehicleNumber: account.vehicleNumber,
                vehicleModel: account.vehicleModel,
              })
            : Promise.resolve();
          persist
            .then(() => withProviderStatus(account))
            .then((next) => {
              if (!alive) return;
              setState((current) => ({
                ...current,
                accounts: upsertAccount(current.accounts, next),
                online: next.verified ? current.online : false,
              }));
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        if (alive) setState({ ...fresh(), ready: true });
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!state.ready) return;
    const { ready: _ready, ...persisted } = state;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(persisted)).catch(() => {});
  }, [state]);

  const user = useMemo(() => {
    const account = state.accounts.find((item) => item.id === state.sessionId);
    return account ? toPublic(account) : null;
  }, [state.accounts, state.sessionId]);

  const passengerRides = useMemo(() => {
    if (!user || user.role !== 'passenger') return [];
    return state.rides
      .filter((ride) => ride.passengerId === user.id || (!ride.passengerId && ride.passengerPhone === user.phone))
      .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  }, [state.rides, user]);

  const activePassengerRide = passengerRides.find((ride) => isPassengerOpen(ride.status) && !isRideExpired(ride)) ?? null;

  const driverRides = useMemo(() => {
    if (!user || user.role !== 'driver') return [];
    return state.rides
      .filter((ride) => ride.driverId === user.id || (!ride.driverId && ride.driverPhone === user.phone))
      .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  }, [state.rides, user]);

  const activeDriverRides = useMemo(
    () =>
      driverRides
        .filter((ride) => isDriverOpen(ride.status) && !isRideExpired(ride))
        // Oldest first: the order the passengers were picked up / will be dropped.
        .sort((a, b) => +new Date(a.acceptedAt ?? a.createdAt) - +new Date(b.acceptedAt ?? b.createdAt)),
    [driverRides],
  );
  const activeDriverRide = activeDriverRides[0] ?? null;
  const capacity = useMemo(() => driverCapacity(activeDriverRides), [activeDriverRides]);

  const incoming = useMemo(() => {
    if (!user || user.role !== 'driver' || !user.verified || !state.online) return [];
    const hidden = new Set(state.dismissed[user.phone] ?? []);
    return openRequests
      .filter((ride) => ride.status === 'requested' && !isRideExpired(ride) && !hidden.has(ride.id))
      .filter((ride) => canDriverAccept(ride, activeDriverRides))
      .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  }, [activeDriverRides, openRequests, state.dismissed, state.online, user]);

  useEffect(() => {
    // The passenger-only build never polls ride requests, even if a driver account is still signed in.
    if (!user || user.role !== 'driver' || !roleAllowed('driver') || !user.verified || !state.online) return;
    let stop = false;
    const load = () => {
      listOpenRides().then((result) => {
        if (stop || !result.ok) return;
        setOpenRequests(result.data.rides.map(bookedToRide));
      });
    };
    load();
    const timer = setInterval(load, 4000);
    const channel = supabase
      .channel(`open-rides-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rides' }, load)
      .subscribe();
    return () => {
      stop = true;
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [state.online, user]);

  useEffect(() => {
    if (!user) return;
    let stop = false;
    const load = () => {
      listMyRides().then((result) => {
        if (stop || !result.ok) return;
        const rides = result.data.rides.map(bookedToRide);
        setState((current) => ({ ...current, rides: mergeRides(current.rides, rides) }));
      });
    };
    load();
    const timer = setInterval(load, 4000);
    const channel = supabase
      .channel(`my-rides-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rides' }, load)
      .subscribe();
    return () => {
      stop = true;
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [user]);

  const rememberAccount = useCallback(async (account: Account) => {
    if (account.role === 'passenger') {
      await savePassenger({ name: account.name, phone: account.phone, email: account.email });
      return;
    }
    if (!account.vehicleNumber) return;
    await saveProvider({
      name: account.name,
      phone: account.phone,
      email: account.email,
      vehicleNumber: account.vehicleNumber,
      vehicleModel: account.vehicleModel,
    });
  }, []);

  const startSession = useCallback(async (user: User, role: Role): Promise<Result> => {
    const account = profileFromUser(user);
    if (account.role !== role) {
      await supabase.auth.signOut();
      return {
        ok: false,
        error: variantRole
          ? account.role === 'driver'
            ? 'This is a captain (service provider) account. Please sign in on the MTUK Captain app.'
            : 'This is a passenger account. Please sign in on the MTUK Nagar Ride app.'
          : account.role === 'driver'
            ? 'This email is registered as a service provider. Switch role and try again.'
            : 'This email is registered as a passenger. Switch role and try again.',
      };
    }
    await rememberAccount(account);
    const next = await withProviderStatus(account);
    setState((current) => ({
      ...current,
      accounts: upsertAccount(current.accounts, next),
      sessionId: next.id,
      online: next.role === 'driver' && !next.verified ? false : current.online,
    }));
    return { ok: true };
  }, [rememberAccount]);

  const login = useCallback((email: string, password: string, role: Role): Promise<Result> => guarded(async () => {
    const cleaned = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(cleaned)) return { ok: false, error: 'Enter a valid email.' };
    if (!password) return { ok: false, error: 'Enter your password.' };
    const { data, error } = await supabase.auth.signInWithPassword({ email: cleaned, password });
    if (error || !data.user) {
      return { ok: false, error: authError(error?.message ?? 'Could not sign in.') };
    }
    return startSession(data.user, role);
  }), [startSession]);

  const sendEmailOtp = useCallback((email: string, kind: 'login' | 'signup' = 'login', role?: Role): Promise<Result> => guarded(async () => {
    const cleaned = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(cleaned)) {
      return { ok: false, error: 'Enter a valid email.' };
    }
    const { error } = await supabase.auth.signInWithOtp({
      email: cleaned,
      options: {
        shouldCreateUser: kind === 'signup',
        data:
          kind === 'signup'
            ? { role: role === 'driver' ? 'driver' : 'passenger', signup_incomplete: true }
            : undefined,
      },
    });
    if (error) return { ok: false, error: authError(error.message) };
    return { ok: true, pendingOtp: true };
  }), []);

  const verifyEmailOtp = useCallback((email: string, code: string, role: Role, mode: 'login' | 'signup' = 'login'): Promise<Result> => guarded(async () => {
    const cleaned = email.trim().toLowerCase();
    const token = code.replace(/\s/g, '');
    if (!/^\d{6,8}$/.test(token)) {
      return { ok: false, error: 'Enter the OTP from your email.' };
    }

    const types = mode === 'signup' ? (['email', 'magiclink', 'signup'] as const) : (['email', 'magiclink'] as const);
    let lastMessage = 'Could not verify the OTP.';
    for (const type of types) {
      const { data, error } = await supabase.auth.verifyOtp({ email: cleaned, token, type });
      if (error?.message) lastMessage = error.message;
      if (error || !data.user) continue;
      if (mode === 'signup') {
        if (!isSignupIncomplete(data.user)) {
          await supabase.auth.signOut();
          return { ok: false, error: 'This email is already registered. Try signing in.' };
        }
        return { ok: true, pendingProfile: true };
      }
      return startSession(data.user, role);
    }
    return { ok: false, error: authError(lastMessage) };
  }), [startSession]);

  const signup = useCallback((input: SignupInput): Promise<Result> => guarded(async () => {
    const phone = normalizePhone(input.phone);
    const { data: current, error: currentError } = await supabase.auth.getUser();
    if (currentError || !current.user) {
      return { ok: false, error: 'Verify your email first, then create the account.' };
    }
    const { data, error } = await supabase.auth.updateUser({
      password: input.password.trim(),
      data: {
        name: input.name.trim().replace(/\s+/g, ' '),
        phone,
        role: input.role,
        vehicle_number: input.vehicleNumber?.trim().toUpperCase() ?? '',
        vehicle_model: input.vehicleModel?.trim() ?? '',
        signup_incomplete: false,
      },
    });
    if (error || !data.user) {
      return { ok: false, error: authError(error?.message ?? 'Could not create the account.') };
    }
    return startSession(data.user, input.role);
  }), [startSession]);

  const updateProfile = useCallback((input: { name: string; phone: string }): Promise<Result> => guarded(async () => {
    const session = stateRef.current.accounts.find((item) => item.id === stateRef.current.sessionId);
    if (!session) return { ok: false, error: 'Please sign in again.' };
    if (session.role !== 'passenger') {
      return { ok: false, error: 'Contact MTUK to change a service provider profile.' };
    }
    const name = input.name.trim().replace(/\s+/g, ' ');
    const phone = normalizePhone(input.phone);
    if (name.length < 2) return { ok: false, error: 'Enter your full name.' };
    if (!/^[6-9]\d{9}$/.test(phone)) return { ok: false, error: 'Enter a valid 10-digit mobile number.' };
    const { data, error } = await supabase.auth.updateUser({ data: { name, phone } });
    if (error || !data.user) {
      return { ok: false, error: authError(error?.message ?? 'Could not save your profile.') };
    }
    await savePassenger({ name, phone, email: session.email }).catch(() => undefined);
    setState((current) => ({
      ...current,
      accounts: current.accounts.map((item) => (item.id === session.id ? { ...item, name, phone } : item)),
    }));
    return { ok: true };
  }), []);

  const logout = useCallback(() => {
    const session = stateRef.current.accounts.find((item) => item.id === stateRef.current.sessionId);
    // Remove the driver from the traffic map while the session can still do it.
    const offline = session?.role === 'driver' ? goOffline() : Promise.resolve();
    // Stop ride alerts for this account on this phone before the session ends.
    Promise.allSettled([offline, unregisterPushToken()]).finally(() => supabase.auth.signOut().catch(() => {}));
    // Drop this account's cached rides so the next person on the device starts clean.
    setState((current) => ({ ...current, sessionId: null, rides: [], dismissed: {} }));
    setOpenRequests([]);
  }, []);

  const bookRide = useCallback(async (input: RideBooking) => {
    const session = stateRef.current.accounts.find((item) => item.id === stateRef.current.sessionId);
    if (!session || session.role !== 'passenger') {
      return { ok: false as const, error: 'Sign in as a passenger to book.' };
    }
    const alreadyActive = stateRef.current.rides.some(
      (ride) => ride.passengerPhone === session.phone && isPassengerOpen(ride.status) && !isRideExpired(ride),
    );
    if (alreadyActive) return { ok: false as const, error: 'You already have a ride in progress.' };
    const result = await createRide(input);
    if (!result.ok) return { ok: false as const, error: result.error };
    const ride = bookedToRide(result.data.ride);
    setState((current) => ({ ...current, rides: [ride, ...current.rides] }));
    return { ok: true as const, ride };
  }, []);

  const acceptRide = useCallback(async (id: string): Promise<Result> => {
    const session = stateRef.current.accounts.find((item) => item.id === stateRef.current.sessionId);
    if (!session || session.role !== 'driver' || !session.verified) {
      return { ok: false, error: 'Your partner account is not verified yet.' };
    }
    if (!stateRef.current.online) return { ok: false, error: 'Go online to accept rides.' };
    const open = stateRef.current.rides.filter(
      (ride) =>
        (ride.driverId === session.id || (!ride.driverId && ride.driverPhone === session.phone)) &&
        isDriverOpen(ride.status) &&
        !isRideExpired(ride),
    );
    const request = openRequestsRef.current.find((ride) => ride.id === id);
    if (request && !canDriverAccept(request, open)) {
      return {
        ok: false,
        error: driverCapacity(open).locked
          ? 'Finish your current trip before accepting another.'
          : 'Not enough free seats in your e-rickshaw for this booking.',
      };
    }
    const result = await acceptOpenRide(id);
    if (!result.ok) return { ok: false, error: result.error };
    const ride = bookedToRide(result.data.ride);
    setState((current) => ({
      ...current,
      rides: [ride, ...current.rides.filter((item) => item.id !== id)],
    }));
    setOpenRequests((current) => current.filter((item) => item.id !== id));
    return { ok: true };
  }, []);

  const declineRide = useCallback((id: string) => {
    const session = stateRef.current.accounts.find((item) => item.id === stateRef.current.sessionId);
    if (!session || session.role !== 'driver') return;
    setState((current) => {
      const existing = current.dismissed[session.phone] ?? [];
      return {
        ...current,
        dismissed: {
          ...current.dismissed,
          [session.phone]: existing.includes(id) ? existing : [...existing, id],
        },
      };
    });
  }, []);

  const advanceRide = useCallback(async (id: string, otp?: string): Promise<Result> => {
    const result = await advanceServerRide(id, otp);
    if (!result.ok) return { ok: false, error: result.error };
    const ride = bookedToRide(result.data.ride);
    setState((current) => ({ ...current, rides: mergeRides(current.rides, [ride]) }));
    return { ok: true };
  }, []);

  const cancelRide = useCallback(async (id: string, reason = ''): Promise<Result> => {
    const session = stateRef.current.accounts.find((item) => item.id === stateRef.current.sessionId);
    if (!session || session.role !== 'passenger') {
      return { ok: false, error: 'Sign in as a passenger.' };
    }
    const result = await cancelServerRide(id, reason);
    if (!result.ok) return { ok: false, error: result.error };
    const ride = bookedToRide(result.data.ride);
    setState((current) => ({ ...current, rides: mergeRides(current.rides, [ride]) }));
    return { ok: true };
  }, []);

  const changeRideType = useCallback(async (id: string, rideType: RideType, seats: number): Promise<Result> => {
    const result = await changeServerRideType(id, rideType, seats);
    if (!result.ok) return { ok: false, error: result.error };
    const ride = bookedToRide(result.data.ride);
    setState((current) => ({ ...current, rides: mergeRides(current.rides, [ride]) }));
    return { ok: true };
  }, []);

  const refreshRides = useCallback(async (): Promise<Result> => {
    const session = stateRef.current.accounts.find((item) => item.id === stateRef.current.sessionId);
    if (!session) return { ok: false, error: 'Sign in required.' };

    const mine = await listMyRides();
    if (!mine.ok) return { ok: false, error: mine.error };
    const myRides = mine.data.rides.map(bookedToRide);
    setState((current) => ({ ...current, rides: mergeRides(current.rides, myRides) }));

    if (session.role === 'driver') {
      const next = await withProviderStatus(session);
      setState((current) => ({
        ...current,
        accounts: upsertAccount(current.accounts, next),
        online: next.verified ? current.online : false,
      }));
      if (next.verified && stateRef.current.online) {
        const open = await listOpenRides();
        if (!open.ok) return { ok: false, error: open.error };
        setOpenRequests(open.data.rides.map(bookedToRide));
      } else {
        setOpenRequests([]);
      }
    }
    return { ok: true };
  }, []);

  const setOnline = useCallback((value: boolean) => {
    const session = stateRef.current.accounts.find((item) => item.id === stateRef.current.sessionId);
    if (value && session?.role === 'driver' && !session.verified) return;
    setState((current) => ({ ...current, online: value }));
  }, []);

  const rideById = useCallback(
    (id: string) => state.rides.find((ride) => ride.id === id) ?? null,
    [state.rides],
  );

  const value = useMemo<StoreValue>(
    () => ({
      ready: state.ready,
      user,
      online: state.online,
      passengerRides,
      activePassengerRide,
      incoming,
      activeDriverRide,
      activeDriverRides,
      capacity,
      driverRides,
      rideById,
      login,
      sendEmailOtp,
      verifyEmailOtp,
      signup,
      updateProfile,
      logout,
      bookRide,
      acceptRide,
      declineRide,
      advanceRide,
      cancelRide,
      changeRideType,
      refreshRides,
      setOnline,
    }),
    [
      acceptRide,
      activeDriverRide,
      activeDriverRides,
      activePassengerRide,
      capacity,
      advanceRide,
      bookRide,
      cancelRide,
      changeRideType,
      declineRide,
      driverRides,
      incoming,
      login,
      logout,
      sendEmailOtp,
      verifyEmailOtp,
      passengerRides,
      refreshRides,
      rideById,
      setOnline,
      signup,
      updateProfile,
      state.online,
      state.ready,
      user,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const context = useContext(StoreContext);
  if (!context) throw new Error('useStore must be used within StoreProvider');
  return context;
}
