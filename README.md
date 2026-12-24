# EyeROV Equipment Tracker

Real-time ROV equipment dashboard built with **Node.js, Express, Socket.IO, MySQL 8, React, Vite, and Tailwind CSS**.

## What It Does

- Add, edit, delete, and change equipment status (`Available`, `In Use`, `Maintenance`) with one click.
- Syncs changes live across all open browser tabs via Socket.IO.
- Protects routes and WebSockets with JWT + `bcrypt` authentication.
- Includes a ready-to-run Docker Compose setup (`mysql:8`, backend API, Nginx frontend).

---

## Option 1: Run with Docker (Easiest)

1. **Install & start Docker** ([Docker Desktop](https://www.docker.com/products/docker-desktop/) on Windows/Mac, or Docker Engine + Compose plugin on Linux).

2. **Build and start the app** from the project root:
   ```bash
   docker compose up --build
   ```
   *(Add `-d` to run in the background, and `docker compose logs -f` to watch logs.)*

3. **Open the app:** Go to `http://localhost:5173` and click **Register** to create an account.
   - Frontend: `http://localhost:5173`
   - Backend API: `http://localhost:5000`
   - MySQL: `localhost:3307`

4. **Stop or reset later:**
   - `docker compose down` — stop containers and keep saved data
   - `docker compose down -v` — stop and wipe `mysql_data` (use this if you change `DB_PASSWORD` in `.env` after the first run)

> No `.env` file is required for Docker — `docker-compose.yml` has built-in dev defaults.

---

## Option 2: Run Locally

**1. Create the MySQL database and sample data:**

```bash
mysql -u root -p < backend/equipment_tracker.sql
```

**2. Create `.env` from the example file:**

```bash
cp .env.example .env    # PowerShell: Copy-Item .env.example .env
```

Update `DB_PASSWORD` and `JWT_SECRET` in `.env` for your local MySQL.

**3. Install dependencies and start both servers:**

```bash
npm install
npm --prefix frontend install
npm run dev
```

- **App:** `http://localhost:5173`
- **API:** `http://localhost:5000`

Other scripts: `npm run backend`, `npm run frontend`, `npm start`, `npm --prefix frontend run build`.

---

## API & Live Events

| Method | Endpoint | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | Public | Check database connection |
| `POST` | `/api/auth/register` | Public | Register `{ username, email, password }` |
| `POST` | `/api/auth/login` | Public | Sign in with `{ identifier, password }` (username or email) |
| `GET` | `/api/equipment` | Bearer JWT | List all equipment |
| `GET` | `/api/equipment/:id` | Bearer JWT | Get one item |
| `POST` | `/api/equipment` | Bearer JWT | Create item `{ name, type, status? }` |
| `PUT` | `/api/equipment/:id` | Bearer JWT | Update item `{ name?, type?, status? }` |
| `DELETE` | `/api/equipment/:id` | Bearer JWT | Delete item |

**Socket.IO** (connect with `auth: { token }`):
- `equipment:created` — new row
- `equipment:updated` — updated row
- `equipment:deleted` — `{ id }`
