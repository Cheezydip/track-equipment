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
  User,
  Wrench,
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

const EMPTY_AUTH = { username: '', email: '', password: '' };
const EMPTY_ITEM = { name: '', type: '', status: 'Available' };
const INPUT_CLS =
  'w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-600 focus:outline-none';
const HEADER_BTN_CLS =
  'inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100';
const ROW_BTN_CLS =
  'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium disabled:opacity-50';

const STATUS_COLORS = {
  Available: 'bg-green-50 text-green-800 border-green-300',
  'In Use': 'bg-blue-50 text-blue-800 border-blue-300',
  Maintenance: 'bg-amber-50 text-amber-800 border-amber-300',
};

const SOCKET_BADGE = {
  connected: ['border-green-200 bg-green-50 text-green-700', 'bg-green-600', 'Live'],
  connecting: ['border-gray-200 bg-white text-gray-600', 'bg-amber-500', 'Connecting'],
  disconnected: ['border-gray-200 bg-white text-gray-600', 'bg-red-500', 'Offline'],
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

function saveStoredAuth(auth) {
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
  } catch {
    // Ignore storage quota or privacy mode errors
  }
}

function clearStoredAuth() {
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function isAuthSocketError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('authentication') || msg.includes('token');
}

function validateAuthInput({ username, email, password }, { mode = 'login' } = {}) {
  const trimmedUsername = typeof username === 'string' ? username.trim() : '';
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const rawPassword = typeof password === 'string' ? password : '';

  if (!trimmedUsername) return { error: 'Username is required.' };
  if (!normalizedEmail) return { error: 'Email is required.' };
  if (normalizedEmail.length > EMAIL_LIMITS.max || !EMAIL_RE.test(normalizedEmail)) {
    return { error: 'Enter a valid email address.' };
  }
  if (!rawPassword) return { error: 'Password is required.' };

  if (mode === 'register') {
    if (trimmedUsername.length < USERNAME_LIMITS.min || trimmedUsername.length > USERNAME_LIMITS.max) {
      return { error: `Username must be between ${USERNAME_LIMITS.min} and ${USERNAME_LIMITS.max} characters.` };
    }
    if (
      !rawPassword.trim() ||
      rawPassword.length < PASSWORD_LIMITS.min ||
      new TextEncoder().encode(rawPassword).length > PASSWORD_LIMITS.max
    ) {
      return {
        error: `Password must be at least ${PASSWORD_LIMITS.min} characters and at most ${PASSWORD_LIMITS.max} bytes.`,
      };
    }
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
      className="mb-4 flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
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
  const [edit, setEdit] = useState(null);
  const [busyIds, setBusyIds] = useState({});
  const [toast, setToast] = useState(null);

  const logout = useCallback((message = '') => {
    clearStoredAuth();
    setAuth(null);
    setItems([]);
    setLoading(false);
    setNewForm(EMPTY_ITEM);
    setEdit(null);
    setBusyIds({});
    setToast(null);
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
      setItems((prev) => removeEquipment(prev, id));
      setEdit((cur) => (cur?.id === Number(id) ? null : cur));
      setToast((cur) => (cur?.type === 'confirm' && !cur.deleting && cur.item.id === Number(id) ? null : cur));
    });

    return () => socket.disconnect();
  }, [auth?.token, loadEquipment, logout]);

  useEffect(() => {
    if (!toast) return undefined;
    if (toast.type === 'success') {
      const timer = setTimeout(() => setToast(null), 3000);
      return () => clearTimeout(timer);
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !toast.deleting) setToast(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toast]);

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
      saveStoredAuth(result);
      setLoading(true);
      setAuth(result);
      setAuthForm(EMPTY_AUTH);
    } catch (err) {
      setAuthError(err.message || 'Authentication failed.');
    } finally {
      setAuthBusy(false);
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

  function handleDelete(item) {
    setError('');
    setToast({ type: 'confirm', item });
  }

  function confirmDelete(item) {
    if (busyIds[item.id]) return;
    setToast({ type: 'confirm', item, deleting: true });
    runRowAction(item.id, 'Failed to delete equipment.', async () => {
      try {
        try {
          await requestJson(`${API_URL}/api/equipment/${item.id}`, {
            method: 'DELETE',
            token: auth.token,
          });
        } catch (err) {
          if (err.status !== 404) throw err;
        }
        setItems((prev) => removeEquipment(prev, item.id));
        setEdit((cur) => (cur?.id === item.id ? null : cur));
        setToast({ type: 'success', message: `Deleted "${item.name}"` });
      } catch (err) {
        setToast(null);
        throw err;
      }
    });
  }

  if (!auth) {
    const isRegister = authMode === 'register';
    const authFields = [
      { key: 'username', label: 'Username', type: 'text', autoComplete: 'username', minLength: isRegister ? USERNAME_LIMITS.min : 1, maxLength: USERNAME_LIMITS.max, placeholder: 'e.g. operator1' },
      { key: 'email', label: 'Email', type: 'email', autoComplete: 'email', maxLength: EMAIL_LIMITS.max, placeholder: 'e.g. operator@company.com' },
      { key: 'password', label: 'Password', type: 'password', autoComplete: isRegister ? 'new-password' : 'current-password', minLength: isRegister ? PASSWORD_LIMITS.min : 1, maxLength: PASSWORD_LIMITS.max, placeholder: isRegister ? 'At least 6 characters' : 'Enter password' },
    ];

    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-8 text-gray-900">
        <div className="w-full max-w-md rounded-md border border-gray-200 bg-white p-6">
          <div className="mb-5 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 bg-gray-50 text-gray-700">
              <Wrench className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold">Equipment Tracker</h1>
              <p className="text-sm text-gray-500">
                {isRegister ? 'Create an operator account' : 'Sign in to manage ROV equipment'}
              </p>
            </div>
          </div>

          <div className="mb-5 grid grid-cols-2 rounded-md border border-gray-200 bg-gray-50 p-1 text-sm">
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
                className={`rounded py-1.5 font-medium transition-colors disabled:opacity-60 ${authMode === mode ? 'bg-blue-600 text-white' : 'text-gray-600 hover:text-gray-900'
                  }`}
              >
                {label}
              </button>
            ))}
          </div>

          <ErrorAlert message={authError} onDismiss={() => setAuthError('')} />

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            {authFields.map(({ key, label, ...inputProps }) => (
              <div key={key}>
                <label htmlFor={`auth-${key}`} className="mb-1 block text-xs font-medium text-gray-700">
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
              className="inline-flex w-full items-center justify-center rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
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

  const [badgeCls, dotCls, badgeLabel] = SOCKET_BADGE[socketStatus] || SOCKET_BADGE.disconnected;

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <div className="mx-auto max-w-5xl px-4 py-8">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-700">
              <Wrench className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold">Equipment Tracker</h1>
              <p className="text-sm text-gray-500">
                {loading ? 'Loading items...' : `${items.length} ${items.length === 1 ? 'item' : 'items'}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              title={auth.user.email || auth.user.username}
              className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700"
            >
              <User className="h-3.5 w-3.5 text-gray-500" />
              {auth.user.username}
            </span>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${badgeCls}`}>
              <span className={`h-2 w-2 rounded-full ${dotCls}`} />
              {badgeLabel}
            </span>
            <button type="button" onClick={() => loadEquipment()} className={HEADER_BTN_CLS}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button type="button" onClick={() => logout()} className={HEADER_BTN_CLS}>
              <LogOut className="h-3.5 w-3.5" />
              Log out
            </button>
          </div>
        </header>

        <ErrorAlert message={error} onDismiss={() => setError('')} />

        <section className="mb-6 rounded-md border border-gray-200 bg-white p-4">
          <h2 className="mb-3 text-sm font-medium text-gray-700">Add Equipment</h2>
          <form onSubmit={handleAddSubmit} className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <input
              type="text"
              aria-label="Equipment name"
              placeholder="Equipment name (e.g. ROV Thruster)"
              maxLength={TEXT_LIMITS.name}
              required
              value={newForm.name}
              onChange={(e) => setNewForm((prev) => ({ ...prev, name: e.target.value }))}
              className={`${INPUT_CLS} sm:col-span-5`}
            />
            <input
              type="text"
              aria-label="Equipment type"
              placeholder="Type (e.g. Propulsion, Sensor)"
              maxLength={TEXT_LIMITS.type}
              required
              value={newForm.type}
              onChange={(e) => setNewForm((prev) => ({ ...prev, type: e.target.value }))}
              className={`${INPUT_CLS} sm:col-span-4`}
            />
            <select
              aria-label="Initial status"
              value={newForm.status}
              onChange={(e) => setNewForm((prev) => ({ ...prev, status: e.target.value }))}
              className={`${INPUT_CLS} px-2.5 sm:col-span-2`}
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
              className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300 sm:col-span-1"
            >
              <Plus className="h-4 w-4" />
              Add
            </button>
          </form>
        </section>

        <section className="overflow-x-auto rounded-md border border-gray-200 bg-white">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wide text-gray-500">
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {loading || items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-gray-500">
                    {loading ? 'Loading equipment...' : 'No equipment items yet. Add one above.'}
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const isEditing = edit?.id === item.id;
                  const isBusy = Boolean(busyIds[item.id]);
                  const onEditKeyDown = (e) => {
                    if (isBusy) return;
                    if (e.key === 'Enter') handleSaveEdit(item.id);
                    if (e.key === 'Escape') setEdit(null);
                  };

                  return (
                    <tr key={item.id} className="hover:bg-gray-50">
                      {(['name', 'type']).map((field) => (
                        <td
                          key={field}
                          className={`px-4 py-3 ${field === 'name' ? 'font-medium text-gray-900' : 'text-gray-600'}`}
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
                              className="w-full rounded border border-gray-300 bg-white px-2.5 py-1 text-sm font-normal text-gray-900 focus:border-blue-600 focus:outline-none disabled:opacity-60"
                            />
                          ) : (
                            item[field]
                          )}
                        </td>
                      ))}

                      <td className="px-4 py-3">
                        <select
                          aria-label={`Status for ${item.name}`}
                          disabled={isBusy}
                          value={item.status}
                          onChange={(e) => handleStatusChange(item, e.target.value)}
                          className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 ${STATUS_COLORS[item.status] || 'border-gray-300 bg-white text-gray-800'
                            }`}
                        >
                          {STATUSES.map((status) => (
                            <option key={status} value={status} className="bg-white text-gray-900">
                              {status}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleSaveEdit(item.id)}
                                aria-label={`Save ${item.name}`}
                                className={`${ROW_BTN_CLS} border border-green-600 bg-green-600 text-white hover:bg-green-700`}
                              >
                                <Check className="h-3.5 w-3.5" />
                                Save
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setEdit(null)}
                                aria-label={`Cancel editing ${item.name}`}
                                className={`${ROW_BTN_CLS} border border-gray-300 bg-white text-gray-700 hover:bg-gray-100`}
                              >
                                <X className="h-3.5 w-3.5" />
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setError('');
                                  setEdit({ id: item.id, name: item.name, type: item.type });
                                }}
                                aria-label={`Edit ${item.name}`}
                                className={`${ROW_BTN_CLS} border border-gray-300 bg-white text-gray-700 hover:bg-gray-100`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDelete(item)}
                                aria-label={`Delete ${item.name}`}
                                className={`${ROW_BTN_CLS} border border-red-200 bg-white text-red-700 hover:bg-red-50`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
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
          role={toast.type === 'confirm' ? 'alertdialog' : 'status'}
          aria-live={toast.type === 'confirm' ? undefined : 'polite'}
          aria-label={toast.type === 'confirm' ? `Confirm deleting ${toast.item.name}` : undefined}
          className="fixed right-4 bottom-4 z-50 w-[calc(100%-2rem)] max-w-sm rounded-md border border-gray-200 bg-white p-3.5 shadow-lg"
        >
          {toast.type === 'confirm' ? (
            <div>
              <div className="flex items-start gap-2.5 text-sm">
                <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div className="min-w-0">
                  <p className="break-words font-medium text-gray-900">Delete &ldquo;{toast.item.name}&rdquo;?</p>
                  <p className="mt-0.5 text-xs text-gray-500">This removes the item for all connected tabs.</p>
                </div>
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={Boolean(toast.deleting)}
                  onClick={() => setToast(null)}
                  className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={Boolean(toast.deleting)}
                  onClick={() => confirmDelete(toast.item)}
                  className="rounded bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {toast.deleting ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 text-sm text-gray-800">
              <span className="flex min-w-0 items-center gap-2">
                <Check className="h-4 w-4 shrink-0 text-green-600" />
                <span className="break-words">{toast.message}</span>
              </span>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss notification"
                className="rounded p-1 text-gray-500 hover:bg-gray-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
