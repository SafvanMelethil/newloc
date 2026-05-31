const state = {
  city: null,
  indexes: {},
  searchResults: []
};

const el = id => document.getElementById(id);
const normalize = value => String(value || '').trim().toLowerCase();
const digitsOnly = value => String(value || '').replace(/\D/g, '');
const stripLeadingZeros = value => String(value || '').replace(/^0+/, '') || String(value || '');

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>'"]/g, m => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;'
  }[m]));
}

function getQrCandidates(value) {
  const raw = String(value || '').trim();
  const low = normalize(raw);
  const digits = digitsOnly(raw);
  const candidates = new Set([low]);

  if (digits) {
    candidates.add(digits);
    candidates.add(stripLeadingZeros(digits));

    // GS1 QR / DataMatrix style: (01) GTIN-14 + (17) Expiry + (10) Batch
    // Example: 01080339597605431728053110M00225 => GTIN 08033959760543
    if (digits.startsWith('01') && digits.length >= 16) {
      const gtin14 = digits.slice(2, 16);
      candidates.add(gtin14);
      candidates.add(stripLeadingZeros(gtin14));
    }

    // Some scanners remove parentheses but keep AI sections. Try common inner lengths.
    for (let len of [14, 13, 12, 8]) {
      for (let i = 0; i <= digits.length - len; i++) {
        const part = digits.slice(i, i + len);
        candidates.add(part);
        candidates.add(stripLeadingZeros(part));
      }
    }
  }

  return [...candidates].filter(Boolean);
}

function buildIndexes() {
  for (const city of Object.keys(window.MATERIAL_DATA || {})) {
    const byCode = new Map();
    const byBarcode = new Map();
    const byBarcodeStripped = new Map();
    const list = window.MATERIAL_DATA[city] || [];

    list.forEach(item => {
      if (item.code) byCode.set(normalize(item.code), item);
      if (item.barcode) {
        const barcode = normalize(item.barcode);
        const barcodeDigits = digitsOnly(item.barcode);
        byBarcode.set(barcode, item);
        byBarcode.set(barcodeDigits, item);
        byBarcodeStripped.set(stripLeadingZeros(barcodeDigits), item);
      }
    });

    state.indexes[city] = { byCode, byBarcode, byBarcodeStripped, list };
  }
}

function beep(ok = true) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = ok ? 900 : 220;
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
  } catch (_) {}
}

function cityName(city = state.city) {
  return city === 'riyadh' ? 'Riyadh' : 'Jeddah';
}

function openWarehouse(city) {
  state.city = city;
  el('warehouseScreen').classList.add('hidden');
  el('scannerScreen').classList.remove('hidden');
  el('warehouseTitle').textContent = `${cityName()} Warehouse`;
  el('totalMaterials').textContent = (state.indexes[state.city]?.list.length || 0).toLocaleString();
  el('searchInput').value = '';
  el('searchResults').innerHTML = '';
  renderEmpty();
  setTimeout(() => el('scanInput').focus(), 100);
}

function backToWarehouse() {
  state.city = null;
  el('scannerScreen').classList.add('hidden');
  el('warehouseScreen').classList.remove('hidden');
  el('scanInput').value = '';
  el('searchInput').value = '';
  el('searchResults').innerHTML = '';
}

function renderEmpty() {
  el('resultPanel').className = 'result-card empty';
  el('resultPanel').innerHTML = `
    <div class="empty-state">
      <div class="scan-icon">▣</div>
      <h2>Ready to scan</h2>
      <p>Zone and Bin will appear here in large size.</p>
    </div>`;
}

function renderResult(item, query, found = true) {
  if (!found) {
    el('resultPanel').className = 'result-card not-found';
    el('resultPanel').innerHTML = `
      <div class="not-found-box">
        <span>Not Found</span>
        <h2>${escapeHtml(query)}</h2>
        <p>No material found in ${cityName()} warehouse. Try another code, barcode, QR code, description, or select the correct warehouse.</p>
      </div>`;
    return;
  }

  el('resultPanel').className = 'result-card found';
  el('resultPanel').innerHTML = `
    <div class="result-header">
      <span class="found-pill">Location Found</span>
      <div class="material-line">
        <strong>${escapeHtml(item.code || '-')}</strong>
        <span>${escapeHtml(item.description || '-')}</span>
      </div>
    </div>

    <div class="big-location-grid">
      <div class="big-location-box">
        <span>ZONE</span>
        <strong>${escapeHtml(item.zone || '-')}</strong>
      </div>
      <div class="big-location-box bin-box">
        <span>BIN</span>
        <strong title="${escapeHtml(item.bin || '-')}">${escapeHtml(item.bin || '-')}</strong>
      </div>
    </div>`;
}

function findMaterial(value) {
  if (!value || !state.city) return null;
  const idx = state.indexes[state.city];
  const candidates = getQrCandidates(value);

  for (const candidate of candidates) {
    const item = idx.byBarcode.get(candidate) || idx.byBarcodeStripped.get(candidate) || idx.byCode.get(candidate);
    if (item) return item;
  }

  // Final fallback: long QR contains the barcode inside it.
  const scannedDigits = digitsOnly(value);
  if (scannedDigits.length >= 8) {
    for (const item of idx.list) {
      const barcodeDigits = digitsOnly(item.barcode);
      const stripped = stripLeadingZeros(barcodeDigits);
      if (
        barcodeDigits && scannedDigits.includes(barcodeDigits) ||
        stripped && stripped.length >= 8 && scannedDigits.includes(stripped)
      ) return item;
    }
  }

  return null;
}


function keepLatestResultVisible() {
  if (window.matchMedia('(max-width: 700px)').matches) {
    requestAnimationFrame(() => {
      el('resultPanel').scrollIntoView({ behavior: 'auto', block: 'nearest' });
      setTimeout(() => {
        try { el('scanInput').focus({ preventScroll: true }); }
        catch (_) { el('scanInput').focus(); }
      }, 60);
    });
  }
}

function processScan(value) {
  const query = String(value || '').trim();
  if (!query) return;

  const item = findMaterial(query);
  if (item) {
    renderResult(item, query, true);
    beep(true);
  } else {
    renderResult(null, query, false);
    beep(false);
  }
  keepLatestResultVisible();
}

function searchMaterials() {
  const q = normalize(el('searchInput').value);
  const qDigits = digitsOnly(q);
  const box = el('searchResults');

  if (q.length < 2) {
    box.innerHTML = '';
    return;
  }

  const exact = findMaterial(q);
  if (exact) {
    renderResult(exact, q, true);
    box.innerHTML = '';
    keepLatestResultVisible();
    return;
  }

  state.searchResults = state.indexes[state.city].list
    .filter(item =>
      normalize(item.code).includes(q) ||
      normalize(item.barcode).includes(q) ||
      normalize(item.description).includes(q) ||
      (qDigits && digitsOnly(item.barcode).includes(qDigits))
    )
    .slice(0, 30);

  box.innerHTML = state.searchResults.length
    ? state.searchResults.map((item, i) => `
      <button class="result-row" data-index="${i}">
        <strong>${escapeHtml(item.code || '-')}</strong>
        <span>${escapeHtml(item.description || '-')}</span>
      </button>`).join('')
    : '<p class="muted">No matching material found.</p>';

  box.querySelectorAll('.result-row').forEach(row => {
    row.addEventListener('click', () => {
      const item = state.searchResults[Number(row.dataset.index)];
      renderResult(item, item.code, true);
      keepLatestResultVisible();
      el('searchInput').value = '';
      box.innerHTML = '';
      el('scanInput').focus();
    });
  });
}

function init() {
  buildIndexes();

  document.querySelectorAll('.warehouse-card').forEach(btn => {
    btn.addEventListener('click', () => openWarehouse(btn.dataset.city));
  });

  el('backToWarehouse').addEventListener('click', backToWarehouse);
  el('scanInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const value = e.target.value;
      e.target.value = '';
      processScan(value);
    }
  });

  // Some scanners type very fast without Enter. This auto-processes after a tiny pause for long QR codes.
  let scanTimer;
  el('scanInput').addEventListener('input', e => {
    clearTimeout(scanTimer);
    const value = e.target.value.trim();
    if (value.length >= 13) {
      scanTimer = setTimeout(() => {
        processScan(value);
        e.target.value = '';
      }, 180);
    }
  });

  el('searchInput').addEventListener('input', searchMaterials);

  document.addEventListener('click', () => {
    if (state.city && document.activeElement !== el('searchInput')) {
      setTimeout(() => el('scanInput').focus(), 50);
    }
  });
}

init();
