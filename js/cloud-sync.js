/**
 * Dual-Cloud Realtime Sync & Automatic Failover Engine
 * Supports BOTH Supabase (PostgreSQL REST) + Firebase Realtime Database simultaneously
 * with Automatic Failover, Dual-Write Backup, Smart Per-Table/Order Merge, and Remote Print Queue.
 */
(function (global) {
  'use strict';

  const DEVICE_KEY = 'coffee_pos_pro_device_cfg_v1';
  const PRINTED_JOBS_KEY = 'coffee_pos_pro_printed_jobs_v1';
  const POLL_MS = 2800;

  const SUPABASE_SETUP_SQL = `-- Dán đoạn SQL này vào Supabase -> SQL Editor -> bấm Run (1 lần duy nhất):
create table if not exists public.pos_stores (
  store_id text primary key,
  payload jsonb not null default '{}'::jsonb,
  updated_at bigint not null default 0
);

create table if not exists public.pos_print_queue (
  id text primary key,
  store_id text not null,
  job_type text not null,
  payload jsonb not null,
  created_at bigint not null
);

alter table public.pos_stores enable row level security;
alter table public.pos_print_queue enable row level security;

drop policy if exists "pos_stores_all" on public.pos_stores;
create policy "pos_stores_all" on public.pos_stores for all using (true) with check (true);

drop policy if exists "pos_print_queue_all" on public.pos_print_queue;
create policy "pos_print_queue_all" on public.pos_print_queue for all using (true) with check (true);`;

  let deviceCfg = {};
  deviceCfg = loadDeviceCfg();
  let printedJobIds = loadPrintedJobs();
  let pollTimer = null;
  let pushTimer = null;
  let isSyncing = false;
  let listeners = [];

  const status = {
    mode: 'OFFLINE', // OFFLINE | DUAL_OK | SUPABASE_ONLY | FIREBASE_ONLY | FAILOVER_SUPABASE | FAILOVER_FIREBASE | ERROR
    activeProvider: null,
    supabaseOk: null,
    firebaseOk: null,
    lastSyncAt: 0,
    lastError: ''
  };

  function loadDeviceCfg() {
    try {
      const raw = localStorage.getItem(DEVICE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && p.deviceId) return p;
      }
    } catch (e) {}
    const fresh = {
      deviceId: 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      isPrintStation: false,
      remotePrintEnabled: true
    };
    saveDeviceCfg(fresh);
    return fresh;
  }

  function saveDeviceCfg(cfg) {
    deviceCfg = { ...deviceCfg, ...cfg };
    try { localStorage.setItem(DEVICE_KEY, JSON.stringify(deviceCfg)); } catch (e) {}
  }

  function loadPrintedJobs() {
    try {
      const raw = localStorage.getItem(PRINTED_JOBS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.slice(-200) : []);
    } catch (e) { return new Set(); }
  }

  function markJobPrinted(jobId) {
    printedJobIds.add(jobId);
    try {
      localStorage.setItem(PRINTED_JOBS_KEY, JSON.stringify(Array.from(printedJobIds).slice(-200)));
    } catch (e) {}
  }

  function notify(event) {
    listeners.forEach((fn) => {
      try { fn(status, event); } catch (e) {}
    });
  }

  function getCloudCfg() {
    const st = global.PosStore && global.PosStore.getState();
    const c = (st && st.settings && st.settings.cloud) || {};
    return {
      enabled: Boolean(c.enabled),
      storeId: String(c.storeId || 'quan-cafe-01').trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'quan-cafe-01',
      primary: c.primary || 'supabase', // 'supabase' | 'firebase'
      dualWrite: c.dualWrite !== false,
      supabaseUrl: String(c.supabaseUrl || '').trim().replace(/\/+$/, ''),
      supabaseKey: String(c.supabaseKey || '').trim(),
      firebaseUrl: String(c.firebaseUrl || '').trim().replace(/\/+$/, ''),
      firebaseSecret: String(c.firebaseSecret || '').trim()
    };
  }

  function hasSupabase(cfg) { return Boolean(cfg.supabaseUrl && cfg.supabaseKey); }
  function hasFirebase(cfg) { return Boolean(cfg.firebaseUrl); }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const id = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 6500) : null;
    try {
      const res = await fetch(url, { ...(options || {}), signal: ctrl ? ctrl.signal : undefined });
      return res;
    } finally {
      if (id) clearTimeout(id);
    }
  }

  // ==================== SUPABASE REST ADAPTER ====================
  function sbHeaders(cfg, extra) {
    return {
      apikey: cfg.supabaseKey,
      Authorization: 'Bearer ' + cfg.supabaseKey,
      'Content-Type': 'application/json',
      ...(extra || {})
    };
  }

  async function sbPullState(cfg) {
    const url = `${cfg.supabaseUrl}/rest/v1/pos_stores?store_id=eq.${encodeURIComponent(cfg.storeId)}&select=payload,updated_at`;
    const res = await fetchWithTimeout(url, { headers: sbHeaders(cfg) });
    if (!res.ok) throw new Error(`Supabase HTTP ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return rows[0].payload || null;
  }

  async function sbPushState(cfg, payload) {
    const url = `${cfg.supabaseUrl}/rest/v1/pos_stores?on_conflict=store_id`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: sbHeaders(cfg, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({
        store_id: cfg.storeId,
        payload,
        updated_at: payload.updatedAt || Date.now()
      })
    });
    if (!res.ok) throw new Error(`Supabase Push HTTP ${res.status}`);
    return true;
  }

  async function sbPushPrintJob(cfg, job) {
    const url = `${cfg.supabaseUrl}/rest/v1/pos_print_queue`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: sbHeaders(cfg, { Prefer: 'return=minimal' }),
      body: JSON.stringify({
        id: job.id,
        store_id: cfg.storeId,
        job_type: job.jobType,
        payload: job,
        created_at: job.createdAt
      })
    });
    if (!res.ok) throw new Error(`Supabase Print HTTP ${res.status}`);
    return true;
  }

  async function sbPullPrintJobs(cfg) {
    const cutoff = Date.now() - 120000; // Last 2 minutes only
    const url = `${cfg.supabaseUrl}/rest/v1/pos_print_queue?store_id=eq.${encodeURIComponent(cfg.storeId)}&created_at=gt.${cutoff}&order=created_at.asc&limit=20`;
    const res = await fetchWithTimeout(url, { headers: sbHeaders(cfg) });
    if (!res.ok) throw new Error(`Supabase Print Pull HTTP ${res.status}`);
    const rows = await res.json();
    return Array.isArray(rows) ? rows.map((r) => r.payload).filter(Boolean) : [];
  }

  async function sbDeletePrintJob(cfg, jobId) {
    const url = `${cfg.supabaseUrl}/rest/v1/pos_print_queue?id=eq.${encodeURIComponent(jobId)}`;
    await fetchWithTimeout(url, { method: 'DELETE', headers: sbHeaders(cfg) }).catch(() => {});
  }

  // ==================== FIREBASE RTDB REST ADAPTER ====================
  function fbUrl(cfg, path) {
    const base = `${cfg.firebaseUrl}/pos_stores/${encodeURIComponent(cfg.storeId)}/${path}.json`;
    return cfg.firebaseSecret ? `${base}?auth=${encodeURIComponent(cfg.firebaseSecret)}` : base;
  }

  async function fbPullState(cfg) {
    const res = await fetchWithTimeout(fbUrl(cfg, 'state'), { method: 'GET' });
    if (!res.ok) throw new Error(`Firebase HTTP ${res.status}`);
    return await res.json();
  }

  async function fbPushState(cfg, payload) {
    const res = await fetchWithTimeout(fbUrl(cfg, 'state'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`Firebase Push HTTP ${res.status}`);
    return true;
  }

  async function fbPushPrintJob(cfg, job) {
    const res = await fetchWithTimeout(fbUrl(cfg, `printQueue/${encodeURIComponent(job.id)}`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(job)
    });
    if (!res.ok) throw new Error(`Firebase Print HTTP ${res.status}`);
    return true;
  }

  async function fbPullPrintJobs(cfg) {
    const res = await fetchWithTimeout(fbUrl(cfg, 'printQueue'), { method: 'GET' });
    if (!res.ok) throw new Error(`Firebase Print Pull HTTP ${res.status}`);
    const obj = await res.json();
    if (!obj || typeof obj !== 'object') return [];
    const cutoff = Date.now() - 120000;
    return Object.values(obj).filter((j) => j && j.id && (j.createdAt || 0) > cutoff);
  }

  async function fbDeletePrintJob(cfg, jobId) {
    await fetchWithTimeout(fbUrl(cfg, `printQueue/${encodeURIComponent(jobId)}`), { method: 'DELETE' }).catch(() => {});
  }

  // ==================== DUAL-CLOUD FAILOVER ORCHESTRATOR ====================
  function getOrderedProviders(cfg) {
    const list = [];
    const sb = hasSupabase(cfg);
    const fb = hasFirebase(cfg);
    if (cfg.primary === 'firebase') {
      if (fb) list.push('firebase');
      if (sb) list.push('supabase');
    } else {
      if (sb) list.push('supabase');
      if (fb) list.push('firebase');
    }
    return list;
  }

  function updateStatusMode(cfg) {
    const sb = hasSupabase(cfg);
    const fb = hasFirebase(cfg);
    if (!cfg.enabled || (!sb && !fb)) {
      status.mode = 'OFFLINE';
      status.activeProvider = null;
      return;
    }
    if (sb && fb) {
      if (status.supabaseOk && status.firebaseOk) {
        status.mode = 'DUAL_OK';
        status.activeProvider = cfg.primary;
      } else if (status.supabaseOk && !status.firebaseOk) {
        status.mode = cfg.primary === 'firebase' ? 'FAILOVER_SUPABASE' : 'SUPABASE_ONLY';
        status.activeProvider = 'supabase';
      } else if (!status.supabaseOk && status.firebaseOk) {
        status.mode = cfg.primary === 'supabase' ? 'FAILOVER_FIREBASE' : 'FIREBASE_ONLY';
        status.activeProvider = 'firebase';
      } else {
        status.mode = 'ERROR';
        status.activeProvider = null;
      }
    } else if (sb) {
      status.mode = status.supabaseOk ? 'SUPABASE_ONLY' : 'ERROR';
      status.activeProvider = status.supabaseOk ? 'supabase' : null;
    } else {
      status.mode = status.firebaseOk ? 'FIREBASE_ONLY' : 'ERROR';
      status.activeProvider = status.firebaseOk ? 'firebase' : null;
    }
  }

  // Build cloud-safe snapshot (strips local device role/printMode so each device stays independent!)
  function buildCloudSnapshot() {
    const st = global.PosStore.getState();
    const { session, ...rest } = st;
    const { printMode, paperWidth, ...sharedSettings } = st.settings || {};
    return {
      ...rest,
      settings: sharedSettings,
      updatedAt: st.updatedAt || Date.now(),
      lastDeviceId: deviceCfg.deviceId
    };
  }

  async function pushNow() {
    const cfg = getCloudCfg();
    const providers = getOrderedProviders(cfg);
    if (!cfg.enabled || providers.length === 0) return false;

    const snapshot = buildCloudSnapshot();
    let anyOk = false;
    let lastErr = '';

    const targets = cfg.dualWrite ? providers : [providers[0]];
    const tasks = targets.map(async (p) => {
      try {
        if (p === 'supabase') {
          await sbPushState(cfg, snapshot);
          status.supabaseOk = true;
        } else {
          await fbPushState(cfg, snapshot);
          status.firebaseOk = true;
        }
        anyOk = true;
      } catch (err) {
        if (p === 'supabase') status.supabaseOk = false;
        else status.firebaseOk = false;
        lastErr = err.message || String(err);
      }
    });
    await Promise.all(tasks);

    // If single-write primary failed and backup exists -> automatic failover write!
    if (!anyOk && !cfg.dualWrite && providers.length > 1) {
      const backup = providers[1];
      try {
        if (backup === 'supabase') {
          await sbPushState(cfg, snapshot);
          status.supabaseOk = true;
        } else {
          await fbPushState(cfg, snapshot);
          status.firebaseOk = true;
        }
        anyOk = true;
      } catch (err) {
        if (backup === 'supabase') status.supabaseOk = false;
        else status.firebaseOk = false;
        lastErr = err.message || String(err);
      }
    }

    if (anyOk) {
      status.lastSyncAt = Date.now();
      status.lastError = '';
    } else {
      status.lastError = lastErr;
    }
    updateStatusMode(cfg);
    notify('push');
    return anyOk;
  }

  async function pullNow() {
    const cfg = getCloudCfg();
    const providers = getOrderedProviders(cfg);
    if (!cfg.enabled || providers.length === 0 || isSyncing) return false;
    isSyncing = true;

    let remoteData = null;
    let lastErr = '';
    try {
      for (const p of providers) {
        try {
          const data = p === 'supabase' ? await sbPullState(cfg) : await fbPullState(cfg);
          if (p === 'supabase') status.supabaseOk = true;
          else status.firebaseOk = true;
          if (data && (!remoteData || (data.updatedAt || 0) > (remoteData.updatedAt || 0))) {
            remoteData = data;
          }
          // If primary succeeded and we got data, no need to wait unless checking dual health
          if (remoteData && !cfg.dualWrite) break;
        } catch (err) {
          if (p === 'supabase') status.supabaseOk = false;
          else status.firebaseOk = false;
          lastErr = err.message || String(err);
        }
      }

      if (remoteData && global.PosStore && typeof global.PosStore.mergeRemoteState === 'function') {
        const changed = global.PosStore.mergeRemoteState(remoteData);
        status.lastSyncAt = Date.now();
        status.lastError = '';
        updateStatusMode(cfg);
        notify(changed ? 'remote-changed' : 'pull');
      } else {
        if (status.supabaseOk || status.firebaseOk) {
          status.lastSyncAt = Date.now();
          status.lastError = '';
        } else {
          status.lastError = lastErr;
        }
        updateStatusMode(cfg);
        notify('pull');
      }

      // If this device is the Counter Print Station, poll remote print jobs!
      if (deviceCfg.isPrintStation) {
        await checkRemotePrintQueue(cfg, providers);
      }
    } finally {
      isSyncing = false;
    }
    return Boolean(remoteData);
  }

  async function checkRemotePrintQueue(cfg, providers) {
    const collected = [];
    for (const p of providers) {
      try {
        const jobs = p === 'supabase' ? await sbPullPrintJobs(cfg) : await fbPullPrintJobs(cfg);
        for (const j of jobs) {
          if (j && j.id && !printedJobIds.has(j.id) && j.fromDeviceId !== deviceCfg.deviceId) {
            collected.push({ provider: p, job: j });
          }
        }
      } catch (e) {}
    }

    const seen = new Set();
    for (const entry of collected) {
      const { job } = entry;
      if (seen.has(job.id)) continue;
      seen.add(job.id);
      markJobPrinted(job.id);

      // Execute print on this Counter Print Station!
      const st = global.PosStore.getState();
      try {
        if (job.jobType === 'BAR_TICKET') {
          global.PosPrinter.printBarTicket(job.order, st.settings, job.options || {});
        } else if (job.jobType === 'PROVISIONAL') {
          global.PosPrinter.printOrderReceipt(job.order, st.settings, { provisional: true });
        } else if (job.jobType === 'RECEIPT') {
          global.PosPrinter.printOrderReceipt(job.order, st.settings, job.options || {});
        }
        notify({ type: 'remote-printed', job });
      } catch (e) {}

      // Clean up from both providers
      if (hasSupabase(cfg)) sbDeletePrintJob(cfg, job.id);
      if (hasFirebase(cfg)) fbDeletePrintJob(cfg, job.id);
    }
  }

  async function enqueueRemotePrint(jobType, order, options) {
    const cfg = getCloudCfg();
    const providers = getOrderedProviders(cfg);
    if (!cfg.enabled || providers.length === 0) return false;

    const job = {
      id: global.PosStore.uuid(),
      jobType,
      order,
      options: options || {},
      fromDeviceId: deviceCfg.deviceId,
      createdAt: Date.now()
    };

    let sent = false;
    for (const p of providers) {
      try {
        if (p === 'supabase') await sbPushPrintJob(cfg, job);
        else await fbPushPrintJob(cfg, job);
        sent = true;
        if (!cfg.dualWrite) break;
      } catch (e) {}
    }
    return sent;
  }

  function shouldRoutePrintRemotely() {
    const cfg = getCloudCfg();
    return Boolean(cfg.enabled && getOrderedProviders(cfg).length > 0 && !deviceCfg.isPrintStation && deviceCfg.remotePrintEnabled);
  }

  async function testConnections() {
    const cfg = getCloudCfg();
    const result = {
      supabase: { configured: hasSupabase(cfg), ok: false, message: 'Chưa điền URL/Key' },
      firebase: { configured: hasFirebase(cfg), ok: false, message: 'Chưa điền URL' }
    };

    if (result.supabase.configured) {
      try {
        await sbPullState(cfg);
        result.supabase.ok = true;
        result.supabase.message = 'Kết nối Supabase thành công!';
        status.supabaseOk = true;
      } catch (err) {
        result.supabase.message = 'Lỗi Supabase: ' + (err.message || err);
        status.supabaseOk = false;
      }
    }

    if (result.firebase.configured) {
      try {
        await fbPullState(cfg);
        result.firebase.ok = true;
        result.firebase.message = 'Kết nối Firebase thành công!';
        status.firebaseOk = true;
      } catch (err) {
        result.firebase.message = 'Lỗi Firebase: ' + (err.message || err);
        status.firebaseOk = false;
      }
    }

    updateStatusMode(cfg);
    notify('test');
    return result;
  }

  function schedulePush() {
    const cfg = getCloudCfg();
    if (!cfg.enabled || getOrderedProviders(cfg).length === 0) return;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushNow(); }, 450);
  }

  function start() {
    stop();
    const cfg = getCloudCfg();
    updateStatusMode(cfg);
    notify('start');
    if (!cfg.enabled || getOrderedProviders(cfg).length === 0) return;

    pullNow().then(() => pushNow());
    pollTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        pullNow();
      }
    }, POLL_MS);
  }

  function stop() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
  }

  // Export/Import 1-line Sync Pairing Code so Owner pastes once on every waiter phone!
  function exportPairingCode() {
    const cfg = getCloudCfg();
    const json = JSON.stringify({
      s: cfg.storeId,
      p: cfg.primary,
      d: cfg.dualWrite,
      su: cfg.supabaseUrl,
      sk: cfg.supabaseKey,
      fu: cfg.firebaseUrl,
      fs: cfg.firebaseSecret
    });
    return 'POSYNC:' + btoa(unescape(encodeURIComponent(json)));
  }

  function parsePairingCode(rawCode) {
    const str = String(rawCode || '').trim();
    if (!str.startsWith('POSYNC:')) throw new Error('Mã kết nối phải bắt đầu bằng POSYNC:');
    const json = decodeURIComponent(escape(atob(str.slice(7))));
    const obj = JSON.parse(json);
    return {
      enabled: true,
      storeId: obj.s || 'quan-cafe-01',
      primary: obj.p || 'supabase',
      dualWrite: obj.d !== false,
      supabaseUrl: obj.su || '',
      supabaseKey: obj.sk || '',
      firebaseUrl: obj.fu || '',
      firebaseSecret: obj.fs || ''
    };
  }

  global.PosCloudSync = {
    SUPABASE_SETUP_SQL,
    getStatus: () => ({ ...status }),
    getDeviceCfg: () => ({ ...deviceCfg }),
    saveDeviceCfg,
    onStatusChange: (fn) => listeners.push(fn),
    start,
    stop,
    pushNow,
    pullNow,
    schedulePush,
    testConnections,
    enqueueRemotePrint,
    shouldRoutePrintRemotely,
    exportPairingCode,
    parsePairingCode
  };
})(typeof window !== 'undefined' ? window : globalThis);
