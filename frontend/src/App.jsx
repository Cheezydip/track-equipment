import { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import {
  AlertCircle,
  Check,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/+$/, '');
const AUTH_STORAGE_KEY = 'equipment_tracker_auth';
const STATUSES = ['Available', 'In Use', 'Maintenance'];
const TEXT_LIMITS = { name: 100, type: 50 };
const USERNAME_LIMITS = { min: 3, max: 100 };
const EMAIL_LIMITS = { max: 255 };
const PASSWORD_LIMITS = { min: 6, max: 72 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const EMPTY_AUTH = { identifier: '', username: '', email: '', password: '' };
const EMPTY_ITEM = { name: '', type: '', status: 'Available' };
const INPUT_CLS =
  'w-full rounded border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-teal-700 focus:outline-none';

const STATUS_DOTS = {
  Available: 'bg-emerald-600',
  'In Use': 'bg-sky-600',
  Maintenance: 'bg-amber-500',
};

const SOCKET_BADGE = {
  connected: ['bg-emerald-600', 'Live'],
  connecting: ['bg-amber-500', 'Connecting'],
  disconnected: ['bg-red-500', 'Offline'],
};

async function requestJson(url, { token, headers, ...options } = {}) {
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...options,
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error(payload?.error || `Request failed (${response.status})`);
    err.status = response.status;
    throw err;
  }
  return payload;
}

function loadStoredAuth() {
  try {
    const parsed = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || 'null');
    if (
      typeof parsed?.token === 'string' &&
      parsed.token &&
      typeof parsed?.user?.username === 'string' &&
      parsed.user.username
    ) {
      return { token: parsed.token, user: parsed.user };
    }
  } catch {
    return null;
  }
  return null;
}

function isAuthSocketError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('authentication') || msg.includes('token');
}

function validateAuthInput({ identifier, username, email, password }, { mode = 'login' } = {}) {
  const rawPassword = typeof password === 'string' ? password : '';

  if (mode !== 'register') {
    const trimmedId = typeof identifier === 'string' ? identifier.trim() : '';
    if (!trimmedId) return { error: 'Username or email is required.' };
    if (!rawPassword) return { error: 'Password is required.' };
    return { data: { identifier: trimmedId, password: rawPassword } };
  }

  const trimmedUsername = typeof username === 'string' ? username.trim() : '';
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

  if (!trimmedUsername) return { error: 'Username is required.' };
  if (trimmedUsername.length < USERNAME_LIMITS.min || trimmedUsername.length > USERNAME_LIMITS.max) {
    return { error: `Username must be between ${USERNAME_LIMITS.min} and ${USERNAME_LIMITS.max} characters.` };
  }
  if (!normalizedEmail) return { error: 'Email is required.' };
  if (normalizedEmail.length > EMAIL_LIMITS.max || !EMAIL_RE.test(normalizedEmail)) {
    return { error: 'Enter a valid email address.' };
  }
  if (!rawPassword) return { error: 'Password is required.' };
  if (
    !rawPassword.trim() ||
    rawPassword.length < PASSWORD_LIMITS.min ||
    new TextEncoder().encode(rawPassword).length > PASSWORD_LIMITS.max
  ) {
    return {
      error: `Password must be at least ${PASSWORD_LIMITS.min} characters and at most ${PASSWORD_LIMITS.max} bytes.`,
    };
  }

  return { data: { username: trimmedUsername, email: normalizedEmail, password: rawPassword } };
}

function validateEquipmentInput({ name, type, status }) {
  const trimmedName = typeof name === 'string' ? name.trim() : '';
  const trimmedType = typeof type === 'string' ? type.trim() : '';

  if (!trimmedName) return { error: 'Equipment name is required.' };
  if (trimmedName.length > TEXT_LIMITS.name) {
    return { error: `Equipment name must be at most ${TEXT_LIMITS.name} characters.` };
  }
  if (!trimmedType) return { error: 'Equipment type is required.' };
  if (trimmedType.length > TEXT_LIMITS.type) {
    return { error: `Equipment type must be at most ${TEXT_LIMITS.type} characters.` };
  }
  if (status !== undefined && !STATUSES.includes(status)) {
    return { error: `Status must be one of: ${STATUSES.join(', ')}.` };
  }

  return {
    data: {
      name: trimmedName,
      type: trimmedType,
      ...(status !== undefined ? { status } : {}),
    },
  };
}

function upsertEquipment(items, item) {
  if (!item || item.id == null) return items;
  return items.some((x) => x.id === item.id)
    ? items.map((x) => (x.id === item.id ? item : x))
    : [item, ...items];
}

function removeEquipment(items, id) {
  const numericId = Number(id);
  return Number.isFinite(numericId) ? items.filter((x) => x.id !== numericId) : items;
}

function ErrorAlert({ message, onDismiss }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mb-4 flex items-center justify-between gap-3 rounded border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
    >
      <span className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 shrink-0" />
        {message}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss error"
        className="rounded p-1 text-red-700 hover:bg-red-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export default function App() {
  const [auth, setAuth] = useState(() => loadStoredAuth());
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState(EMPTY_AUTH);
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(() => Boolean(auth?.token));
  const [error, setError] = useState('');
  const [socketStatus, setSocketStatus] = useState('connecting');

  const [newForm, setNewForm] = useState(EMPTY_ITEM);
  const [adding, setAdding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [edit, setEdit] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [busyIds, setBusyIds] = useState({});
  const [toast, setToast] = useState('');

  const logout = useCallback((message = '') => {
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    setAuth(null);
    setItems([]);
    setLoading(false);
    setRefreshing(false);
    setNewForm(EMPTY_ITEM);
    setEdit(null);
    setConfirmDeleteId(null);
    setBusyIds({});
    setToast('');
    setError('');
    setAuthError(message);
  }, []);

  const onRequestError = useCallback(
    (err, fallback) => {
      if (err.status === 401) {
        logout('Session expired. Please sign in again.');
        return;
      }
      setError(err.message || fallback);
    },
    [logout]
  );

  const loadEquipment = useCallback(
    async (signal) => {
      if (!auth?.token) return;
      setError('');
      try {
        const data = await requestJson(`${API_URL}/api/equipment`, { token: auth.token, signal });
        setItems(Array.isArray(data) ? data : []);
      } catch (err) {
        if (err.name !== 'AbortError') onRequestError(err, 'Failed to load equipment.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [auth?.token, onRequestError]
  );

  useEffect(() => {
    if (!auth?.token) return undefined;
    setLoading(true);
    const controller = new AbortController();
    loadEquipment(controller.signal);
    return () => controller.abort();
  }, [auth?.token, loadEquipment]);

  useEffect(() => {
    if (!auth?.token) return undefined;

    let connectedOnce = false;
    setSocketStatus('connecting');
    const socket = io(API_URL, { auth: { token: auth.token } });

    socket.on('connect', () => {
      setSocketStatus('connected');
      if (connectedOnce) loadEquipment();
      connectedOnce = true;
    });
    socket.on('disconnect', () => setSocketStatus('disconnected'));
    socket.on('connect_error', (err) => {
      if (isAuthSocketError(err)) return logout('Session expired. Please sign in again.');
      setSocketStatus('disconnected');
    });
    socket.on('equipment:created', (item) => setItems((prev) => upsertEquipment(prev, item)));
    socket.on('equipment:updated', (item) => setItems((prev) => upsertEquipment(prev, item)));
    socket.on('equipment:deleted', ({ id } = {}) => {
      const deletedId = Number(id);
      setItems((prev) => removeEquipment(prev, id));
      setEdit((cur) => (cur?.id === deletedId ? null : cur));
      setConfirmDeleteId((cur) => (cur === deletedId ? null : cur));
    });

    return () => socket.disconnect();
  }, [auth?.token, loadEquipment, logout]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (confirmDeleteId == null) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !busyIds[confirmDeleteId]) setConfirmDeleteId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeleteId, busyIds]);

  async function runRowAction(id, fallback, fn) {
    setError('');
    setBusyIds((prev) => ({ ...prev, [id]: true }));
    try {
      await fn();
    } catch (err) {
      onRequestError(err, fallback);
    } finally {
      setBusyIds((prev) => ({ ...prev, [id]: false }));
    }
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    const { error: validationError, data } = validateAuthInput(authForm, { mode: authMode });
    if (validationError) return setAuthError(validationError);

    setAuthError('');
    setAuthBusy(true);
    try {
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const result = await requestJson(`${API_URL}${endpoint}`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      try {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(result));
      } catch {
        // Ignore storage quota or privacy mode errors
      }
      setLoading(true);
      setAuth(result);
      setAuthForm(EMPTY_AUTH);
    } catch (err) {
      setAuthError(err.message || 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await loadEquipment();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleAddSubmit(e) {
    e.preventDefault();
    const { error: validationError, data } = validateEquipmentInput(newForm);
    if (validationError) return setError(validationError);

    setError('');
    setAdding(true);
    try {
      const created = await requestJson(`${API_URL}/api/equipment`, {
        method: 'POST',
        token: auth.token,
        body: JSON.stringify(data),
      });
      setItems((prev) => upsertEquipment(prev, created));
      setNewForm(EMPTY_ITEM);
    } catch (err) {
      onRequestError(err, 'Failed to add equipment.');
    } finally {
      setAdding(false);
    }
  }

  function handleStatusChange(item, status) {
    if (status === item.status) return;
    runRowAction(item.id, 'Failed to update status.', async () => {
      const updated = await requestJson(`${API_URL}/api/equipment/${item.id}`, {
        method: 'PUT',
        token: auth.token,
        body: JSON.stringify({ status }),
      });
      setItems((prev) => upsertEquipment(prev, updated));
    });
  }

  function handleSaveEdit(id) {
    if (!edit || busyIds[id]) return;
    const { error: validationError, data } = validateEquipmentInput(edit);
    if (validationError) return setError(validationError);

    runRowAction(id, 'Failed to update equipment.', async () => {
      const updated = await requestJson(`${API_URL}/api/equipment/${id}`, {
        method: 'PUT',
        token: auth.token,
        body: JSON.stringify(data),
      });
      setItems((prev) => upsertEquipment(prev, updated));
      setEdit(null);
    });
  }

  function confirmDelete(item) {
    if (busyIds[item.id]) return;
    runRowAction(item.id, 'Failed to delete equipment.', async () => {
      try {
        await requestJson(`${API_URL}/api/equipment/${item.id}`, {
          method: 'DELETE',
          token: auth.token,
        });
      } catch (err) {
        if (err.status !== 404) {
          setConfirmDeleteId(null);
          throw err;
        }
      }
      setItems((prev) => removeEquipment(prev, item.id));
      setEdit((cur) => (cur?.id === item.id ? null : cur));
      setConfirmDeleteId(null);
      setToast(`Deleted "${item.name}"`);
    });
  }

  if (!auth) {
    const isRegister = authMode === 'register';
    const authFields = isRegister
      ? [
          { key: 'username', label: 'Username', type: 'text', autoComplete: 'username', minLength: USERNAME_LIMITS.min, maxLength: USERNAME_LIMITS.max, placeholder: 'e.g. operator1' },
          { key: 'email', label: 'Email', type: 'email', autoComplete: 'email', maxLength: EMAIL_LIMITS.max, placeholder: 'e.g. operator@company.com' },
          { key: 'password', label: 'Password', type: 'password', autoComplete: 'new-password', minLength: PASSWORD_LIMITS.min, maxLength: PASSWORD_LIMITS.max, placeholder: 'At least 6 characters' },
        ]
      : [
          { key: 'identifier', label: 'Username or Email', type: 'text', autoComplete: 'username', maxLength: EMAIL_LIMITS.max, placeholder: 'e.g. operator1 or operator@company.com' },
          { key: 'password', label: 'Password', type: 'password', autoComplete: 'current-password', maxLength: PASSWORD_LIMITS.max, placeholder: 'Enter password' },
        ];

    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 px-4 py-8 text-stone-900">
        <div className="w-full max-w-sm rounded border border-stone-200 bg-white p-6">
          <div className="mb-5">
            <h1 className="text-lg font-semibold tracking-tight text-stone-900">EyeROV Equipment Tracker</h1>
            <p className="mt-0.5 text-sm text-stone-500">
              {isRegister ? 'Create an operator account' : 'Sign in to manage equipment'}
            </p>
          </div>

          <div className="mb-5 grid grid-cols-2 rounded border border-stone-200 bg-stone-100 p-1 text-sm">
            {[
              ['login', 'Sign In'],
              ['register', 'Register'],
            ].map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                disabled={authBusy}
                onClick={() => {
                  setAuthMode(mode);
                  setAuthError('');
                }}
                className={`rounded py-1.5 font-medium transition-colors disabled:opacity-60 ${
                  authMode === mode ? 'bg-teal-700 text-white' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <ErrorAlert message={authError} onDismiss={() => setAuthError('')} />

          <form onSubmit={handleAuthSubmit} className="space-y-3.5">
            {authFields.map(({ key, label, ...inputProps }) => (
              <div key={key}>
                <label htmlFor={`auth-${key}`} className="mb-1 block text-xs font-medium text-stone-700">
                  {label}
                </label>
                <input
                  id={`auth-${key}`}
                  required
                  value={authForm[key]}
                  onChange={(e) => setAuthForm((prev) => ({ ...prev, [key]: e.target.value }))}
                  className={INPUT_CLS}
                  {...inputProps}
                />
              </div>
            ))}

            <button
              type="submit"
              disabled={authBusy}
              className="inline-flex w-full items-center justify-center rounded bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-teal-300"
            >
              {authBusy
                ? isRegister ? 'Creating account...' : 'Signing in...'
                : isRegister ? 'Create Account' : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const [dotCls, badgeLabel] = SOCKET_BADGE[socketStatus] || SOCKET_BADGE.disconnected;
  const statusSummary = STATUSES.map((s) => `${items.filter((i) => i.status === s).length} ${s}`).join(' · ');

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <div className="mx-auto max-w-5xl px-4 py-8">
        <header className="mb-5 flex flex-wrap items-baseline justify-between gap-3 border-b border-stone-200 pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-stone-900">EyeROV Equipment Tracker</h1>
            <p className="mt-0.5 text-xs tabular-nums text-stone-500">
              {loading
                ? 'Loading items...'
                : `${items.length} ${items.length === 1 ? 'item' : 'items'}${items.length ? ` · ${statusSummary}` : ''}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-stone-700">
              <span className={`h-2 w-2 rounded-full ${dotCls}`} />
              {badgeLabel}
            </span>
            <span title={auth.user.email || auth.user.username} className="text-stone-500">
              {auth.user.username}
            </span>
            <button
              type="button"
              disabled={refreshing}
              onClick={handleRefresh}
              className="inline-flex items-center gap-1 font-medium text-stone-700 hover:text-stone-900 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {refreshing ? 'Refreshing...' : 'Refresh'}
            </button>
            <button
              type="button"
              onClick={() => logout()}
              className="inline-flex items-center gap-1 font-medium text-stone-700 hover:text-stone-900"
            >
              <LogOut className="h-3.5 w-3.5" />
              Log out
            </button>
          </div>
        </header>

        <ErrorAlert message={error} onDismiss={() => setError('')} />

        <form
          onSubmit={handleAddSubmit}
          className="mb-4 grid grid-cols-1 gap-2.5 rounded border border-stone-200 bg-white p-3 sm:grid-cols-[1fr_1fr_auto_auto]"
        >
          <input
            type="text"
            aria-label="Equipment name"
            placeholder="Equipment name (e.g. ROV Thruster)"
            maxLength={TEXT_LIMITS.name}
            required
            value={newForm.name}
            onChange={(e) => setNewForm((prev) => ({ ...prev, name: e.target.value }))}
            className={INPUT_CLS}
          />
          <input
            type="text"
            aria-label="Equipment type"
            placeholder="Type (e.g. Propulsion, Sensor)"
            maxLength={TEXT_LIMITS.type}
            required
            value={newForm.type}
            onChange={(e) => setNewForm((prev) => ({ ...prev, type: e.target.value }))}
            className={INPUT_CLS}
          />
          <select
            aria-label="Initial status"
            value={newForm.status}
            onChange={(e) => setNewForm((prev) => ({ ...prev, status: e.target.value }))}
            className={`${INPUT_CLS} px-2.5 sm:w-auto`}
          >
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={adding}
            className="inline-flex w-full items-center justify-center gap-1 rounded bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-teal-300 sm:w-auto"
          >
            <Plus className="h-4 w-4" />
            Add
          </button>
        </form>

        <section className="overflow-x-auto rounded border border-stone-200 bg-white">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-stone-200 bg-stone-50 text-xs font-medium text-stone-500">
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="w-36 whitespace-nowrap px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {loading || items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-stone-500">
                    {loading
                      ? 'Loading equipment...'
                      : error
                        ? 'Unable to load equipment.'
                        : 'No equipment items yet. Add one above.'}
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const isEditing = edit?.id === item.id;
                  const isConfirmingDelete = confirmDeleteId === item.id;
                  const isBusy = Boolean(busyIds[item.id]);
                  const onEditKeyDown = (e) => {
                    if (isBusy) return;
                    if (e.key === 'Enter') handleSaveEdit(item.id);
                    if (e.key === 'Escape') setEdit(null);
                  };

                  return (
                    <tr key={item.id} className="hover:bg-stone-50/70">
                      {(['name', 'type']).map((field) => (
                        <td
                          key={field}
                          className={`px-4 py-2.5 ${field === 'name' ? 'font-medium text-stone-900' : 'text-stone-600'}`}
                        >
                          {isEditing ? (
                            <input
                              type="text"
                              aria-label={`Edit equipment ${field}`}
                              disabled={isBusy}
                              maxLength={TEXT_LIMITS[field]}
                              value={edit[field]}
                              onChange={(e) => setEdit((prev) => ({ ...prev, [field]: e.target.value }))}
                              onKeyDown={onEditKeyDown}
                              autoFocus={field === 'name'}
                              className="w-full rounded border border-stone-300 bg-white px-2.5 py-1 text-sm font-normal text-stone-900 focus:border-teal-700 focus:outline-none disabled:opacity-60"
                            />
                          ) : (
                            item[field]
                          )}
                        </td>
                      ))}

                      <td className="px-4 py-2.5">
                        <div className="inline-flex items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[item.status] || 'bg-stone-400'}`}
                          />
                          <select
                            aria-label={`Status for ${item.name}`}
                            disabled={isBusy}
                            value={item.status}
                            onChange={(e) => handleStatusChange(item, e.target.value)}
                            className="cursor-pointer rounded border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-800 focus:border-teal-700 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {STATUSES.map((status) => (
                              <option key={status} value={status}>
                                {status}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleSaveEdit(item.id)}
                                aria-label={`Save ${item.name}`}
                                className="inline-flex items-center gap-1 rounded bg-teal-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                              >
                                <Check className="h-3.5 w-3.5" />
                                Save
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setEdit(null)}
                                aria-label={`Cancel editing ${item.name}`}
                                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-stone-600 hover:bg-stone-100 disabled:opacity-50"
                              >
                                <X className="h-3.5 w-3.5" />
                                Cancel
                              </button>
                            </>
                          ) : isConfirmingDelete ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => confirmDelete(item)}
                                aria-label={`Confirm delete ${item.name}`}
                                className="rounded bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                              >
                                {isBusy ? 'Deleting...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                autoFocus
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(null)}
                                aria-label={`Cancel delete ${item.name}`}
                                className="rounded px-2 py-1 text-xs font-medium text-stone-600 hover:bg-stone-100 disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                title={`Edit ${item.name}`}
                                aria-label={`Edit ${item.name}`}
                                onClick={() => {
                                  setError('');
                                  setConfirmDeleteId(null);
                                  setEdit({ id: item.id, name: item.name, type: item.type });
                                }}
                                className="rounded p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900 disabled:opacity-50"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                title={`Delete ${item.name}`}
                                aria-label={`Delete ${item.name}`}
                                onClick={() => {
                                  setError('');
                                  setEdit(null);
                                  setConfirmDeleteId(item.id);
                                }}
                                className="rounded p-1.5 text-stone-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </section>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 bottom-4 z-50 flex items-center gap-3 rounded border border-stone-200 bg-white px-3.5 py-2 text-sm text-stone-800 shadow-sm"
        >
          <Check className="h-4 w-4 shrink-0 text-emerald-600" />
          <span className="break-words">{toast}</span>
          <button
            type="button"
            onClick={() => setToast('')}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-stone-400 hover:text-stone-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
