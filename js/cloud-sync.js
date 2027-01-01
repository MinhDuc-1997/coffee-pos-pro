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
    mode: 'OFFLINE', // OFFLINE | MULTI_OK | NAS_ONLY | SUPABASE_ONLY | FIREBASE_ONLY | FAILOVER | ERROR
    activeProvider: null,
    nasOk: null,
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
      primary: c.primary || 'nas', // 'nas' | 'supabase' | 'firebase'
      dualWrite: c.dualWrite !== false,
      nasUrl: String(c.nasUrl || '').trim().replace(/\/+$/, ''),
      nasSecret: String(c.nasSecret || '').trim(),
      supabaseUrl: String(c.supabaseUrl || '').trim().replace(/\/+$/, ''),
      supabaseKey: String(c.supabaseKey || '').trim(),
      firebaseUrl: String(c.firebaseUrl || '').trim().replace(/\/+$/, ''),
      firebaseSecret: String(c.firebaseSecret || '').trim()
    };
  }

  function hasNas(cfg) { return Boolean(cfg.nasUrl); }
  function hasSupabase(cfg) { return Boolean(cfg.supabaseUrl && cfg.supabaseKey); }
  function hasFirebase(cfg) { return Boolean(cfg.firebaseUrl); }

  // ==================== SYNOLOGY NAS ADAPTER (Node/Docker OR PHP Web Station) ====================
  function nasHeaders(cfg) {
    const h = { 'Content-Type': 'application/json' };
    if (cfg.nasSecret) h['X-NAS-Secret'] = cfg.nasSecret;
    return h;
  }

  function isNasPhp(cfg) { return /\.php(\?|$)/i.test(cfg.nasUrl); }

  function nasSyncEndpoint(cfg) {
    const sid = encodeURIComponent(cfg.storeId);
    if (isNasPhp(cfg)) {
      const sep = cfg.nasUrl.includes('?') ? '&' : '?';
      return `${cfg.nasUrl}${sep}action=sync&store=${sid}`;
    }
    return `${cfg.nasUrl}/api/sync/${sid}`;
  }

  function nasPrintEndpoint(cfg, jobId) {
    const sid = encodeURIComponent(cfg.storeId);
    if (isNasPhp(cfg)) {
      const sep = cfg.nasUrl.includes('?') ? '&' : '?';
      return `${cfg.nasUrl}${sep}action=print&store=${sid}` + (jobId ? `&id=${encodeURIComponent(jobId)}` : '');
    }
    return `${cfg.nasUrl}/api/print-queue/${sid}` + (jobId ? `/${encodeURIComponent(jobId)}` : '');
  }

  async function nasPullState(cfg) {
    const res = await fetchWithTimeout(nasSyncEndpoint(cfg), { method: 'GET', headers: nasHeaders(cfg) }, 4000);
    if (!res.ok) throw new Error(`NAS HTTP ${res.status}`);
    return await res.json();
  }

  async function nasPushState(cfg, payload) {
    const res = await fetchWithTimeout(nasSyncEndpoint(cfg), {
      method: 'PUT',
      headers: nasHeaders(cfg),
      body: JSON.stringify(payload)
    }, 4500);
    if (!res.ok) throw new Error(`NAS Push HTTP ${res.status}`);
    return true;
  }

  async function nasPushPrintJob(cfg, job) {
    const res = await fetchWithTimeout(nasPrintEndpoint(cfg), {
      method: 'POST',
      headers: nasHeaders(cfg),
      body: JSON.stringify(job)
    }, 4000);
    if (!res.ok) throw new Error(`NAS Print HTTP ${res.status}`);
    return true;
  }

  async function nasPullPrintJobs(cfg) {
    const res = await fetchWithTimeout(nasPrintEndpoint(cfg), { method: 'GET', headers: nasHeaders(cfg) }, 4000);
    if (!res.ok) throw new Error(`NAS Print Pull HTTP ${res.status}`);
    const arr = await res.json();
    return Array.isArray(arr) ? arr : [];
  }

  async function nasDeletePrintJob(cfg, jobId) {
    await fetchWithTimeout(nasPrintEndpoint(cfg, jobId), { method: 'DELETE', headers: nasHeaders(cfg) }, 3000).catch(() => {});
  }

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

  // ==================== TRIPLE-BACKEND FAILOVER ORCHESTRATOR (NAS + SUPABASE + FIREBASE) ====================
  function getOrderedProviders(cfg) {
    const avail = {
      nas: hasNas(cfg),
      supabase: hasSupabase(cfg),
      firebase: hasFirebase(cfg)
    };
    const order = cfg.primary === 'firebase'
      ? ['firebase', 'nas', 'supabase']
      : (cfg.primary === 'supabase' ? ['supabase', 'nas', 'firebase'] : ['nas', 'supabase', 'firebase']);
    return order.filter((p) => avail[p]);
  }

  function setProviderHealth(p, ok) {
    if (p === 'nas') status.nasOk = ok;
    else if (p === 'supabase') status.supabaseOk = ok;
    else if (p === 'firebase') status.firebaseOk = ok;
  }

  function isProviderOk(p) {
    if (p === 'nas') return Boolean(status.nasOk);
    if (p === 'supabase') return Boolean(status.supabaseOk);
    if (p === 'firebase') return Boolean(status.firebaseOk);
    return false;
  }

  function updateStatusMode(cfg) {
    const providers = getOrderedProviders(cfg);
    if (!cfg.enabled || providers.length === 0) {
      status.mode = 'OFFLINE';
      status.activeProvider = null;
      return;
    }
    const okList = providers.filter(isProviderOk);
    if (okList.length === 0) {
      status.mode = 'ERROR';
      status.activeProvider = null;
      return;
    }
    status.activeProvider = okList[0];
    if (okList.length >= 2) {
      status.mode = 'MULTI_OK';
    } else if (okList[0] !== providers[0]) {
      status.mode = 'FAILOVER';
    } else if (okList[0] === 'nas') {
      status.mode = 'NAS_ONLY';
    } else if (okList[0] === 'supabase') {
      status.mode = 'SUPABASE_ONLY';
    } else {
      status.mode = 'FIREBASE_ONLY';
    }
  }

  async function pushToProvider(p, cfg, snapshot) {
    if (p === 'nas') return nasPushState(cfg, snapshot);
    if (p === 'supabase') return sbPushState(cfg, snapshot);
    return fbPushState(cfg, snapshot);
  }

  async function pullFromProvider(p, cfg) {
    if (p === 'nas') return nasPullState(cfg);
    if (p === 'supabase') return sbPullState(cfg);
    return fbPullState(cfg);
  }

  async function pushPrintToProvider(p, cfg, job) {
    if (p === 'nas') return nasPushPrintJob(cfg, job);
    if (p === 'supabase') return sbPushPrintJob(cfg, job);
    return fbPushPrintJob(cfg, job);
  }

  async function pullPrintsFromProvider(p, cfg) {
    if (p === 'nas') return nasPullPrintJobs(cfg);
    if (p === 'supabase') return sbPullPrintJobs(cfg);
    return fbPullPrintJobs(cfg);
  }

  function deletePrintFromAll(cfg, jobId) {
    if (hasNas(cfg)) nasDeletePrintJob(cfg, jobId);
    if (hasSupabase(cfg)) sbDeletePrintJob(cfg, jobId);
    if (hasFirebase(cfg)) fbDeletePrintJob(cfg, jobId);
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
    await Promise.all(targets.map(async (p) => {
      try {
        await pushToProvider(p, cfg, snapshot);
        setProviderHealth(p, true);
        anyOk = true;
      } catch (err) {
        setProviderHealth(p, false);
        lastErr = err.message || String(err);
      }
    }));

    // Automatic failover if single-write primary failed
    if (!anyOk && !cfg.dualWrite && providers.length > 1) {
      for (let i = 1; i < providers.length; i++) {
        const bp = providers[i];
        try {
          await pushToProvider(bp, cfg, snapshot);
          setProviderHealth(bp, true);
          anyOk = true;
          break;
        } catch (err) {
          setProviderHealth(bp, false);
          lastErr = err.message || String(err);
        }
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
          const data = await pullFromProvider(p, cfg);
          setProviderHealth(p, true);
          if (data && (!remoteData || (data.updatedAt || 0) > (remoteData.updatedAt || 0))) {
            remoteData = data;
          }
          if (remoteData && !cfg.dualWrite) break;
        } catch (err) {
          setProviderHealth(p, false);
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
        if (providers.some(isProviderOk)) {
          status.lastSyncAt = Date.now();
          status.lastError = '';
        } else {
          status.lastError = lastErr;
        }
        updateStatusMode(cfg);
        notify('pull');
      }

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
        const jobs = await pullPrintsFromProvider(p, cfg);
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

      deletePrintFromAll(cfg, job.id);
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
        await pushPrintToProvider(p, cfg, job);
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
      nas: { configured: hasNas(cfg), ok: false, message: 'Chưa điền URL NAS' },
      supabase: { configured: hasSupabase(cfg), ok: false, message: 'Chưa điền URL/Key' },
      firebase: { configured: hasFirebase(cfg), ok: false, message: 'Chưa điền URL' }
    };

    for (const p of ['nas', 'supabase', 'firebase']) {
      if (!result[p].configured) continue;
      try {
        await pullFromProvider(p, cfg);
        result[p].ok = true;
        result[p].message = p === 'nas' ? 'Kết nối Synology NAS thành công!' : (p === 'supabase' ? 'Kết nối Supabase thành công!' : 'Kết nối Firebase thành công!');
        setProviderHealth(p, true);
      } catch (err) {
        result[p].message = 'Lỗi: ' + (err.message || err);
        setProviderHealth(p, false);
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
      nu: cfg.nasUrl,
      ns: cfg.nasSecret,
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
      primary: obj.p || 'nas',
      dualWrite: obj.d !== false,
      nasUrl: obj.nu || '',
      nasSecret: obj.ns || '',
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
