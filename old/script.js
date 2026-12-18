/* =========================================================================
   TRIPLEDGER — STUDENT PUBLIC PORTAL (VANILLA JS + SUPABASE)
   Read-only interface. Never use the service_role key here.
   ========================================================================= */

// -------------------------------------------------------------------------
// 1. SUPABASE CONFIGURATION (Insert your project credentials here)
// -------------------------------------------------------------------------
const SUPABASE_URL = "https://befwmbjbffcwvzptqvzm.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_xitfm4hhub_0hJ4oaLqtsg_WKJM4adf";

const isConfigured =
  SUPABASE_URL &&
  SUPABASE_ANON_KEY &&
  !SUPABASE_URL.includes("YOUR_SUPABASE_") &&
  !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_");

const db = isConfigured && window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

// -------------------------------------------------------------------------
// 2. STATE
// -------------------------------------------------------------------------
let tripSettings = {
  trip_name: 'Study Tour',
  currency: 'INR'
};
let selectedStudent = null;
let studentTransactions = [];
let searchDebounceTimer = null;
let isFetchingAccount = false;

// DOM References
const searchView = document.getElementById('searchView');
const accountView = document.getElementById('accountView');
const searchInput = document.getElementById('studentSearchInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
const suggestionsBox = document.getElementById('suggestionsBox');
const viewAccountBtn = document.getElementById('viewAccountBtn');
const configBanner = document.getElementById('configBanner');
const configBannerText = document.getElementById('configBannerText');

// -------------------------------------------------------------------------
// 3. HELPERS
// -------------------------------------------------------------------------
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

function getInitials(name) {
  return String(name || '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0].toUpperCase())
    .join('');
}

function showToast(msg) {
  const root = document.getElementById('toastRoot');
  root.innerHTML = `<div class="toast"><i data-lucide="check-circle-2" style="width:16px;height:16px;color:#34d399"></i><span>${esc(msg)}</span></div>`;
  lucide.createIcons({ nodes: [root] });
  setTimeout(() => { root.innerHTML = ''; }, 2800);
}

// -------------------------------------------------------------------------
// 4. SUPABASE DATA FETCHING
// -------------------------------------------------------------------------
async function loadTripSettings() {
  if (!db) {
    document.getElementById('headerTripName').textContent = 'Setup Required';
    configBanner.classList.remove('hidden');
    configBannerText.textContent = 'Insert your SUPABASE_URL and SUPABASE_ANON_KEY inside script.js to connect.';
    return;
  }

  try {
    const { data, error } = await db
      .from('trip_settings')
      .select('trip_name, start_date, end_date, currency')
      .limit(1)
      .maybeSingle();

    if (error) throw error;
    if (data && data.trip_name) {
      tripSettings = data;
      document.getElementById('headerTripName').textContent = data.trip_name;
    } else {
      document.getElementById('headerTripName').textContent = tripSettings.trip_name;
    }
  } catch (err) {
    console.error('Failed to load trip settings:', err);
    document.getElementById('headerTripName').textContent = tripSettings.trip_name;
  }
}

async function searchStudentsByName(query) {
  if (!db) return [];
  const { data, error } = await db
    .from('students')
    .select('id, name')
    .ilike('name', `%${query}%`)
    .order('name', { ascending: true })
    .limit(10);

  if (error) throw error;
  return data || [];
}

async function fetchStudentTransactions(studentId) {
  const { data, error } = await db
    .from('transactions')
    .select('id, student_id, type, amount, description, payment_method, created_at')
    .eq('student_id', studentId)
    .eq('is_deleted', false)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data || [];
}

// -------------------------------------------------------------------------
// 5. FINANCIAL CALCULATION LOGIC
// -------------------------------------------------------------------------
function calculateSummary(txs) {
  let totalCollected = 0;
  let totalExpenses = 0;
  let upiCollections = 0;
  let cashCollections = 0;

  for (const tx of txs) {
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'collection') {
      totalCollected += amt;
      const pm = String(tx.payment_method || '').toLowerCase();
      if (pm === 'upi') upiCollections += amt;
      if (pm === 'cash') cashCollections += amt;
    } else if (tx.type === 'individual_expense' || tx.type === 'shared_expense') {
      totalExpenses += amt;
    }
  }

  return {
    totalCollected,
    totalExpenses,
    upiCollections,
    cashCollections,
    remainingBalance: totalCollected - totalExpenses
  };
}

// -------------------------------------------------------------------------
// 6. AUTOCOMPLETE SEARCH UI
// -------------------------------------------------------------------------
function showSuggestionsLoading() {
  suggestionsBox.innerHTML = `<div class="no-match">Searching...</div>`;
  suggestionsBox.classList.remove('hidden');
}

function renderSuggestions(matches, query) {
  if (!query) {
    suggestionsBox.classList.add('hidden');
    return;
  }

  if (matches.length === 0) {
    suggestionsBox.innerHTML = `<div class="no-match">No student found matching "${esc(query)}".</div>`;
  } else {
    suggestionsBox.innerHTML = matches.map(s => `
      <button type="button" class="suggestion-item" data-id="${esc(s.id)}" data-name="${esc(s.name)}">
        <div class="suggestion-name">
          <div class="mini-avatar">${esc(getInitials(s.name))}</div>
          <span>${esc(s.name)}</span>
        </div>
        <i data-lucide="chevron-right" style="width:16px;height:16px;color:var(--text-muted)"></i>
      </button>
    `).join('');

    suggestionsBox.querySelectorAll('.suggestion-item').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedStudent = { id: btn.dataset.id, name: btn.dataset.name };
        searchInput.value = selectedStudent.name;
        suggestionsBox.classList.add('hidden');
        viewAccountBtn.disabled = false;
        openStudentAccount(selectedStudent);
      });
    });
  }

  suggestionsBox.classList.remove('hidden');
  lucide.createIcons({ nodes: [suggestionsBox] });
}

searchInput.addEventListener('input', (e) => {
  const val = e.target.value;
  const trimmed = val.trim();
  clearSearchBtn.classList.toggle('hidden', trimmed.length === 0);

  if (selectedStudent && selectedStudent.name.toLowerCase() !== trimmed.toLowerCase()) {
    selectedStudent = null;
    viewAccountBtn.disabled = true;
  }

  clearTimeout(searchDebounceTimer);

  if (!trimmed) {
    suggestionsBox.classList.add('hidden');
    suggestionsBox.innerHTML = '';
    return;
  }

  if (!db) {
    suggestionsBox.innerHTML = `<div class="no-match">Supabase is not configured yet.</div>`;
    suggestionsBox.classList.remove('hidden');
    return;
  }

  showSuggestionsLoading();
  searchDebounceTimer = setTimeout(async () => {
    try {
      const matches = await searchStudentsByName(trimmed);
      renderSuggestions(matches, trimmed);
    } catch (err) {
      console.error('Search error:', err);
      suggestionsBox.innerHTML = `<div class="no-match" style="color:var(--red-600)">Error searching students. Check your connection or RLS policy.</div>`;
      suggestionsBox.classList.remove('hidden');
    }
  }, 260);
});

clearSearchBtn.addEventListener('click', () => {
  searchInput.value = '';
  selectedStudent = null;
  viewAccountBtn.disabled = true;
  clearSearchBtn.classList.add('hidden');
  suggestionsBox.classList.add('hidden');
  searchInput.focus();
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-group')) {
    suggestionsBox.classList.add('hidden');
  }
});

viewAccountBtn.addEventListener('click', () => {
  if (selectedStudent) openStudentAccount(selectedStudent);
});

// -------------------------------------------------------------------------
// 7. STUDENT FINANCIAL DASHBOARD
// -------------------------------------------------------------------------
async function openStudentAccount(student) {
  if (!student || !student.id || isFetchingAccount) return;

  isFetchingAccount = true;
  selectedStudent = student;

  searchView.classList.add('hidden');
  accountView.classList.remove('hidden');
  document.getElementById('accountLoading').classList.remove('hidden');
  document.getElementById('accountError').classList.add('hidden');
  document.getElementById('accountContent').classList.add('hidden');
  window.scrollTo({ top: 0, behavior: 'instant' });

  try {
    studentTransactions = await fetchStudentTransactions(student.id);
    renderAccountDashboard(student, studentTransactions);
    document.getElementById('accountLoading').classList.add('hidden');
    document.getElementById('accountContent').classList.remove('hidden');
    lucide.createIcons();
  } catch (err) {
    console.error('Failed to load account:', err);
    document.getElementById('accountLoading').classList.add('hidden');
    document.getElementById('accountErrorText').textContent = err.message || 'Could not fetch your transactions. Please try again.';
    document.getElementById('accountError').classList.remove('hidden');
    lucide.createIcons();
  } finally {
    isFetchingAccount = false;
  }
}

function renderAccountDashboard(student, txs) {
  const s = calculateSummary(txs);

  document.getElementById('acctStudentName').textContent = student.name;
  document.getElementById('acctTripSubtitle').textContent = `${tripSettings.trip_name} • Personal Financial Statement`;

  document.getElementById('acctMainBalance').textContent = formatINR(s.remainingBalance);
  document.getElementById('acctCollected').textContent = formatINR(s.totalCollected);
  document.getElementById('acctExpenses').textContent = formatINR(s.totalExpenses);
  document.getElementById('acctRemainingSummary').textContent = formatINR(s.remainingBalance);
  document.getElementById('acctUPI').textContent = formatINR(s.upiCollections);
  document.getElementById('acctCash').textContent = formatINR(s.cashCollections);

  const remEl = document.getElementById('acctRemainingSummary');
  remEl.classList.toggle('text-red', s.remainingBalance < 0);
  remEl.classList.toggle('text-emerald', s.remainingBalance > 0);

  const balanceCard = document.getElementById('balanceCard');
  const statusEl = document.getElementById('acctBalanceStatus');
  balanceCard.classList.remove('negative', 'zero');

  if (s.remainingBalance > 0) {
    statusEl.innerHTML = `<i data-lucide="check-circle-2" style="width:14px;height:14px"></i><span>Credit Balance Available</span>`;
  } else if (s.remainingBalance < 0) {
    balanceCard.classList.add('negative');
    statusEl.innerHTML = `<i data-lucide="alert-circle" style="width:14px;height:14px"></i><span>Amount Due to Trip Fund</span>`;
  } else {
    balanceCard.classList.add('zero');
    statusEl.innerHTML = `<i data-lucide="check" style="width:14px;height:14px"></i><span>Settled (₹0)</span>`;
  }

  document.getElementById('txCountPill').textContent = `${txs.length} ${txs.length === 1 ? 'item' : 'items'}`;
  const listContainer = document.getElementById('txListContainer');

  if (txs.length === 0) {
    listContainer.innerHTML = `<div class="empty-box">No transactions recorded for your account yet.</div>`;
    return;
  }

  listContainer.innerHTML = txs.map(tx => {
    const isCol = tx.type === 'collection';
    const isShared = tx.type === 'shared_expense';

    const icon = isCol ? 'arrow-down-left' : (isShared ? 'layers' : 'receipt');
    const bg = isCol ? 'var(--emerald-50)' : (isShared ? 'var(--blue-50)' : 'var(--amber-50)');
    const color = isCol ? 'var(--emerald-600)' : (isShared ? 'var(--blue-600)' : 'var(--amber-600)');

    const pm = String(tx.payment_method || '').toLowerCase();
    const pmLabel = pm === 'upi' ? ' • UPI' : (pm === 'cash' ? ' • Cash' : '');
    const typeLabel = isCol
      ? `Collection${pmLabel}`
      : (isShared ? 'Shared Expense' : 'Individual Expense');

    return `
      <div class="tx-row">
        <div class="tx-left">
          <div class="tx-icon" style="background:${bg};color:${color}">
            <i data-lucide="${icon}" style="width:19px;height:19px"></i>
          </div>
          <div class="tx-details">
            <div class="tx-title">${esc(tx.description)}</div>
            <div class="tx-meta">${typeLabel}</div>
          </div>
        </div>
        <div class="tx-right">
          <span class="tx-amount ${isCol ? 'text-emerald' : 'text-red'}">${isCol ? '+' : '−'}${formatINR(tx.amount)}</span>
          <span class="tx-date">${formatDate(tx.created_at)}</span>
        </div>
      </div>
    `;
  }).join('');
}

document.getElementById('changeStudentBtn').addEventListener('click', () => {
  accountView.classList.add('hidden');
  searchView.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'instant' });
});

document.getElementById('refreshAccountBtn').addEventListener('click', () => {
  if (selectedStudent) openStudentAccount(selectedStudent);
});

document.getElementById('retryAccountBtn').addEventListener('click', () => {
  if (selectedStudent) openStudentAccount(selectedStudent);
});

// -------------------------------------------------------------------------
// 8. PERSONAL PDF STATEMENT (jsPDF + AutoTable)
// -------------------------------------------------------------------------
function pdfMoney(val) {
  const n = Number(val) || 0;
  const abs = Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return `${n < 0 ? '-' : ''}Rs. ${abs}`;
}

function downloadStatementPDF() {
  if (!selectedStudent) return;
  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    const s = calculateSummary(studentTransactions);

    // Header Banner
    doc.setFillColor(5, 150, 105);
    doc.rect(0, 0, 595.28, 76, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.setFont(undefined, 'bold');
    doc.text('TripLedger – Personal Statement', 40, 36);
    doc.setFontSize(11);
    doc.setFont(undefined, 'normal');
    doc.text(`${tripSettings.trip_name}  •  Generated: ${new Date().toLocaleString('en-IN')}`, 40, 56);

    // Student Name
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    doc.text(`Student: ${selectedStudent.name}`, 40, 108);

    // Summary Table
    doc.autoTable({
      startY: 122,
      head: [['Total Collected', 'Total Expenses', 'UPI', 'Cash', 'Remaining Balance']],
      body: [[
        pdfMoney(s.totalCollected),
        pdfMoney(s.totalExpenses),
        pdfMoney(s.upiCollections),
        pdfMoney(s.cashCollections),
        pdfMoney(s.remainingBalance)
      ]],
      theme: 'grid',
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 9.5 },
      styles: { fontSize: 10.5, fontStyle: 'bold', halign: 'center', cellPadding: 10 }
    });

    // Transaction History Table
    const rows = studentTransactions.map(tx => {
      const isCol = tx.type === 'collection';
      const pm = String(tx.payment_method || '').toLowerCase();
      const label = isCol
        ? `Collection${pm === 'upi' ? ' (UPI)' : (pm === 'cash' ? ' (Cash)' : '')}`
        : (tx.type === 'shared_expense' ? 'Shared Expense' : 'Individual Expense');
      return [
        formatDate(tx.created_at),
        tx.description,
        label,
        `${isCol ? '+' : '-'}${pdfMoney(tx.amount)}`
      ];
    });

    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 20,
      head: [['Date', 'Description', 'Type', 'Amount']],
      body: rows.length ? rows : [['—', 'No transactions recorded', '—', '—']],
      theme: 'striped',
      headStyles: { fillColor: [5, 150, 105], textColor: 255 },
      styles: { fontSize: 9.5, cellPadding: 8 },
      columnStyles: { 3: { halign: 'right', fontStyle: 'bold' } }
    });

    const safeName = selectedStudent.name.replace(/\s+/g, '_');
    doc.save(`TripLedger_${safeName}_Statement.pdf`);
    showToast('Statement PDF downloaded!');
  } catch (err) {
    console.error('PDF generation failed:', err);
    showToast('Could not generate PDF statement.');
  }
}

document.getElementById('downloadPdfBtn').addEventListener('click', downloadStatementPDF);

// -------------------------------------------------------------------------
// 9. INITIALIZATION
// -------------------------------------------------------------------------
window.addEventListener('DOMContentLoaded', () => {
  lucide.createIcons();
  loadTripSettings();
});