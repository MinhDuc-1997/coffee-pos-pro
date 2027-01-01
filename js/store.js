/**
 * Offline-First Coffee POS Data Store (localStorage SSOT + BroadcastChannel Customer Sync)
 * Strictly integer VND arithmetic — never uses Float/Double for money.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'coffee_pos_pro_state_v1';
  const DISPLAY_KEY = 'coffee_pos_pro_customer_display_v1';
  const CHANNEL_NAME = 'coffee_pos_pro_display_channel';

  const DEFAULT_MODIFIER_GROUPS = [
    {
      id: 'size',
      name: 'Chọn Size',
      type: 'single',
      required: true,
      options: [
        { id: 'size_m', name: 'Size M', shortLabel: 'M', price: 0, isDefault: true },
        { id: 'size_l', name: 'Size L', shortLabel: 'L', price: 7000 },
        { id: 'size_xl', name: 'Size XL', shortLabel: 'XL', price: 12000 }
      ]
    },
    {
      id: 'sugar',
      name: 'Mức đường',
      type: 'single',
      required: false,
      options: [
        { id: 's_70', name: '70% Đường', shortLabel: '70Đ', price: 0 },
        { id: 's_50', name: '50% Đường', shortLabel: '50Đ', price: 0 },
        { id: 's_30', name: '30% Đường', shortLabel: '30Đ', price: 0 },
        { id: 's_0', name: 'Không đường', shortLabel: '0Đ', price: 0 }
      ]
    },
    {
      id: 'ice',
      name: 'Mức đá',
      type: 'single',
      required: false,
      options: [
        { id: 'i_50', name: 'Ít đá', shortLabel: 'Ít đá', price: 0 },
        { id: 'i_0', name: 'Không đá', shortLabel: '0 đá', price: 0 },
        { id: 'i_sep', name: 'Đá riêng', shortLabel: 'Đá riêng', price: 0 },
        { id: 'i_hot', name: 'Nóng', shortLabel: 'Nóng', price: 0 }
      ]
    },
    {
      id: 'topping',
      name: 'Topping thêm',
      type: 'multi',
      required: false,
      options: [
        { id: 't_tc_trang', name: 'Trân châu trắng', shortLabel: '+TC Trắng', price: 8000 },
        { id: 't_tc_den', name: 'Trân châu đường đen', shortLabel: '+TC Đen', price: 8000 },
        { id: 't_kem_cheese', name: 'Kem Cheese', shortLabel: '+Kem Cheese', price: 10000 },
        { id: 't_thach_dua', name: 'Thạch dừa', shortLabel: '+Thạch dừa', price: 6000 },
        { id: 't_shot', name: 'Thêm 1 Shot Espresso', shortLabel: '+1 Shot', price: 12000 }
      ]
    }
  ];

  const DEFAULT_CATEGORIES = [
    { id: 'coffee', name: 'Cà phê', icon: '☕', color: '#6D4C41' },
    { id: 'tea', name: 'Trà trái cây', icon: '🍑', color: '#D84315' },
    { id: 'milktea', name: 'Trà sữa & Matcha', icon: '🧋', color: '#2E7D32' },
    { id: 'pastry', name: 'Bánh & Ăn nhẹ', icon: '🥐', color: '#B7791F' }
  ];

  const DEFAULT_PRODUCTS = [
    { id: 'p1', name: 'Cà Phê Sữa Đá', shortName: 'CF Sữa Đá', categoryId: 'coffee', price: 29000, emoji: '🧋', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p2', name: 'Cà Phê Đen Đá', shortName: 'CF Đen Đá', categoryId: 'coffee', price: 25000, emoji: '☕', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p3', name: 'Bạc Xỉu Đá', shortName: 'Bạc Xỉu', categoryId: 'coffee', price: 32000, emoji: '🥛', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p4', name: 'Cà Phê Muối', shortName: 'CF Muối', categoryId: 'coffee', price: 39000, emoji: '🧂', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p5', name: 'Americano Đá', shortName: 'Americano', categoryId: 'coffee', price: 35000, emoji: '🧊', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p6', name: 'Latte Nóng / Đá', shortName: 'Latte', categoryId: 'coffee', price: 45000, emoji: '🤎', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },

    { id: 'p7', name: 'Trà Đào Cam Sả', shortName: 'Trà Đào Cam Sả', categoryId: 'tea', price: 42000, emoji: '🍑', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p8', name: 'Trà Vải Hoa Hồng', shortName: 'Trà Vải', categoryId: 'tea', price: 42000, emoji: '🌺', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p9', name: 'Trà Chanh Giã Tay', shortName: 'Trà Chanh Giã Tay', categoryId: 'tea', price: 35000, emoji: '🍋', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p10', name: 'Trà Mãng Cầu', shortName: 'Trà Mãng Cầu', categoryId: 'tea', price: 45000, emoji: '🍈', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },

    { id: 'p11', name: 'Trà Sữa Ô Long', shortName: 'TS Ô Long', categoryId: 'milktea', price: 39000, emoji: '🧋', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p12', name: 'Sữa Tươi TC Đường Đen', shortName: 'ST TC Đường Đen', categoryId: 'milktea', price: 45000, emoji: '🍮', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },
    { id: 'p13', name: 'Matcha Latte', shortName: 'Matcha Latte', categoryId: 'milktea', price: 48000, emoji: '🍵', hasModifiers: true, modifierGroups: ['size', 'sugar', 'ice', 'topping'], available: true },

    { id: 'p14', name: 'Croissant Bơ Pháp', shortName: 'Croissant', categoryId: 'pastry', price: 32000, emoji: '🥐', hasModifiers: false, modifierGroups: [], available: true },
    { id: 'p15', name: 'Bánh Tiramisu', shortName: 'Tiramisu', categoryId: 'pastry', price: 45000, emoji: '🍰', hasModifiers: false, modifierGroups: [], available: true },
    { id: 'p16', name: 'Bánh Mì Que Pate', shortName: 'BM Que Pate', categoryId: 'pastry', price: 18000, emoji: '🥖', hasModifiers: false, modifierGroups: [], available: true }
  ];

  const DEFAULT_TABLES = [
    { id: 't1', area: 'Tầng 1', name: 'Bàn 01' },
    { id: 't2', area: 'Tầng 1', name: 'Bàn 02' },
    { id: 't3', area: 'Tầng 1', name: 'Bàn 03' },
    { id: 't4', area: 'Tầng 1', name: 'Bàn 04' },
    { id: 't5', area: 'Tầng 1', name: 'Bàn 05' },
    { id: 't6', area: 'Tầng 1', name: 'Bàn 06' },
    { id: 't7', area: 'Tầng 2', name: 'Bàn 07' },
    { id: 't8', area: 'Tầng 2', name: 'Bàn 08' },
    { id: 't9', area: 'Tầng 2', name: 'Bàn 09' },
    { id: 't10', area: 'Tầng 2', name: 'Bàn 10' },
    { id: 't11', area: 'Sân vườn', name: 'Sân 01' },
    { id: 't12', area: 'Sân vườn', name: 'Sân 02' }
  ];

  function todayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function uuid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function generateRecoveryCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Exclude ambiguous 0/O/1/I
    let part1 = '', part2 = '';
    for (let i = 0; i < 4; i++) {
      part1 += chars[Math.floor(Math.random() * chars.length)];
      part2 += chars[Math.floor(Math.random() * chars.length)];
    }
    return `CF-${part1}-${part2}`;
  }

  function formatVnd(amount) {
    const n = Math.round(Number(amount) || 0);
    return n.toLocaleString('vi-VN') + 'đ';
  }

  function createInitialState() {
    return {
      settings: {
        storeName: 'CÀ PHÊ SÀI GÒN ROASTERY',
        storeAddress: '128 Nguyễn Huệ, Quận 1, TP.HCM',
        storePhone: '0909 123 456',
        wifiPass: 'caphengon123',
        receiptFooter: 'Cảm ơn quý khách! Hẹn gặp lại!',
        paperWidth: '80mm', // '58mm' | '80mm'
        printMode: 'browser', // 'browser' | 'rawbt'
        autoPrintBill: true,
        autoPrintStickers: true,
        vatPercent: 0, // 0, 8, 10
        managerPin: '1234',
        strictNoItemCancel: true, // true = Staff cannot delete/reduce ANY cart item; false = lock only bar-sent items
        cashierName: 'Chủ quán',
        recovery: {
          code: generateRecoveryCode(),
          question: '4 số cuối CCCD hoặc SĐT riêng của chủ quán?',
          answer: '',
          ownerEmail: ''
        },
        cloud: {
          enabled: false,
          storeId: 'quan-cafe-01',
          primary: 'nas', // 'nas' | 'supabase' | 'firebase'
          dualWrite: true,
          nasUrl: '',
          nasSecret: '',
          supabaseUrl: '',
          supabaseKey: '',
          firebaseUrl: '',
          firebaseSecret: ''
        },
        vietqr: {
          bankBin: '970422',
          bankName: 'MB Bank',
          accountNo: '0909123456',
          accountName: 'NGUYEN MINH DUC'
        }
      },
      session: {
        role: 'OWNER', // 'OWNER' | 'STAFF'
        name: 'Chủ quán'
      },
      staffList: ['Nhân viên ca sáng', 'Nhân viên ca chiều'],
      categories: DEFAULT_CATEGORIES,
      modifierGroups: DEFAULT_MODIFIER_GROUPS,
      products: DEFAULT_PRODUCTS,
      tables: DEFAULT_TABLES,
      tableCarts: {}, // tableId -> { items, discountType, discountValue, note, openedAt, sentCount }
      parkedOrders: [], // [{ id, label, orderType, items, discountType, discountValue, note, createdAt }]
      dailySeq: { date: todayKey(), seq: 0 },
      activeShift: null, // { id, cashierName, openedAt, openingFloat, cashIn, cashOut, cashMoves: [] }
      closedShifts: [],
      orders: [], // completed or voided orders
      auditLogs: [], // [{ id, at, action, staff, orderCode, reason }]
      recoveryFailCount: 0,
      recoveryLockUntil: 0,
      updatedAt: Date.now()
    };
  }

  let state = loadState();
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createInitialState();
      const parsed = JSON.parse(raw);
      const base = createInitialState();
      const merged = {
        ...base,
        ...parsed,
        session: { ...base.session, ...(parsed.session || {}) },
        staffList: Array.isArray(parsed.staffList) && parsed.staffList.length ? parsed.staffList : base.staffList,
        settings: {
          ...base.settings,
          ...(parsed.settings || {}),
          recovery: {
            ...base.settings.recovery,
            ...((parsed.settings && parsed.settings.recovery) || {})
          },
          cloud: {
            ...base.settings.cloud,
            ...((parsed.settings && parsed.settings.cloud) || {})
          },
          vietqr: { ...base.settings.vietqr, ...((parsed.settings && parsed.settings.vietqr) || {}) }
        }
      };
      // Auto-migrate modifierGroups: remove "100% Đường (100Đ)" and "Đá thường (100% đá)"
      if (Array.isArray(merged.modifierGroups)) {
        merged.modifierGroups = merged.modifierGroups.map((g) => {
          if (g.id === 'sugar') {
            return { ...g, required: false, options: (g.options || []).filter((o) => o.id !== 's_100') };
          }
          if (g.id === 'ice') {
            return { ...g, required: false, options: (g.options || []).filter((o) => o.id !== 'i_100') };
          }
          return g;
        });
      }
      // Clean legacy s_100/i_100 from any open table carts
      if (merged.tableCarts) {
        Object.values(merged.tableCarts).forEach((tc) => {
          if (tc && Array.isArray(tc.items)) {
            tc.items.forEach((it) => {
              if (Array.isArray(it.modifiers)) {
                it.modifiers = it.modifiers.filter((m) => m.id !== 's_100' && m.id !== 'i_100' && m.shortLabel !== '100Đ' && m.shortLabel !== '100% đá');
              }
            });
          }
        });
      }
      return merged;
    } catch (e) {
      return createInitialState();
    }
  }

  function saveState(skipCloudPush) {
    state.updatedAt = Date.now();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Failed to persist POS state:', e);
    }
    if (!skipCloudPush && global.PosCloudSync && typeof global.PosCloudSync.schedulePush === 'function') {
      global.PosCloudSync.schedulePush();
    }
  }

  // Conflict-free merge for multi-device sync (preserves local device role & printer settings!)
  function mergeRemoteState(remote) {
    if (!remote || typeof remote !== 'object') return false;
    const prevUpdated = state.updatedAt || 0;
    let changed = false;

    // 1. Union-merge orders by id (never lose an order from another device)
    if (Array.isArray(remote.orders)) {
      const byId = new Map();
      for (const o of state.orders) byId.set(o.id, o);
      for (const ro of remote.orders) {
        const local = byId.get(ro.id);
        if (!local) {
          byId.set(ro.id, ro);
          changed = true;
        } else if (ro.status === 'VOIDED' && local.status !== 'VOIDED') {
          byId.set(ro.id, ro);
          changed = true;
        }
      }
      state.orders = Array.from(byId.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }

    // 2. Union-merge auditLogs by id
    if (Array.isArray(remote.auditLogs)) {
      const byId = new Map();
      for (const a of state.auditLogs) byId.set(a.id, a);
      for (const ra of remote.auditLogs) {
        if (!byId.has(ra.id)) { byId.set(ra.id, ra); changed = true; }
      }
      state.auditLogs = Array.from(byId.values()).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 500);
    }

    // 3. Per-table smart merge for open tableCarts (phone ordering Bàn 03 + POS ordering Bàn 05 both stay!)
    if (remote.tableCarts && typeof remote.tableCarts === 'object') {
      const allTableIds = new Set([...Object.keys(state.tableCarts || {}), ...Object.keys(remote.tableCarts)]);
      const remoteNewer = (remote.updatedAt || 0) > prevUpdated;
      for (const tid of allTableIds) {
        const lt = state.tableCarts[tid];
        const rt = remote.tableCarts[tid];
        if (!lt && rt && rt.items && rt.items.length > 0) {
          state.tableCarts[tid] = rt;
          changed = true;
        } else if (lt && !rt && remoteNewer) {
          // Table was paid/cleared on another device
          delete state.tableCarts[tid];
          changed = true;
        } else if (lt && rt) {
          const lts = lt.updatedAt || lt.openedAt || 0;
          const rts = rt.updatedAt || rt.openedAt || 0;
          if (rts > lts) {
            state.tableCarts[tid] = rt;
            changed = true;
          }
        }
      }
    }

    // 4. Daily sequence takes max for today
    if (remote.dailySeq && remote.dailySeq.date === todayKey()) {
      if (!state.dailySeq || state.dailySeq.date !== todayKey() || remote.dailySeq.seq > state.dailySeq.seq) {
        state.dailySeq = { ...remote.dailySeq };
        changed = true;
      }
    }

    // 5. Products, staffList, shifts, and shared settings follow newer snapshot
    if ((remote.updatedAt || 0) > prevUpdated) {
      if (Array.isArray(remote.products) && remote.products.length) state.products = remote.products;
      if (Array.isArray(remote.staffList) && remote.staffList.length) state.staffList = remote.staffList;
      if (Array.isArray(remote.parkedOrders)) state.parkedOrders = remote.parkedOrders;
      if (remote.activeShift !== undefined) state.activeShift = remote.activeShift;
      if (Array.isArray(remote.closedShifts)) state.closedShifts = remote.closedShifts;
      if (remote.settings) {
        // Keep THIS device's own printer mode, paper width, and cloud credentials intact
        const keepPrintMode = state.settings.printMode;
        const keepPaper = state.settings.paperWidth;
        const keepCloud = state.settings.cloud;
        state.settings = {
          ...state.settings,
          ...remote.settings,
          printMode: keepPrintMode,
          paperWidth: keepPaper,
          cloud: keepCloud
        };
      }
      state.updatedAt = remote.updatedAt;
      changed = true;
    }

    if (changed) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
    }
    return changed;
  }

  function computeTotals(items, discountType, discountValue, vatPercent) {
    let subtotal = 0;
    let cupCount = 0;
    for (const item of items) {
      const unit = Math.round(Number(item.basePrice) || 0) + Math.round(Number(item.modifierPrice) || 0);
      const qty = Math.max(1, Math.round(Number(item.qty) || 1));
      subtotal += unit * qty;
      cupCount += qty;
    }

    let discount = 0;
    const dVal = Math.max(0, Math.round(Number(discountValue) || 0));
    if (discountType === 'percent') {
      const pct = Math.min(100, dVal);
      discount = Math.round((subtotal * pct) / 100);
    } else if (discountType === 'fixed') {
      discount = Math.min(subtotal, dVal);
    }

    const afterDiscount = Math.max(0, subtotal - discount);
    const vatPct = Math.max(0, Math.round(Number(vatPercent) || 0));
    const vat = vatPct > 0 ? Math.round((afterDiscount * vatPct) / 100) : 0;
    const total = afterDiscount + vat;

    return { subtotal, discount, vat, total, cupCount };
  }

  function nextOrderNumber() {
    const today = todayKey();
    if (!state.dailySeq || state.dailySeq.date !== today) {
      state.dailySeq = { date: today, seq: 0 };
    }
    state.dailySeq.seq += 1;
    const seqStr = String(state.dailySeq.seq).padStart(3, '0');
    const compactDate = today.replace(/-/g, '').slice(4); // MMDD
    return {
      seq: state.dailySeq.seq,
      displayNo: '#' + seqStr,
      transferCode: 'CF' + compactDate + seqStr
    };
  }

  function isOwner() {
    return !state.session || state.session.role === 'OWNER';
  }

  function getCurrentUser() {
    return state.session || { role: 'OWNER', name: 'Chủ quán' };
  }

  function canModifyOrCancelItem(item) {
    if (isOwner()) return true;
    if (state.settings.strictNoItemCancel !== false) return false;
    return !item || (item.sentQty || 0) === 0;
  }

  function switchToStaff(staffName) {
    const clean = String(staffName || 'Nhân viên').trim() || 'Nhân viên';
    state.session = { role: 'STAFF', name: clean };
    state.settings.cashierName = clean;
    addAudit('SWITCH_TO_STAFF', `Chuyển sang chế độ Nhân viên (${clean}) — Đã khóa quyền hủy đơn/hủy món`);
    saveState();
    return state.session;
  }

  function loginOwner(pin) {
    if (String(pin || '') !== String(state.settings.managerPin || '1234')) {
      return { ok: false, error: 'Sai mã PIN Chủ quán!' };
    }
    state.session = { role: 'OWNER', name: 'Chủ quán' };
    state.settings.cashierName = 'Chủ quán';
    addAudit('LOGIN_OWNER', 'Mở khóa tài khoản Chủ quán');
    saveState();
    return { ok: true, session: state.session };
  }

  function regenerateRecoveryCode() {
    if (!isOwner()) return null;
    if (!state.settings.recovery) state.settings.recovery = {};
    state.settings.recovery.code = generateRecoveryCode();
    addAudit('REGEN_RECOVERY_CODE', 'Chủ quán tạo Mã Khôi Phục Khẩn Cấp mới');
    saveState();
    return state.settings.recovery.code;
  }

  function verifyAndResetOwnerPin(params) {
    const now = Date.now();
    if (state.recoveryLockUntil && now < state.recoveryLockUntil) {
      const secs = Math.ceil((state.recoveryLockUntil - now) / 1000);
      return { ok: false, error: `Nhập sai quá nhiều lần! Vui lòng đợi ${secs} giây.` };
    }

    const method = params.method || 'code';
    const rawInput = String(params.input || '').trim();
    const newPin = String(params.newPin || '').replace(/\D/g, '');
    const confirmPin = String(params.confirmPin || '').replace(/\D/g, '');

    if (newPin.length < 4 || newPin.length > 8) {
      return { ok: false, error: 'Mã PIN mới phải gồm từ 4 đến 8 chữ số!' };
    }
    if (newPin !== confirmPin) {
      return { ok: false, error: 'Nhập lại mã PIN mới không khớp!' };
    }

    const rec = state.settings.recovery || {};
    let matched = false;
    if (method === 'code') {
      const normIn = rawInput.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const normTarget = String(rec.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      matched = normIn.length >= 6 && normIn === normTarget;
    } else if (method === 'question') {
      const targetAns = String(rec.answer || '').trim().toLowerCase();
      if (!targetAns) {
        return { ok: false, error: 'Chủ quán chưa cài đặt đáp án Câu hỏi bảo mật!' };
      }
      matched = rawInput.toLowerCase() === targetAns;
    }

    if (!matched) {
      state.recoveryFailCount = (state.recoveryFailCount || 0) + 1;
      if (state.recoveryFailCount >= 5) {
        state.recoveryLockUntil = now + 60000;
        state.recoveryFailCount = 0;
        addAudit('FAILED_RECOVERY_LOCK', `Khóa khôi phục PIN 60 giây do nhập sai 5 lần (${method})`);
        saveState();
        return { ok: false, error: 'Sai 5 lần liên tiếp! Tạm khóa khôi phục trong 60 giây và đã ghi nhật ký.' };
      }
      addAudit('FAILED_RECOVERY', `Thử khôi phục PIN thất bại lần ${state.recoveryFailCount}/5 (${method})`);
      saveState();
      return { ok: false, error: method === 'code' ? 'Mã Khôi Phục Khẩn Cấp không đúng!' : 'Đáp án câu hỏi bảo mật không đúng!' };
    }

    state.recoveryFailCount = 0;
    state.recoveryLockUntil = 0;
    state.settings.managerPin = newPin;
    state.session = { role: 'OWNER', name: 'Chủ quán' };
    state.settings.cashierName = 'Chủ quán';
    addAudit('RESET_OWNER_PIN', `Đặt lại Mã PIN Chủ quán thành công qua ${method === 'code' ? 'Mã khôi phục' : 'Câu hỏi bảo mật'}`);
    saveState();
    return { ok: true };
  }

  function addAudit(action, reason, orderCode) {
    const user = getCurrentUser();
    const actor = user.role === 'OWNER' ? '👑 Chủ quán' : `👤 ${user.name}`;
    state.auditLogs.unshift({
      id: uuid(),
      at: Date.now(),
      action,
      staff: actor,
      orderCode: orderCode || '',
      reason: reason || ''
    });
    if (state.auditLogs.length > 500) state.auditLogs.length = 500;
  }

  function openShift(openingFloatVnd, cashierName) {
    if (cashierName) state.settings.cashierName = cashierName.trim();
    state.activeShift = {
      id: uuid(),
      cashierName: state.settings.cashierName,
      openedAt: Date.now(),
      openingFloat: Math.max(0, Math.round(Number(openingFloatVnd) || 0)),
      cashMoves: []
    };
    addAudit('OPEN_SHIFT', `Mở ca với tiền đầu ca ${formatVnd(state.activeShift.openingFloat)}`);
    saveState();
    return state.activeShift;
  }

  function addShiftCashMove(type, amountVnd, note) {
    if (!state.activeShift) return null;
    const move = {
      id: uuid(),
      type, // 'IN' | 'OUT'
      amount: Math.max(0, Math.round(Number(amountVnd) || 0)),
      note: note || '',
      at: Date.now()
    };
    state.activeShift.cashMoves.push(move);
    addAudit(type === 'IN' ? 'CASH_IN' : 'CASH_OUT', `${formatVnd(move.amount)} - ${move.note}`);
    saveState();
    return move;
  }

  function getShiftSummary(shift) {
    const sh = shift || state.activeShift;
    if (!sh) return null;
    const shiftOrders = state.orders.filter((o) => o.shiftId === sh.id && o.status === 'PAID');
    const voidedOrders = state.orders.filter((o) => o.shiftId === sh.id && o.status === 'VOIDED');

    let cashSales = 0, qrSales = 0, cardSales = 0, totalDiscount = 0, totalRevenue = 0;
    for (const o of shiftOrders) {
      totalRevenue += o.total;
      totalDiscount += o.discount;
      if (o.paymentMethod === 'CASH') cashSales += o.total;
      else if (o.paymentMethod === 'VIETQR') qrSales += o.total;
      else cardSales += o.total;
    }
    const cashIn = (sh.cashMoves || []).filter((m) => m.type === 'IN').reduce((s, m) => s + m.amount, 0);
    const cashOut = (sh.cashMoves || []).filter((m) => m.type === 'OUT').reduce((s, m) => s + m.amount, 0);
    const expectedCash = sh.openingFloat + cashSales + cashIn - cashOut;

    return {
      shift: sh,
      orderCount: shiftOrders.length,
      voidCount: voidedOrders.length,
      totalRevenue,
      totalDiscount,
      cashSales,
      qrSales,
      cardSales,
      cashIn,
      cashOut,
      expectedCash
    };
  }

  function closeShift(actualCountedCashVnd, note) {
    if (!state.activeShift) return null;
    const summary = getShiftSummary(state.activeShift);
    const actual = Math.max(0, Math.round(Number(actualCountedCashVnd) || 0));
    const closed = {
      ...state.activeShift,
      closedAt: Date.now(),
      orderCount: summary.orderCount,
      voidCount: summary.voidCount,
      totalRevenue: summary.totalRevenue,
      cashSales: summary.cashSales,
      qrSales: summary.qrSales,
      cardSales: summary.cardSales,
      cashIn: summary.cashIn,
      cashOut: summary.cashOut,
      expectedCash: summary.expectedCash,
      actualCash: actual,
      variance: actual - summary.expectedCash,
      note: note || ''
    };
    state.closedShifts.unshift(closed);
    state.activeShift = null;
    addAudit('CLOSE_SHIFT', `Kết ca. Kỳ vọng ${formatVnd(closed.expectedCash)}, Thực đếm ${formatVnd(actual)}, Lệch ${formatVnd(closed.variance)}`);
    saveState();
    return closed;
  }

  function finalizeOrder(params) {
    // Auto-open a shift if cashier forgot, so sales are never blocked
    if (!state.activeShift) {
      openShift(0, state.settings.cashierName);
    }
    const num = nextOrderNumber();
    const totals = computeTotals(params.items, params.discountType, params.discountValue, state.settings.vatPercent);
    const receivedCash = params.paymentMethod === 'CASH'
      ? Math.max(totals.total, Math.round(Number(params.receivedCash) || totals.total))
      : totals.total;
    const changeVnd = params.paymentMethod === 'CASH' ? Math.max(0, receivedCash - totals.total) : 0;

    // Deep immutable snapshot of items
    const snapshotItems = params.items.map((it) => ({
      productId: it.productId,
      name: it.name,
      shortName: it.shortName || it.name,
      basePrice: Math.round(Number(it.basePrice) || 0),
      modifierPrice: Math.round(Number(it.modifierPrice) || 0),
      unitPrice: Math.round(Number(it.basePrice) || 0) + Math.round(Number(it.modifierPrice) || 0),
      qty: Math.max(1, Math.round(Number(it.qty) || 1)),
      modifiers: (it.modifiers || []).map((m) => ({
        groupId: m.groupId,
        name: m.name,
        shortLabel: m.shortLabel || m.name,
        price: Math.round(Number(m.price) || 0)
      })),
      note: it.note || ''
    }));

    const order = {
      id: uuid(),
      seq: num.seq,
      displayNo: num.displayNo,
      transferCode: num.transferCode,
      shiftId: state.activeShift.id,
      cashierName: state.settings.cashierName,
      orderType: params.orderType || 'TAKEAWAY', // TAKEAWAY | DINE_IN | DELIVERY
      tableId: params.tableId || null,
      tableName: params.tableName || null,
      customerNote: params.customerNote || '',
      items: snapshotItems,
      subtotal: totals.subtotal,
      discountType: params.discountType || 'none',
      discountValue: Math.round(Number(params.discountValue) || 0),
      discount: totals.discount,
      vatPercent: state.settings.vatPercent,
      vat: totals.vat,
      total: totals.total,
      cupCount: totals.cupCount,
      paymentMethod: params.paymentMethod || 'CASH', // CASH | VIETQR | CARD
      receivedCash,
      changeVnd,
      status: 'PAID',
      createdAt: Date.now()
    };

    state.orders.unshift(order);
    if (order.tableId && state.tableCarts[order.tableId]) {
      delete state.tableCarts[order.tableId];
    }
    saveState();
    return order;
  }

  function voidOrder(orderId, reason, pin) {
    if (!isOwner()) {
      return { ok: false, error: 'Tài khoản Nhân viên không có quyền hủy đơn! Chỉ Chủ quán mới được phép.' };
    }
    if (String(pin || '') !== String(state.settings.managerPin || '1234')) {
      return { ok: false, error: 'Sai mã PIN Chủ quán!' };
    }
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return { ok: false, error: 'Không tìm thấy đơn hàng.' };
    if (order.status === 'VOIDED') return { ok: false, error: 'Đơn đã được hủy trước đó.' };

    order.status = 'VOIDED';
    order.voidReason = reason || 'Chủ quán xác nhận hủy';
    order.voidedAt = Date.now();
    addAudit('VOID_ORDER', order.voidReason, order.displayNo);
    saveState();
    return { ok: true, order };
  }

  function broadcastCustomerDisplay(payload) {
    const data = {
      ...payload,
      storeName: state.settings.storeName,
      storeAddress: state.settings.storeAddress,
      updatedAt: Date.now()
    };
    try {
      localStorage.setItem(DISPLAY_KEY, JSON.stringify(data));
    } catch (e) {}
    if (channel) {
      try { channel.postMessage(data); } catch (e) {}
    }
  }

  function exportOrdersCsv() {
    const headers = ['MaDon', 'ThoiGian', 'LoaiDon', 'Ban', 'ThuNgan', 'TrangThai', 'PhuongThuc', 'TamTinh', 'GiamGia', 'VAT', 'TongCong', 'ChiTietMon'];
    const rows = state.orders.map((o) => {
      const dt = new Date(o.createdAt).toLocaleString('vi-VN');
      const itemsStr = o.items.map((i) => `${i.qty}x ${i.name}`).join(' | ');
      return [
        o.displayNo, dt, o.orderType, o.tableName || '', o.cashierName, o.status,
        o.paymentMethod, o.subtotal, o.discount, o.vat, o.total, itemsStr
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',');
    });
    return '\uFEFF' + [headers.join(','), ...rows].join('\n');
  }

  function exportBackupJson() {
    return JSON.stringify(state, null, 2);
  }

  function importBackupJson(jsonStr) {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || !Array.isArray(parsed.products)) {
      throw new Error('File sao lưu không hợp lệ.');
    }
    state = { ...createInitialState(), ...parsed };
    saveState();
    return state;
  }

  global.PosStore = {
    getState: () => state,
    saveState,
    mergeRemoteState,
    todayKey,
    uuid,
    formatVnd,
    computeTotals,
    isOwner,
    getCurrentUser,
    canModifyOrCancelItem,
    switchToStaff,
    loginOwner,
    regenerateRecoveryCode,
    verifyAndResetOwnerPin,
    openShift,
    addShiftCashMove,
    getShiftSummary,
    closeShift,
    finalizeOrder,
    voidOrder,
    addAudit,
    broadcastCustomerDisplay,
    exportOrdersCsv,
    exportBackupJson,
    importBackupJson,
    DISPLAY_KEY,
    CHANNEL_NAME
  };
})(typeof window !== 'undefined' ? window : globalThis);
