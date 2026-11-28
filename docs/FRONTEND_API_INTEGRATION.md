# TutorHub Backend — Complete API Reference & Frontend Integration Guide

> **Target Audience:** Frontend Developers (React / Vite / Single-Page Applications)  
> **Backend Single Source of Truth:** `~/Desktop/web/tutor-hub-Backend`  
> **Document Version:** 1.1.0 — Comprehensive Production Contract  
> **Protocol:** RESTful JSON over HTTP/HTTPS  
> **Execution Mode:** STRICT READ-ONLY DOCUMENTATION  

---

## Table of Contents

- [Section A — Project Overview](#section-a--project-overview)
- [Section B — Backend Project Structure](#section-b--backend-project-structure)
- [Section C — Authentication & Session Management](#section-c--authentication--session-management)
- [Section D — User APIs](#section-d--user-apis)
- [Section E — Tutor APIs](#section-e--tutor-apis)
- [Section F — Subject APIs](#section-f--subject-apis)
- [Section G — Booking APIs](#section-g--booking-apis)
- [Section H — Wallet APIs](#section-h--wallet-apis)
- [Section I — Notification APIs](#section-i--notification-apis)
- [Section J — Review APIs](#section-j--review-apis)
- [Section K — Admin APIs](#section-k--admin-apis)
- [Section L — Google OAuth & Calendar Integration](#section-l--google-oauth--calendar-integration)
- [Section M — Consolidated API Endpoint Reference](#section-m--consolidated-api-endpoint-reference)
- [Section N — Frontend API Integration Guide (React & JavaScript)](#section-n--frontend-api-integration-guide-react--javascript)
- [Section O — Frontend Workflow Examples](#section-o--frontend-workflow-examples)
- [Section P — Standard API Error Handling](#section-p--standard-api-error-handling)
- [Section Q — Security & Architecture Notes](#section-q--security--architecture-notes)
- [Section R — Environment & Local Development](#section-r--environment--local-development)
- [Section S — Current Implementation Status & Pending Roadmap](#section-s--current-implementation-status--pending-roadmap)

---

## Section A — Project Overview

### What is TutorHub?
TutorHub is an on-demand private tutoring platform connecting **Students** with **Tutors**, governed by platform **Administrators**. Its core subsystems comprise:
1. **Wallet-Based Coin Economy:** Tutoring sessions are settled entirely using internal platform coins. Newly registered students receive **500 free welcome coins** automatically upon account creation.
2. **Two-Phase Booking Escrow:** Coins are locked into escrow (`heldCoins`) when a student creates a booking request. Escrow coins are captured and distributed to the tutor (`TUTOR_EARNING`) only upon successful session completion. If rejected, cancelled, or expired, held coins are immediately refunded to the student's `availableCoins`.
3. **Automated Session Expiration:** A resilient in-process background worker (running on an internal Node.js `setInterval` loop) continuously scans for unanswered pending bookings whose `startsAt` start time has arrived, automatically transitioning them to `EXPIRED` and returning the held escrow coins to the student.
4. **Hardened Video Meetings:** Tutors provide secure HTTPS meeting links strictly restricted to approved enterprise providers: Zoom (`zoom.us`, `*.zoom.us`), Google Meet (`meet.google.com`), and Microsoft Teams (`teams.microsoft.com`).
5. **Session Security & Replay Recovery:** Features cryptographic refresh-token rotation, an atomic 15-second network retry grace window, token family revocation upon replay detection or delayed retry, and AES-256-GCM token encryption.

> [!NOTE] Product Decision — Tutor Verification:
> Tutor Verification is intentionally **NOT supported** as an active product feature. All registered tutors can create profiles, configure subjects and weekly availability, appear immediately in public tutor searches (`GET /api/tutors`), and receive student bookings without administrative verification or approval.

### Technology Stack
- **Runtime:** Node.js (v20+ / v22+ LTS)
- **Framework:** Express.js (v5)
- **Database Engine:** PostgreSQL 15+ (relational, ACID-compliant)
- **ORM / Query Builder:** Prisma Client with `@prisma/adapter-pg` driver adapter
- **Validation Engine:** Zod
- **Authentication:** JSON Web Tokens (`jsonwebtoken`), bcrypt password hashing (cost factor 12)
- **Encryption:** Node.js native `crypto` (AES-256-GCM authenticated encryption)
- **Media Storage:** Cloudinary (v2 SDK) with Multer memory buffer upload
- **Concurrency Control:** PostgreSQL transaction-level advisory locks (`pg_advisory_xact_lock`) and row-level locks (`FOR UPDATE`)

### API Base URL Format
In local development, the backend listens by default on port `5000`:
```
http://localhost:5000/api
```
All route groups branch from `/api` (e.g., `/api/auth`, `/api/users`, `/api/bookings`).

### Standard JSON Response Conventions

#### Successful Response Wrapper
Every successful response returns a standard JSON object:
```json
{
  "success": true,
  "message": "Human-readable description of the completed action",
  "data": { ... }
}
```
*Note: For endpoints that execute a command without returning entity data (e.g., `/api/auth/logout`, `/api/notifications/:id`), `data` is omitted and only `success` and `message` are returned.*

#### Paginated Response Wrapper
List queries return `data` along with a standardized `pagination` object:
```json
{
  "success": true,
  "message": "Resource list retrieved successfully",
  "data": [ ... ],
  "pagination": {
    "page": 1,
    "limit": 10,
    "totalCount": 42,
    "totalPages": 5,
    "hasNextPage": true,
    "hasPreviousPage": false
  }
}
```

#### BigInt String Serialization
PostgreSQL `BigInt` columns (`Wallet.availableCoins`, `Wallet.heldCoins`, `WalletTransaction.availableDelta`, `Booking.totalCoins`) are serialized to JSON as **strings** (e.g. `"500"` instead of `500`) to eliminate JavaScript 64-bit IEEE 754 precision loss. Frontend code should format these strings or parse them via `BigInt(val)` / `Number(val)`.

### Role-Based Access Control (RBAC)
TutorHub enforces three distinct user roles:
- `STUDENT`: Can browse tutors, book sessions, manage wallet coins, review completed sessions.
- `TUTOR`: Can manage tutor profile, schedule weekly availability, accept/reject booking requests, complete sessions, receive coin earnings, connect Google Calendar.
- `ADMIN`: Full platform governance, user management, transaction inspection, analytics dashboard, subject management.

---

## Section B — Backend Project Structure

```
tutor-hub-Backend/
├── database/                   # DBML schema exports
├── docs/                       # Comprehensive documentation
│   └── FRONTEND_API_INTEGRATION.md
├── prisma/
│   ├── migrations/             # Versioned SQL migration files
│   └── schema.prisma           # Prisma database models and relations
├── src/
│   ├── app.js                  # Express app setup, CORS, route mounting, global error handler
│   ├── server.js               # Server bootstrap, key validation, background expiration worker
│   ├── config/
│   │   ├── cloudinary.js       # Cloudinary SDK credentials configuration
│   │   └── db.js               # Prisma Client instance with PostgreSQL connection pool
│   ├── middlewares/
│   │   ├── auth.middleware.js   # JWT verification & active user authentication guard
│   │   ├── role.middleware.js   # Role-based authorization guard (STUDENT, TUTOR, ADMIN)
│   │   └── upload.middleware.js # Multer in-memory image upload filter (5MB limit)
│   ├── modules/
│   │   ├── admin/              # Admin dashboard, analytics, user governance
│   │   ├── auth/               # Register, login, rotation, replay recovery, logout, /me
│   │   ├── booking/            # Booking lifecycle, locks, scheduling, expiration worker
│   │   ├── google/             # Google OAuth2 account connection (Calendar event sync is pending roadmap)
│   │   ├── notification/       # In-app notifications & read status
│   │   ├── review/             # Post-session ratings & reviews
│   │   ├── subject/            # Academic subjects catalog
│   │   ├── tutor/              # Tutor profiles, subjects, weekly availability
│   │   ├── user/               # User profiles, avatar upload, password changes
│   │   └── wallet/             # Coin balances, escrow holds, ledger transactions
│   └── utils/
│       ├── crypto.js           # AES-256-GCM encryption for refresh tokens & Google tokens
│       ├── token.js            # JWT access & refresh token signing & verification
│       └── uploadImage.js      # Cloudinary upload streaming helper
├── run-isolated-test.js        # Safe test runner targeting tutorhub_test
└── package.json
```

### Module File Conventions
Every functional domain in `src/modules/<name>/` strictly separates concerns:
- `*.route.js`: Declares Express routes, attaches middleware (`authenticate`, `authorize`, `upload`), and maps to controllers.
- `*.controller.js`: Parses HTTP requests, executes Zod validation schemas, delegates to services, and formats standard JSON responses.
- `*.service.js`: Contains business logic, database queries, atomic Prisma `$transaction` blocks, row locks, and external integrations.
- `*.validation.js`: Declares strict Zod schemas for request body, query parameters, and route parameters.

---

## Section C — Authentication & Session Management

### Token Architecture
TutorHub uses a dual-token JWT architecture:
1. **Access Token:** Short-lived JWT (default `1d`), signed with `JWT_SECRET`. Carries `{ sub: userId, role }`. Sent in the `Authorization: Bearer <token>` header on every authenticated request.
2. **Refresh Token:** Long-lived JWT (default `7d`), signed with `JWT_REFRESH_SECRET || JWT_SECRET`. Carries `{ sub: userId, role, family: uuid, jti: uuid }`. Sent in request bodies (`POST /api/auth/refresh-token` and `POST /api/auth/logout`).
   - Refresh tokens are stored hashed (SHA-256) in the database.
   - Successor tokens are encrypted using **AES-256-GCM** with a dedicated 32-byte key (`TOKEN_ENCRYPTION_KEY`).

### Refresh Token Grace Window & Security Model
- **Token Rotation:** Each refresh request consumes the presented token and issues a new pair (`accessToken` + `refreshToken`).
- **15-Second Retry Grace Window:** Reusing a consumed refresh token within the 15-second grace window safely returns the **same successor token pair** (decrypted via AES-256-GCM authenticated encryption) rather than revoking sessions. This provides seamless recovery for dropped network responses or rapid duplicate requests.
- **Family Revocation Beyond Grace Window:** Reusing a consumed refresh token *after* the 15-second grace window causes the backend to revoke the **entire refresh-token family** and reject the request with `403 Forbidden` (`"Refresh token reuse detected: token has already been consumed. All active sessions in this family have been terminated."`).
- **Indistinguishable Retries vs. Replays:** The backend cannot distinguish between a malicious replay attack and a legitimate delayed retry arriving after 15 seconds (e.g., due to a sleeping mobile device, background tab suspension, dropped network response, or high network latency). Therefore, any delayed client retry after 15 seconds triggers the exact same family revocation.
- **Frontend Guidance:** The frontend must employ single-flight refresh coordination (see Axios client in Section N) to prevent parallel refresh calls, avoid indefinite automatic retries, and immediately require a clean user re-login if a `403 Forbidden` family revocation occurs.
- **Session Isolation:** Revoking one token family (logging out Device A) does not impact independent active token families of the same user (Device B remains logged in).

---

### Endpoint: Health Check

- **Method:** `GET`
- **Endpoint:** `/api/health`
- **Authentication:** Not required (Public)
- **Allowed Role:** Any / Public
- **Headers:** None
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:** None
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "TutorHub API is running"
}
```
- **Error Responses:** None under normal operation.
- **Frontend Notes:** Use as a ping endpoint to check backend reachability before launching critical flows.
```javascript
// Example Call (Fetch)
const res = await fetch("http://localhost:5000/api/health");
const data = await res.json();
console.log(data.message); // "TutorHub API is running"
```

---

### Endpoint: Register User

- **Method:** `POST`
- **Endpoint:** `/api/auth/register`
- **Authentication:** Not required (Public)
- **Allowed Role:** Any / Public
- **Headers:** `Content-Type: application/json`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:**
```json
{
  "name": "Jane Doe",
  "email": "jane@example.com",
  "password": "SecurePassword123!",
  "role": "STUDENT"
}
```
- **Field Types & Validation Rules:**
  - `name`: string, trimmed, 2 to 100 characters.
  - `email`: string, trimmed, valid email format, max 150 chars (automatically lowercased).
  - `password`: string, 8 to 72 bytes (bcrypt restriction).
  - `role`: string enum, strictly `"STUDENT"` or `"TUTOR"` (`ADMIN` registration is forbidden).
- **Success Response (HTTP 201):**
```json
{
  "success": true,
  "message": "User registered successfully",
  "data": {
    "user": {
      "id": "c3b879dc-8a9d-4e92-95f7-46327b82de40",
      "name": "Jane Doe",
      "email": "jane@example.com",
      "role": "STUDENT",
      "isActive": true,
      "createdAt": "2026-11-22T02:00:00.000Z"
    },
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
  }
}
```
- **Error Responses:**
  - `400 Bad Request`: Validation failure (short password, invalid email format, invalid role).
  - `409 Conflict`: `"Email is already registered"`.
- **Frontend Notes:** If `role === "STUDENT"`, an initial wallet is created with 500 coins. Store `accessToken` and `refreshToken` in storage (`localStorage`).
```javascript
// Example Call (Axios)
const res = await apiClient.post("/auth/register", {
  name: "Jane Doe",
  email: "jane@example.com",
  password: "SecurePassword123!",
  role: "STUDENT",
});
localStorage.setItem("tutorhub_access_token", res.data.data.accessToken);
localStorage.setItem("tutorhub_refresh_token", res.data.data.refreshToken);
```

---

### Endpoint: Login User

- **Method:** `POST`
- **Endpoint:** `/api/auth/login`
- **Authentication:** Not required (Public)
- **Allowed Role:** Any / Public
- **Headers:** `Content-Type: application/json`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:**
```json
{
  "email": "jane@example.com",
  "password": "SecurePassword123!"
}
```
- **Field Types & Validation Rules:**
  - `email`: string, trimmed, valid email (lowercased).
  - `password`: string, non-empty.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "user": {
      "id": "c3b879dc-8a9d-4e92-95f7-46327b82de40",
      "name": "Jane Doe",
      "email": "jane@example.com",
      "role": "STUDENT",
      "profileImage": null,
      "isActive": true,
      "createdAt": "2026-11-22T02:00:00.000Z",
      "updatedAt": "2026-11-22T02:00:00.000Z"
    },
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
  }
}
```
- **Error Responses:**
  - `401 Unauthorized`: `"Invalid email or password"`.
  - `403 Forbidden`: `"Your account is inactive"`.
- **Frontend Notes:** Persist both tokens. If user is inactive, show account suspension notification.
```javascript
// Example Call (Axios)
const res = await apiClient.post("/auth/login", {
  email: "jane@example.com",
  password: "SecurePassword123!",
});
```

---

### Endpoint: Refresh Access Token

- **Method:** `POST`
- **Endpoint:** `/api/auth/refresh-token` *(Alias `/api/auth/refresh` also registered)*
- **Authentication:** Not required (Token validated from body)
- **Allowed Role:** Any
- **Headers:** `Content-Type: application/json`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:**
```json
{
  "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```
- **Field Types & Validation Rules:**
  - `refreshToken`: string, non-empty. Schema is `.strict()`.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Token refreshed successfully",
  "data": {
    "user": {
      "id": "c3b879dc-8a9d-4e92-95f7-46327b82de40",
      "name": "Jane Doe",
      "email": "jane@example.com",
      "role": "STUDENT",
      "isActive": true
    },
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
  }
}
```
- **Error Responses:**
  - `400 Bad Request`: Missing or non-string refresh token.
  - `401 Unauthorized`: `"Invalid or expired refresh token"` / `"Invalid or unrecorded refresh token"`.
  - `403 Forbidden`: 
    - `"Refresh token reuse detected: token has already been consumed. All active sessions in this family have been terminated."`
    - `"User account is inactive or no longer exists"`.
- **Frontend Notes:** Use single-flight queue to prevent duplicate concurrent refresh requests. Update both `accessToken` and `refreshToken` in storage upon response.
```javascript
// Example Call (Axios)
const res = await axios.post("http://localhost:5000/api/auth/refresh-token", {
  refreshToken: localStorage.getItem("tutorhub_refresh_token"),
});
```

---

### Endpoint: Logout

- **Method:** `POST`
- **Endpoint:** `/api/auth/logout`
- **Authentication:** Optional (Idempotent safe no-op)
- **Allowed Role:** Any / Public
- **Headers:** `Content-Type: application/json`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body (Optional):**
```json
{
  "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Logged out successfully"
}
```
- **Error Responses:** Unexpected internal server errors return `500`.
- **Frontend Notes:** Always clear local storage tokens after calling logout, regardless of network response.
```javascript
// Example Call (Axios)
await apiClient.post("/auth/logout", {
  refreshToken: localStorage.getItem("tutorhub_refresh_token"),
});
localStorage.clear();
```

---

### Endpoint: Get Current Authenticated User (Auth Module)

- **Method:** `GET`
- **Endpoint:** `/api/auth/me`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Headers:** `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:** None
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Current user retrieved successfully",
  "data": {
    "id": "c3b879dc-8a9d-4e92-95f7-46327b82de40",
    "name": "Jane Doe",
    "email": "jane@example.com",
    "role": "STUDENT",
    "profileImage": "https://res.cloudinary.com/.../profile.jpg",
    "isActive": true,
    "createdAt": "2026-11-22T02:00:00.000Z",
    "updatedAt": "2026-11-22T02:00:00.000Z",
    "tutorProfile": null,
    "wallet": {
      "id": "7fa12345-6789-abcd-ef01-234567890abc",
      "availableCoins": "500",
      "heldCoins": "0",
      "totalCoins": "500"
    }
  }
}
```
- **Error Responses:**
  - `401 Unauthorized`: Token missing or invalid.
  - `403 Forbidden`: Account is inactive.
- **Frontend Notes:** Call on app startup to rehydrate user and wallet state.

---

## Section D — User APIs

### Base Path: `/api/users`

---

### Endpoint: Get Own User Profile

- **Method:** `GET`
- **Endpoint:** `/api/users/me`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Headers:** `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:** None
- **Success Response (HTTP 200):** Same structure as `/api/auth/me`.
- **Frontend Notes:** Alias for `/api/auth/me`.
```javascript
// Example Call (Axios)
const res = await apiClient.get("/users/me");
console.log(res.data.data.wallet.availableCoins);
```

---

### Endpoint: Update Own Profile

- **Method:** `PATCH`
- **Endpoint:** `/api/users/me`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:**
```json
{
  "name": "Jane Smith"
}
```
- **Validation Rules:** `name`: string, trimmed, 2 to 100 characters. Schema is `.strict()`.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Profile updated successfully",
  "data": {
    "id": "c3b879dc-8a9d-4e92-95f7-46327b82de40",
    "name": "Jane Smith",
    "email": "jane@example.com",
    "role": "STUDENT",
    "profileImage": null,
    "updatedAt": "2026-11-22T02:15:00.000Z"
  }
}
```
- **Frontend Notes:** Only `name` can be updated through this endpoint. Email and role changes are forbidden.

---

### Endpoint: Change Password

- **Method:** `PATCH`
- **Endpoint:** `/api/users/change-password`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:**
```json
{
  "currentPassword": "OldPassword123!",
  "newPassword": "NewStrongPassword456!"
}
```
- **Validation Rules:**
  - `currentPassword`: string, non-empty.
  - `newPassword`: string, 8 to 72 bytes, must differ from current password.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Password changed successfully"
}
```
- **Error Responses:**
  - `400 Bad Request`: `"Current password is incorrect"` or `"New password must be different from current password"`.
```javascript
// Example Call (Axios)
await apiClient.patch("/users/change-password", {
  currentPassword: "OldPassword123!",
  newPassword: "NewStrongPassword456!",
});
```

---

### Endpoint: Upload Profile Image

- **Method:** `PATCH`
- **Endpoint:** `/api/users/me/profile-image`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Headers:** `Content-Type: multipart/form-data`, `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:** `FormData` containing binary field `profileImage`.
- **Validation Rules:** Max 5MB file size, MIME type must start with `image/`.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Profile image uploaded successfully",
  "data": {
    "id": "c3b879dc-8a9d-4e92-95f7-46327b82de40",
    "name": "Jane Smith",
    "profileImage": "https://res.cloudinary.com/demo/image/upload/v1234567/tutorhub/profiles/xyz.jpg",
    "updatedAt": "2026-11-22T02:20:00.000Z"
  }
}
```
- **Frontend Notes:** Automatically deletes old image from Cloudinary if previously set.
```javascript
// Example Call (Axios)
const formData = new FormData();
formData.append("profileImage", fileInput.files[0]);
const res = await apiClient.patch("/users/me/profile-image", formData, {
  headers: { "Content-Type": "multipart/form-data" },
});
```

---

### Endpoint: Get Public Profile by User ID

- **Method:** `GET`
- **Endpoint:** `/api/users/:userId`
- **Authentication:** Not required (Public)
- **Allowed Role:** Any / Public
- **Headers:** None
- **Path Parameters:** `userId`: UUID string.
- **Query Parameters:** None
- **Request Body:** None
- **Success Response (HTTP 200) — Tutor Example:**
```json
{
  "success": true,
  "message": "User profile retrieved successfully",
  "data": {
    "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "name": "Prof. Alan Turing",
    "role": "TUTOR",
    "profileImage": "https://res.cloudinary.com/.../tutor.jpg",
    "createdAt": "2026-11-20T10:00:00.000Z",
    "tutorProfile": {
      "bio": "Expert in Computer Science, Discrete Mathematics and Logic.",
      "hourlyRateCoins": 120,
      "subjects": [
        {
          "id": "e4f5a6b7-c8d9-0123-ef45-678901234567",
          "name": "Computer Science"
        }
      ]
    }
  }
}
```
- **Error Responses:**
  - `400 Bad Request`: Malformed UUID.
  - `404 Not Found`: User does not exist, is inactive, or has role `ADMIN`.

---

## Section E — Tutor APIs

### Base Path: `/api/tutors`

> [!NOTE] Product Decision — Tutor Verification Architecture:
> Tutor verification is intentionally **NOT supported** as an active product feature.
> - The `isVerified` field present in tutor profile responses is a legacy database schema column (`@default(false)`).
> - All registered tutors can create profiles, link subjects, configure weekly availability, appear immediately in public search results (`GET /api/tutors`), and receive student bookings without administrative verification or approval.
> - Frontend developers should not build a verification status badge, approval UI, or verification gate into the client application.

---

### Endpoint: Browse & Search Tutors (Public)

- **Method:** `GET`
- **Endpoint:** `/api/tutors`
- **Authentication:** Not required (Public)
- **Allowed Role:** Any / Public
- **Headers:** None
- **Path Parameters:** None
- **Query Parameters:**
  - `search` (optional string): Matches tutor name or bio.
  - `subjectId` (optional UUID): Filter by subject taught.
  - `minRate` (optional integer $\ge 1$): Min hourly coins.
  - `maxRate` (optional integer $\ge 1$): Max hourly coins (`minRate <= maxRate`).
  - `page` (optional integer, default `1`).
  - `limit` (optional integer, default `10`, max `50`).
- **Request Body:** None
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Tutors retrieved successfully",
  "data": [
    {
      "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "name": "Prof. Alan Turing",
      "profileImage": "https://res.cloudinary.com/.../tutor.jpg",
      "tutorProfile": {
        "id": "99887766-5544-3322-1100-aabbccddeeff",
        "bio": "Expert in Computer Science and Logic.",
        "hourlyRateCoins": 120,
        "isVerified": true,
        "subjects": [
          {
            "subject": {
              "id": "e4f5a6b7-c8d9-0123-ef45-678901234567",
              "name": "Computer Science"
            }
          }
        ],
        "availabilities": [
          {
            "id": "11223344-5566-7788-9900-aabbccddeeff",
            "dayOfWeek": 1,
            "startTime": "1970-01-01T09:00:00.000Z",
            "endTime": "1970-01-01T17:00:00.000Z",
            "timezone": "Asia/Dhaka",
            "isActive": true
          }
        ]
      }
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 10,
    "totalTutors": 1,
    "totalPages": 1
  }
}
```

---

### Endpoint: Create Tutor Profile

- **Method:** `POST`
- **Endpoint:** `/api/tutors/profile`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:**
```json
{
  "bio": "Experienced mathematics and physics tutor with 5+ years of teaching experience.",
  "hourlyRateCoins": 100
}
```
- **Validation Rules:** `bio`: string, trimmed, 20 to 1000 characters. `hourlyRateCoins`: integer $> 0$.
- **Success Response (HTTP 201):**
```json
{
  "success": true,
  "message": "Tutor profile created successfully",
  "data": {
    "id": "99887766-5544-3322-1100-aabbccddeeff",
    "userId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "bio": "Experienced mathematics and physics tutor with 5+ years of teaching experience.",
    "hourlyRateCoins": 100,
    "isVerified": false,
    "createdAt": "2026-11-22T02:00:00.000Z",
    "updatedAt": "2026-11-22T02:00:00.000Z"
  }
}
```
- **Error Responses:** `409 Conflict`: `"Tutor profile already exists"`.

---

### Endpoint: Get Own Tutor Profile

- **Method:** `GET`
- **Endpoint:** `/api/tutors/profile`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:** None
- **Success Response (HTTP 200):** Returns tutor profile object.

---

### Endpoint: Update Tutor Profile

- **Method:** `PATCH`
- **Endpoint:** `/api/tutors/profile`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:**
```json
{
  "bio": "Updated bio text with expanded research interests.",
  "hourlyRateCoins": 140
}
```
- **Success Response (HTTP 200):** Returns updated tutor profile.

---

### Endpoint: Add Subject to Tutor

- **Method:** `POST`
- **Endpoint:** `/api/tutors/subjects`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Request Body:**
```json
{
  "subjectId": "e4f5a6b7-c8d9-0123-ef45-678901234567"
}
```
- **Success Response (HTTP 201):** Returns linked subject record.

---

### Endpoint: Remove Subject from Tutor

- **Method:** `DELETE`
- **Endpoint:** `/api/tutors/subjects/:subjectId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Path Parameters:** `subjectId`: UUID string.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Subject removed successfully"
}
```

---

### Endpoint: Get Tutor's Subjects

- **Method:** `GET`
- **Endpoint:** `/api/tutors/subjects`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Success Response (HTTP 200):** Returns array of subjects taught by this tutor.

---

### Endpoint: Create Tutor Availability Slot

- **Method:** `POST`
- **Endpoint:** `/api/tutors/availability`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Request Body:**
```json
{
  "dayOfWeek": 1,
  "startTime": "09:00",
  "endTime": "12:00",
  "timezone": "Asia/Dhaka"
}
```
- **Validation Rules:**
  - `dayOfWeek`: integer `0` to `6`.
  - `startTime`, `endTime`: `HH:mm` 24-hr strings. `startTime < endTime`.
  - Overlap check: returns `409 Conflict` if slot overlaps an existing active schedule.
- **Success Response (HTTP 201):** Returns created availability record.

---

### Endpoint: Get Tutor's Availabilities

- **Method:** `GET`
- **Endpoint:** `/api/tutors/availability`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Success Response (HTTP 200):** Returns array of weekly availability slots.

---

### Endpoint: Update Availability Slot

- **Method:** `PATCH`
- **Endpoint:** `/api/tutors/availability/:availabilityId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Path Parameters:** `availabilityId`: UUID string.
- **Request Body:** At least one of `dayOfWeek`, `startTime`, `endTime`, `timezone`, `isActive`.
- **Success Response (HTTP 200):** Returns updated availability record.

---

### Endpoint: Delete Availability Slot

- **Method:** `DELETE`
- **Endpoint:** `/api/tutors/availability/:availabilityId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Path Parameters:** `availabilityId`: UUID string.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Availability deleted successfully"
}
```

---

## Section F — Subject APIs

### Base Path: `/api/subjects`

---

### Endpoint: Get All Subjects (Public)

- **Method:** `GET`
- **Endpoint:** `/api/subjects`
- **Authentication:** Not required (Public)
- **Allowed Role:** Any / Public
- **Headers:** None
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:** None
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Subjects fetched successfully",
  "data": [
    {
      "id": "e4f5a6b7-c8d9-0123-ef45-678901234567",
      "name": "Computer Science",
      "description": "Programming, algorithms, and data structures"
    }
  ]
}
```

---

### Endpoint: Create Subject (Admin Only)

- **Method:** `POST`
- **Endpoint:** `/api/subjects`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Request Body:**
```json
{
  "name": "Physics",
  "description": "Classical mechanics, electromagnetism, and modern physics"
}
```
- **Validation Rules:** `name`: string, trimmed, 2 to 100 characters. `description`: optional string, max 1000 characters.
- **Success Response (HTTP 201):** Returns created subject record.

---

### Endpoint: Update Subject (Admin Only)

- **Method:** `PATCH`
- **Endpoint:** `/api/subjects/:subjectId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Path Parameters:** `subjectId`: UUID string.
- **Request Body:** At least one of `name`, `description`.
- **Success Response (HTTP 200):** Returns updated subject record.

---

### Endpoint: Delete Subject (Admin Only)

- **Method:** `DELETE`
- **Endpoint:** `/api/subjects/:subjectId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Path Parameters:** `subjectId`: UUID string.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Subject deleted successfully"
}
```

---

## Section G — Booking APIs

### Base Path: `/api/bookings`

All booking endpoints require an authenticated user (`Authorization: Bearer <accessToken>`).

### Booking Status State Machine
```mermaid
stateDiagram-v2
    [*] --> PENDING: Student creates booking (coins held in escrow)
    PENDING --> ACCEPTED: Tutor accepts (optional Zoom/Meet/Teams URL)
    PENDING --> REJECTED: Tutor rejects (escrow coins refunded)
    PENDING --> CANCELLED: Student/Tutor/Admin cancels (coins refunded)
    PENDING --> EXPIRED: Start time arrives (worker refunds coins)
    ACCEPTED --> COMPLETED: Tutor/Admin marks complete (coins captured to tutor)
    ACCEPTED --> CANCELLED: Cancelled before completion (coins refunded)
    COMPLETED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
    EXPIRED --> [*]
```

> [!NOTE] Background Expiration Worker & Timestamp Architecture:
> - **Internal Interval Loop:** The booking expiration worker runs directly in-process via Node.js `setInterval` (configured via `BOOKING_EXPIRATION_INTERVAL_MS`, defaulting to 60,000 ms / 60 seconds). It is **not** a cron job and does not require an external cron daemon or scheduling service.
> - **Exact Timestamp Fields:** Booking intervals strictly use `startsAt` and `endsAt` (ISO 8601 strings). The field `scheduledAt` does **not** exist in the database or API.
> - **Expiration Logic:** When `new Date() >= startsAt` for any `PENDING` booking, the worker atomically transitions the booking to `EXPIRED` and refunds all held coins back to the student's available balance (`BOOKING_RELEASE`).

---

### Endpoint: Create Booking Request (Student Only)

- **Method:** `POST`
- **Endpoint:** `/api/bookings`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `STUDENT`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:**
```json
{
  "tutorId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "subjectId": "e4f5a6b7-c8d9-0123-ef45-678901234567",
  "startsAt": "2026-11-24T10:00:00.000Z",
  "endsAt": "2026-11-24T11:00:00.000Z"
}
```
- **Validation Rules & Invariants:**
  - `tutorId`, `subjectId`: UUID strings.
  - `startsAt`, `endsAt`: ISO 8601 strings.
  - **Minute Alignment:** Both timestamps must have zero seconds and zero milliseconds (`startsAt % 60000 === 0`).
  - **Duration:** 15 to 360 minutes (6 hours).
  - **Future Only:** `startsAt > now()`.
  - **Self-Booking:** Rejects booking self (`studentId !== tutorId`).
  - **Wallet Balance:** Student must have `availableCoins >= totalCoins`.
- **Atomic Escrow Action:** Decrements student `availableCoins` by `totalCoins`, increments `heldCoins` by `totalCoins`, records `BOOKING_HOLD` ledger entry.
- **Success Response (HTTP 201):**
```json
{
  "success": true,
  "message": "Booking request created successfully",
  "data": {
    "id": "77889900-aabb-ccdd-eeff-112233445566",
    "studentId": "c3b879dc-8a9d-4e92-95f7-46327b82de40",
    "tutorId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "subjectId": "e4f5a6b7-c8d9-0123-ef45-678901234567",
    "startsAt": "2026-11-24T10:00:00.000Z",
    "endsAt": "2026-11-24T11:00:00.000Z",
    "durationMinutes": 60,
    "hourlyRateCoins": 120,
    "totalCoins": "120",
    "status": "PENDING",
    "meetingUrl": null,
    "requestedAt": "2026-11-22T02:00:00.000Z",
    "student": {
      "id": "c3b879dc-8a9d-4e92-95f7-46327b82de40",
      "name": "Jane Doe",
      "email": "jane@example.com",
      "profileImage": null
    },
    "tutor": {
      "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "name": "Prof. Alan Turing",
      "email": "alan@example.com",
      "profileImage": "https://res.cloudinary.com/.../tutor.jpg"
    },
    "subject": {
      "id": "e4f5a6b7-c8d9-0123-ef45-678901234567",
      "name": "Computer Science"
    }
  }
}
```

---

### Endpoint: Get Student's Booking History

- **Method:** `GET`
- **Endpoint:** `/api/bookings/student`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `STUDENT`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Query Parameters:**
  - `status`: optional enum (`PENDING`, `ACCEPTED`, `REJECTED`, `CANCELLED`, `COMPLETED`, `EXPIRED`).
  - `page`: default `1`.
  - `limit`: default `10` (max 100).
  - `sortBy`: `"startsAt"` (default) or `"createdAt"`.
  - `sortOrder`: `"asc"` or `"desc"` (default).
- **Success Response (HTTP 200):** Paginated booking list.

---

### Endpoint: Get Tutor's Bookings

- **Method:** `GET`
- **Endpoint:** `/api/bookings/tutor`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Query Parameters:** Same filtering and pagination parameters as student history.
- **Success Response (HTTP 200):** Paginated booking list.

---

### Endpoint: Get Booking by ID

- **Method:** `GET`
- **Endpoint:** `/api/bookings/:bookingId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Student owner, Tutor owner, or Admin
- **Headers:** `Authorization: Bearer <accessToken>`
- **Path Parameters:** `bookingId`: UUID string.
- **Success Response (HTTP 200):** Full single booking object.

---

### Endpoint: Accept Booking Request (Tutor Only)

- **Method:** `PATCH`
- **Endpoint:** `/api/bookings/:bookingId/accept`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR` (Assigned tutor only)
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Path Parameters:** `bookingId`: UUID string.
- **Request Body (Optional):**
```json
{
  "meetingUrl": "https://us04web.zoom.us/j/123456789?pwd=meetingsecret123"
}
```
*Note: `{}` or omitting `meetingUrl` is valid; `meetingUrl` defaults to `null`.*
- **Strict Meeting URL Validation Rules (Task 4.14):**
  - **Protocol:** Strictly `https:` (rejects `http:`, `ftp:`, `javascript:`, etc.).
  - **No Userinfo:** Rejects `user:pass@`.
  - **Port:** Default 443 or omitted only (rejects `:8080`, `:8443`, etc.).
  - **Length:** Max 500 characters.
  - **Approved Provider Allowlist Only:**
    - Zoom: `zoom.us` or subdomains `*.zoom.us`.
    - Google Meet: exactly `meet.google.com`.
    - Microsoft Teams: exactly `teams.microsoft.com`.
  - **Rejections:** Rejects phishing lookalikes (`zoom.us.evil.com`, `meet.google.com.attacker.com`), loopbacks (`localhost`, `127.0.0.1`), RFC 1918 IPs, and trailing-dot bypasses (`meet.google.com.`).
- **Conflict Cleanup:** Overlapping `PENDING` bookings for this tutor are automatically set to `REJECTED` and their escrow coins refunded.
- **Success Response (HTTP 200):** Returns updated booking with `status: "ACCEPTED"`. Generates student notification with meeting link.

> [!IMPORTANT]
> Automatic Zoom meeting creation via server-side Zoom API OAuth is **NOT implemented**. Tutors must provide a manual Zoom, Google Meet, or Teams link, or accept without a URL.

---

### Endpoint: Reject Booking Request (Tutor Only)

- **Method:** `PATCH`
- **Endpoint:** `/api/bookings/:bookingId/reject`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR` (Assigned tutor only)
- **Headers:** `Authorization: Bearer <accessToken>`
- **Path Parameters:** `bookingId`: UUID string.
- **Behavior:** Status becomes `REJECTED`. Decrements student `heldCoins`, increments `availableCoins`, records `BOOKING_RELEASE` ledger entry.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Booking rejected successfully",
  "data": { ... }
}
```

---

### Endpoint: Cancel Booking

- **Method:** `PATCH`
- **Endpoint:** `/api/bookings/:bookingId/cancel`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Student owner, Tutor owner, or Admin
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Path Parameters:** `bookingId`: UUID string.
- **Request Body:**
```json
{
  "cancellationReason": "Sudden conflict in schedule"
}
```
- **Validation Rules:** `cancellationReason`: string, trimmed, 3 to 500 characters.
- **Rules:** Cannot cancel a booking already `COMPLETED`, `REJECTED`, `EXPIRED`, or `CANCELLED`.
- **Coin Escrow Release:** If cancelled from `PENDING` or `ACCEPTED` status, held coins are immediately refunded to the student.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Booking cancelled successfully",
  "data": { ... }
}
```

---

### Endpoint: Complete Booking

- **Method:** `PATCH`
- **Endpoint:** `/api/bookings/:bookingId/complete`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR` (Assigned tutor) or `ADMIN`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Path Parameters:** `bookingId`: UUID string.
- **Rules:**
  - Booking must be in `ACCEPTED` status.
  - Current time must be past `endsAt` (session must have ended).
- **Atomic Capture Action:**
  1. Decrements student `heldCoins` by `totalCoins` (`BOOKING_CAPTURE`).
  2. Increments tutor `availableCoins` by `totalCoins` (`TUTOR_EARNING`).
  3. Updates booking status to `COMPLETED` and sets `completedAt`.
  4. Dispatches `BOOKING_COMPLETED` notification to student.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Booking marked as completed successfully",
  "data": { ... }
}
```

---

## Section H — Wallet APIs

### Base Path: `/api/wallet`

All wallet endpoints require an authenticated user (`Authorization: Bearer <accessToken>`).

### Wallet Coins Formula
$$\text{totalCoins} = \text{availableCoins} + \text{heldCoins}$$
- **`availableCoins`**: Free balance available for booking new sessions.
- **`heldCoins`**: Escrow balance currently locked for pending or accepted sessions.
- **500 Welcome Coins:** Automatically awarded upon registration to `STUDENT` accounts only. Tutors and Admins start with 0 coins.

---

### Endpoint: Get Own Wallet Balance

- **Method:** `GET`
- **Endpoint:** `/api/wallet/me`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Headers:** `Authorization: Bearer <accessToken>`
- **Path Parameters:** None
- **Query Parameters:** None
- **Request Body:** None
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Wallet retrieved successfully",
  "data": {
    "id": "7fa12345-6789-abcd-ef01-234567890abc",
    "availableCoins": "380",
    "heldCoins": "120",
    "totalCoins": "500",
    "createdAt": "2026-11-22T02:00:00.000Z",
    "updatedAt": "2026-11-22T02:10:00.000Z"
  }
}
```

---

### Endpoint: Get Wallet Transactions History

- **Method:** `GET`
- **Endpoint:** `/api/wallet/transactions` *(Alias `/api/wallet/me/transactions` also registered)*
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Headers:** `Authorization: Bearer <accessToken>`
- **Query Parameters:**
  - `type` (optional enum): `"BOOKING_HOLD"`, `"BOOKING_RELEASE"`, `"BOOKING_CAPTURE"`, `"TUTOR_EARNING"`, `"ADMIN_CREDIT"`, `"ADMIN_DEBIT"`.
  - `page` (optional integer, default `1`).
  - `limit` (optional integer, default `10`, max `100`).
- **Success Response (HTTP 200):** Paginated ledger transaction list.

---

### Endpoint: Mock Coin Top-Up (Development & Test Environments ONLY)

> [!WARNING]
> This endpoint is strictly restricted to `NODE_ENV === "development"` or `"test"`. In staging or production, it immediately fails closed with `403 Forbidden`. **It is not a production payment gateway.**

- **Method:** `POST`
- **Endpoint:** `/api/wallet/mock-topup`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user in Dev/Test
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Request Body:**
```json
{
  "coins": 250,
  "idempotencyKey": "client-topup-req-abc-12345"
}
```
- **Validation Rules:** `coins`: positive integer, max 50,000. `idempotencyKey`: string, trimmed, 8 to 100 characters. Re-submitting an identical key returns `409 Conflict`.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Mock coin top-up completed successfully",
  "data": {
    "wallet": {
      "id": "7fa12345-6789-abcd-ef01-234567890abc",
      "availableCoins": "750",
      "heldCoins": "0",
      "totalCoins": "750"
    },
    "transaction": {
      "id": "33445566-7788-99aa-bbcc-ddeeff001122",
      "type": "ADMIN_CREDIT",
      "availableDelta": "250",
      "heldDelta": "0",
      "note": "Mock top-up: +250 coins"
    }
  }
}
```

---

## Section I — Notification APIs

### Base Path: `/api/notifications`

All notification endpoints require authentication (`Authorization: Bearer <accessToken>`).

---

### Endpoint: Get Notifications

- **Method:** `GET`
- **Endpoint:** `/api/notifications`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Query Parameters:**
  - `read` (optional boolean string: `"true"` or `"false"`).
  - `type` (optional notification type enum).
  - `page`: default `1`.
  - `limit`: default `10` (max 100).
- **Success Response (HTTP 200):** Paginated notifications array.

---

### Endpoint: Get Unread Notification Count

- **Method:** `GET`
- **Endpoint:** `/api/notifications/unread-count`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Unread notification count retrieved successfully",
  "data": {
    "unreadCount": 3
  }
}
```

---

### Endpoint: Mark All Notifications as Read

- **Method:** `PATCH`
- **Endpoint:** `/api/notifications/read-all`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Any authenticated user
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "All notifications marked as read",
  "data": {
    "updatedCount": 3
  }
}
```

---

### Endpoint: Mark Single Notification as Read

- **Method:** `PATCH`
- **Endpoint:** `/api/notifications/:notificationId/read`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Owner of the notification
- **Path Parameters:** `notificationId`: UUID string.
- **Success Response (HTTP 200):** Returns notification with updated `readAt` timestamp.

---

### Endpoint: Delete Notification

- **Method:** `DELETE`
- **Endpoint:** `/api/notifications/:notificationId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** Owner of the notification
- **Path Parameters:** `notificationId`: UUID string.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Notification deleted successfully"
}
```

---

## Section J — Review APIs

### Base Path: `/api/reviews`

---

### Endpoint: Create Review (Student Only)

- **Method:** `POST`
- **Endpoint:** `/api/reviews`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `STUDENT`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer <accessToken>`
- **Request Body:**
```json
{
  "bookingId": "77889900-aabb-ccdd-eeff-112233445566",
  "rating": 5,
  "comment": "Outstanding explanation of computational complexity!"
}
```
- **Validation Rules & Invariants:**
  - `bookingId`: UUID string. Must belong to student. Booking must be `COMPLETED`.
  - `rating`: integer between `1` and `5`.
  - `comment`: optional string, trimmed, 3 to 2000 characters.
  - **Duplicate Prevention:** Database unique constraint prevents reviewing the same booking or tutor more than once (`409 Conflict`).
- **Success Response (HTTP 201):** Returns created review object.

---

### Endpoint: Get Student's Submitted Reviews

- **Method:** `GET`
- **Endpoint:** `/api/reviews/my`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `STUDENT`
- **Query Parameters:** `page`, `limit`
- **Success Response (HTTP 200):** Paginated review list.

---

### Endpoint: Get Tutor's Received Reviews

- **Method:** `GET`
- **Endpoint:** `/api/reviews/received`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Query Parameters:** `page`, `limit`
- **Success Response (HTTP 200):** Paginated review list.

---

### Endpoint: Get Public Tutor Reviews

- **Method:** `GET`
- **Endpoint:** `/api/reviews/tutor/:tutorId`
- **Authentication:** Not required (Public)
- **Allowed Role:** Any / Public
- **Path Parameters:** `tutorId`: User UUID of the tutor.
- **Query Parameters:** `page`, `limit`
- **Success Response (HTTP 200):** Paginated review list.

---

## Section K — Admin APIs

### Base Path: `/api/admin`

All admin endpoints require `authenticate` and `authorize("ADMIN")`. Calling without an admin token returns `403 Forbidden`.

---

### Endpoint: Get Dashboard Overview Statistics

- **Method:** `GET`
- **Endpoint:** `/api/admin/dashboard/stats`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Dashboard statistics fetched successfully",
  "data": {
    "users": {
      "total": 150,
      "students": 110,
      "tutors": 38,
      "admins": 2,
      "active": 145,
      "inactive": 5
    },
    "bookings": {
      "total": 320,
      "pending": 15,
      "accepted": 45,
      "completed": 210,
      "rejected": 25,
      "cancelled": 15,
      "expired": 10
    },
    "revenue": {
      "totalVolumeCoins": "25200",
      "heldCoins": "5400"
    }
  }
}
```

---

### Endpoint: Get Booking Analytics

- **Method:** `GET`
- **Endpoint:** `/api/admin/dashboard/bookings`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Query Parameters:** `from` (optional date string), `to` (optional date string). `from <= to`.
- **Success Response (HTTP 200):** Status breakdowns, total coins, and daily booking volume trends.

---

### Endpoint: Get Admin Bookings List

- **Method:** `GET`
- **Endpoint:** `/api/admin/bookings`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Query Parameters:** `status`, `studentId`, `tutorId`, `subjectId`, `from`, `to`, `page`, `limit`
- **Success Response (HTTP 200):** Paginated list of all platform bookings.

---

### Endpoint: Get Admin Booking Details by ID

- **Method:** `GET`
- **Endpoint:** `/api/admin/bookings/:bookingId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Path Parameters:** `bookingId`: UUID string.
- **Success Response (HTTP 200):** Comprehensive single booking details including linked transactions and reviews.

---

### Endpoint: Get Transaction Analytics

- **Method:** `GET`
- **Endpoint:** `/api/admin/dashboard/transactions`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Query Parameters:** `from`, `to`
- **Success Response (HTTP 200):** Breakdown by transaction type and volume.

---

### Endpoint: Get Admin Transactions Ledger

- **Method:** `GET`
- **Endpoint:** `/api/admin/transactions`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Query Parameters:** `type`, `walletId`, `bookingId`, `userId`, `from`, `to`, `page`, `limit`
- **Success Response (HTTP 200):** Paginated platform ledger entries.

---

### Endpoint: Get Admin Transaction by ID

- **Method:** `GET`
- **Endpoint:** `/api/admin/transactions/:transactionId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Path Parameters:** `transactionId`: UUID string.
- **Success Response (HTTP 200):** Full ledger record details.

---

### Endpoint: Get User Directory

- **Method:** `GET`
- **Endpoint:** `/api/admin/users`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Query Parameters:** `search`, `role`, `isActive`, `page`, `limit`
- **Success Response (HTTP 200):** Paginated platform users list.

---

### Endpoint: Update User Account Status (Activate / Suspend)

- **Method:** `PATCH`
- **Endpoint:** `/api/admin/users/:userId/status`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Path Parameters:** `userId`: UUID string.
- **Request Body:**
```json
{
  "isActive": false
}
```
- **Validation Rules:** `isActive`: boolean. Admins cannot deactivate their own account (`400 Bad Request`).
- **Success Response (HTTP 200):** Returns updated user object.

---

### Endpoint: Get User Details by ID (Admin View)

- **Method:** `GET`
- **Endpoint:** `/api/admin/users/:userId`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `ADMIN`
- **Path Parameters:** `userId`: UUID string.
- **Success Response (HTTP 200):** Full user record including wallet, tutor profile, and subjects.

---

## Section L — Google OAuth & Calendar Integration

### Base Path: `/api/google`

> [!IMPORTANT] Google Integration Scope & Pending Calendar Synchronization:
> The implemented backend functionality covers **Google OAuth account connection only**:
> - Initiating OAuth authorization consent flow (`GET /api/google/connect`)
> - Handling OAuth callback, exchanging code for tokens, and cryptographically verifying Google ID tokens (`GET /api/google/callback`)
> - Encrypting and persisting refresh/access tokens with AES-256-GCM in the `GoogleAccount` database record
> - Querying account connection status (`GET /api/google/status`)
> - Disconnecting account and revoking Google OAuth credentials (`DELETE /api/google/disconnect`)
>
> **Automated Google Calendar event creation or synchronization during booking creation/acceptance is NOT implemented** and remains a pending roadmap feature. Tutors and students should not expect booking sessions to automatically appear in Google Calendar at this stage.

---

### Endpoint: Initiate Google OAuth Connection

- **Method:** `GET`
- **Endpoint:** `/api/google/connect`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Google OAuth authorization URL generated",
  "data": {
    "authorizationUrl": "https://accounts.google.com/o/oauth2/v2/auth?response_type=code&client_id=...&scope=openid+email+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcalendar.events&state=..."
  }
}
```
*Frontend Action: Redirect the browser window to `authorizationUrl`.*

---

### Endpoint: Google OAuth Callback

- **Method:** `GET`
- **Endpoint:** `/api/google/callback`
- **Authentication:** Managed via OAuth `state` and `code` query parameters
- **Allowed Role:** Browser redirect / Public
- **Query Parameters:** `code`, `state`, `error` (if user cancelled).
- **Behavior:**
  - If `FRONTEND_GOOGLE_SUCCESS_URL` is configured: Redirects browser to frontend.
  - If error and `FRONTEND_GOOGLE_ERROR_URL` configured: Redirects to frontend with `?error=safe_code`.
  - Otherwise: Responds with JSON `{ success: true, message: "Google account successfully connected", data: { googleEmail, connectedAt } }`.

---

### Endpoint: Get Google Connection Status

- **Method:** `GET`
- **Endpoint:** `/api/google/status`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "data": {
    "isConnected": true,
    "googleEmail": "tutor@gmail.com",
    "scopes": [
      "openid",
      "email",
      "https://www.googleapis.com/auth/calendar.events"
    ],
    "connectedAt": "2026-11-22T02:00:00.000Z"
  }
}
```

---

### Endpoint: Disconnect Google Account

- **Method:** `DELETE`
- **Endpoint:** `/api/google/disconnect`
- **Authentication:** Required (Bearer Access Token)
- **Allowed Role:** `TUTOR`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Behavior:** Revokes refresh token at Google's revoke endpoint. If remote revocation succeeds or token was already invalid, deletes local `GoogleAccount` record.
- **Success Response (HTTP 200):**
```json
{
  "success": true,
  "message": "Google account successfully disconnected and revoked"
}
```

---

## Section M — Consolidated API Endpoint Reference

| Module | Method | Endpoint | Authentication | Allowed Role | Purpose |
|---|---|---|---|---|---|
| **Health** | `GET` | `/api/health` | None | Public | Health check / uptime ping |
| **Auth** | `POST` | `/api/auth/register` | None | Public | Register new Student or Tutor (500 free coins for student) |
| **Auth** | `POST` | `/api/auth/login` | None | Public | Authenticate with email/password; returns token pair |
| **Auth** | `POST` | `/api/auth/refresh-token` | None | Public | Rotate refresh token with 15s grace window & replay guard |
| **Auth** | `POST` | `/api/auth/refresh` | None | Public | Alias for `/api/auth/refresh-token` |
| **Auth** | `POST` | `/api/auth/logout` | Optional | Public / Any | Invalidate refresh token family; idempotent safe logout |
| **Auth** | `GET` | `/api/auth/me` | Bearer Token | Authenticated | Retrieve own user profile and formatted coin wallet |
| **User** | `GET` | `/api/users/me` | Bearer Token | Authenticated | Retrieve own user profile and formatted coin wallet |
| **User** | `PATCH` | `/api/users/me` | Bearer Token | Authenticated | Update user name |
| **User** | `PATCH` | `/api/users/change-password` | Bearer Token | Authenticated | Update account password |
| **User** | `PATCH` | `/api/users/me/profile-image` | Bearer Token | Authenticated | Upload profile picture to Cloudinary (multipart/form-data) |
| **User** | `GET` | `/api/users/:userId` | None | Public | View public profile of Student or Tutor (Admins return 404) |
| **Tutor** | `GET` | `/api/tutors` | None | Public | Browse and search tutors with filters & pagination |
| **Tutor** | `POST` | `/api/tutors/profile` | Bearer Token | `TUTOR` | Create initial tutor profile (bio, hourly rate) |
| **Tutor** | `GET` | `/api/tutors/profile` | Bearer Token | `TUTOR` | Retrieve own tutor profile |
| **Tutor** | `PATCH` | `/api/tutors/profile` | Bearer Token | `TUTOR` | Update own tutor profile |
| **Tutor** | `POST` | `/api/tutors/subjects` | Bearer Token | `TUTOR` | Link a subject to tutor profile |
| **Tutor** | `DELETE` | `/api/tutors/subjects/:subjectId` | Bearer Token | `TUTOR` | Unlink a subject from tutor profile |
| **Tutor** | `GET` | `/api/tutors/subjects` | Bearer Token | `TUTOR` | List all subjects linked to tutor |
| **Tutor** | `POST` | `/api/tutors/availability` | Bearer Token | `TUTOR` | Add weekly availability time window |
| **Tutor** | `GET` | `/api/tutors/availability` | Bearer Token | `TUTOR` | List all weekly availability time windows |
| **Tutor** | `PATCH` | `/api/tutors/availability/:availabilityId` | Bearer Token | `TUTOR` | Update existing availability window |
| **Tutor** | `DELETE` | `/api/tutors/availability/:availabilityId` | Bearer Token | `TUTOR` | Delete availability window |
| **Subject** | `GET` | `/api/subjects` | None | Public | List all academic subjects in the platform |
| **Subject** | `POST` | `/api/subjects` | Bearer Token | `ADMIN` | Create a new subject |
| **Subject** | `PATCH` | `/api/subjects/:subjectId` | Bearer Token | `ADMIN` | Update an existing subject |
| **Subject** | `DELETE` | `/api/subjects/:subjectId` | Bearer Token | `ADMIN` | Delete a subject |
| **Booking** | `POST` | `/api/bookings` | Bearer Token | `STUDENT` | Book tutor session (holds escrow coins in wallet) |
| **Booking** | `GET` | `/api/bookings/student` | Bearer Token | `STUDENT` | View own student booking history |
| **Booking** | `GET` | `/api/bookings/tutor` | Bearer Token | `TUTOR` | View own incoming tutor booking sessions |
| **Booking** | `GET` | `/api/bookings/:bookingId` | Bearer Token | Student, Tutor, Admin | Get single booking details (ownership enforced) |
| **Booking** | `PATCH` | `/api/bookings/:bookingId/accept` | Bearer Token | `TUTOR` | Accept booking request (optional Zoom/Meet/Teams URL) |
| **Booking** | `PATCH` | `/api/bookings/:bookingId/reject` | Bearer Token | `TUTOR` | Reject booking request (refunds held coins) |
| **Booking** | `PATCH` | `/api/bookings/:bookingId/cancel` | Bearer Token | Student, Tutor, Admin | Cancel session with reason (refunds held coins) |
| **Booking** | `PATCH` | `/api/bookings/:bookingId/complete` | Bearer Token | `TUTOR`, `ADMIN` | Mark session complete (captures coins to tutor wallet) |
| **Wallet** | `GET` | `/api/wallet/me` | Bearer Token | Authenticated | View current coin balances (available, held, total) |
| **Wallet** | `GET` | `/api/wallet/transactions` | Bearer Token | Authenticated | View paginated transaction ledger entries |
| **Wallet** | `GET` | `/api/wallet/me/transactions` | Bearer Token | Authenticated | Alias for `/api/wallet/transactions` |
| **Wallet** | `POST` | `/api/wallet/mock-topup` | Bearer Token | Dev / Test only | Add test coins (disabled in production/staging) |
| **Review** | `POST` | `/api/reviews` | Bearer Token | `STUDENT` | Submit rating & review for completed booking |
| **Review** | `GET` | `/api/reviews/my` | Bearer Token | `STUDENT` | View reviews authored by student |
| **Review** | `GET` | `/api/reviews/received` | Bearer Token | `TUTOR` | View reviews received by tutor |
| **Review** | `GET` | `/api/reviews/tutor/:tutorId` | None | Public | View all reviews for a public tutor profile |
| **Notification** | `GET` | `/api/notifications` | Bearer Token | Authenticated | View paginated notifications |
| **Notification** | `GET` | `/api/notifications/unread-count` | Bearer Token | Authenticated | View count of unread notifications |
| **Notification** | `PATCH` | `/api/notifications/read-all` | Bearer Token | Authenticated | Mark all notifications as read |
| **Notification** | `PATCH` | `/api/notifications/:notificationId/read` | Bearer Token | Authenticated | Mark single notification as read |
| **Notification** | `DELETE` | `/api/notifications/:notificationId` | Bearer Token | Authenticated | Delete a notification |
| **Admin** | `GET` | `/api/admin/dashboard/stats` | Bearer Token | `ADMIN` | Platform overview KPIs (users, bookings, coins) |
| **Admin** | `GET` | `/api/admin/dashboard/bookings` | Bearer Token | `ADMIN` | Booking volume and status analytics |
| **Admin** | `GET` | `/api/admin/bookings` | Bearer Token | `ADMIN` | Search & filter all bookings across the platform |
| **Admin** | `GET` | `/api/admin/bookings/:bookingId` | Bearer Token | `ADMIN` | Detailed view of any booking |
| **Admin** | `GET` | `/api/admin/dashboard/transactions` | Bearer Token | `ADMIN` | Financial coin transaction analytics |
| **Admin** | `GET` | `/api/admin/transactions` | Bearer Token | `ADMIN` | Search & audit all wallet transactions platform-wide |
| **Admin** | `GET` | `/api/admin/transactions/:transactionId` | Bearer Token | `ADMIN` | Detailed view of single transaction ledger entry |
| **Admin** | `GET` | `/api/admin/users` | Bearer Token | `ADMIN` | Search & paginate all platform users |
| **Admin** | `PATCH` | `/api/admin/users/:userId/status` | Bearer Token | `ADMIN` | Toggle user active/suspended status |
| **Admin** | `GET` | `/api/admin/users/:userId` | Bearer Token | `ADMIN` | View full user profile details (admin view) |
| **Google** | `GET` | `/api/google/connect` | Bearer Token | `TUTOR` | Generate Google OAuth2 authorization link |
| **Google** | `GET` | `/api/google/callback` | OAuth Query | Public / Redirect | Exchange OAuth code, verify ID token, store credentials |
| **Google** | `GET` | `/api/google/status` | Bearer Token | `TUTOR` | Check if tutor has connected Google Calendar |
| **Google** | `DELETE` | `/api/google/disconnect` | Bearer Token | `TUTOR` | Revoke Google token and delete connection |

---

## Section N — Frontend API Integration Guide (React & JavaScript)

### 1. Recommended Frontend Client Setup
The following Axios client implementation includes:
- Base URL configuration from environment variables.
- Automatic `Authorization: Bearer <token>` attachment.
- **Single-Flight Concurrency Control:** When multiple API requests fail with `401 Unauthorized` simultaneously, only **one** refresh request is sent to `/api/auth/refresh-token`. All pending requests wait and retry using the new token.
- Automatic logout and redirection on token revocation or replay detection (`403 Forbidden`).

```javascript
// src/api/client.js
import axios from "axios";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api";

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

// Attach access token to every outgoing request
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("tutorhub_access_token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Single-flight refresh token queue
let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, token = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

// Response interceptor for automatic token refresh
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Handle 401 Unauthorized (Expired Access Token)
    if (error.response?.status === 401 && !originalRequest._retry) {
      if (originalRequest.url.includes("/auth/refresh-token") || originalRequest.url.includes("/auth/login")) {
        return Promise.reject(error);
      }

      const refreshToken = localStorage.getItem("tutorhub_refresh_token");
      if (!refreshToken) {
        handleForceLogout();
        return Promise.reject(error);
      }

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((newToken) => {
            originalRequest.headers.Authorization = `Bearer ${newToken}`;
            return apiClient(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const { data } = await axios.post(`${API_BASE_URL}/auth/refresh-token`, {
          refreshToken,
        });

        const newAccessToken = data.data.accessToken;
        const newRefreshToken = data.data.refreshToken;

        localStorage.setItem("tutorhub_access_token", newAccessToken);
        localStorage.setItem("tutorhub_refresh_token", newRefreshToken);

        apiClient.defaults.headers.common["Authorization"] = `Bearer ${newAccessToken}`;
        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;

        processQueue(null, newAccessToken);
        return apiClient(originalRequest);
      } catch (refreshErr) {
        processQueue(refreshErr, null);
        handleForceLogout();
        return Promise.reject(refreshErr);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

export const handleForceLogout = () => {
  localStorage.removeItem("tutorhub_access_token");
  localStorage.removeItem("tutorhub_refresh_token");
  localStorage.removeItem("tutorhub_user");
  window.location.href = "/login?session_expired=true";
};

export default apiClient;
```

---

## Section O — Frontend Workflow Examples

### 1. Student Registration & Welcome Balance Flow
```javascript
import apiClient from "../api/client";

export async function registerStudent(name, email, password) {
  try {
    const res = await apiClient.post("/auth/register", {
      name,
      email,
      password,
      role: "STUDENT",
    });

    localStorage.setItem("tutorhub_access_token", res.data.data.accessToken);
    localStorage.setItem("tutorhub_refresh_token", res.data.data.refreshToken);
    localStorage.setItem("tutorhub_user", JSON.stringify(res.data.data.user));

    const walletRes = await apiClient.get("/wallet/me");
    console.log("Welcome Coins Available:", walletRes.data.data.availableCoins); // "500"

    return { user: res.data.data.user, wallet: walletRes.data.data };
  } catch (err) {
    const errorMessage = err.response?.data?.message || "Registration failed";
    throw new Error(errorMessage);
  }
}
```

### 2. Tutor Registration, Profile Setup & Availability
```javascript
import apiClient from "../api/client";

export async function setupTutorAccount(tutorData) {
  // 1. Register as TUTOR
  const regRes = await apiClient.post("/auth/register", {
    name: tutorData.name,
    email: tutorData.email,
    password: tutorData.password,
    role: "TUTOR",
  });

  localStorage.setItem("tutorhub_access_token", regRes.data.data.accessToken);
  localStorage.setItem("tutorhub_refresh_token", regRes.data.data.refreshToken);

  // 2. Create Tutor Profile (Bio & Hourly Rate)
  await apiClient.post("/tutors/profile", {
    bio: tutorData.bio, // Must be >= 20 characters
    hourlyRateCoins: tutorData.hourlyRateCoins, // integer > 0
  });

  // 3. Link Subject
  await apiClient.post("/tutors/subjects", {
    subjectId: tutorData.subjectId,
  });

  // 4. Create Weekly Availability Window
  await apiClient.post("/tutors/availability", {
    dayOfWeek: 1, // 0 = Sunday, 1 = Monday, etc.
    startTime: "09:00",
    endTime: "17:00",
    timezone: "Asia/Dhaka",
  });

  return { success: true };
}
```

### 3. Student Booking Creation (Coin Escrow Hold)
```javascript
import apiClient from "../api/client";

export async function bookTutorSession(tutorId, subjectId, startDateTime, endDateTime) {
  const startDate = new Date(startDateTime);
  startDate.setSeconds(0, 0);

  const endDate = new Date(endDateTime);
  endDate.setSeconds(0, 0);

  try {
    const res = await apiClient.post("/bookings", {
      tutorId,
      subjectId,
      startsAt: startDate.toISOString(),
      endsAt: endDate.toISOString(),
    });

    console.log("Booking created with status:", res.data.data.status); // "PENDING"
    console.log("Total Coins Held in Escrow:", res.data.data.totalCoins);

    const walletRes = await apiClient.get("/wallet/me");
    return {
      booking: res.data.data,
      wallet: walletRes.data.data,
    };
  } catch (err) {
    if (err.response?.status === 400 && err.response?.data?.message?.includes("balance")) {
      throw new Error("Insufficient coin balance to book this session.");
    }
    throw new Error(err.response?.data?.message || "Booking creation failed.");
  }
}
```

### 4. Tutor Acceptance with Valid Meeting URL
```javascript
import apiClient from "../api/client";

export async function acceptBookingRequest(bookingId, meetingUrl = null) {
  const payload = meetingUrl ? { meetingUrl } : {};

  try {
    const res = await apiClient.patch(`/bookings/${bookingId}/accept`, payload);
    return res.data.data;
  } catch (err) {
    if (err.response?.data?.errors) {
      const fieldError = err.response.data.errors[0]?.message;
      throw new Error(fieldError || "Invalid meeting URL");
    }
    throw new Error(err.response?.data?.message || "Failed to accept booking");
  }
}
```

### 5. Automated Booking Expiration Handling
```javascript
// What the Frontend Needs to Know About Expiration:
// 1. The backend runs a periodic worker every 60 seconds (default).
// 2. Any booking still in 'PENDING' status whose startsAt <= new Date() is marked 'EXPIRED'.
// 3. Held escrow coins are automatically released back to the student's availableCoins.
// 4. In the UI, if current date > booking.startsAt and status === 'PENDING', the frontend
//    can optimistically render 'Expired' or poll GET /bookings/:id to receive status: 'EXPIRED'.
```

### 6. Wallet Transaction History Display
```javascript
import apiClient from "../api/client";

export async function fetchWalletOverview() {
  const [walletRes, txnRes] = await Promise.all([
    apiClient.get("/wallet/me"),
    apiClient.get("/wallet/transactions?page=1&limit=20"),
  ]);

  return {
    wallet: walletRes.data.data, // { availableCoins, heldCoins, totalCoins }
    transactions: txnRes.data.data,
    pagination: txnRes.data.pagination,
  };
}
```

### 7. Notification Handling Flow
```javascript
import apiClient from "../api/client";

export async function refreshNotifications() {
  const [listRes, countRes] = await Promise.all([
    apiClient.get("/notifications?limit=15"),
    apiClient.get("/notifications/unread-count"),
  ]);

  return {
    notifications: listRes.data.data,
    unreadCount: countRes.data.data.unreadCount,
  };
}

export async function markNotificationAsRead(id) {
  await apiClient.patch(`/notifications/${id}/read`);
}
```

### 8. Post-Session Review Submission
```javascript
import apiClient from "../api/client";

export async function submitSessionReview(bookingId, rating, comment) {
  const res = await apiClient.post("/reviews", {
    bookingId,
    rating, // 1 to 5 integer
    comment: comment || undefined,
  });
  return res.data.data;
}
```

### 9. Admin Platform Inspection
```javascript
import apiClient from "../api/client";

export async function loadAdminDashboard() {
  const [stats, bookings, users] = await Promise.all([
    apiClient.get("/admin/dashboard/stats"),
    apiClient.get("/admin/bookings?limit=10"),
    apiClient.get("/admin/users?limit=10"),
  ]);

  return {
    stats: stats.data.data,
    recentBookings: bookings.data.data,
    recentUsers: users.data.data,
  };
}
```

---

## Section P — Standard API Error Handling

### Global Error Format
The Express global error middleware in `src/app.js` formats all caught errors into a uniform response:

#### 1. Validation Error (`400 Bad Request`)
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "meetingUrl",
      "message": "Meeting URL must be a valid HTTPS URL from Zoom, Google Meet, or Microsoft Teams"
    }
  ]
}
```

#### 2. Authentication Error (`401 Unauthorized`)
```json
{
  "success": false,
  "message": "Invalid or expired token"
}
```

#### 3. Authorization Error (`403 Forbidden`)
```json
{
  "success": false,
  "message": "You do not have permission to access this resource"
}
```

#### 4. Not Found Error (`404 Not Found`)
```json
{
  "success": false,
  "message": "Booking not found"
}
```

#### 5. Conflict Error (`409 Conflict`)
```json
{
  "success": false,
  "message": "This record already exists"
}
```

#### 6. Internal Server Error (`500 Internal Server Error`)
```json
{
  "success": false,
  "message": "Internal server error"
}
```

---

## Section Q — Security & Architecture Notes

1. **Authentication Token Storage:**
   - Tokens are returned in JSON response bodies (`data.accessToken`, `data.refreshToken`).
   - The backend does **not** set `Set-Cookie` headers.
   - Frontend developers should store tokens in secure browser storage (`localStorage` or in-memory state) and attach them via headers.
2. **PostgreSQL Advisory Locks:**
   - To guarantee race-safety during concurrent token refresh and logout, the backend executes `SELECT pg_advisory_xact_lock(hashtext('family:' || family))`.
   - Booking operations execute Level 1 parent user locks (`SELECT id FROM users WHERE id IN (...) ORDER BY id ASC FOR UPDATE`) to prevent deadlocks between simultaneous bookings.
3. **Fail-Closed Startup Key Guard:**
   - The backend validates `TOKEN_ENCRYPTION_KEY` and `GOOGLE_TOKEN_ENCRYPTION_KEY` at startup. If either key is missing or not exactly 32 bytes outside test mode, the server process refuses to open its listening port.
4. **CORS Configuration:**
   - `app.use(cors())` enables cross-origin requests by default. For production deployment, configure allowed origins in `cors({ origin: [...] })`.
5. **Refresh Token Replay and Grace Window Nuances:**
   - The 15-second grace window allows safe recovery if a client retries due to a network drop or race condition.
   - However, if a retry arrives *after* 15 seconds (e.g., a sleeping device waking up, background tab suspension, or network reconnection), the backend cannot distinguish this from a malicious replay attack. It revokes the entire token family and returns `403 Forbidden`. The frontend must initiate a clean re-login rather than continuing to retry stale refresh tokens indefinitely.

---

## Section R — Environment & Local Development

### Required Environment Variable Names

| Variable | Description | Example / Allowed Values |
|---|---|---|
| `PORT` | HTTP server port | `5000` |
| `NODE_ENV` | Runtime environment | `development`, `test`, `production` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:pass@localhost:5432/tutorhub?schema=public` |
| `JWT_SECRET` | Primary JWT signing secret | String (min 32 bytes recommended) |
| `JWT_REFRESH_SECRET` | Dedicated refresh token signing secret | String (min 32 bytes recommended) |
| `JWT_EXPIRES_IN` | Access token lifespan | `1d`, `15m`, `1h` |
| `TOKEN_ENCRYPTION_KEY` | Dedicated 32-byte key for refresh tokens | 64-char Hex or 44-char Base64 string |
| `GOOGLE_TOKEN_ENCRYPTION_KEY` | Dedicated 32-byte key for Google tokens | 64-char Hex or 44-char Base64 string |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary account cloud name | String |
| `CLOUDINARY_API_KEY` | Cloudinary API Key | String |
| `CLOUDINARY_API_SECRET` | Cloudinary API Secret | String |
| `GOOGLE_CLIENT_ID` | Google OAuth 2.0 Web Client ID | String |
| `GOOGLE_CLIENT_SECRET` | Google OAuth 2.0 Client Secret | String |
| `GOOGLE_REDIRECT_URI` | Google OAuth Callback URL | `http://localhost:5000/api/google/callback` |
| `FRONTEND_GOOGLE_SUCCESS_URL` | Post-OAuth frontend success redirect | `http://localhost:3000/tutor/settings?calendar=connected` |
| `FRONTEND_GOOGLE_ERROR_URL` | Post-OAuth frontend error redirect | `http://localhost:3000/tutor/settings?calendar=error` |
| `BOOKING_EXPIRATION_INTERVAL_MS` | Background worker interval in ms | `60000` (1 minute default) |

---

## Section S — Current Implementation Status & Pending Roadmap

| Feature Domain | Implementation Status | Technical Notes |
|---|:---:|---|
| **User Authentication** | **Complete** | Register, login, refresh rotation, 15s grace window, family logout |
| **User Profile Management** | **Complete** | Profile retrieval, name update, password change, Cloudinary avatar upload |
| **Public User Directory** | **Complete** | Privacy-enforced public profiles for students and tutors; admins hidden |
| **Tutor Profile & Subjects** | **Complete** | Hourly rates, bios, subject mappings (isVerified is a legacy schema field; tutor verification is unsupported by design) |
| **Tutor Availability** | **Complete** | Day-of-week slots, start/end time validation, overlap detection |
| **Subject Catalog** | **Complete** | Public listing, admin CRUD operations |
| **Booking Request Escrow** | **Complete** | Minute-boundary validation, deterministic user row locks, coin holds |
| **Booking Acceptance & Rejection** | **Complete** | Tutor ownership checks, coin refunds on rejection, auto-rejection of conflicts |
| **Meeting URL Security** | **Complete** | Strict HTTPS allowlist (Zoom, Google Meet, Teams); SSRF/IP/lookalike rejection |
| **Booking Expiration Worker** | **Complete** | Background `setInterval` worker auto-expires overdue pending bookings |
| **Wallet Coin Economy** | **Complete** | 500 welcome coins for students, held escrow, earnings capture, ledger audit |
| **Mock Coin Top-Up** | **Complete** | Dev/Test only; fail-closed environment guard; idempotency-backed |
| **Notification System** | **Complete** | Automated event dispatch, read/unread counts, mark read, delete |
| **Ratings & Reviews** | **Complete** | Post-completion only, 1 to 5 stars, duplicate review constraints |
| **Admin Governance** | **Complete** | KPI stats, booking analytics, transaction audit, account activation toggles |
| **Google OAuth Integration** | **Complete** | OAuth2 connection flow, encrypted token storage, status check, disconnect |
| **Google Calendar Event Synchronization** | **Pending** | Automated event creation or sync during booking acceptance is NOT implemented. |
| **Automatic Zoom Meeting Creation** | **Pending** | *Not implemented.* Tutors must provide manual Zoom/Meet/Teams links. |
| **Production Payment Gateway** | **Pending** | Stripe/SSLCommerz not implemented. Mock top-up is dev-only. |
| **WebSocket / Push Notifications** | **Pending** | Schema has `PushSubscription` model; live WebSocket delivery not implemented. |
