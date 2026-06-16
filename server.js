require('dotenv').config();

const express    = require('express');
const bcrypt     = require('bcryptjs');
const jwt        = require('jsonwebtoken');
const sqlite3    = require('sqlite3').verbose();
const path       = require('path');
const cors       = require('cors');
const session    = require('express-session');
const passport   = require('passport');
const { Strategy: GoogleStrategy } = require('passport-google-oauth20');

const app        = express();
const PORT       = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'supersecret_jwt_key_do_not_use_in_production';
const GOOGLE_CONFIGURED = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

// ─── Database ─────────────────────────────────────────────────────────────────
const db = new sqlite3.Database(path.join(__dirname, 'database.sqlite'), err => {
  if (err) { console.error('DB open error:', err.message); process.exit(1); }
  console.log('✅ Connected to database.sqlite');
});

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.run(sql, params, function (err) { err ? reject(err) : resolve(this); })
  );

const dbGet = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.get(sql, params, (err, row) => { err ? reject(err) : resolve(row); })
  );

const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.all(sql, params, (err, rows) => { err ? reject(err) : resolve(rows); })
  );

// ─── DB Init + Auto-Migration ─────────────────────────────────────────────────
async function initDatabase() {
  // Fresh install: create table with full schema
  await dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id         INTEGER  PRIMARY KEY AUTOINCREMENT,
      name       TEXT     NOT NULL,
      email      TEXT     UNIQUE NOT NULL,
      password   TEXT,
      google_id  TEXT     UNIQUE,
      avatar     TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Inspect existing schema for migration needs
  const columns = await dbAll('PRAGMA table_info(users)');
  const colMap  = Object.fromEntries(columns.map(c => [c.name, c]));

  // Add google_id column if missing (older DB)
  if (!colMap.google_id) {
    await dbRun('ALTER TABLE users ADD COLUMN google_id TEXT').catch(() => {});
    console.log('  ↳ Migration: added column google_id');
  }

  // Add avatar column if missing (older DB)
  if (!colMap.avatar) {
    await dbRun('ALTER TABLE users ADD COLUMN avatar TEXT').catch(() => {});
    console.log('  ↳ Migration: added column avatar');
  }

  // If password column has NOT NULL constraint → rebuild table to allow NULLs
  // (needed so Google-only users don't need a password)
  if (colMap.password && colMap.password.notnull === 1) {
    console.log('  ↳ Migration: making password column nullable…');
    await dbRun(`
      CREATE TABLE users_v2 (
        id         INTEGER  PRIMARY KEY AUTOINCREMENT,
        name       TEXT     NOT NULL,
        email      TEXT     UNIQUE NOT NULL,
        password   TEXT,
        google_id  TEXT     UNIQUE,
        avatar     TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`);
    await dbRun(`INSERT INTO users_v2 SELECT id, name, email, password, NULL, NULL, created_at FROM users`);
    await dbRun(`DROP TABLE users`);
    await dbRun(`ALTER TABLE users_v2 RENAME TO users`);
    console.log('  ↳ Migration complete');
  }

  console.log('✅ Table "users" ready');
}

initDatabase().catch(err => {
  console.error('DB init error:', err);
  process.exit(1);
});

// ─── Passport Configuration ───────────────────────────────────────────────────
// Minimal serialization — we only use sessions for the OAuth handshake state,
// not for persistent login (JWT handles that).
passport.serializeUser((user, done) => done(null, user));
passport.deserializeUser((user, done) => done(null, user));

if (GOOGLE_CONFIGURED) {
  passport.use(new GoogleStrategy(
    {
      clientID:     process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL:  process.env.GOOGLE_CALLBACK_URL || `http://localhost:${PORT}/auth/google/callback`,
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        const email    = profile.emails[0].value;
        const name     = profile.displayName;
        const googleId = profile.id;
        const avatar   = profile.photos?.[0]?.value || null;

        // Find existing user by Google ID or matching email
        let user = await dbGet(
          'SELECT * FROM users WHERE google_id = ? OR email = ?',
          [googleId, email]
        );

        if (user) {
          // Link Google account to an existing email/password account
          if (!user.google_id) {
            await dbRun(
              'UPDATE users SET google_id = ?, avatar = ? WHERE id = ?',
              [googleId, avatar, user.id]
            );
            user = { ...user, google_id: googleId, avatar };
          }
        } else {
          // Brand new user — create record (no password needed)
          const result = await dbRun(
            'INSERT INTO users (name, email, google_id, avatar) VALUES (?, ?, ?, ?)',
            [name, email, googleId, avatar]
          );
          user = { id: result.lastID, name, email, google_id: googleId, avatar };
        }

        return done(null, { id: user.id, name: user.name, email: user.email, avatar: user.avatar });
      } catch (err) {
        return done(err);
      }
    }
  ));
} else {
  console.warn('\n⚠️  Google OAuth not configured.');
  console.warn('   Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your .env file.\n');
}

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());

// Session is used only for the Google OAuth state/CSRF parameter
app.use(session({
  secret: process.env.SESSION_SECRET || 'oauth_session_secret_change_me',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 15 * 60 * 1000, secure: false } // 15 min — just for OAuth handshake
}));

app.use(passport.initialize());
app.use(passport.session());
app.use(express.static(path.join(__dirname, 'public')));

// ─── JWT Auth Middleware ──────────────────────────────────────────────────────
function authenticate(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Access denied. No token provided.' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(403).json({ error: 'Invalid or expired token.' });
  }
}

// ─── API Routes ───────────────────────────────────────────────────────────────

/**
 * GET /api/config
 * Returns feature flags to the frontend.
 */
app.get('/api/config', (req, res) => {
  res.json({ googleOAuth: GOOGLE_CONFIGURED });
});

/**
 * POST /api/auth/signup
 * Body: { name, email, password }
 * Inserts a new user into the `users` table.
 */
app.post('/api/auth/signup', async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password)
      return res.status(400).json({ error: 'All fields are required.' });
    if (name.trim().length < 2)
      return res.status(400).json({ error: 'Name must be at least 2 characters.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return res.status(400).json({ error: 'Invalid email address.' });
    if (password.length < 6)
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });

    const existing = await dbGet('SELECT id FROM users WHERE email = ?', [email.toLowerCase()]);
    if (existing)
      return res.status(409).json({ error: 'This email is already registered.' });

    const hashedPassword = await bcrypt.hash(password, 12);
    const result = await dbRun(
      'INSERT INTO users (name, email, password) VALUES (?, ?, ?)',
      [name.trim(), email.toLowerCase(), hashedPassword]
    );

    console.log(`✅ Signup — ID: ${result.lastID}, Email: ${email}`);

    const token = jwt.sign(
      { id: result.lastID, name: name.trim(), email: email.toLowerCase() },
      JWT_SECRET, { expiresIn: '7d' }
    );

    res.status(201).json({
      message: 'Account created successfully!',
      token,
      user: { id: result.lastID, name: name.trim(), email: email.toLowerCase() }
    });
  } catch (err) {
    console.error('Signup error:', err);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

/**
 * POST /api/auth/login
 * Body: { email, password }
 * Verifies credentials and returns a JWT.
 */
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ error: 'Email and password are required.' });

    const user = await dbGet('SELECT * FROM users WHERE email = ?', [email.toLowerCase()]);

    // User exists but signed up via Google (no password set)
    if (user && !user.password) {
      return res.status(401).json({
        error: 'This account uses Google sign-in. Please use the "Continue with Google" button.'
      });
    }

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const token = jwt.sign(
      { id: user.id, name: user.name, email: user.email, avatar: user.avatar },
      JWT_SECRET, { expiresIn: '7d' }
    );

    res.json({
      message: 'Login successful! Welcome back.',
      token,
      user: { id: user.id, name: user.name, email: user.email, avatar: user.avatar }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

/**
 * GET /api/users  (protected)
 * Returns all rows from the `users` table (passwords excluded).
 */
app.get('/api/users', authenticate, async (req, res) => {
  try {
    const users = await dbAll(
      'SELECT id, name, email, avatar, google_id, created_at FROM users ORDER BY created_at DESC'
    );
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: 'Could not fetch users.' });
  }
});

/**
 * GET /api/me  (protected)
 * Returns the authenticated user's own profile.
 */
app.get('/api/me', authenticate, async (req, res) => {
  try {
    const user = await dbGet(
      'SELECT id, name, email, avatar, google_id, created_at FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!user) return res.status(404).json({ error: 'User not found.' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: 'Could not fetch profile.' });
  }
});

// ─── Google OAuth Routes ──────────────────────────────────────────────────────

/** GET /auth/google  — Redirect to Google consent screen */
app.get('/auth/google', (req, res, next) => {
  if (!GOOGLE_CONFIGURED) {
    return res.redirect('/?error=google_not_configured');
  }
  passport.authenticate('google', { scope: ['profile', 'email'] })(req, res, next);
});

/** GET /auth/google/callback  — Handle Google redirect, issue JWT, go to dashboard */
app.get('/auth/google/callback',
  passport.authenticate('google', {
    session: false,
    failureRedirect: '/?error=google_failed'
  }),
  (req, res) => {
    const u = req.user;
    const token = jwt.sign(
      { id: u.id, name: u.name, email: u.email, avatar: u.avatar },
      JWT_SECRET, { expiresIn: '7d' }
    );
    const userJson = encodeURIComponent(JSON.stringify({
      id: u.id, name: u.name, email: u.email, avatar: u.avatar
    }));
    console.log(`✅ Google OAuth — ID: ${u.id}, Email: ${u.email}`);
    // Redirect to dashboard with token embedded in URL (dashboard JS reads + stores it)
    res.redirect(`/dashboard.html?token=${token}&user=${userJson}`);
  }
);

// ─── Catch-all (SPA) ─────────────────────────────────────────────────────────
app.get('/dashboard', (req, res) =>
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'))
);
app.get('*', (req, res) =>
  res.sendFile(path.join(__dirname, 'public', 'index.html'))
);

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 AuthVault running at: http://localhost:${PORT}`);
  console.log(`\n📡 Endpoints:`);
  console.log(`   POST  /api/auth/signup          — create user (insert into table)`);
  console.log(`   POST  /api/auth/login           — authenticate`);
  console.log(`   GET   /api/users     (🔒 JWT)   — list all users`);
  console.log(`   GET   /api/me        (🔒 JWT)   — current user`);
  console.log(`   GET   /api/config               — feature flags`);
  console.log(`   GET   /auth/google              — start Google OAuth flow`);
  console.log(`   GET   /auth/google/callback     — Google OAuth callback\n`);
  console.log(GOOGLE_CONFIGURED
    ? '✅ Google OAuth: ENABLED'
    : '⚠️  Google OAuth: DISABLED — add credentials to .env to enable it'
  );
  console.log('');
});
