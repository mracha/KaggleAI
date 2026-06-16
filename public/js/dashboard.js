/* dashboard.js — Dashboard page logic */

const API_BASE = '/api';

// ─── Handle Google OAuth redirect ─────────────────────────────────────────────
// After Google OAuth, the server redirects here with ?token=...&user=...
// We store them in localStorage and clean the URL immediately.
(function handleOAuthRedirect() {
  const params  = new URLSearchParams(window.location.search);
  const urlToken = params.get('token');
  const urlUser  = params.get('user');

  if (urlToken) {
    localStorage.setItem('auth_token', urlToken);
    if (urlUser) {
      try {
        localStorage.setItem('user', decodeURIComponent(urlUser));
      } catch { /* ignore */ }
    }
    // Clean ?token=... from the URL bar (no page reload)
    window.history.replaceState({}, document.title, '/dashboard.html');
  }
})();

// ─── Auth Guard ───────────────────────────────────────────────────────────────
const token = localStorage.getItem('auth_token');
const user  = JSON.parse(localStorage.getItem('user') || '{}');

if (!token) {
  window.location.href = '/index.html';
}

// ─── Populate User Profile ────────────────────────────────────────────────────
(function populateProfile() {
  const name     = user.name  || 'User';
  const email    = user.email || '';
  const avatar   = user.avatar || null;
  const initials = name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);

  document.getElementById('welcome-name').textContent = name;
  document.getElementById('user-email').textContent   = email;

  // Nav avatar: photo if Google, else initials
  const navAvatar     = document.getElementById('nav-avatar');
  const welcomeAvatar = document.getElementById('welcome-avatar');

  if (avatar) {
    navAvatar.innerHTML = `<img src="${escapeHtml(avatar)}" alt="${escapeHtml(name)}" style="width:100%;height:100%;border-radius:50%;object-fit:cover;">`;
    welcomeAvatar.innerHTML = `<img src="${escapeHtml(avatar)}" alt="${escapeHtml(name)}" style="width:100%;height:100%;border-radius:50%;object-fit:cover;">`;
  } else {
    navAvatar.textContent     = initials;
    welcomeAvatar.textContent = initials;
  }
})();

// ─── Logout ───────────────────────────────────────────────────────────────────
document.getElementById('logout-btn').addEventListener('click', () => {
  localStorage.removeItem('auth_token');
  localStorage.removeItem('user');
  window.location.href = '/index.html';
});

// ─── Render Users Table ───────────────────────────────────────────────────────
function renderUsers(users) {
  const tbody = document.getElementById('users-tbody');
  const count = document.getElementById('users-count');
  const total = document.getElementById('total-users');

  count.textContent = users.length;
  total.textContent = users.length;

  if (users.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5">
          <div class="empty-state">
            <div class="icon">👥</div>
            <h4>No users yet</h4>
            <p>Users will appear here once they register.</p>
          </div>
        </td>
      </tr>`;
    return;
  }

  tbody.innerHTML = users.map((u, idx) => {
    const date     = new Date(u.created_at).toLocaleDateString('en-US', {
      year: 'numeric', month: 'short', day: 'numeric'
    });
    const initials  = u.name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
    const isSelf    = u.id === user.id;
    const isGoogle  = !!u.google_id;

    const avatarHtml = u.avatar
      ? `<div class="mini-avatar"><img src="${escapeHtml(u.avatar)}" alt="${escapeHtml(u.name)}"/></div>`
      : `<div class="mini-avatar">${initials}</div>`;

    const selfBadge   = isSelf   ? '<span class="you-badge">You</span>'      : '';
    const googleBadge = isGoogle ? '<span class="google-badge">🔵 Google</span>' : '';

    return `
      <tr>
        <td style="color:var(--text-muted);font-size:.8rem">${idx + 1}</td>
        <td>
          <div class="user-cell">
            ${avatarHtml}
            <span style="color:var(--text);font-weight:500">
              ${escapeHtml(u.name)}${selfBadge}${googleBadge}
            </span>
          </div>
        </td>
        <td>${escapeHtml(u.email)}</td>
        <td>${date}</td>
        <td><span class="status-badge active">Active</span></td>
      </tr>`;
  }).join('');
}

// ─── Fetch Users ──────────────────────────────────────────────────────────────
async function loadUsers() {
  const refreshBtn = document.getElementById('refresh-btn');
  refreshBtn.classList.add('spinning');
  refreshBtn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/users`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });

    if (res.status === 401 || res.status === 403) {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('user');
      window.location.href = '/index.html';
      return;
    }

    if (!res.ok) throw new Error(`Server error: ${res.status}`);

    renderUsers(await res.json());

  } catch (err) {
    console.error('Failed to load users:', err);
    document.getElementById('users-tbody').innerHTML = `
      <tr>
        <td colspan="5">
          <div class="empty-state">
            <div class="icon">⚠️</div>
            <h4>Failed to load users</h4>
            <p>${escapeHtml(err.message)}</p>
          </div>
        </td>
      </tr>`;
  } finally {
    refreshBtn.classList.remove('spinning');
    refreshBtn.disabled = false;
  }
}

document.getElementById('refresh-btn').addEventListener('click', loadUsers);

// ─── XSS helper ──────────────────────────────────────────────────────────────
function escapeHtml(str) {
  const div = document.createElement('div');
  div.appendChild(document.createTextNode(String(str)));
  return div.innerHTML;
}

// ─── Init ─────────────────────────────────────────────────────────────────────
loadUsers();
