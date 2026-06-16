/* auth.js — Login & Signup page logic (with Google OAuth support) */

const API_BASE = '/api';

// ─── Redirect if already logged in ───────────────────────────────────────────
(function () {
  if (localStorage.getItem('auth_token')) {
    window.location.href = '/dashboard.html';
  }
})();

// ─── Handle OAuth error redirects ─────────────────────────────────────────────
(function handleOAuthErrors() {
  const params = new URLSearchParams(window.location.search);
  const error  = params.get('error');
  if (!error) return;

  // Clean the URL
  window.history.replaceState({}, document.title, '/');

  const msgs = {
    google_failed:         'Google sign-in failed. Please try again.',
    google_not_configured: 'Google sign-in is not configured on this server.'
  };
  const text = msgs[error] || 'Authentication error. Please try again.';

  // Show the error on the login tab (which is active by default)
  showMessage('login-msg', text, 'error');
})();

// ─── Check if Google OAuth is available ──────────────────────────────────────
(async function checkGoogleConfig() {
  try {
    const res  = await fetch(`${API_BASE}/config`);
    const data = await res.json();

    if (!data.googleOAuth) {
      // Disable all Google buttons and show the notice
      document.querySelectorAll('.btn-google').forEach(btn => btn.classList.add('disabled'));
      const notice = document.getElementById('oauth-notice');
      if (notice) notice.style.display = 'flex';
    }
  } catch {
    // If config fetch fails, leave buttons as-is
  }
})();

// ─── Tab Switching ────────────────────────────────────────────────────────────
const tabBtns   = document.querySelectorAll('.tab-btn');
const authForms = document.querySelectorAll('.auth-form');

function switchTab(name) {
  tabBtns.forEach(btn => {
    const isTarget = btn.dataset.tab === name;
    btn.classList.toggle('active', isTarget);
    btn.setAttribute('aria-selected', isTarget);
  });
  authForms.forEach(form => {
    form.classList.toggle('active', form.id === `${name}-form`);
  });
  clearAllMessages();
}

tabBtns.forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
window.switchTab = switchTab;

// ─── Utility: messages ────────────────────────────────────────────────────────
function showMessage(msgId, text, type) {
  const el = document.getElementById(msgId);
  if (!el) return;
  el.textContent = text;
  el.className = `message ${type}`;
  el.style.display = 'block';
}

function clearAllMessages() {
  document.querySelectorAll('.message').forEach(el => {
    el.style.display = 'none';
    el.textContent   = '';
  });
}

// ─── Utility: button loading state ───────────────────────────────────────────
function setLoading(btnId, loading) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  btn.disabled = loading;
  btn.classList.toggle('loading', loading);
}

// ─── Password Toggle ──────────────────────────────────────────────────────────
document.querySelectorAll('.toggle-password').forEach(btn => {
  btn.addEventListener('click', () => {
    const input = btn.previousElementSibling;
    if (!input) return;
    const isHidden = input.type === 'password';
    input.type  = isHidden ? 'text' : 'password';
    btn.textContent = isHidden ? '🙈' : '👁️';
  });
});

// ─── Login Form ───────────────────────────────────────────────────────────────
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAllMessages();

  const email    = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;

  if (!email || !password) {
    return showMessage('login-msg', 'Please enter your email and password.', 'error');
  }

  setLoading('login-btn', true);

  try {
    const res  = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();

    if (!res.ok) {
      showMessage('login-msg', data.error || 'Login failed. Please try again.', 'error');
      return;
    }

    localStorage.setItem('auth_token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    showMessage('login-msg', `✓ ${data.message}`, 'success');
    setTimeout(() => { window.location.href = '/dashboard.html'; }, 700);

  } catch {
    showMessage('login-msg', 'Network error. Please check your connection.', 'error');
  } finally {
    setLoading('login-btn', false);
  }
});

// ─── Signup Form ──────────────────────────────────────────────────────────────
document.getElementById('signup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAllMessages();

  const name            = document.getElementById('signup-name').value.trim();
  const email           = document.getElementById('signup-email').value.trim();
  const password        = document.getElementById('signup-password').value;
  const confirmPassword = document.getElementById('signup-confirm').value;

  if (!name || !email || !password || !confirmPassword)
    return showMessage('signup-msg', 'All fields are required.', 'error');
  if (name.length < 2)
    return showMessage('signup-msg', 'Name must be at least 2 characters.', 'error');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return showMessage('signup-msg', 'Please enter a valid email address.', 'error');
  if (password.length < 6)
    return showMessage('signup-msg', 'Password must be at least 6 characters.', 'error');
  if (password !== confirmPassword)
    return showMessage('signup-msg', 'Passwords do not match.', 'error');

  setLoading('signup-btn', true);

  try {
    // POST to /api/auth/signup — inserts row into `users` table
    const res  = await fetch(`${API_BASE}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password }),
    });
    const data = await res.json();

    if (!res.ok) {
      showMessage('signup-msg', data.error || 'Signup failed. Please try again.', 'error');
      return;
    }

    localStorage.setItem('auth_token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    showMessage('signup-msg', `✓ ${data.message}`, 'success');
    setTimeout(() => { window.location.href = '/dashboard.html'; }, 700);

  } catch {
    showMessage('signup-msg', 'Network error. Please check your connection.', 'error');
  } finally {
    setLoading('signup-btn', false);
  }
});
