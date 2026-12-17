/* =========================================================================
   TRIPLEDGER — PRODUCTION ADMIN PANEL (VANILLA JS + SUPABASE)
   ========================================================================= */

// -------------------------------------------------------------------------
// 1. SUPABASE CONFIGURATION (Insert your project credentials here)
// -------------------------------------------------------------------------
const SUPABASE_URL = "https://befwmbjbffcwvzptqvzm.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_xitfm4hhub_0hJ4oaLqtsg_WKJM4adf";

const isSupabaseConfigured =
  SUPABASE_URL &&
  SUPABASE_ANON_KEY &&
  !SUPABASE_URL.includes("YOUR_SUPABASE_") &&
  !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_");

const db = isSupabaseConfigured && window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

// -------------------------------------------------------------------------
// 2. APPLICATION STATE
// -------------------------------------------------------------------------
const VIEW_META = {
  dashboard:    { title: 'Dashboard',          subtitle: 'Live financial overview' },
  students:     { title: 'Students',           subtitle: 'Balances & payment history' },
  collect:      { title: 'Collect Money',      subtitle: 'Record UPI or cash payment' },
  individual:   { title: 'Individual Expense', subtitle: 'Deduct personal student expense' },
  bulk:         { title: 'Bulk Expense',       subtitle: 'Atomic equal split across students' },
  transactions: { title: 'Transactions',       subtitle: 'Search, filter & soft-delete audit' },
  reports:      { title: 'Reports & PDF',      subtitle: 'Download or print official summaries' }
};

let state = {
  settings: {
    trip_name: 'Study Tour 2026',
    start_date: null,
    end_date: null,
    currency: 'INR'
  },
  students: [],
  activeTransactions: [], // Used for accurate balance/dashboard calculations
  deletedCount: 0,
  loaded: false,
  error: null
};

let currentView = 'dashboard';
let studentSearchQuery = '';
let isSubmitting = false;

// Transaction history filters & pagination
const TX_PAGE_SIZE = 25;
let txFilters = {
  type: 'all',
  search: '',
  dateFrom: '',
  dateTo: '',
  showDeleted: false,
  page: 1
};
let txPageCache = { rows: [], totalCount: 0 };

// Bulk expense state
let bulkMode = 'all';
let bulkCheckedIds = new Set();

// -------------------------------------------------------------------------
// 3. SUPABASE DATA LAYER
// -------------------------------------------------------------------------
async function fetchTripSettings() {
  const { data, error } = await db
    .from('trip_settings')
    .select('id, trip_name, start_date, end_date, currency')
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (data) state.settings = data;
}

async function fetchStudents() {
  const { data, error } = await db
    .from('students')
    .select('id, name, chest_number, created_at')
    .order('name', { ascending: true });

  if (error) throw error;
  state.students = data || [];
}

async function fetchActiveTransactions() {
  const { data, error } = await db
    .from('transactions')
    .select('id, student_id, type, amount, description, payment_method, trip_day, bulk_expense_id, created_at, is_deleted, deleted_at')
    .eq('is_deleted', false)
    .order('created_at', { ascending: false });

  if (error) throw error;
  state.activeTransactions = data || [];
}

async function fetchDeletedCount() {
  const { count, error } = await db
    .from('transactions')
    .select('id', { count: 'exact', head: true })
    .eq('is_deleted', true);

  if (!error && typeof count === 'number') state.deletedCount = count;
}

async function refreshAllData(showSuccessToast = false) {
  if (!db) {
    state.error = 'Supabase credentials are not configured yet. Open script.js and replace SUPABASE_URL and SUPABASE_ANON_KEY with your project values.';
    renderCurrentView();
    return;
  }

  state.error = null;
  renderLoading('Loading live data from Supabase...');

  try {
    await Promise.all([
      fetchTripSettings(),
      fetchStudents(),
      fetchActiveTransactions(),
      fetchDeletedCount()
    ]);
    state.loaded = true;
    updateHeaderMeta();
    renderCurrentView();
    if (showSuccessToast) showToast('Synced latest data from Supabase.');
  } catch (err) {
    console.error('Supabase sync error:', err);
    state.error = err.message || 'Unable to connect to Supabase. Please check your credentials and RLS policies.';
    renderCurrentView();
  }
}

async function fetchTransactionsPage() {
  const from = (txFilters.page - 1) * TX_PAGE_SIZE;
  const to = from + TX_PAGE_SIZE - 1;

  let query = db
    .from('transactions')
    .select('id, student_id, type, amount, description, payment_method, trip_day, bulk_expense_id, created_at, is_deleted, deleted_at', { count: 'exact' })
    .eq('is_deleted', txFilters.showDeleted)
    .order('created_at', { ascending: false });

  if (txFilters.type === 'collection' || txFilters.type === 'individual_expense' || txFilters.type === 'shared_expense') {
    query = query.eq('type', txFilters.type);
  } else if (txFilters.type === 'upi' || txFilters.type === 'cash') {
    query = query.eq('payment_method', txFilters.type);
  }

  if (txFilters.dateFrom) {
    query = query.gte('created_at', `${txFilters.dateFrom}T00:00:00.000Z`);
  }
  if (txFilters.dateTo) {
    query = query.lte('created_at', `${txFilters.dateTo}T23:59:59.999Z`);
  }

  // If searching by student name or description
  if (txFilters.search.trim()) {
    const q = txFilters.search.trim().toLowerCase();
    const matchingStudentIds = state.students
      .filter(s => s.name.toLowerCase().includes(q))
      .map(s => s.id);

    if (matchingStudentIds.length > 0) {
      query = query.or(`description.ilike.%${txFilters.search.trim()}%,student_id.in.(${matchingStudentIds.join(',')})`);
    } else {
      query = query.ilike('description', `%${txFilters.search.trim()}%`);
    }
  }

  const { data, count, error } = await query.range(from, to);
  if (error) throw error;
  txPageCache = { rows: data || [], totalCount: count || 0 };
}

// -------------------------------------------------------------------------
// 4. MUTATIONS (Insert, Atomic RPC Bulk, Soft Delete)
// -------------------------------------------------------------------------
async function addCollection({ studentId, amount, paymentMethod, description, date }) {
  const payload = {
    student_id: studentId,
    type: 'collection',
    amount: Math.abs(Number(amount)),
    description: description.trim() || 'Trip payment',
    payment_method: paymentMethod.toLowerCase(), // 'upi' | 'cash'
    trip_day: null,
    bulk_expense_id: null,
    is_deleted: false,
    created_at: date ? new Date(`${date}T12:00:00`).toISOString() : new Date().toISOString()
  };

  const { error } = await db.from('transactions').insert(payload);
  if (error) throw error;
}

async function addIndividualExpense({ studentId, amount, description, date }) {
  const payload = {
    student_id: studentId,
    type: 'individual_expense',
    amount: Math.abs(Number(amount)),
    description: description.trim() || 'Individual expense',
    payment_method: 'not_applicable',
    trip_day: null,
    bulk_expense_id: null,
    is_deleted: false,
    created_at: date ? new Date(`${date}T12:00:00`).toISOString() : new Date().toISOString()
  };

  const { error } = await db.from('transactions').insert(payload);
  if (error) throw error;
}

async function createBulkExpenseAtomic({ title, amountPerStudent, distributionType, studentIds }) {
  const { data, error } = await db.rpc('create_bulk_expense', {
    p_title: title.trim(),
    p_amount_per_student: Math.abs(Number(amountPerStudent)),
    p_distribution_type: distributionType,
    p_student_ids: studentIds,
    p_trip_day: null
  });

  if (error) throw error;
  return data;
}

async function softDeleteTransaction(txId) {
  const { error } = await db
    .from('transactions')
    .update({
      is_deleted: true,
      deleted_at: new Date().toISOString()
    })
    .eq('id', txId);

  if (error) throw error;
}

// -------------------------------------------------------------------------
// 5. FINANCIAL CALCULATIONS (Calculated Strictly from Active Transactions)
// -------------------------------------------------------------------------
function calculateStudentSummary(studentId) {
  let collected = 0;
  let individualExpenses = 0;
  let sharedExpenses = 0;
  let upi = 0;
  let cash = 0;

  for (const tx of state.activeTransactions) {
    if (tx.student_id !== studentId || tx.is_deleted) continue;
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'collection') {
      collected += amt;
      if (tx.payment_method === 'upi') upi += amt;
      if (tx.payment_method === 'cash') cash += amt;
    } else if (tx.type === 'individual_expense') {
      individualExpenses += amt;
    } else if (tx.type === 'shared_expense') {
      sharedExpenses += amt;
    }
  }

  const totalExpenses = individualExpenses + sharedExpenses;
  return {
    collected,
    individualExpenses,
    sharedExpenses,
    totalExpenses,
    balance: collected - totalExpenses,
    upi,
    cash
  };
}

function calculateDashboardStats() {
  let totalCollected = 0;
  let totalUPI = 0;
  let totalCash = 0;
  let totalIndividual = 0;
  let totalShared = 0;

  for (const tx of state.activeTransactions) {
    if (tx.is_deleted) continue;
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'collection') {
      totalCollected += amt;
      if (tx.payment_method === 'upi') totalUPI += amt;
      else if (tx.payment_method === 'cash') totalCash += amt;
    } else if (tx.type === 'individual_expense') {
      totalIndividual += amt;
    } else if (tx.type === 'shared_expense') {
      totalShared += amt;
    }
  }

  const totalExpenses = totalIndividual + totalShared;
  const remainingBalance = totalCollected - totalExpenses;

  const summaries = state.students.map(s => ({ ...s, ...calculateStudentSummary(s.id) }));
  return {
    totalStudents: state.students.length,
    totalCollected,
    totalUPI,
    totalCash,
    totalIndividual,
    totalShared,
    totalExpenses,
    remainingBalance,
    negativeStudents: summaries.filter(s => s.balance < 0).sort((a, b) => a.balance - b.balance),
    zeroStudents: summaries.filter(s => s.balance === 0).sort((a, b) => a.name.localeCompare(b.name))
  };
}

// -------------------------------------------------------------------------
// 6. FORMATTING & UI HELPERS
// -------------------------------------------------------------------------
function todayISO() {
  return new Date().toISOString().split('T')[0];
}

function formatINR(num) {
  const value = Number(num) || 0;
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  });
  return `${value < 0 ? '-' : ''}₹${formatted}`;
}

function formatDate(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function getStudentById(id) {
  return state.students.find(s => s.id === id) || null;
}

function getStudentName(id) {
  return getStudentById(id)?.name || 'Unknown Student';
}

function getInitials(name) {
  return String(name || '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0].toUpperCase())
    .join('');
}

function getTypeMeta(type) {
  if (type === 'collection') {
    return { label: 'Collection', badgeClass: 'badge-emerald', icon: 'arrow-down-left', bg: 'var(--emerald-50)', color: 'var(--emerald-600)' };
  }
  if (type === 'individual_expense') {
    return { label: 'Individual', badgeClass: 'badge-amber', icon: 'receipt', bg: 'var(--amber-50)', color: 'var(--amber-600)' };
  }
  return { label: 'Shared', badgeClass: 'badge-blue', icon: 'layers', bg: 'var(--blue-50)', color: 'var(--blue-600)' };
}

function formatMethod(method) {
  if (!method || method === 'not_applicable') return '—';
  return method.toUpperCase() === 'UPI' ? 'UPI' : 'Cash';
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<i data-lucide="${type === 'error' ? 'alert-circle' : 'check-circle-2'}" style="width:18px;height:18px;flex-shrink:0"></i><span>${esc(message)}</span>`;
  container.appendChild(el);
  lucide.createIcons({ nodes: [el] });
  setTimeout(() => el.remove(), 3500);
}

function openModal(html) {
  const root = document.getElementById('modalRoot');
  root.innerHTML = `<div class="modal-backdrop" id="activeBackdrop">${html}</div>`;
  lucide.createIcons({ nodes: [root] });
  const backdrop = document.getElementById('activeBackdrop');
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
}

function closeModal() {
  document.getElementById('modalRoot').innerHTML = '';
}

function renderLoading(message = 'Loading...') {
  const container = document.getElementById('appView');
  container.innerHTML = `
    <div class="loading-state">
      <i data-lucide="loader-2" class="spin"></i>
      <p>${esc(message)}</p>
    </div>
  `;
  lucide.createIcons({ nodes: [container] });
}

function renderErrorState(message) {
  const container = document.getElementById('appView');
  container.innerHTML = `
    <div class="error-banner">
      <h3><i data-lucide="alert-triangle" style="width:20px;height:20px"></i> Database Connection Error</h3>
      <p>${esc(message)}</p>
      <button class="btn btn-primary btn-sm" onclick="refreshAllData()">
        <i data-lucide="refresh-cw" style="width:15px;height:15px"></i> Retry Connection
      </button>
    </div>
  `;
  lucide.createIcons({ nodes: [container] });
}

// -------------------------------------------------------------------------
// 7. NAVIGATION
// -------------------------------------------------------------------------
function updateHeaderMeta() {
  const tripName = state.settings?.trip_name || 'Study Tour 2026';
  const currency = state.settings?.currency || 'INR';
  const dateRange = (state.settings?.start_date && state.settings?.end_date)
    ? `${formatDate(state.settings.start_date)} – ${formatDate(state.settings.end_date)}`
    : `${currency} (₹)`;

  document.getElementById('pageSubtitle').textContent = `${tripName} • ${dateRange}`;
  document.getElementById('sidebarTripName').textContent = tripName;
  document.getElementById('sidebarTripMeta').textContent = dateRange;
}

function navigate(view) {
  currentView = view;
  const meta = VIEW_META[view] || VIEW_META.dashboard;
  document.getElementById('pageTitle').textContent = meta.title;
  updateHeaderMeta();

  document.querySelectorAll('#sidebarNav .nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });
  document.querySelectorAll('#bottomNav .bnav-item').forEach(btn => {
    if (btn.id === 'moreMenuBtn') {
      btn.classList.toggle('active', ['individual', 'transactions', 'reports'].includes(view));
    } else {
      btn.classList.toggle('active', btn.dataset.view === view);
    }
  });

  renderCurrentView();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderCurrentView() {
  if (state.error) {
    renderErrorState(state.error);
    return;
  }
  const container = document.getElementById('appView');
  switch (currentView) {
    case 'dashboard':    renderDashboard(container); break;
    case 'students':     renderStudents(container); break;
    case 'collect':      renderCollectForm(container); break;
    case 'individual':   renderIndividualExpenseForm(container); break;
    case 'bulk':         renderBulkExpenseForm(container); break;
    case 'transactions': renderTransactions(container); break;
    case 'reports':      renderReports(container); break;
    default:             renderDashboard(container);
  }
  lucide.createIcons();
}

// -------------------------------------------------------------------------
// 8. VIEW: DASHBOARD
// -------------------------------------------------------------------------
function renderDashboard(container) {
  const stats = calculateDashboardStats();
  const recent = state.activeTransactions.slice(0, 6);

  container.innerHTML = `
    <div class="quick-actions">
      <button class="quick-btn" onclick="navigate('collect')">
        <div class="q-icon" style="background:var(--emerald-50);color:var(--emerald-600)">
          <i data-lucide="arrow-down-left" style="width:20px;height:20px"></i>
        </div>
        <span>Collect Money</span>
      </button>
      <button class="quick-btn" onclick="navigate('individual')">
        <div class="q-icon" style="background:var(--amber-50);color:var(--amber-600)">
          <i data-lucide="receipt" style="width:20px;height:20px"></i>
        </div>
        <span>Add Expense</span>
      </button>
      <button class="quick-btn" onclick="navigate('bulk')">
        <div class="q-icon" style="background:var(--blue-50);color:var(--blue-600)">
          <i data-lucide="layers" style="width:20px;height:20px"></i>
        </div>
        <span>Bulk Charge</span>
      </button>
    </div>

    <div class="stats-grid">
      <div class="stat-card featured">
        <div class="stat-top">
          <span class="stat-label">Remaining Balance</span>
          <div class="stat-icon" style="background:rgba(255,255,255,0.18);color:#fff">
            <i data-lucide="wallet" style="width:17px;height:17px"></i>
          </div>
        </div>
        <div class="stat-value">${formatINR(stats.remainingBalance)}</div>
        <div class="stat-hint">Collections − Total Expenses</div>
      </div>

      <div class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Total Collected</span>
          <div class="stat-icon" style="background:var(--emerald-50);color:var(--emerald-600)">
            <i data-lucide="trending-up" style="width:17px;height:17px"></i>
          </div>
        </div>
        <div class="stat-value text-emerald">${formatINR(stats.totalCollected)}</div>
        <div class="stat-hint">UPI + Cash inflows</div>
      </div>

      <div class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Total Expenses</span>
          <div class="stat-icon" style="background:var(--red-50);color:var(--red-600)">
            <i data-lucide="trending-down" style="width:17px;height:17px"></i>
          </div>
        </div>
        <div class="stat-value">${formatINR(stats.totalExpenses)}</div>
        <div class="stat-hint">Individual + Shared</div>
      </div>

      <div class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Total UPI</span>
          <div class="stat-icon" style="background:var(--blue-50);color:var(--blue-600)">
            <i data-lucide="smartphone" style="width:17px;height:17px"></i>
          </div>
        </div>
        <div class="stat-value">${formatINR(stats.totalUPI)}</div>
        <div class="stat-hint">Digital collections</div>
      </div>

      <div class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Total Cash</span>
          <div class="stat-icon" style="background:var(--amber-50);color:var(--amber-600)">
            <i data-lucide="banknote" style="width:17px;height:17px"></i>
          </div>
        </div>
        <div class="stat-value">${formatINR(stats.totalCash)}</div>
        <div class="stat-hint">Cash in hand</div>
      </div>

      <div class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Total Students</span>
          <div class="stat-icon" style="background:var(--bg-muted);color:var(--text-primary)">
            <i data-lucide="users" style="width:17px;height:17px"></i>
          </div>
        </div>
        <div class="stat-value">${stats.totalStudents}</div>
        <div class="stat-hint">Synced from Supabase</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div class="card-title"><i data-lucide="clock" style="width:17px;height:17px;color:var(--text-muted)"></i> Recent Transactions</div>
          <button class="btn btn-sm btn-secondary" onclick="navigate('transactions')">View All</button>
        </div>
        <div class="tx-list">
          ${recent.length === 0 ? `<div class="empty-state"><i data-lucide="inbox"></i><p>No active transactions recorded yet.</p></div>` :
            recent.map(tx => {
              const meta = getTypeMeta(tx.type);
              const isCol = tx.type === 'collection';
              const methodLabel = formatMethod(tx.payment_method);
              return `
                <div class="tx-item">
                  <div class="tx-left">
                    <div class="tx-icon" style="background:${meta.bg};color:${meta.color}">
                      <i data-lucide="${meta.icon}" style="width:18px;height:18px"></i>
                    </div>
                    <div class="tx-info">
                      <strong>${esc(getStudentName(tx.student_id))}</strong>
                      <small>${esc(tx.description)}${methodLabel !== '—' ? ' • ' + methodLabel : ''}</small>
                    </div>
                  </div>
                  <div class="tx-right">
                    <span class="tx-amount ${isCol ? 'text-emerald' : 'text-red'}">${isCol ? '+' : '-'}${formatINR(tx.amount)}</span>
                    <span class="tx-meta">${formatDate(tx.created_at)}</span>
                  </div>
                </div>
              `;
            }).join('')}
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:16px">
        <div class="card">
          <div class="card-header">
            <div class="card-title"><i data-lucide="pie-chart" style="width:17px;height:17px;color:var(--text-muted)"></i> Expense Breakdown</div>
          </div>
          <div class="card-body" style="padding-top:8px;padding-bottom:8px">
            <div class="info-row"><span>Individual Expenses</span><strong class="tabular">${formatINR(stats.totalIndividual)}</strong></div>
            <div class="info-row"><span>Shared (Bulk) Expenses</span><strong class="tabular">${formatINR(stats.totalShared)}</strong></div>
            <div class="info-row" style="font-weight:700"><span>Total Expenses</span><strong class="tabular text-red">${formatINR(stats.totalExpenses)}</strong></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title"><i data-lucide="alert-circle" style="width:17px;height:17px;color:var(--red-600)"></i> Negative Balances (${stats.negativeStudents.length})</div>
          </div>
          <div class="card-body" style="padding-top:8px;padding-bottom:8px">
            ${stats.negativeStudents.length === 0
              ? `<p class="text-muted" style="font-size:13.5px;padding:8px 0">No students have negative balances.</p>`
              : stats.negativeStudents.map(s => `
                <div class="info-row" style="cursor:pointer" onclick="openStudentDetail('${s.id}')">
                  <span style="font-weight:500">${esc(s.name)}</span>
                  <span class="badge badge-red tabular">${formatINR(s.balance)}</span>
                </div>
              `).join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title"><i data-lucide="check-circle" style="width:17px;height:17px;color:var(--text-muted)"></i> Zero Balance (${stats.zeroStudents.length})</div>
          </div>
          <div class="card-body" style="padding-top:8px;padding-bottom:8px">
            ${stats.zeroStudents.length === 0
              ? `<p class="text-muted" style="font-size:13.5px;padding:8px 0">No students currently at ₹0 balance.</p>`
              : stats.zeroStudents.map(s => `
                <div class="info-row" style="cursor:pointer" onclick="openStudentDetail('${s.id}')">
                  <span style="font-weight:500">${esc(s.name)}</span>
                  <span class="badge badge-gray tabular">₹0</span>
                </div>
              `).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

// -------------------------------------------------------------------------
// 9. VIEW: STUDENTS
// -------------------------------------------------------------------------
function renderStudents(container) {
  const sorted = state.students
    .filter(s => s.name.toLowerCase().includes(studentSearchQuery.trim().toLowerCase()))
    .map(s => ({ ...s, ...calculateStudentSummary(s.id) }));

  container.innerHTML = `
    <div class="filter-bar">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <div class="search-box">
          <i data-lucide="search"></i>
          <input type="text" id="studentSearchInput" class="form-control" placeholder="Search student by name..." value="${esc(studentSearchQuery)}" />
        </div>
        <span class="badge badge-gray" style="padding:8px 12px;font-size:13px">${sorted.length} students (A–Z)</span>
      </div>
    </div>

    ${sorted.length === 0
      ? `<div class="card empty-state"><i data-lucide="user-x"></i><p>${state.students.length === 0 ? 'No students found in Supabase yet. Add them via the Supabase Table Editor.' : `No students match "${esc(studentSearchQuery)}".`}</p></div>`
      : `
        <div class="student-grid">
          ${sorted.map(s => {
            const balBadge = s.balance < 0 ? 'badge-red' : (s.balance === 0 ? 'badge-gray' : 'badge-emerald');
            return `
              <div class="student-card" onclick="openStudentDetail('${s.id}')">
                <div class="student-card-top">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0">
                    <div class="avatar">${getInitials(s.name)}</div>
                    <div style="min-width:0">
                      <strong style="display:block;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.name)}</strong>
                      <span style="font-size:11.5px;color:var(--text-muted)">${s.chest_number ? 'Chest #' + esc(s.chest_number) : 'Tap for history'}</span>
                    </div>
                  </div>
                  <span class="badge ${balBadge} tabular">${formatINR(s.balance)}</span>
                </div>
                <div class="student-card-nums">
                  <div class="sc-num"><span>Collected</span><strong class="text-emerald">${formatINR(s.collected)}</strong></div>
                  <div class="sc-num"><span>Expenses</span><strong class="text-red">${formatINR(s.totalExpenses)}</strong></div>
                  <div class="sc-num"><span>Balance</span><strong class="${s.balance < 0 ? 'text-red' : ''}">${formatINR(s.balance)}</strong></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
  `;

  const input = document.getElementById('studentSearchInput');
  input.addEventListener('input', (e) => {
    studentSearchQuery = e.target.value;
    renderStudents(container);
    const restored = document.getElementById('studentSearchInput');
    if (restored) {
      restored.focus();
      restored.setSelectionRange(restored.value.length, restored.value.length);
    }
  });
}

function openStudentDetail(studentId) {
  const student = getStudentById(studentId);
  if (!student) return;
  const summary = calculateStudentSummary(studentId);
  const txs = state.activeTransactions.filter(t => t.student_id === studentId);

  openModal(`
    <div class="modal">
      <div class="modal-header">
        <div style="display:flex;align-items:center;gap:10px">
          <div class="avatar">${getInitials(student.name)}</div>
          <div>
            <h3>${esc(student.name)}</h3>
            <span style="font-size:12px;color:var(--text-muted)">${txs.length} active transactions</span>
          </div>
        </div>
        <button class="icon-btn" onclick="closeModal()" aria-label="Close"><i data-lucide="x" style="width:18px;height:18px"></i></button>
      </div>
      <div class="modal-body">
        <div class="stats-grid" style="grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:16px">
          <div class="stat-card" style="padding:12px">
            <span class="stat-label" style="font-size:10.5px">Collected</span>
            <strong class="text-emerald tabular" style="font-size:16px">${formatINR(summary.collected)}</strong>
          </div>
          <div class="stat-card" style="padding:12px">
            <span class="stat-label" style="font-size:10.5px">Expenses</span>
            <strong class="text-red tabular" style="font-size:16px">${formatINR(summary.totalExpenses)}</strong>
          </div>
          <div class="stat-card" style="padding:12px">
            <span class="stat-label" style="font-size:10.5px">Balance</span>
            <strong class="tabular ${summary.balance < 0 ? 'text-red' : ''}" style="font-size:16px">${formatINR(summary.balance)}</strong>
          </div>
        </div>

        <div style="display:flex;gap:8px;margin-bottom:16px">
          <button class="btn btn-primary btn-sm" style="flex:1" onclick="closeModal();navigate('collect');setTimeout(()=>preselectStudent('${student.id}'),30)">
            <i data-lucide="arrow-down-left" style="width:15px;height:15px"></i> Collect Money
          </button>
          <button class="btn btn-secondary btn-sm" style="flex:1" onclick="closeModal();navigate('individual');setTimeout(()=>preselectStudent('${student.id}'),30)">
            <i data-lucide="receipt" style="width:15px;height:15px"></i> Add Expense
          </button>
        </div>

        <h4 style="font-size:13px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:8px">Transaction History</h4>
        <div class="card" style="border-radius:var(--radius-md)">
          ${txs.length === 0 ? `<div class="empty-state" style="padding:20px"><p>No active transactions yet.</p></div>` :
            txs.map(tx => {
              const meta = getTypeMeta(tx.type);
              const isCol = tx.type === 'collection';
              const method = formatMethod(tx.payment_method);
              return `
                <div class="tx-item" style="padding:11px 13px">
                  <div class="tx-left">
                    <div class="tx-info">
                      <strong>${esc(tx.description)}</strong>
                      <small>${meta.label}${method !== '—' ? ' • ' + method : ''} • ${formatDate(tx.created_at)}</small>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px">
                    <span class="tx-amount ${isCol ? 'text-emerald' : 'text-red'}">${isCol ? '+' : '-'}${formatINR(tx.amount)}</span>
                    <button class="icon-btn" style="width:32px;height:32px;border-color:transparent" title="Soft delete" onclick="confirmDeleteTransaction('${tx.id}', '${student.id}')">
                      <i data-lucide="trash-2" style="width:15px;height:15px;color:var(--red-600)"></i>
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
        </div>
      </div>
    </div>
  `);
}

// -------------------------------------------------------------------------
// 10. SEARCHABLE STUDENT DROPDOWN
// -------------------------------------------------------------------------
function mountStudentCombo(wrapperId) {
  const wrap = document.getElementById(wrapperId);
  if (!wrap) return;
  const input = wrap.querySelector('.combo-input');
  const hidden = wrap.querySelector('.combo-value');
  const list = wrap.querySelector('.combo-dropdown');

  function renderList(filter = '') {
    const q = filter.trim().toLowerCase();
    const matches = state.students.filter(s => s.name.toLowerCase().includes(q));
    if (matches.length === 0) {
      list.innerHTML = `<div class="combo-option" style="color:var(--text-muted)">No matching student</div>`;
      return;
    }
    list.innerHTML = matches.map(s => {
      const bal = calculateStudentSummary(s.id).balance;
      return `
        <div class="combo-option" data-id="${s.id}" data-name="${esc(s.name)}">
          <strong>${esc(s.name)}</strong>
          <span class="${bal < 0 ? 'text-red' : 'text-emerald'}">${formatINR(bal)}</span>
        </div>
      `;
    }).join('');

    list.querySelectorAll('.combo-option[data-id]').forEach(opt => {
      opt.addEventListener('mousedown', (e) => {
        e.preventDefault();
        hidden.value = opt.dataset.id;
        input.value = opt.dataset.name;
        list.classList.add('hidden');
      });
    });
  }

  input.addEventListener('focus', () => { renderList(input.value); list.classList.remove('hidden'); });
  input.addEventListener('input', () => { hidden.value = ''; renderList(input.value); list.classList.remove('hidden'); });
  input.addEventListener('blur', () => { setTimeout(() => list.classList.add('hidden'), 150); });
}

function preselectStudent(studentId) {
  const s = getStudentById(studentId);
  const hidden = document.querySelector('.combo-value');
  const input = document.querySelector('.combo-input');
  if (s && hidden && input) {
    hidden.value = s.id;
    input.value = s.name;
  }
}

// -------------------------------------------------------------------------
// 11. VIEW: COLLECT MONEY
// -------------------------------------------------------------------------
function renderCollectForm(container) {
  container.innerHTML = `
    <div class="form-wrap">
      <div class="card">
        <div class="card-header">
          <div class="card-title"><i data-lucide="arrow-down-left" style="width:18px;height:18px;color:var(--emerald-600)"></i> Record Student Payment</div>
        </div>
        <div class="card-body">
          <form id="collectForm">
            <div class="form-group">
              <label class="form-label">Select Student</label>
              <div class="combo-wrap" id="collectStudentCombo">
                <input type="text" class="form-control combo-input" placeholder="Search and select student..." autocomplete="off" required />
                <input type="hidden" class="combo-value" id="collectStudentId" />
                <div class="combo-dropdown hidden"></div>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Amount (INR)</label>
              <div class="input-currency">
                <span class="currency-prefix">₹</span>
                <input type="number" id="collectAmount" class="form-control" min="1" step="any" placeholder="1000" required />
              </div>
              <div class="amount-pills">
                <button type="button" class="pill-btn" data-amt="500">₹500</button>
                <button type="button" class="pill-btn" data-amt="1000">₹1,000</button>
                <button type="button" class="pill-btn" data-amt="1500">₹1,500</button>
                <button type="button" class="pill-btn" data-amt="2000">₹2,000</button>
                <button type="button" class="pill-btn" data-amt="2500">₹2,500</button>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Payment Method</label>
              <div class="segmented" id="paymentMethodSeg">
                <button type="button" class="seg-option active" data-method="upi">
                  <i data-lucide="smartphone" style="width:17px;height:17px"></i> UPI (Default)
                </button>
                <button type="button" class="seg-option" data-method="cash">
                  <i data-lucide="banknote" style="width:17px;height:17px"></i> Cash
                </button>
              </div>
              <input type="hidden" id="collectMethod" value="upi" />
            </div>

            <div class="form-row cols-2">
              <div class="form-group">
                <label class="form-label">Description</label>
                <input type="text" id="collectDesc" class="form-control" placeholder="e.g. Initial trip payment" value="Trip payment" required />
              </div>
              <div class="form-group">
                <label class="form-label">Date</label>
                <input type="date" id="collectDate" class="form-control" value="${todayISO()}" required />
              </div>
            </div>

            <button type="submit" id="collectSubmitBtn" class="btn btn-primary btn-lg btn-block">
              <i data-lucide="check" style="width:19px;height:19px"></i> Save Payment Collection
            </button>
          </form>
        </div>
      </div>
    </div>
  `;

  mountStudentCombo('collectStudentCombo');

  container.querySelectorAll('.pill-btn').forEach(btn => {
    btn.addEventListener('click', () => { document.getElementById('collectAmount').value = btn.dataset.amt; });
  });

  container.querySelectorAll('#paymentMethodSeg .seg-option').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('#paymentMethodSeg .seg-option').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('collectMethod').value = btn.dataset.method;
    });
  });

  document.getElementById('collectForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    const studentId = document.getElementById('collectStudentId').value;
    const amount = parseFloat(document.getElementById('collectAmount').value);
    const paymentMethod = document.getElementById('collectMethod').value;
    const description = document.getElementById('collectDesc').value.trim();
    const date = document.getElementById('collectDate').value;

    if (!studentId) return showToast('Please select a student from the dropdown.', 'error');
    if (!amount || amount <= 0) return showToast('Enter a valid amount greater than ₹0.', 'error');

    const btn = document.getElementById('collectSubmitBtn');
    isSubmitting = true;
    btn.disabled = true;
    btn.innerHTML = `<i data-lucide="loader-2" class="spin" style="width:18px;height:18px"></i> Saving to Supabase...`;
    lucide.createIcons({ nodes: [btn] });

    try {
      await addCollection({ studentId, amount, paymentMethod, description, date });
      await fetchActiveTransactions();
      showToast(`Collected ${formatINR(amount)} (${paymentMethod.toUpperCase()}) from ${getStudentName(studentId)}.`);
      renderCollectForm(container);
      lucide.createIcons();
    } catch (err) {
      console.error(err);
      showToast(`Failed to save payment: ${err.message}`, 'error');
      btn.disabled = false;
      btn.innerHTML = `<i data-lucide="check" style="width:19px;height:19px"></i> Save Payment Collection`;
      lucide.createIcons({ nodes: [btn] });
    } finally {
      isSubmitting = false;
    }
  });
}

// -------------------------------------------------------------------------
// 12. VIEW: INDIVIDUAL EXPENSE
// -------------------------------------------------------------------------
function renderIndividualExpenseForm(container) {
  container.innerHTML = `
    <div class="form-wrap">
      <div class="card">
        <div class="card-header">
          <div class="card-title"><i data-lucide="receipt" style="width:18px;height:18px;color:var(--amber-600)"></i> Add Individual Expense</div>
        </div>
        <div class="card-body">
          <form id="indivForm">
            <div class="form-group">
              <label class="form-label">Select Student</label>
              <div class="combo-wrap" id="indivStudentCombo">
                <input type="text" class="form-control combo-input" placeholder="Search and select student..." autocomplete="off" required />
                <input type="hidden" class="combo-value" id="indivStudentId" />
                <div class="combo-dropdown hidden"></div>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Amount (INR)</label>
              <div class="input-currency">
                <span class="currency-prefix">₹</span>
                <input type="number" id="indivAmount" class="form-control" min="1" step="any" placeholder="150" required />
              </div>
              <div class="amount-pills">
                <button type="button" class="pill-btn" data-amt="100">₹100</button>
                <button type="button" class="pill-btn" data-amt="150">₹150</button>
                <button type="button" class="pill-btn" data-amt="250">₹250</button>
                <button type="button" class="pill-btn" data-amt="500">₹500</button>
              </div>
            </div>

            <div class="form-row cols-2">
              <div class="form-group">
                <label class="form-label">Expense Description</label>
                <input type="text" id="indivDesc" class="form-control" placeholder="e.g. Personal food" required />
              </div>
              <div class="form-group">
                <label class="form-label">Date</label>
                <input type="date" id="indivDate" class="form-control" value="${todayISO()}" required />
              </div>
            </div>

            <button type="submit" id="indivSubmitBtn" class="btn btn-primary btn-lg btn-block">
              <i data-lucide="minus-circle" style="width:19px;height:19px"></i> Deduct Individual Expense
            </button>
          </form>
        </div>
      </div>
    </div>
  `;

  mountStudentCombo('indivStudentCombo');
  container.querySelectorAll('.pill-btn').forEach(btn => {
    btn.addEventListener('click', () => { document.getElementById('indivAmount').value = btn.dataset.amt; });
  });

  document.getElementById('indivForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    const studentId = document.getElementById('indivStudentId').value;
    const amount = parseFloat(document.getElementById('indivAmount').value);
    const description = document.getElementById('indivDesc').value.trim();
    const date = document.getElementById('indivDate').value;

    if (!studentId) return showToast('Please select a student from the dropdown.', 'error');
    if (!amount || amount <= 0) return showToast('Enter a valid amount greater than ₹0.', 'error');

    const btn = document.getElementById('indivSubmitBtn');
    isSubmitting = true;
    btn.disabled = true;
    btn.innerHTML = `<i data-lucide="loader-2" class="spin" style="width:18px;height:18px"></i> Saving...`;
    lucide.createIcons({ nodes: [btn] });

    try {
      await addIndividualExpense({ studentId, amount, description, date });
      await fetchActiveTransactions();
      showToast(`Deducted ${formatINR(amount)} from ${getStudentName(studentId)}.`);
      renderIndividualExpenseForm(container);
      lucide.createIcons();
    } catch (err) {
      console.error(err);
      showToast(`Failed to save expense: ${err.message}`, 'error');
      btn.disabled = false;
      btn.innerHTML = `<i data-lucide="minus-circle" style="width:19px;height:19px"></i> Deduct Individual Expense`;
      lucide.createIcons({ nodes: [btn] });
    } finally {
      isSubmitting = false;
    }
  });
}

// -------------------------------------------------------------------------
// 13. VIEW: BULK EXPENSE (ATOMIC POSTGRESQL RPC)
// -------------------------------------------------------------------------
function renderBulkExpenseForm(container) {
  container.innerHTML = `
    <div class="form-wrap">
      <div class="card">
        <div class="card-header">
          <div class="card-title"><i data-lucide="layers" style="width:18px;height:18px;color:var(--blue-600)"></i> Apply Bulk Expense</div>
          <span class="badge badge-blue">Atomic RPC</span>
        </div>
        <div class="card-body">
          <form id="bulkForm">
            <div class="form-row cols-2">
              <div class="form-group">
                <label class="form-label">Expense Title</label>
                <input type="text" id="bulkTitle" class="form-control" placeholder="e.g. Bus charge" required />
              </div>
              <div class="form-group">
                <label class="form-label">Amount Per Student (INR)</label>
                <div class="input-currency">
                  <span class="currency-prefix">₹</span>
                  <input type="number" id="bulkAmount" class="form-control" min="1" step="any" placeholder="200" required />
                </div>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Who should be charged?</label>
              <div class="segmented cols-3" id="bulkModeSeg">
                <button type="button" class="seg-option ${bulkMode === 'all' ? 'active' : ''}" data-mode="all">All Students</button>
                <button type="button" class="seg-option ${bulkMode === 'selected' ? 'active' : ''}" data-mode="selected">Selected Only</button>
                <button type="button" class="seg-option ${bulkMode === 'except' ? 'active' : ''}" data-mode="except">All Except Selected</button>
              </div>
            </div>

            <div id="bulkChecklistWrap" class="${bulkMode === 'all' ? 'hidden' : ''} form-group">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
                <label class="form-label" style="margin:0" id="bulkListLabel">
                  ${bulkMode === 'selected' ? 'Check students to INCLUDE:' : 'Check students to EXCLUDE:'}
                </label>
                <button type="button" class="btn btn-sm btn-secondary" id="bulkClearChecks">Clear All</button>
              </div>
              <div class="student-checklist">
                ${state.students.map(s => {
                  const bal = calculateStudentSummary(s.id).balance;
                  return `
                    <label class="check-row">
                      <input type="checkbox" class="bulk-cb" value="${s.id}" ${bulkCheckedIds.has(s.id) ? 'checked' : ''} />
                      <span class="name">${esc(s.name)}</span>
                      <span class="bal ${bal < 0 ? 'text-red' : 'text-emerald'}">${formatINR(bal)}</span>
                    </label>
                  `;
                }).join('')}
              </div>
            </div>

            <div class="bulk-summary-bar">
              <div>
                <div style="font-size:12px;font-weight:600;color:var(--emerald-700);text-transform:uppercase;letter-spacing:0.03em">Live Calculation</div>
                <div id="bulkCalcText" style="font-size:14px;color:var(--text-primary);font-weight:600">0 students × ₹0</div>
              </div>
              <strong id="bulkTotalText">₹0</strong>
            </div>

            <button type="submit" class="btn btn-primary btn-lg btn-block">
              <i data-lucide="eye" style="width:19px;height:19px"></i> Preview &amp; Confirm Deduction
            </button>
          </form>
        </div>
      </div>
    </div>
  `;

  function getTargetStudents() {
    if (bulkMode === 'all') return state.students;
    if (bulkMode === 'selected') return state.students.filter(s => bulkCheckedIds.has(s.id));
    return state.students.filter(s => !bulkCheckedIds.has(s.id));
  }

  function updateLiveCalc() {
    const amt = parseFloat(document.getElementById('bulkAmount').value) || 0;
    const targets = getTargetStudents();
    document.getElementById('bulkCalcText').textContent = `${targets.length} student${targets.length === 1 ? '' : 's'} × ${formatINR(amt)}`;
    document.getElementById('bulkTotalText').textContent = formatINR(amt * targets.length);
  }

  document.getElementById('bulkAmount').addEventListener('input', updateLiveCalc);
  container.querySelectorAll('#bulkModeSeg .seg-option').forEach(btn => {
    btn.addEventListener('click', () => {
      bulkMode = btn.dataset.mode;
      container.querySelectorAll('#bulkModeSeg .seg-option').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('bulkChecklistWrap').classList.toggle('hidden', bulkMode === 'all');
      document.getElementById('bulkListLabel').textContent = bulkMode === 'selected' ? 'Check students to INCLUDE:' : 'Check students to EXCLUDE:';
      updateLiveCalc();
    });
  });

  container.querySelectorAll('.bulk-cb').forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.checked) bulkCheckedIds.add(cb.value);
      else bulkCheckedIds.delete(cb.value);
      updateLiveCalc();
    });
  });

  document.getElementById('bulkClearChecks').addEventListener('click', () => {
    bulkCheckedIds.clear();
    container.querySelectorAll('.bulk-cb').forEach(cb => { cb.checked = false; });
    updateLiveCalc();
  });

  updateLiveCalc();

  document.getElementById('bulkForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const title = document.getElementById('bulkTitle').value.trim();
    const amount = parseFloat(document.getElementById('bulkAmount').value);
    const targets = getTargetStudents();

    if (!title) return showToast('Enter an expense title.', 'error');
    if (!amount || amount <= 0) return showToast('Enter a valid amount per student.', 'error');
    if (targets.length === 0) return showToast('Select at least one student to charge.', 'error');

    const total = amount * targets.length;
    openModal(`
      <div class="modal">
        <div class="modal-header">
          <h3>Confirm Bulk Expense</h3>
          <button class="icon-btn" onclick="closeModal()"><i data-lucide="x" style="width:18px;height:18px"></i></button>
        </div>
        <div class="modal-body">
          <div class="info-row"><span>Expense Title</span><strong>${esc(title)}</strong></div>
          <div class="info-row"><span>Amount per Student</span><strong class="tabular">${formatINR(amount)}</strong></div>
          <div class="info-row"><span>Number of Students</span><strong>${targets.length}</strong></div>
          <div class="info-row"><span>Distribution Mode</span><strong style="text-transform:capitalize">${bulkMode}</strong></div>
          <div class="info-row" style="border-top:1.5px solid var(--border);padding-top:14px;margin-top:4px">
            <span style="font-weight:700">Total Deduction</span>
            <strong class="text-red tabular" style="font-size:20px">${formatINR(total)}</strong>
          </div>
          <div style="margin-top:14px">
            <div style="font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:6px">Selected Students (${targets.length})</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;max-height:140px;overflow-y:auto">
              ${targets.map(s => `<span class="badge badge-gray">${esc(s.name)}</span>`).join('')}
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" id="confirmBulkApplyBtn">
            <i data-lucide="check" style="width:17px;height:17px"></i> Apply Atomically
          </button>
        </div>
      </div>
    `);

    document.getElementById('confirmBulkApplyBtn').addEventListener('click', async () => {
      if (isSubmitting) return;
      const confirmBtn = document.getElementById('confirmBulkApplyBtn');
      isSubmitting = true;
      confirmBtn.disabled = true;
      confirmBtn.innerHTML = `<i data-lucide="loader-2" class="spin" style="width:16px;height:16px"></i> Processing RPC...`;
      lucide.createIcons({ nodes: [confirmBtn] });

      try {
        await createBulkExpenseAtomic({
          title,
          amountPerStudent: amount,
          distributionType: bulkMode,
          studentIds: targets.map(s => s.id)
        });
        await fetchActiveTransactions();
        closeModal();
        bulkCheckedIds.clear();
        bulkMode = 'all';
        showToast(`Bulk expense applied to ${targets.length} students (${formatINR(total)}).`);
        navigate('transactions');
      } catch (err) {
        console.error(err);
        showToast(`Bulk deduction failed: ${err.message}`, 'error');
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = `<i data-lucide="check" style="width:17px;height:17px"></i> Apply Atomically`;
        lucide.createIcons({ nodes: [confirmBtn] });
      } finally {
        isSubmitting = false;
      }
    });
  });
}

// -------------------------------------------------------------------------
// 14. VIEW: TRANSACTIONS (Paginated Supabase Query + Soft Delete Audit)
// -------------------------------------------------------------------------
async function renderTransactions(container) {
  renderLoading('Loading transactions...');
  try {
    await fetchTransactionsPage();
  } catch (err) {
    renderErrorState(err.message);
    return;
  }

  const { rows, totalCount } = txPageCache;
  const totalPages = Math.max(1, Math.ceil(totalCount / TX_PAGE_SIZE));
  const filterOptions = [
    ['all', 'All'],
    ['collection', 'Collections'],
    ['individual_expense', 'Individual'],
    ['shared_expense', 'Shared'],
    ['upi', 'UPI'],
    ['cash', 'Cash']
  ];

  container.innerHTML = `
    <div class="filter-bar">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <div class="search-box">
          <i data-lucide="search"></i>
          <input type="text" id="txSearchInput" class="form-control" placeholder="Search student or description..." value="${esc(txFilters.search)}" />
        </div>
        <button class="audit-toggle" id="toggleDeletedBtn">
          <i data-lucide="${txFilters.showDeleted ? 'list' : 'history'}" style="width:15px;height:15px"></i>
          ${txFilters.showDeleted ? 'Active Log' : `Deleted (${state.deletedCount})`}
        </button>
      </div>

      <div class="filter-pills">
        ${filterOptions.map(([key, label]) => `
          <button class="filter-chip ${txFilters.type === key ? 'active' : ''}" data-filter="${key}">${label}</button>
        `).join('')}
      </div>

      <div class="form-row cols-2" style="gap:8px">
        <input type="date" id="txDateFrom" class="form-control" style="min-height:40px;font-size:13px" value="${txFilters.dateFrom}" />
        <input type="date" id="txDateTo" class="form-control" style="min-height:40px;font-size:13px" value="${txFilters.dateTo}" />
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title">
          ${txFilters.showDeleted ? 'Soft-Deleted Audit Log' : 'All Transactions'}
          <span class="badge badge-gray">${totalCount}</span>
        </div>
        ${(txFilters.dateFrom || txFilters.dateTo || txFilters.search || txFilters.type !== 'all')
          ? `<button class="btn btn-sm btn-secondary" id="clearTxFilters">Reset Filters</button>` : ''}
      </div>

      ${rows.length === 0 ? `<div class="empty-state"><i data-lucide="inbox"></i><p>No transactions found.</p></div>` : `
        <div class="table-wrap desktop-only">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Student</th>
                <th>Description</th>
                <th>Type</th>
                <th>Method</th>
                <th class="text-right">Amount</th>
                ${txFilters.showDeleted ? '<th>Deleted At</th>' : '<th class="text-right">Action</th>'}
              </tr>
            </thead>
            <tbody>
              ${rows.map(tx => {
                const meta = getTypeMeta(tx.type);
                const isCol = tx.type === 'collection';
                return `
                  <tr>
                    <td style="white-space:nowrap">${formatDate(tx.created_at)}</td>
                    <td style="font-weight:600">${esc(getStudentName(tx.student_id))}</td>
                    <td>${esc(tx.description)}</td>
                    <td><span class="badge ${meta.badgeClass}">${meta.label}</span></td>
                    <td>${formatMethod(tx.payment_method) !== '—' ? `<span class="badge badge-gray">${formatMethod(tx.payment_method)}</span>` : '—'}</td>
                    <td class="text-right tabular ${isCol ? 'text-emerald' : 'text-red'}" style="font-weight:700">${isCol ? '+' : '-'}${formatINR(tx.amount)}</td>
                    ${txFilters.showDeleted
                      ? `<td class="text-muted" style="font-size:12px">${tx.deleted_at ? new Date(tx.deleted_at).toLocaleString('en-IN') : '—'}</td>`
                      : `<td class="text-right">
                          <button class="btn btn-sm btn-danger-soft" onclick="confirmDeleteTransaction('${tx.id}')">
                            <i data-lucide="trash-2" style="width:14px;height:14px"></i> Delete
                          </button>
                        </td>`}
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>

        <div class="tx-list mobile-only">
          ${rows.map(tx => {
            const meta = getTypeMeta(tx.type);
            const isCol = tx.type === 'collection';
            const method = formatMethod(tx.payment_method);
            return `
              <div class="tx-item">
                <div class="tx-left">
                  <div class="tx-icon" style="background:${meta.bg};color:${meta.color}">
                    <i data-lucide="${meta.icon}" style="width:17px;height:17px"></i>
                  </div>
                  <div class="tx-info">
                    <strong>${esc(getStudentName(tx.student_id))}</strong>
                    <small>${esc(tx.description)} • ${meta.label}${method !== '—' ? ' (' + method + ')' : ''}</small>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:6px">
                  <div class="tx-right">
                    <span class="tx-amount ${isCol ? 'text-emerald' : 'text-red'}">${isCol ? '+' : '-'}${formatINR(tx.amount)}</span>
                    <span class="tx-meta">${formatDate(tx.created_at)}</span>
                  </div>
                  ${!txFilters.showDeleted ? `
                    <button class="icon-btn" style="width:34px;height:34px;border-color:transparent" onclick="confirmDeleteTransaction('${tx.id}')" aria-label="Delete">
                      <i data-lucide="trash-2" style="width:16px;height:16px;color:var(--red-600)"></i>
                    </button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <div class="pagination-bar">
          <span>Page ${txFilters.page} of ${totalPages} (${totalCount} total)</span>
          <div style="display:flex;gap:8px">
            <button class="btn btn-sm btn-secondary" id="prevPageBtn" ${txFilters.page <= 1 ? 'disabled' : ''}>Prev</button>
            <button class="btn btn-sm btn-secondary" id="nextPageBtn" ${txFilters.page >= totalPages ? 'disabled' : ''}>Next</button>
          </div>
        </div>
      `}
    </div>
  `;

  lucide.createIcons({ nodes: [container] });

  let searchTimer = null;
  document.getElementById('txSearchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    txFilters.search = e.target.value;
    txFilters.page = 1;
    searchTimer = setTimeout(() => renderTransactions(container), 300);
  });

  container.querySelectorAll('.filter-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      txFilters.type = btn.dataset.filter;
      txFilters.page = 1;
      renderTransactions(container);
    });
  });

  document.getElementById('txDateFrom').addEventListener('change', (e) => { txFilters.dateFrom = e.target.value; txFilters.page = 1; renderTransactions(container); });
  document.getElementById('txDateTo').addEventListener('change', (e) => { txFilters.dateTo = e.target.value; txFilters.page = 1; renderTransactions(container); });
  document.getElementById('toggleDeletedBtn').addEventListener('click', () => { txFilters.showDeleted = !txFilters.showDeleted; txFilters.page = 1; renderTransactions(container); });

  const clearBtn = document.getElementById('clearTxFilters');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      txFilters = { type: 'all', search: '', dateFrom: '', dateTo: '', showDeleted: txFilters.showDeleted, page: 1 };
      renderTransactions(container);
    });
  }

  const prev = document.getElementById('prevPageBtn');
  const next = document.getElementById('nextPageBtn');
  if (prev) prev.addEventListener('click', () => { if (txFilters.page > 1) { txFilters.page--; renderTransactions(container); } });
  if (next) next.addEventListener('click', () => { if (txFilters.page < totalPages) { txFilters.page++; renderTransactions(container); } });
}

function confirmDeleteTransaction(txId, reopenStudentId = null) {
  const tx = state.activeTransactions.find(t => t.id === txId) || txPageCache.rows.find(t => t.id === txId);
  if (!tx) return;
  const meta = getTypeMeta(tx.type);

  openModal(`
    <div class="modal">
      <div class="modal-header">
        <h3 style="color:var(--red-600)">Soft-Delete Transaction?</h3>
        <button class="icon-btn" onclick="closeModal()"><i data-lucide="x" style="width:18px;height:18px"></i></button>
      </div>
      <div class="modal-body">
        <p style="font-size:14px;color:var(--text-secondary);margin-bottom:14px">
          Only this single record will be marked as deleted (<code>is_deleted = true</code>). All other deductions and records remain untouched.
        </p>
        <div class="card" style="padding:12px 14px;background:var(--bg-subtle)">
          <div class="info-row"><span>Student</span><strong>${esc(getStudentName(tx.student_id))}</strong></div>
          <div class="info-row"><span>Description</span><strong>${esc(tx.description)}</strong></div>
          <div class="info-row"><span>Type</span><strong>${meta.label}</strong></div>
          <div class="info-row"><span>Amount</span><strong class="tabular">${formatINR(tx.amount)}</strong></div>
          <div class="info-row"><span>Date</span><strong>${formatDate(tx.created_at)}</strong></div>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
        <button class="btn btn-danger" id="confirmDeleteTxBtn">
          <i data-lucide="trash-2" style="width:16px;height:16px"></i> Confirm Soft Delete
        </button>
      </div>
    </div>
  `);

  document.getElementById('confirmDeleteTxBtn').addEventListener('click', async () => {
    const btn = document.getElementById('confirmDeleteTxBtn');
    btn.disabled = true;
    btn.innerHTML = `<i data-lucide="loader-2" class="spin" style="width:16px;height:16px"></i> Deleting...`;
    lucide.createIcons({ nodes: [btn] });

    try {
      await softDeleteTransaction(txId);
      await Promise.all([fetchActiveTransactions(), fetchDeletedCount()]);
      closeModal();
      showToast('Transaction soft-deleted and balances recalculated.');
      renderCurrentView();
      if (reopenStudentId) openStudentDetail(reopenStudentId);
    } catch (err) {
      console.error(err);
      showToast(`Delete failed: ${err.message}`, 'error');
      btn.disabled = false;
      btn.innerHTML = `<i data-lucide="trash-2" style="width:16px;height:16px"></i> Confirm Soft Delete`;
      lucide.createIcons({ nodes: [btn] });
    }
  });
}

// -------------------------------------------------------------------------
// 15. VIEW: REPORTS & PDF (Real Supabase Data)
// -------------------------------------------------------------------------
function renderReports(container) {
  const stats = calculateDashboardStats();
  container.innerHTML = `
    <div class="report-grid">
      <div class="report-card">
        <div class="stat-icon" style="background:var(--emerald-50);color:var(--emerald-600);width:42px;height:42px">
          <i data-lucide="file-spreadsheet" style="width:21px;height:21px"></i>
        </div>
        <h3>Overall Trip Report</h3>
        <p>Live summary of total students, UPI &amp; cash collections, individual &amp; shared expenses, and net balance.</p>
        <div class="report-actions">
          <button class="btn btn-primary btn-sm" onclick="exportPDF('overall', 'download')"><i data-lucide="download" style="width:15px;height:15px"></i> Download</button>
          <button class="btn btn-secondary btn-sm" onclick="exportPDF('overall', 'print')"><i data-lucide="printer" style="width:15px;height:15px"></i> Print</button>
        </div>
      </div>

      <div class="report-card">
        <div class="stat-icon" style="background:var(--blue-50);color:var(--blue-600);width:42px;height:42px">
          <i data-lucide="users" style="width:21px;height:21px"></i>
        </div>
        <h3>Student-wise Report</h3>
        <p>Alphabetical ledger showing each student's active collections, expenses, and calculated remaining balance.</p>
        <div class="report-actions">
          <button class="btn btn-primary btn-sm" onclick="exportPDF('students', 'download')"><i data-lucide="download" style="width:15px;height:15px"></i> Download</button>
          <button class="btn btn-secondary btn-sm" onclick="exportPDF('students', 'print')"><i data-lucide="printer" style="width:15px;height:15px"></i> Print</button>
        </div>
      </div>

      <div class="report-card">
        <div class="stat-icon" style="background:var(--amber-50);color:var(--amber-600);width:42px;height:42px">
          <i data-lucide="list-ordered" style="width:21px;height:21px"></i>
        </div>
        <h3>Detailed Transactions</h3>
        <p>Audit table of every active collection, individual expense, and shared deduction from Supabase.</p>
        <div class="report-actions">
          <button class="btn btn-primary btn-sm" onclick="exportPDF('transactions', 'download')"><i data-lucide="download" style="width:15px;height:15px"></i> Download</button>
          <button class="btn btn-secondary btn-sm" onclick="exportPDF('transactions', 'print')"><i data-lucide="printer" style="width:15px;height:15px"></i> Print</button>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:20px">
      <div class="card-header">
        <div class="card-title"><i data-lucide="check-square" style="width:17px;height:17px;color:var(--emerald-600)"></i> Live Report Preview</div>
      </div>
      <div class="card-body">
        <div class="info-row"><span>Trip Name</span><strong>${esc(state.settings.trip_name)}</strong></div>
        <div class="info-row"><span>Total Students</span><strong>${stats.totalStudents}</strong></div>
        <div class="info-row"><span>Total Collections</span><strong class="text-emerald tabular">${formatINR(stats.totalCollected)}</strong></div>
        <div class="info-row"><span>UPI / Cash Breakdown</span><strong class="tabular">${formatINR(stats.totalUPI)} / ${formatINR(stats.totalCash)}</strong></div>
        <div class="info-row"><span>Individual / Shared Expenses</span><strong class="tabular">${formatINR(stats.totalIndividual)} / ${formatINR(stats.totalShared)}</strong></div>
        <div class="info-row"><span>Total Expenses</span><strong class="text-red tabular">${formatINR(stats.totalExpenses)}</strong></div>
        <div class="info-row" style="font-weight:700"><span>Remaining Balance</span><strong class="tabular" style="font-size:17px">${formatINR(stats.remainingBalance)}</strong></div>
      </div>
    </div>
  `;
}

function pdfMoney(val) {
  const n = Number(val) || 0;
  const abs = Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return `${n < 0 ? '-' : ''}Rs. ${abs}`;
}

function exportPDF(type, action) {
  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    const generatedOn = new Date().toLocaleString('en-IN');
    const trip = state.settings.trip_name || 'Study Tour 2026';

    doc.setFillColor(5, 150, 105);
    doc.rect(0, 0, 595.28, 72, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.setFont(undefined, 'bold');
    doc.text('TripLedger Financial Report', 40, 34);
    doc.setFontSize(11);
    doc.setFont(undefined, 'normal');
    const titles = {
      overall: 'Overall Trip Summary',
      students: 'Student-wise Balance Ledger',
      transactions: 'Detailed Transaction Report'
    };
    doc.text(`${trip}  •  ${titles[type]}  •  Generated: ${generatedOn}`, 40, 54);
    doc.setTextColor(15, 23, 42);

    if (type === 'overall') {
      const s = calculateDashboardStats();
      doc.autoTable({
        startY: 96,
        head: [['Financial Metric', 'Amount / Count']],
        body: [
          ['Total Students', String(s.totalStudents)],
          ['Total UPI Collections', pdfMoney(s.totalUPI)],
          ['Total Cash Collections', pdfMoney(s.totalCash)],
          ['Total Collections', pdfMoney(s.totalCollected)],
          ['Individual Expenses', pdfMoney(s.totalIndividual)],
          ['Shared (Bulk) Expenses', pdfMoney(s.totalShared)],
          ['Total Expenses', pdfMoney(s.totalExpenses)],
          ['Remaining Balance', pdfMoney(s.remainingBalance)]
        ],
        theme: 'grid',
        headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 11 },
        styles: { fontSize: 11, cellPadding: 10 },
        columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } }
      });
    } else if (type === 'students') {
      const rows = state.students.map((stu, i) => {
        const sm = calculateStudentSummary(stu.id);
        return [String(i + 1), stu.name, pdfMoney(sm.collected), pdfMoney(sm.totalExpenses), pdfMoney(sm.balance)];
      });
      doc.autoTable({
        startY: 96,
        head: [['#', 'Student Name', 'Total Collected', 'Total Expenses', 'Balance']],
        body: rows,
        theme: 'striped',
        headStyles: { fillColor: [15, 23, 42], textColor: 255 },
        styles: { fontSize: 9.5, cellPadding: 7 },
        columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } }
      });
    } else {
      const rows = [...state.activeTransactions].reverse().map(tx => [
        formatDate(tx.created_at),
        getStudentName(tx.student_id),
        tx.description,
        getTypeMeta(tx.type).label + (formatMethod(tx.payment_method) !== '—' ? ` (${formatMethod(tx.payment_method)})` : ''),
        `${tx.type === 'collection' ? '+' : '-'}${pdfMoney(tx.amount)}`
      ]);
      doc.autoTable({
        startY: 96,
        head: [['Date', 'Student', 'Description', 'Type', 'Amount']],
        body: rows,
        theme: 'striped',
        headStyles: { fillColor: [15, 23, 42], textColor: 255 },
        styles: { fontSize: 8.5, cellPadding: 6 },
        columnStyles: { 4: { halign: 'right', fontStyle: 'bold' } }
      });
    }

    if (action === 'print') {
      doc.autoPrint();
      window.open(doc.output('bloburl'), '_blank');
    } else {
      doc.save(`TripLedger_${type}_${todayISO()}.pdf`);
      showToast(`Downloaded ${type} PDF report.`);
    }
  } catch (err) {
    console.error(err);
    showToast('Could not generate PDF report.', 'error');
  }
}

// -------------------------------------------------------------------------
// 16. TRIP SETTINGS & MOBILE MORE MENU
// -------------------------------------------------------------------------
function openSettingsModal() {
  openModal(`
    <div class="modal">
      <div class="modal-header">
        <h3>Trip Settings (Supabase)</h3>
        <button class="icon-btn" onclick="closeModal()"><i data-lucide="x" style="width:18px;height:18px"></i></button>
      </div>
      <div class="modal-body">
        <div class="info-row"><span>Trip Name</span><strong>${esc(state.settings.trip_name)}</strong></div>
        <div class="info-row"><span>Start Date</span><strong>${formatDate(state.settings.start_date)}</strong></div>
        <div class="info-row"><span>End Date</span><strong>${formatDate(state.settings.end_date)}</strong></div>
        <div class="info-row"><span>Currency</span><strong>${esc(state.settings.currency || 'INR')}</strong></div>
        <p style="font-size:12.5px;color:var(--text-muted);margin-top:14px">
          Trip settings and students are managed directly in the Supabase Table Editor. Use the refresh button in the header to pull the latest changes.
        </p>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="closeModal()">Close</button>
        <button class="btn btn-primary" onclick="closeModal();refreshAllData(true)">
          <i data-lucide="refresh-cw" style="width:15px;height:15px"></i> Sync Now
        </button>
      </div>
    </div>
  `);
}

function openMoreMenu() {
  openModal(`
    <div class="modal">
      <div class="modal-header">
        <h3>More Modules</h3>
        <button class="icon-btn" onclick="closeModal()"><i data-lucide="x" style="width:18px;height:18px"></i></button>
      </div>
      <div class="modal-body">
        <div class="more-grid">
          <button class="more-tile" onclick="closeModal();navigate('individual')">
            <i data-lucide="receipt" style="color:var(--amber-600)"></i> Individual Expense
          </button>
          <button class="more-tile" onclick="closeModal();navigate('transactions')">
            <i data-lucide="list-ordered" style="color:var(--blue-600)"></i> Transactions
          </button>
          <button class="more-tile" onclick="closeModal();navigate('reports')">
            <i data-lucide="file-text" style="color:var(--emerald-600)"></i> Reports &amp; PDF
          </button>
          <button class="more-tile" onclick="closeModal();openSettingsModal()">
            <i data-lucide="settings" style="color:var(--text-secondary)"></i> Trip Settings
          </button>
        </div>
      </div>
    </div>
  `);
}

// -------------------------------------------------------------------------
// 17. INITIALIZATION
// -------------------------------------------------------------------------
window.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('#sidebarNav .nav-item').forEach(btn => {
    btn.addEventListener('click', () => navigate(btn.dataset.view));
  });
  document.querySelectorAll('#bottomNav .bnav-item[data-view]').forEach(btn => {
    btn.addEventListener('click', () => navigate(btn.dataset.view));
  });
  document.getElementById('moreMenuBtn').addEventListener('click', openMoreMenu);
  document.getElementById('headerSettingsBtn').addEventListener('click', openSettingsModal);
  document.getElementById('sidebarSettingsBtn').addEventListener('click', openSettingsModal);
  document.getElementById('headerRefreshBtn').addEventListener('click', () => refreshAllData(true));

  refreshAllData(false);
});