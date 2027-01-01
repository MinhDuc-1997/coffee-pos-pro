/**
 * Cà Phê POS Pro — Main UI Controller (FABiBox iPOS-inspired UX)
 * Works 100% offline on Web, PWA, Desktop, Tablet, and Android POS Terminals.
 */
(function () {
  'use strict';

  const Store = window.PosStore;
  const Printer = window.PosPrinter;
  const QR = window.VietQR;
  const Cloud = window.PosCloudSync;

  const QUICK_ITEM_NOTES = [
    'Ít ngọt',
    'Ngọt hơn',
    'Ít sữa',
    'Nhiều sữa',
    'Đá riêng',
    'Không ống hút',
    'Ly giấy',
    'Làm gấp',
    'Bỏ túi riêng'
  ];

  // Ephemeral UI State
  const ui = {
    view: 'pos', // pos | tables | orders | menu | reports | settings
    categoryId: 'all',
    search: '',
    orderType: 'DINE_IN', // DINE_IN (default) | TAKEAWAY | DELIVERY
    activeTableId: 't1',
    cart: { items: [], discountType: 'none', discountValue: 0, note: '' },
    mobileCartOpen: false,
    // Active modals
    modModal: null, // { product, editIndex, qty, selected: { groupId: [optId...] }, note }
    checkout: null, // { method: 'CASH'|'VIETQR'|'CARD', receivedCash, transferCode, previewNo }
    lastPaidOrder: null,
    deferredPwaPrompt: null
  };

  function $(id) { return document.getElementById(id); }

  function stripAccent(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase();
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toast(msg, type) {
    const box = $('toast-container');
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  // ==================== CART & TABLE HELPERS ====================
  function getCurrentCart() {
    const state = Store.getState();
    if (ui.orderType === 'DINE_IN' && ui.activeTableId) {
      if (!state.tableCarts[ui.activeTableId]) {
        state.tableCarts[ui.activeTableId] = { items: [], discountType: 'none', discountValue: 0, note: '', openedAt: Date.now() };
      }
      return state.tableCarts[ui.activeTableId];
    }
    return ui.cart;
  }

  function persistIfTable() {
    const state = Store.getState();
    if (ui.orderType === 'DINE_IN' && ui.activeTableId) {
      const c = state.tableCarts[ui.activeTableId];
      if (c && c.items.length === 0) {
        delete state.tableCarts[ui.activeTableId];
      } else if (c) {
        c.updatedAt = Date.now();
      }
      Store.saveState();
    }
    syncCustomerDisplayCart();
  }

  function syncCustomerDisplayCart() {
    const state = Store.getState();
    const cart = getCurrentCart();
    const totals = Store.computeTotals(cart.items, cart.discountType, cart.discountValue, state.settings.vatPercent);
    if (cart.items.length === 0) {
      Store.broadcastCustomerDisplay({ mode: 'IDLE' });
    } else {
      Store.broadcastCustomerDisplay({
        mode: 'CART',
        orderType: ui.orderType,
        tableName: getActiveTableName(),
        items: cart.items,
        totals
      });
    }
  }

  function getActiveTableName() {
    if (!ui.activeTableId) return null;
    const t = Store.getState().tables.find((x) => x.id === ui.activeTableId);
    return t ? t.name : null;
  }

  function makeSignature(productId, modifiers, note) {
    const mKey = (modifiers || []).map((m) => m.id || m.name).sort().join('|');
    return `${productId}__${mKey}__${(note || '').trim()}`;
  }

  function getDefaultModifiersForProduct(product) {
    if (!product.hasModifiers || !product.modifierGroups || !product.modifierGroups.length) return [];
    const groups = Store.getState().modifierGroups;
    const picked = [];
    for (const gid of product.modifierGroups) {
      const g = groups.find((x) => x.id === gid);
      if (!g || !g.required) continue;
      const def = g.options.find((o) => o.isDefault) || g.options[0];
      if (def) {
        picked.push({ groupId: g.id, id: def.id, name: def.name, shortLabel: def.shortLabel, price: def.price });
      }
    }
    return picked;
  }

  function addItemToCart(product, modifiers, qty, note, editIndex) {
    const cart = getCurrentCart();
    if (ui.orderType === 'DINE_IN' && !ui.activeTableId) {
      // Auto-select first available table or prompt
      const state = Store.getState();
      const firstFree = state.tables.find((t) => !state.tableCarts[t.id]) || state.tables[0];
      ui.activeTableId = firstFree.id;
      return addItemToCart(product, modifiers, qty, note, editIndex);
    }

    const modPrice = (modifiers || []).reduce((s, m) => s + (Math.round(Number(m.price) || 0)), 0);
    const sig = makeSignature(product.id, modifiers, note);
    const newItem = {
      id: Store.uuid(),
      sig,
      productId: product.id,
      name: product.name,
      shortName: product.shortName || product.name,
      basePrice: product.price,
      modifierPrice: modPrice,
      unitPrice: product.price + modPrice,
      qty: Math.max(1, qty || 1),
      sentQty: 0,
      modifiers: modifiers || [],
      note: (note || '').trim()
    };

    if (typeof editIndex === 'number' && editIndex >= 0 && editIndex < cart.items.length) {
      newItem.sentQty = Math.min(cart.items[editIndex].sentQty || 0, newItem.qty);
      cart.items[editIndex] = newItem;
    } else {
      const existing = cart.items.find((x) => x.sig === sig);
      if (existing) existing.qty += newItem.qty;
      else cart.items.push(newItem);
    }
    if (cart.provisionalPrintedAt) delete cart.provisionalPrintedAt;

    persistIfTable();
    renderAll();
  }

  // ==================== NAVIGATION & RENDERING ====================
  function switchView(viewName) {
    ui.view = viewName;
    document.querySelectorAll('.nav-btn[data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === viewName);
    });
    document.querySelectorAll('.view-panel').forEach((p) => {
      p.classList.toggle('active', p.id === 'view-' + viewName);
    });
    renderAll();
  }

  function renderAll() {
    renderBadges();
    if (ui.view === 'pos') {
      renderCategories();
      renderProducts();
      renderCart();
    } else if (ui.view === 'tables') {
      renderTablesView();
    } else if (ui.view === 'orders') {
      renderOrdersView();
    } else if (ui.view === 'menu') {
      renderMenuManageView();
    } else if (ui.view === 'reports') {
      renderReportsView();
    } else if (ui.view === 'settings') {
      renderSettingsView();
    }
  }

  function renderBadges() {
    const state = Store.getState();
    const busyTables = Object.keys(state.tableCarts).filter((k) => state.tableCarts[k] && state.tableCarts[k].items.length > 0).length;
    const tbBadge = $('badge-tables');
    if (tbBadge) {
      tbBadge.textContent = busyTables;
      tbBadge.style.display = busyTables > 0 ? 'flex' : 'none';
    }

    const parkedCount = state.parkedOrders.length;
    const parkedBtn = $('btn-parked');
    if (parkedBtn) {
      parkedBtn.innerHTML = `⏸ Tạm giữ${parkedCount > 0 ? ` <span class="pill pill-qr" style="margin-left:2px">${parkedCount}</span>` : ''}`;
    }

    const shiftBtn = $('btn-shift-status');
    if (shiftBtn) {
      if (state.activeShift) {
        shiftBtn.className = 'top-pill-btn shift-open';
        shiftBtn.innerHTML = `🟢 Ca: ${esc(state.activeShift.cashierName)}`;
      } else {
        shiftBtn.className = 'top-pill-btn shift-closed';
        shiftBtn.innerHTML = `🟠 Chưa mở ca`;
      }
    }

    const roleBtn = $('btn-role-badge');
    if (roleBtn) {
      const user = Store.getCurrentUser();
      if (Store.isOwner()) {
        roleBtn.className = 'top-pill-btn role-owner';
        roleBtn.innerHTML = `👑 Chủ quán ▾`;
      } else {
        roleBtn.className = 'top-pill-btn role-staff';
        roleBtn.innerHTML = `👤 ${esc(user.name)} 🔒`;
      }
    }

    renderCloudStatusPill();
  }

  function renderCloudStatusPill() {
    const btn = $('btn-cloud-status');
    if (!btn || !Cloud) return;
    const st = Cloud.getStatus();
    if (st.mode === 'MULTI_OK') {
      btn.className = 'top-pill-btn shift-open';
      btn.innerHTML = st.nasOk ? '🟢 NAS + Cloud' : '🟢 Cloud Kép';
    } else if (st.mode === 'NAS_ONLY') {
      btn.className = 'top-pill-btn shift-open';
      btn.innerHTML = '🟢 Synology NAS';
    } else if (st.mode === 'SUPABASE_ONLY') {
      btn.className = 'top-pill-btn shift-open';
      btn.innerHTML = '🟢 Supabase';
    } else if (st.mode === 'FIREBASE_ONLY') {
      btn.className = 'top-pill-btn shift-open';
      btn.innerHTML = '🟢 Firebase';
    } else if (st.mode === 'FAILOVER') {
      btn.className = 'top-pill-btn shift-closed';
      btn.innerHTML = `🟡 Dự phòng (${st.activeProvider === 'nas' ? 'NAS' : (st.activeProvider === 'firebase' ? 'FB' : 'SB')})`;
    } else if (st.mode === 'ERROR') {
      btn.className = 'top-pill-btn shift-closed';
      btn.innerHTML = '🔴 Lỗi Sync';
    } else {
      btn.className = 'top-pill-btn';
      btn.innerHTML = '⚪ Lưu máy';
    }
  }

  function renderCategories() {
    const state = Store.getState();
    const el = $('category-strip');
    if (!el) return;
    const totalCount = state.products.length;
    let html = `<button class="cat-tab ${ui.categoryId === 'all' ? 'active' : ''}" data-cat="all">✨ Tất cả <span class="cat-count">${totalCount}</span></button>`;
    for (const c of state.categories) {
      const cnt = state.products.filter((p) => p.categoryId === c.id).length;
      html += `<button class="cat-tab ${ui.categoryId === c.id ? 'active' : ''}" data-cat="${c.id}">${c.icon} ${esc(c.name)} <span class="cat-count">${cnt}</span></button>`;
    }
    el.innerHTML = html;
    el.querySelectorAll('.cat-tab').forEach((btn) => {
      btn.onclick = () => {
        ui.categoryId = btn.dataset.cat;
        renderCategories();
        renderProducts();
      };
    });
  }

  function renderProducts() {
    const state = Store.getState();
    const grid = $('product-grid');
    if (!grid) return;
    const cart = getCurrentCart();
    const qtyByProd = {};
    for (const it of cart.items) {
      qtyByProd[it.productId] = (qtyByProd[it.productId] || 0) + it.qty;
    }

    const q = stripAccent(ui.search);
    const list = state.products.filter((p) => {
      if (ui.categoryId !== 'all' && p.categoryId !== ui.categoryId) return false;
      if (q && !stripAccent(p.name).includes(q) && !stripAccent(p.shortName).includes(q)) return false;
      return true;
    });

    if (list.length === 0) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:48px 16px;color:var(--text-muted)">Không tìm thấy món phù hợp với "<strong>${esc(ui.search)}</strong>".</div>`;
      return;
    }

    grid.innerHTML = list.map((p) => {
      const qty = qtyByProd[p.id] || 0;
      const cat = state.categories.find((c) => c.id === p.categoryId);
      const tint = cat ? cat.color + '14' : '#F1F5F9';
      return `
        <div class="product-card ${qty > 0 ? 'in-cart' : ''} ${!p.available ? 'sold-out' : ''}" data-pid="${p.id}">
          ${!p.available ? `<span class="prod-soldout-tag">Hết món</span>` : ''}
          ${qty > 0 ? `<span class="prod-qty-badge">${qty}</span>` : ''}
          <div class="prod-visual" style="background:${tint}">${p.emoji || '☕'}</div>
          <div class="prod-name">${esc(p.name)}</div>
          <div class="prod-footer">
            <span class="prod-price">${Store.formatVnd(p.price)}</span>
            ${p.available ? `<button class="prod-quick-add" data-quick="${p.id}" title="Thêm nhanh mặc định">+</button>` : ''}
          </div>
        </div>`;
    }).join('');

    grid.querySelectorAll('.product-card').forEach((card) => {
      card.onclick = (e) => {
        const pid = card.dataset.pid;
        const prod = state.products.find((x) => x.id === pid);
        if (!prod || !prod.available) return;

        // Clicking "+" quick-adds default immediately (ultra-fast rush hour!)
        if (e.target.closest('.prod-quick-add') || !prod.hasModifiers) {
          addItemToCart(prod, getDefaultModifiersForProduct(prod), 1, '');
          toast(`Đã thêm ${prod.name}`);
          return;
        }
        openModifierModal(prod, -1);
      };
    });
  }

  function renderCart() {
    const state = Store.getState();
    const cart = getCurrentCart();
    const totals = Store.computeTotals(cart.items, cart.discountType, cart.discountValue, state.settings.vatPercent);

    // Channel buttons
    document.querySelectorAll('.ch-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.ch === ui.orderType);
    });

    // Context chip (Table vs Takeaway)
    const ctxChip = $('cart-table-chip');
    if (ui.orderType === 'DINE_IN') {
      const tName = getActiveTableName();
      ctxChip.className = 'table-selector-chip';
      ctxChip.innerHTML = tName ? `🪑 ${esc(tName)} ▾` : `🪑 Chọn bàn ▾`;
      ctxChip.onclick = () => switchView('tables');
    } else if (ui.orderType === 'DELIVERY') {
      ctxChip.className = 'table-selector-chip neutral';
      ctxChip.innerHTML = `🛵 Đơn Giao Hàng / App`;
      ctxChip.onclick = null;
    } else {
      ctxChip.className = 'table-selector-chip neutral';
      ctxChip.innerHTML = `🛍️ Khách Mang Đi`;
      ctxChip.onclick = null;
    }

    // Lock/unlock clear cart button for Staff
    const clearBtn = $('btn-cart-clear');
    if (clearBtn) {
      if (Store.isOwner()) {
        clearBtn.classList.remove('locked');
        clearBtn.innerHTML = '🗑 Xóa';
      } else {
        clearBtn.classList.add('locked');
        clearBtn.innerHTML = '🔒 Xóa';
      }
    }

    // Items list
    const listEl = $('cart-items');
    if (cart.items.length === 0) {
      listEl.innerHTML = `
        <div class="cart-empty">
          <div class="empty-ico">☕</div>
          <strong>Chưa có món nào</strong>
          <span>Chạm vào món bên trái để lên đơn.<br>Bấm dấu <b>+</b> trên món để thêm nhanh 1 chạm!</span>
        </div>`;
    } else {
      const anySent = cart.items.some((x) => (x.sentQty || 0) > 0);
      listEl.innerHTML = cart.items.map((it, idx) => {
        const lineTotal = it.unitPrice * it.qty;
        const sent = it.sentQty || 0;
        const pending = Math.max(0, it.qty - sent);
        const canCancelThis = Store.canModifyOrCancelItem(it);
        const canDecrement = canCancelThis || (it.qty > sent && !state.settings.strictNoItemCancel);
        let barStatusHtml = '';
        if (sent >= it.qty && sent > 0) {
          barStatusHtml = `<span class="mod-chip sent-chip">✓ Đã báo bar</span>`;
        } else if (sent > 0 && pending > 0) {
          barStatusHtml = `<span class="mod-chip new-chip">+${pending} mới chưa báo bar</span>`;
        } else if (anySent) {
          barStatusHtml = `<span class="mod-chip new-chip">Chưa báo bar</span>`;
        }
        const modHtml = (it.modifiers || []).map((m) => `<span class="mod-chip">${esc(m.shortLabel || m.name)}${m.price > 0 ? ' +' + (m.price / 1000) + 'k' : ''}</span>`).join('');
        const noteHtml = it.note ? `<span class="mod-chip note-chip">📝 ${esc(it.note)}</span>` : '';
        return `
          <div class="cart-item">
            <div class="ci-top">
              <span class="ci-name" data-edit="${idx}" title="${canCancelThis ? 'Chạm để sửa tùy chọn' : 'Chỉ Chủ quán mới được sửa/hủy món'}">${esc(it.name)}</span>
              <span class="ci-total">${Store.formatVnd(lineTotal)}</span>
            </div>
            ${modHtml || noteHtml || barStatusHtml ? `<div class="ci-mods">${barStatusHtml}${modHtml}${noteHtml}</div>` : ''}
            <div class="ci-bottom">
              <div class="ci-left-meta">
                <span class="ci-unit">${Store.formatVnd(it.unitPrice)} / ly</span>
                <button type="button" class="ci-note-btn ${it.note ? 'has-note' : ''}" data-note="${idx}" title="Thêm hoặc sửa ghi chú cho món này">📝 ${it.note ? 'Sửa ghi chú' : 'Ghi chú'}</button>
              </div>
              <div class="qty-stepper">
                <button class="qty-btn ${!canDecrement ? 'locked' : (it.qty <= 1 ? 'del' : '')}" data-dec="${idx}" title="${canDecrement ? 'Giảm / Xóa món' : 'Chỉ Chủ quán mới được hủy hoặc giảm món'}">${!canDecrement ? '🔒' : (it.qty <= 1 ? '🗑' : '−')}</button>
                <span class="qty-val">${it.qty}</span>
                <button class="qty-btn" data-inc="${idx}">+</button>
              </div>
            </div>
          </div>`;
      }).join('');

      listEl.querySelectorAll('[data-edit]').forEach((el) => {
        el.onclick = () => {
          const idx = Number(el.dataset.edit);
          const item = cart.items[idx];
          if (!Store.canModifyOrCancelItem(item)) {
            toast('🔒 Chỉ tài khoản Chủ quán mới được sửa/hủy món. Bấm nút "📝 Ghi chú" để ghi chú thêm cho pha chế!', 'warn');
            return;
          }
          const prod = state.products.find((p) => p.id === item.productId);
          if (prod) openModifierModal(prod, idx, item);
        };
      });
      listEl.querySelectorAll('[data-note]').forEach((el) => {
        el.onclick = () => openItemNoteModal(Number(el.dataset.note));
      });
      listEl.querySelectorAll('[data-inc]').forEach((el) => {
        el.onclick = () => {
          cart.items[Number(el.dataset.inc)].qty += 1;
          if (cart.provisionalPrintedAt) delete cart.provisionalPrintedAt;
          persistIfTable();
          renderAll();
        };
      });
      listEl.querySelectorAll('[data-dec]').forEach((el) => {
        el.onclick = () => {
          const idx = Number(el.dataset.dec);
          const item = cart.items[idx];
          const sent = item.sentQty || 0;
          const allowDec = Store.canModifyOrCancelItem(item) || (item.qty > sent && !state.settings.strictNoItemCancel);
          if (!allowDec) {
            toast('🔒 Nhân viên không có quyền hủy hoặc giảm món! Cần Chủ quán mở khóa.', 'warn');
            return;
          }
          if (item.qty <= 1) {
            if (sent > 0) {
              Store.addAudit('VOID_ITEM', `Chủ quán hủy món "${item.name}" (đã báo pha chế)`, getActiveTableName() || 'Mang đi');
            }
            cart.items.splice(idx, 1);
          } else {
            item.qty -= 1;
            if (sent > item.qty) {
              item.sentQty = item.qty;
              Store.addAudit('VOID_ITEM', `Chủ quán giảm 1 ly "${item.name}" (đã báo pha chế)`, getActiveTableName() || 'Mang đi');
            }
          }
          if (cart.provisionalPrintedAt) delete cart.provisionalPrintedAt;
          persistIfTable();
          renderAll();
        };
      });
    }

    // Summary rows
    $('sum-subtotal').textContent = Store.formatVnd(totals.subtotal);
    $('sum-cup-count').textContent = `${totals.cupCount} món`;

    const discRow = $('sum-discount-row');
    if (totals.discount > 0) {
      discRow.style.display = 'flex';
      $('sum-discount').textContent = '-' + Store.formatVnd(totals.discount);
    } else {
      discRow.style.display = 'none';
    }

    const vatRow = $('sum-vat-row');
    if (totals.vat > 0) {
      vatRow.style.display = 'flex';
      $('sum-vat-label').textContent = `VAT (${state.settings.vatPercent}%)`;
      $('sum-vat').textContent = Store.formatVnd(totals.vat);
    } else {
      vatRow.style.display = 'none';
    }

    $('sum-grand').textContent = Store.formatVnd(totals.total);

    // Pay-After Action Buttons (In báo pha chế + In tạm tính + Thanh toán)
    const barBtn = $('btn-print-bar');
    const provBtn = $('btn-print-provisional');
    const payBtn = $('btn-cart-pay');
    const hasItems = cart.items.length > 0;
    const unsentCups = cart.items.reduce((s, it) => s + Math.max(0, it.qty - (it.sentQty || 0)), 0);

    barBtn.disabled = !hasItems;
    provBtn.disabled = !hasItems;
    payBtn.disabled = !hasItems;

    if (!hasItems) {
      barBtn.innerHTML = '🔔 Báo pha chế';
    } else if (unsentCups > 0 && cart.items.some((x) => (x.sentQty || 0) > 0)) {
      barBtn.innerHTML = `🔔 Báo pha chế (+${unsentCups})`;
    } else if (unsentCups === 0) {
      barBtn.innerHTML = '🔔 In lại pha chế';
    } else {
      barBtn.innerHTML = `🔔 Báo pha chế (${unsentCups})`;
    }

    provBtn.innerHTML = cart.provisionalPrintedAt ? '🧾 In lại tạm tính' : '🧾 In tạm tính';
    payBtn.innerHTML = hasItems ? `💳 Thanh toán • ${Store.formatVnd(totals.total)}` : '💳 Thanh toán';

    // Mobile sticky order bar (Báo pha chế + Giỏ hàng)
    const mobileBar = $('mobile-cart-bar');
    if (mobileBar) {
      mobileBar.classList.toggle('has-items', hasItems && ui.view === 'pos' && !ui.mobileCartOpen);
      const mobBarBtn = $('mobile-btn-bar');
      if (mobBarBtn) {
        mobBarBtn.textContent = unsentCups > 0 ? `🔔 Báo pha chế (${unsentCups})` : '🔔 In lại bar';
      }
      $('mobile-cart-count').textContent = `🛒 ${totals.cupCount} món`;
      $('mobile-cart-total').textContent = `${Store.formatVnd(totals.total)} →`;
    }
  }

  // ==================== MODIFIER MODAL (SIZE / ĐƯỜNG / ĐÁ / TOPPING) ====================
  function openModifierModal(product, editIndex, existingItem) {
    const groups = Store.getState().modifierGroups;
    const selected = {};
    for (const gid of (product.modifierGroups || [])) {
      const g = groups.find((x) => x.id === gid);
      if (!g) continue;
      if (existingItem) {
        selected[gid] = (existingItem.modifiers || []).filter((m) => m.groupId === gid).map((m) => m.id);
      } else if (g.required) {
        const def = g.options.find((o) => o.isDefault) || g.options[0];
        selected[gid] = def ? [def.id] : [];
      } else {
        selected[gid] = [];
      }
    }

    ui.modModal = {
      product,
      editIndex,
      qty: existingItem ? existingItem.qty : 1,
      selected,
      note: existingItem ? (existingItem.note || '') : ''
    };
    renderModifierModal();
    $('modal-modifier').classList.add('open');
  }

  function renderModifierModal() {
    const m = ui.modModal;
    if (!m) return;
    const groups = Store.getState().modifierGroups;
    $('mod-modal-title').textContent = `${m.product.emoji || '☕'} ${m.product.name}`;

    let bodyHtml = '';
    for (const gid of (m.product.modifierGroups || [])) {
      const g = groups.find((x) => x.id === gid);
      if (!g) continue;
      const picked = m.selected[gid] || [];
      bodyHtml += `
        <div class="mod-group">
          <div class="mod-group-title">
            ${esc(g.name)}
            ${g.required
              ? '<span class="mod-group-req">Chọn 1</span>'
              : `<span class="mod-group-req" style="background:#F1F5F9;color:#475569">${g.type === 'single' ? 'Tùy chọn (bỏ qua = bình thường)' : 'Tùy chọn nhiều'}</span>`}
          </div>
          <div class="mod-options">
            ${g.options.map((opt) => {
              const isSel = picked.includes(opt.id);
              return `
                <button type="button" class="mod-opt-btn ${isSel ? 'selected' : ''}" data-gid="${g.id}" data-oid="${opt.id}">
                  <span>${esc(opt.name)}</span>
                  ${opt.price > 0 ? `<span class="opt-price">+${Store.formatVnd(opt.price)}</span>` : ''}
                </button>`;
            }).join('')}
          </div>
        </div>`;
    }

    const noteParts = (m.note || '').split(',').map((s) => s.trim()).filter(Boolean);
    bodyHtml += `
      <div class="field">
        <label>Ghi chú cho món này (chạm nhanh hoặc nhập tay)</label>
        <div class="quick-note-chips" style="margin-bottom:6px">
          ${QUICK_ITEM_NOTES.map((qn) => `<button type="button" class="quick-note-chip ${noteParts.includes(qn) ? 'active' : ''}" data-mod-qn="${esc(qn)}">${esc(qn)}</button>`).join('')}
        </div>
        <input id="mod-note-input" type="text" placeholder="VD: Không ống hút, ít ngọt hơn nữa, để đá riêng..." value="${esc(m.note)}">
      </div>`;

    $('mod-modal-body').innerHTML = bodyHtml;

    $('mod-modal-body').querySelectorAll('.mod-opt-btn').forEach((btn) => {
      btn.onclick = () => {
        const gid = btn.dataset.gid;
        const oid = btn.dataset.oid;
        const g = groups.find((x) => x.id === gid);
        if (!g) return;
        const arr = m.selected[gid] || [];
        if (g.type === 'single') {
          if (!g.required && arr.includes(oid)) {
            m.selected[gid] = [];
          } else {
            m.selected[gid] = [oid];
          }
        } else {
          const i = arr.indexOf(oid);
          if (i >= 0) arr.splice(i, 1);
          else arr.push(oid);
          m.selected[gid] = arr;
        }
        renderModifierModal();
      };
    });

    $('mod-modal-body').querySelectorAll('[data-mod-qn]').forEach((btn) => {
      btn.onclick = () => {
        const tag = btn.dataset.modQn;
        const parts = (m.note || '').split(',').map((s) => s.trim()).filter(Boolean);
        const i = parts.indexOf(tag);
        if (i >= 0) parts.splice(i, 1);
        else parts.push(tag);
        m.note = parts.join(', ');
        renderModifierModal();
      };
    });

    $('mod-note-input').oninput = (e) => { m.note = e.target.value; };
    $('mod-qty-val').textContent = m.qty;

    // Compute dynamic price
    let modSum = 0;
    for (const gid of Object.keys(m.selected)) {
      const g = groups.find((x) => x.id === gid);
      if (!g) continue;
      for (const oid of m.selected[gid]) {
        const opt = g.options.find((o) => o.id === oid);
        if (opt) modSum += opt.price;
      }
    }
    const total = (m.product.price + modSum) * m.qty;
    $('mod-confirm-btn').textContent = `${m.editIndex >= 0 ? 'Cập nhật' : 'Thêm vào đơn'} • ${Store.formatVnd(total)}`;
  }

  function confirmModifierModal(alsoSendToBar) {
    const m = ui.modModal;
    if (!m) return;
    const groups = Store.getState().modifierGroups;
    const modifiers = [];
    for (const gid of (m.product.modifierGroups || [])) {
      const g = groups.find((x) => x.id === gid);
      if (!g) continue;
      for (const oid of (m.selected[gid] || [])) {
        const opt = g.options.find((o) => o.id === oid);
        if (opt) {
          modifiers.push({ groupId: g.id, id: opt.id, name: opt.name, shortLabel: opt.shortLabel, price: opt.price });
        }
      }
    }
    addItemToCart(m.product, modifiers, m.qty, m.note, m.editIndex);
    $('modal-modifier').classList.remove('open');
    ui.modModal = null;
    if (alsoSendToBar) {
      sendOrderToBar();
    }
  }

  function sendOrderToBar() {
    const state = Store.getState();
    const cart = getCurrentCart();
    if (!cart.items.length) return;

    const hadSentBefore = cart.items.some((it) => (it.sentQty || 0) > 0);
    const unsentItems = [];
    for (const it of cart.items) {
      const diff = Math.max(0, it.qty - (it.sentQty || 0));
      if (diff > 0) {
        unsentItems.push({ ...it, qty: diff });
      }
    }

    const itemsToPrint = unsentItems.length > 0 ? unsentItems : cart.items;
    const isAddon = hadSentBefore && unsentItems.length > 0;
    const isReprint = hadSentBefore && unsentItems.length === 0;
    const cupCount = itemsToPrint.reduce((s, it) => s + it.qty, 0);

    for (const it of cart.items) {
      it.sentQty = it.qty;
    }
    persistIfTable();
    renderAll();

    const labelNo = ui.orderType === 'DINE_IN'
      ? (getActiveTableName() || 'TẠI BÀN')
      : (ui.orderType === 'DELIVERY' ? 'GIAO HÀNG' : 'MANG ĐI');

    const barOrderPayload = {
      displayNo: labelNo,
      orderType: ui.orderType,
      tableName: getActiveTableName(),
      cashierName: state.settings.cashierName,
      items: itemsToPrint,
      cupCount,
      createdAt: Date.now()
    };

    if (Cloud && Cloud.shouldRoutePrintRemotely()) {
      Cloud.enqueueRemotePrint('BAR_TICKET', barOrderPayload, { isAddon, isReprint }).then((ok) => {
        toast(ok ? `📡 Đã gửi lệnh Báo pha chế (${cupCount} ly) về máy POS tại quầy!` : '⚠️ Không gửi được lệnh in Cloud — đang in trực tiếp', ok ? 'success' : 'warn');
        if (!ok) Printer.printBarTicket(barOrderPayload, state.settings, { isAddon, isReprint });
      });
      return;
    }

    toast(
      isAddon
        ? `Đã báo pha chế thêm (${cupCount} ly mới)!`
        : (isReprint ? `Đang in lại phiếu báo pha chế (${cupCount} ly)` : `Đã báo quầy pha chế (${cupCount} ly)!`),
      'success'
    );

    Printer.printBarTicket(barOrderPayload, state.settings, { isAddon, isReprint });
  }

  // ==================== PER-ITEM NOTE MODAL (WORKS FOR ALL ITEMS & ROLES) ====================
  let activeNoteItemIndex = -1;

  function openItemNoteModal(idx) {
    const cart = getCurrentCart();
    const item = cart.items[idx];
    if (!item) return;
    activeNoteItemIndex = idx;
    $('item-note-title').textContent = `📝 Ghi chú: ${item.name}`;
    $('item-note-input').value = item.note || '';
    renderItemNoteChips();
    $('modal-item-note').classList.add('open');
  }

  function renderItemNoteChips() {
    const curVal = $('item-note-input').value || '';
    const parts = curVal.split(',').map((s) => s.trim()).filter(Boolean);
    const box = $('item-note-chips');
    box.innerHTML = QUICK_ITEM_NOTES.map((qn) =>
      `<button type="button" class="quick-note-chip ${parts.includes(qn) ? 'active' : ''}" data-iqn="${esc(qn)}">${esc(qn)}</button>`
    ).join('');
    box.querySelectorAll('[data-iqn]').forEach((b) => {
      b.onclick = () => {
        const tag = b.dataset.iqn;
        const arr = ($('item-note-input').value || '').split(',').map((s) => s.trim()).filter(Boolean);
        const i = arr.indexOf(tag);
        if (i >= 0) arr.splice(i, 1);
        else arr.push(tag);
        $('item-note-input').value = arr.join(', ');
        renderItemNoteChips();
      };
    });
  }

  // ==================== CHECKOUT MODAL (CASH + OFFLINE VIETQR) ====================
  function buildQuickCashOptions(total) {
    const set = new Set([total]);
    const denoms = [50000, 100000, 200000, 500000];
    const round10k = Math.ceil(total / 10000) * 10000;
    if (round10k > total) set.add(round10k);
    const round50k = Math.ceil(total / 50000) * 50000;
    if (round50k > total) set.add(round50k);
    for (const d of denoms) if (d >= total) set.add(d);
    return Array.from(set).sort((a, b) => a - b).slice(0, 6);
  }

  function openCheckoutModal() {
    const state = Store.getState();
    const cart = getCurrentCart();
    if (cart.items.length === 0) return;
    const totals = Store.computeTotals(cart.items, cart.discountType, cart.discountValue, state.settings.vatPercent);
    const nextSeq = ((state.dailySeq && state.dailySeq.date === Store.todayKey()) ? state.dailySeq.seq : 0) + 1;
    const seqStr = String(nextSeq).padStart(3, '0');
    const compactDate = Store.todayKey().replace(/-/g, '').slice(4);

    ui.checkout = {
      method: 'CASH',
      totals,
      receivedCash: totals.total,
      transferCode: 'CF' + compactDate + seqStr,
      previewNo: '#' + seqStr
    };

    renderCheckoutModal();
    $('modal-checkout').classList.add('open');
  }

  function renderCheckoutModal() {
    const ck = ui.checkout;
    if (!ck) return;
    const state = Store.getState();
    const { totals } = ck;

    $('ck-order-label').textContent = `Đơn ${ck.previewNo} • ${totals.cupCount} món`;
    $('ck-total-display').textContent = Store.formatVnd(totals.total);

    document.querySelectorAll('.pay-method-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.method === ck.method);
    });

    $('ck-cash-section').style.display = ck.method === 'CASH' ? 'flex' : 'none';
    $('ck-qr-section').style.display = ck.method === 'VIETQR' ? 'flex' : 'none';
    $('ck-card-section').style.display = ck.method === 'CARD' ? 'block' : 'none';

    if (ck.method === 'CASH') {
      const chips = buildQuickCashOptions(totals.total);
      $('ck-cash-chips').innerHTML = chips.map((amt, i) => `
        <button type="button" class="cash-chip ${ck.receivedCash === amt ? 'active' : ''}" data-amt="${amt}">
          ${i === 0 ? 'Đủ ' : ''}${Store.formatVnd(amt)}
        </button>`).join('');
      $('ck-cash-chips').querySelectorAll('.cash-chip').forEach((btn) => {
        btn.onclick = () => {
          ck.receivedCash = Number(btn.dataset.amt);
          $('ck-cash-input').value = ck.receivedCash;
          renderCheckoutModal();
        };
      });
      if (document.activeElement !== $('ck-cash-input')) {
        $('ck-cash-input').value = ck.receivedCash;
      }
      const change = ck.receivedCash - totals.total;
      $('ck-change-val').textContent = change >= 0 ? Store.formatVnd(change) : 'Thiếu ' + Store.formatVnd(-change);
      $('ck-change-val').style.color = change >= 0 ? '#047857' : '#DC2626';
      $('ck-confirm-btn').disabled = change < 0;
      $('ck-confirm-btn').textContent = '✅ Hoàn tất & Thu tiền mặt';

      syncCustomerDisplayCart();
    } else if (ck.method === 'VIETQR') {
      $('ck-confirm-btn').disabled = false;
      $('ck-confirm-btn').textContent = '✅ Đã nhận tiền VietQR — Hoàn tất';

      const vq = state.settings.vietqr;
      const payload = QR.buildVietQrPayload({
        bankBin: vq.bankBin,
        accountNo: vq.accountNo,
        amountVnd: totals.total,
        description: ck.transferCode
      });
      const canvas = $('ck-vietqr-canvas');
      QR.renderQrToCanvas(canvas, payload, 220);
      $('ck-qr-bank').textContent = `${vq.bankName || 'Ngân hàng'} • STK: ${vq.accountNo || '(Chưa cài đặt)'}`;
      $('ck-qr-owner').textContent = `${vq.accountName || ''} • Nội dung: ${ck.transferCode}`;

      // Broadcast VietQR directly to Customer Secondary Display!
      Store.broadcastCustomerDisplay({
        mode: 'VIETQR',
        qrPayload: payload,
        amountVnd: totals.total,
        bankName: vq.bankName,
        accountNo: vq.accountNo,
        accountName: vq.accountName,
        transferCode: ck.transferCode,
        orderNo: ck.previewNo
      });
    } else {
      $('ck-confirm-btn').disabled = false;
      $('ck-confirm-btn').textContent = '✅ Xác nhận đã quẹt thẻ / Ví';
    }
  }

  function completeCheckout() {
    const ck = ui.checkout;
    if (!ck) return;
    const state = Store.getState();
    const cart = getCurrentCart();

    const order = Store.finalizeOrder({
      items: cart.items,
      discountType: cart.discountType,
      discountValue: cart.discountValue,
      orderType: ui.orderType,
      tableId: ui.orderType === 'DINE_IN' ? ui.activeTableId : null,
      tableName: ui.orderType === 'DINE_IN' ? getActiveTableName() : null,
      paymentMethod: ck.method,
      receivedCash: ck.receivedCash
    });

    // Clear active cart (stay on DINE_IN by default for pay-after dine-in cafes)
    if (ui.orderType === 'DINE_IN') {
      const nextFree = state.tables.find((t) => !state.tableCarts[t.id]) || state.tables[0];
      ui.activeTableId = nextFree ? nextFree.id : null;
      ui.orderType = 'DINE_IN';
    } else {
      ui.cart = { items: [], discountType: 'none', discountValue: 0, note: '' };
    }
    ui.mobileCartOpen = false;
    $('pos-cart-pane').classList.remove('mobile-open');

    // Notify Customer Display Thank You screen
    Store.broadcastCustomerDisplay({
      mode: 'THANKS',
      orderNo: order.displayNo,
      total: order.total,
      changeVnd: order.paymentMethod === 'CASH' ? order.changeVnd : 0
    });
    setTimeout(() => {
      if (getCurrentCart().items.length === 0) {
        Store.broadcastCustomerDisplay({ mode: 'IDLE' });
      }
    }, 6000);

    $('modal-checkout').classList.remove('open');
    ui.checkout = null;
    ui.lastPaidOrder = order;

    openOrderSuccessModal(order);
    renderAll();

    // Auto-print bill immediately on Cash / VietQR / Card checkout (no extra tap needed!)
    if (state.settings.autoPrintBill !== false) {
      if (Cloud && Cloud.shouldRoutePrintRemotely()) {
        Cloud.enqueueRemotePrint('RECEIPT', order, {}).then((ok) => {
          toast(ok ? `✅ ${order.displayNo} đã thanh toán & gửi lệnh in về máy POS tại quầy!` : `✅ ${order.displayNo} đã thanh toán!`, 'success');
        });
      } else {
        toast(`✅ ${order.displayNo} đã thanh toán — Đang tự động in hóa đơn!`, 'success');
        Printer.printOrderReceipt(order, state.settings);
      }
    } else {
      toast(`✅ ${order.displayNo} đã thanh toán thành công!`, 'success');
    }
  }

  function openOrderSuccessModal(order) {
    $('suc-order-no').textContent = `${order.displayNo} — Đã thanh toán ${Store.formatVnd(order.total)}`;
    $('suc-change-note').textContent = order.paymentMethod === 'CASH'
      ? `Tiền thối cho khách: ${Store.formatVnd(order.changeVnd)}`
      : `Thanh toán qua ${order.paymentMethod === 'VIETQR' ? 'Chuyển khoản VietQR' : 'Thẻ / Ví điện tử'}`;
    $('modal-success').classList.add('open');
  }

  // ==================== TABLES FLOOR PLAN VIEW ====================
  function renderTablesView() {
    const state = Store.getState();
    const container = $('tables-container');
    const areas = [...new Set(state.tables.map((t) => t.area))];

    container.innerHTML = areas.map((area) => {
      const tables = state.tables.filter((t) => t.area === area);
      return `
        <div class="area-section">
          <div class="area-title">${esc(area)}</div>
          <div class="table-grid">
            ${tables.map((t) => {
              const tc = state.tableCarts[t.id];
              const busy = tc && tc.items && tc.items.length > 0;
              const isBilling = busy && Boolean(tc.provisionalPrintedAt);
              const totals = busy ? Store.computeTotals(tc.items, tc.discountType, tc.discountValue, state.settings.vatPercent) : null;
              const mins = busy && tc.openedAt ? Math.max(1, Math.round((Date.now() - tc.openedAt) / 60000)) : 0;
              const statusClass = !busy ? 'free' : (isBilling ? 'billing' : 'busy');
              const statusText = !busy ? 'Trống' : (isBilling ? 'Chờ thanh toán' : 'Có khách');
              return `
                <div class="table-card ${busy ? (isBilling ? 'billing' : 'occupied') : ''}" data-tid="${t.id}">
                  <div class="table-card-top">
                    <span class="table-name">${esc(t.name)}</span>
                    <span class="table-status ${statusClass}">${statusText}</span>
                  </div>
                  ${busy ? `
                    <div class="table-meta">${totals.cupCount} món • Ngồi ${mins} phút</div>
                    <div class="table-total">${Store.formatVnd(totals.total)}</div>
                  ` : `<div class="table-meta" style="margin-top:auto">Chạm để mở bàn</div>`}
                </div>`;
            }).join('')}
          </div>
        </div>`;
    }).join('');

    container.querySelectorAll('.table-card').forEach((card) => {
      card.onclick = () => {
        ui.orderType = 'DINE_IN';
        ui.activeTableId = card.dataset.tid;
        switchView('pos');
        toast(`Đang phục vụ ${getActiveTableName()}`);
      };
    });
  }

  // ==================== ORDERS HISTORY & AUDIT VIEW ====================
  function renderOrdersView() {
    const state = Store.getState();
    const q = stripAccent(($('orders-search') && $('orders-search').value) || '');
    const list = state.orders.filter((o) => {
      if (!q) return true;
      return stripAccent(o.displayNo).includes(q) || stripAccent(o.tableName || '').includes(q) ||
        o.items.some((i) => stripAccent(i.name).includes(q));
    });

    const tbody = $('orders-tbody');
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:32px;color:var(--text-muted)">Chưa có đơn hàng nào.</td></tr>`;
    } else {
      tbody.innerHTML = list.slice(0, 100).map((o) => {
        const dt = new Date(o.createdAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
        const summary = o.items.map((i) => `${i.qty}x ${i.shortName || i.name}`).join(', ');
        return `
          <tr>
            <td><strong>${esc(o.displayNo)}</strong></td>
            <td>${dt}</td>
            <td>${o.orderType === 'DINE_IN' ? `🪑 ${esc(o.tableName || 'Tại bàn')}` : (o.orderType === 'DELIVERY' ? '🛵 Giao hàng' : '🛍️ Mang đi')}</td>
            <td style="max-width:260px">${esc(summary)}</td>
            <td><strong>${Store.formatVnd(o.total)}</strong><br><span class="pill ${o.paymentMethod === 'VIETQR' ? 'pill-qr' : 'pill-cash'}">${o.paymentMethod === 'VIETQR' ? 'VietQR' : (o.paymentMethod === 'CARD' ? 'Thẻ/Ví' : 'Tiền mặt')}</span></td>
            <td><span class="pill ${o.status === 'PAID' ? 'pill-paid' : 'pill-void'}">${o.status === 'PAID' ? 'Hoàn tất' : 'Đã hủy'}</span></td>
            <td>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="btn btn-secondary btn-sm" data-reprint="${o.id}">🖨 Bill</button>
                <button class="btn btn-secondary btn-sm" data-resticker="${o.id}">🏷 Tem</button>
                ${o.status === 'PAID' ? (Store.isOwner()
                  ? `<button class="btn btn-warning btn-sm" data-void="${o.id}">✖ Hủy</button>`
                  : `<span class="pill pill-cash" title="Chỉ tài khoản Chủ quán mới được hủy đơn">🔒 Chủ quán</span>`) : ''}
              </div>
            </td>
          </tr>`;
      }).join('');

      tbody.querySelectorAll('[data-reprint]').forEach((b) => {
        b.onclick = () => {
          const ord = state.orders.find((x) => x.id === b.dataset.reprint);
          if (ord) Printer.printOrderReceipt(ord, state.settings);
        };
      });
      tbody.querySelectorAll('[data-resticker]').forEach((b) => {
        b.onclick = () => {
          const ord = state.orders.find((x) => x.id === b.dataset.resticker);
          if (ord) Printer.printCupStickers(ord);
        };
      });
      tbody.querySelectorAll('[data-void]').forEach((b) => {
        b.onclick = () => openVoidModal(b.dataset.void);
      });
    }

    // Audit Log snippet
    const auditEl = $('audit-tbody');
    if (auditEl) {
      auditEl.innerHTML = state.auditLogs.slice(0, 20).map((a) => `
        <tr>
          <td>${new Date(a.at).toLocaleString('vi-VN')}</td>
          <td><strong>${esc(a.action)}</strong></td>
          <td>${esc(a.orderCode || '—')}</td>
          <td>${esc(a.staff)}</td>
          <td>${esc(a.reason)}</td>
        </tr>`).join('') || `<tr><td colspan="5" style="text-align:center;color:var(--text-muted)">Chưa có ghi nhận kiểm soát.</td></tr>`;
    }
  }

  function openVoidModal(orderId) {
    if (!Store.isOwner()) {
      toast('🔒 Chỉ tài khoản Chủ quán mới có quyền hủy đơn hàng!', 'warn');
      return;
    }
    $('void-order-id').value = orderId;
    $('void-reason').value = '';
    $('void-pin').value = '';
    $('modal-void').classList.add('open');
  }

  // ==================== MENU MANAGEMENT VIEW ====================
  function renderMenuManageView() {
    const state = Store.getState();
    const owner = Store.isOwner();
    const addBtn = $('btn-add-product');
    if (addBtn) addBtn.style.display = owner ? 'inline-flex' : 'none';
    const tbody = $('menu-tbody');
    tbody.innerHTML = state.products.map((p) => {
      const cat = state.categories.find((c) => c.id === p.categoryId);
      return `
        <tr>
          <td style="font-size:22px">${p.emoji || '☕'}</td>
          <td><strong>${esc(p.name)}</strong><div style="font-size:12px;color:var(--text-muted)">Tem ly: ${esc(p.shortName || p.name)}</div></td>
          <td>${cat ? `${cat.icon} ${esc(cat.name)}` : '—'}</td>
          <td><strong>${Store.formatVnd(p.price)}</strong></td>
          <td>${p.hasModifiers ? 'Size / Đường / Đá / Topping' : 'Món 1 chạm'}</td>
          <td>
            <button class="btn btn-sm ${p.available ? 'btn-success' : 'btn-warning'}" data-toggle-avail="${p.id}">
              ${p.available ? '✓ Đang bán' : '✕ Đang hết'}
            </button>
          </td>
          <td>
            ${owner ? `
              <div style="display:flex;gap:6px">
                <button class="btn btn-secondary btn-sm" data-edit-prod="${p.id}">✎ Sửa</button>
                <button class="btn btn-secondary btn-sm" style="color:var(--danger)" data-del-prod="${p.id}">🗑</button>
              </div>` : `<span class="pill pill-cash">🔒 Chủ quán</span>`}
          </td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-toggle-avail]').forEach((b) => {
      b.onclick = () => {
        const p = state.products.find((x) => x.id === b.dataset.toggleAvail);
        if (p) {
          p.available = !p.available;
          Store.saveState();
          renderAll();
          toast(`${p.name}: ${p.available ? 'Đã mở bán lại' : 'Đã đánh dấu hết món'}`);
        }
      };
    });
    tbody.querySelectorAll('[data-edit-prod]').forEach((b) => {
      b.onclick = () => openProductModal(b.dataset.editProd);
    });
    tbody.querySelectorAll('[data-del-prod]').forEach((b) => {
      b.onclick = () => {
        const idx = state.products.findIndex((x) => x.id === b.dataset.delProd);
        if (idx >= 0 && confirm(`Xóa món "${state.products[idx].name}" khỏi thực đơn?`)) {
          state.products.splice(idx, 1);
          Store.saveState();
          renderAll();
          toast('Đã xóa món');
        }
      };
    });
  }

  function openProductModal(prodId) {
    const state = Store.getState();
    const p = prodId ? state.products.find((x) => x.id === prodId) : null;
    $('prod-modal-title').textContent = p ? 'Chỉnh sửa món' : 'Thêm món mới';
    $('pm-id').value = p ? p.id : '';
    $('pm-name').value = p ? p.name : '';
    $('pm-short').value = p ? (p.shortName || '') : '';
    $('pm-price').value = p ? p.price : 35000;
    $('pm-emoji').value = p ? (p.emoji || '☕') : '☕';
    $('pm-has-mod').checked = p ? p.hasModifiers : true;
    $('pm-cat').innerHTML = state.categories.map((c) => `<option value="${c.id}" ${p && p.categoryId === c.id ? 'selected' : ''}>${c.icon} ${esc(c.name)}</option>`).join('');
    $('modal-product').classList.add('open');
  }

  // ==================== REPORTS & SHIFT VIEW ====================
  function renderReportsView() {
    const state = Store.getState();
    const today = Store.todayKey();
    const todayPaid = state.orders.filter((o) => {
      const d = new Date(o.createdAt);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return k === today && o.status === 'PAID';
    });

    const revToday = todayPaid.reduce((s, o) => s + o.total, 0);
    const cashToday = todayPaid.filter((o) => o.paymentMethod === 'CASH').reduce((s, o) => s + o.total, 0);
    const qrToday = todayPaid.filter((o) => o.paymentMethod === 'VIETQR').reduce((s, o) => s + o.total, 0);
    const avgOrder = todayPaid.length ? Math.round(revToday / todayPaid.length) : 0;

    $('rep-rev-today').textContent = Store.formatVnd(revToday);
    $('rep-orders-today').textContent = `${todayPaid.length} đơn • TB ${Store.formatVnd(avgOrder)}/đơn`;
    $('rep-cash-today').textContent = Store.formatVnd(cashToday);
    $('rep-qr-today').textContent = Store.formatVnd(qrToday);

    // Top products today
    const prodMap = {};
    for (const o of todayPaid) {
      for (const it of o.items) {
        if (!prodMap[it.name]) prodMap[it.name] = { name: it.name, qty: 0, rev: 0 };
        prodMap[it.name].qty += it.qty;
        prodMap[it.name].rev += it.unitPrice * it.qty;
      }
    }
    const topList = Object.values(prodMap).sort((a, b) => b.qty - a.qty).slice(0, 8);
    $('rep-top-drinks').innerHTML = topList.length
      ? topList.map((x, idx) => `
          <tr>
            <td><strong>#${idx + 1}</strong></td>
            <td><strong>${esc(x.name)}</strong></td>
            <td>${x.qty} ly</td>
            <td><strong>${Store.formatVnd(x.rev)}</strong></td>
          </tr>`).join('')
      : `<tr><td colspan="4" style="text-align:center;color:var(--text-muted)">Chưa có giao dịch hôm nay.</td></tr>`;

    // Active Shift Card
    const shBox = $('shift-panel-content');
    const summary = Store.getShiftSummary();
    if (!summary) {
      shBox.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px">
          <div>
            <strong>Chưa có ca thu ngân nào đang mở</strong>
            <div style="color:var(--text-muted);font-size:13px">Mở ca đầu ngày để theo dõi tiền đầu ca, thu/chi và đối soát két tiền cuối ca.</div>
          </div>
          <button class="btn btn-primary" id="btn-open-shift-inline">🟢 Mở ca mới ngay</button>
        </div>`;
      $('btn-open-shift-inline').onclick = openShiftModal;
    } else {
      shBox.innerHTML = `
        <div class="stats-grid" style="margin-bottom:14px">
          <div class="stat-card"><div class="stat-label">Thu ngân / Giờ mở</div><div style="font-weight:800;margin-top:6px">${esc(summary.shift.cashierName)}</div><div class="stat-sub">${new Date(summary.shift.openedAt).toLocaleTimeString('vi-VN')}</div></div>
          <div class="stat-card"><div class="stat-label">Tiền đầu ca</div><div class="stat-value" style="font-size:20px">${Store.formatVnd(summary.shift.openingFloat)}</div></div>
          <div class="stat-card"><div class="stat-label">Doanh thu ca (${summary.orderCount} đơn)</div><div class="stat-value blue" style="font-size:20px">${Store.formatVnd(summary.totalRevenue)}</div><div class="stat-sub">TM: ${Store.formatVnd(summary.cashSales)} • QR: ${Store.formatVnd(summary.qrSales)}</div></div>
          <div class="stat-card"><div class="stat-label">Tiền mặt kỳ vọng trong két</div><div class="stat-value green" style="font-size:20px">${Store.formatVnd(summary.expectedCash)}</div><div class="stat-sub">Thu +${Store.formatVnd(summary.cashIn)} • Chi -${Store.formatVnd(summary.cashOut)}</div></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-secondary btn-sm" id="btn-shift-cash-move">💵 Thu / Chi đột xuất</button>
          <button class="btn btn-secondary btn-sm" id="btn-shift-xreport">🖨 In báo cáo tạm (X-Report)</button>
          <button class="btn btn-danger btn-sm" id="btn-shift-close">🔒 Chốt ca & Kiểm két (Z-Report)</button>
        </div>`;
      $('btn-shift-cash-move').onclick = () => {
        const type = confirm('Bấm OK để CHI TIỀN (mua đá, sữa...). Bấm Cancel để THU THÊM (nạp tiền lẻ).') ? 'OUT' : 'IN';
        const amt = prompt(`Nhập số tiền (VND) cần ${type === 'OUT' ? 'CHI' : 'THU THÊM'}:`, '50000');
        if (!amt) return;
        const note = prompt('Lý do:', type === 'OUT' ? 'Mua đá bi / nguyên liệu' : 'Nạp thêm tiền lẻ thối khách') || '';
        Store.addShiftCashMove(type, Number(amt.replace(/\D/g, '')), note);
        renderAll();
        toast('Đã ghi nhận thu/chi trong ca', 'success');
      };
      $('btn-shift-xreport').onclick = () => {
        Printer.printShiftReport({
          ...summary.shift,
          ...summary,
          closedAt: Date.now()
        }, state.settings);
      };
      $('btn-shift-close').onclick = () => {
        const counted = prompt(`Tiền mặt kỳ vọng trong két: ${Store.formatVnd(summary.expectedCash)}\nNhập số tiền THỰC ĐẾM (VND):`, String(summary.expectedCash));
        if (counted === null) return;
        const note = prompt('Ghi chú bàn giao ca (tùy chọn):', '') || '';
        const closed = Store.closeShift(Number(counted.replace(/\D/g, '')), note);
        renderAll();
        toast(`Đã chốt ca! Chênh lệch: ${Store.formatVnd(closed.variance)}`, 'success');
        if (confirm('Bạn có muốn in phiếu chốt ca (Z-Report) không?')) {
          Printer.printShiftReport(closed, state.settings);
        }
      };
    }
  }

  function openShiftModal() {
    const state = Store.getState();
    if (state.activeShift) {
      switchView('reports');
      return;
    }
    $('sh-cashier').value = state.settings.cashierName || 'Thu ngân 01';
    $('sh-float').value = '500000';
    $('modal-shift').classList.add('open');
  }

  // ==================== SETTINGS VIEW ====================
  function renderSettingsView() {
    const owner = Store.isOwner();
    $('settings-lock-screen').style.display = owner ? 'none' : 'flex';
    $('settings-owner-content').style.display = owner ? 'flex' : 'none';
    if (!owner) return;

    const state = Store.getState();
    const s = state.settings;
    $('set-store-name').value = s.storeName;
    $('set-store-addr').value = s.storeAddress;
    $('set-store-phone').value = s.storePhone;
    $('set-wifi').value = s.wifiPass;
    $('set-footer').value = s.receiptFooter;
    $('set-cashier').value = s.cashierName;
    $('set-pin').value = s.managerPin;
    $('set-strict-cancel').value = s.strictNoItemCancel === false ? 'false' : 'true';
    $('set-staff-list').value = (state.staffList || []).join(', ');
    const rec = s.recovery || {};
    $('set-recovery-code').textContent = rec.code || '—';
    $('set-rec-question').value = rec.question || '';
    $('set-rec-answer').value = rec.answer || '';
    $('set-rec-email').value = rec.ownerEmail || '';
    $('set-vat').value = String(s.vatPercent);
    $('set-paper').value = s.paperWidth;
    $('set-print-mode').value = s.printMode;
    if ($('set-auto-print')) $('set-auto-print').checked = s.autoPrintBill !== false;

    const bankSel = $('set-bank-bin');
    bankSel.innerHTML = QR.VN_BANKS.map((b) => `<option value="${b.bin}" ${s.vietqr.bankBin === b.bin ? 'selected' : ''}>${b.code} — ${b.name} (${b.bin})</option>`).join('');
    $('set-acc-no').value = s.vietqr.accountNo;
    $('set-acc-name').value = s.vietqr.accountName;

    // Cloud Sync fields (Synology NAS + Supabase + Firebase)
    const cl = s.cloud || {};
    $('set-cloud-enabled').checked = Boolean(cl.enabled);
    $('set-cloud-store').value = cl.storeId || 'quan-cafe-01';
    $('set-cloud-primary').value = cl.primary || 'nas';
    $('set-cloud-dual').checked = cl.dualWrite !== false;
    $('set-nas-url').value = cl.nasUrl || '';
    $('set-nas-secret').value = cl.nasSecret || '';
    $('set-sb-url').value = cl.supabaseUrl || '';
    $('set-sb-key').value = cl.supabaseKey || '';
    $('set-fb-url').value = cl.firebaseUrl || '';
    $('set-fb-secret').value = cl.firebaseSecret || '';
    if (Cloud) {
      const dev = Cloud.getDeviceCfg();
      $('set-dev-print-station').checked = Boolean(dev.isPrintStation);
      $('set-dev-remote-print').checked = dev.remotePrintEnabled !== false;
    }

    renderSettingsQrPreview();
  }

  // ==================== ROLE SWITCH & OWNER PIN NUMPAD MODAL ====================
  let pinBuffer = '';
  let roleModalMode = 'pin'; // 'pin' | 'forgot'
  let forgotMethod = 'code'; // 'code' | 'question'

  function openRoleModal() {
    pinBuffer = '';
    roleModalMode = 'pin';
    forgotMethod = 'code';
    renderRoleModal();
    $('modal-role').classList.add('open');
  }

  function renderRoleModal() {
    const state = Store.getState();
    const user = Store.getCurrentUser();
    const owner = Store.isOwner();
    const body = $('role-modal-body');

    if (owner) {
      $('role-modal-title').textContent = '👑 Tài khoản Chủ quán đang mở';
      const staffArr = state.staffList && state.staffList.length ? state.staffList : ['Nhân viên ca sáng', 'Nhân viên ca chiều'];
      body.innerHTML = `
        <div style="padding:12px 14px;border-radius:12px;background:#F5F3FF;border:1px solid #DDD6FE;font-size:13px;color:#5B21B6">
          <strong>Quyền hiện tại: Chủ quán (Toàn quyền)</strong><br>
          Chọn một tài khoản Nhân viên bên dưới để <b>khóa quyền hủy món, hủy đơn và cài đặt</b> trước khi giao máy POS.
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${staffArr.map((name) => `
            <button type="button" class="staff-pick-btn" data-pick-staff="${esc(name)}">
              <span>👤 ${esc(name)}</span>
              <span class="pill pill-cash">🔒 Khóa hủy món/đơn</span>
            </button>`).join('')}
        </div>
        <div style="display:flex;gap:8px;margin-top:4px">
          <input id="custom-staff-name" type="text" placeholder="Hoặc nhập tên nhân viên khác..." style="flex:1;height:44px;padding:0 12px;border-radius:10px;border:1.5px solid var(--border)" />
          <button class="btn btn-primary btn-sm" style="height:44px" id="btn-pick-custom-staff">Giao máy</button>
        </div>`;

      body.querySelectorAll('[data-pick-staff]').forEach((b) => {
        b.onclick = () => {
          Store.switchToStaff(b.dataset.pickStaff);
          $('modal-role').classList.remove('open');
          renderAll();
          toast(`🔒 Đã chuyển sang ${b.dataset.pickStaff} (đã khóa hủy món & hủy đơn)`, 'success');
        };
      });
      $('btn-pick-custom-staff').onclick = () => {
        const nm = $('custom-staff-name').value.trim();
        if (!nm) { toast('Nhập tên nhân viên trước nhé!', 'warn'); return; }
        Store.switchToStaff(nm);
        $('modal-role').classList.remove('open');
        renderAll();
        toast(`🔒 Đã chuyển sang ${nm} (đã khóa hủy món & hủy đơn)`, 'success');
      };
    } else if (roleModalMode === 'forgot') {
      $('role-modal-title').textContent = '🔑 Khôi phục Mã PIN Chủ quán';
      const rec = state.settings.recovery || {};
      const hasQuestion = Boolean(rec.answer && rec.answer.trim());
      body.innerHTML = `
        <div style="font-size:13px;color:var(--text-muted);background:var(--surface-soft);padding:10px 12px;border-radius:12px;border:1px solid var(--border)">
          Dùng <strong>Mã Khôi Phục Khẩn Cấp</strong> (đã lưu trong ví/email khi cài đặt)${hasQuestion ? ' hoặc trả lời <strong>Câu hỏi bảo mật</strong>' : ''} để đặt lại mã PIN Chủ quán mới. (Sai 5 lần sẽ tạm khóa 60 giây).
        </div>
        ${hasQuestion ? `
          <div class="channel-segment" style="grid-template-columns:1fr 1fr">
            <button type="button" class="ch-btn ${forgotMethod === 'code' ? 'active' : ''}" data-fmethod="code">🔑 Mã khôi phục</button>
            <button type="button" class="ch-btn ${forgotMethod === 'question' ? 'active' : ''}" data-fmethod="question">❓ Câu hỏi bảo mật</button>
          </div>` : ''}
        ${forgotMethod === 'code' ? `
          <div class="field">
            <label>Nhập Mã Khôi Phục Khẩn Cấp (dạng CF-XXXX-XXXX)</label>
            <input id="rec-input-val" type="text" placeholder="VD: CF-7K9M-2P4X" style="text-transform:uppercase;font-weight:800;letter-spacing:1px" autocomplete="off" />
          </div>` : `
          <div class="field">
            <label>${esc(rec.question || 'Câu hỏi bảo mật của Chủ quán')}</label>
            <input id="rec-input-val" type="password" placeholder="Nhập đáp án bí mật" autocomplete="off" />
          </div>`}
        <div class="form-grid" style="grid-template-columns:1fr 1fr">
          <div class="field">
            <label>Mã PIN mới (4–8 số)</label>
            <input id="rec-new-pin" type="password" inputmode="numeric" maxlength="8" placeholder="VD: 2580" />
          </div>
          <div class="field">
            <label>Nhập lại PIN mới</label>
            <input id="rec-confirm-pin" type="password" inputmode="numeric" maxlength="8" placeholder="Nhập lại" />
          </div>
        </div>
        <button type="button" class="btn btn-success" id="btn-rec-submit" style="width:100%">✅ Đặt lại PIN & Mở khóa Chủ quán</button>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-rec-back" style="width:100%">← Quay lại nhập PIN</button>`;

      body.querySelectorAll('[data-fmethod]').forEach((b) => {
        b.onclick = () => {
          forgotMethod = b.dataset.fmethod;
          renderRoleModal();
        };
      });
      $('btn-rec-back').onclick = () => {
        roleModalMode = 'pin';
        pinBuffer = '';
        renderRoleModal();
      };
      $('btn-rec-submit').onclick = () => {
        const res = Store.verifyAndResetOwnerPin({
          method: forgotMethod,
          input: $('rec-input-val').value,
          newPin: $('rec-new-pin').value,
          confirmPin: $('rec-confirm-pin').value
        });
        if (!res.ok) {
          toast(res.error, 'warn');
          return;
        }
        $('modal-role').classList.remove('open');
        renderAll();
        toast('👑 Đặt lại mã PIN Chủ quán thành công!', 'success');
      };
    } else {
      $('role-modal-title').textContent = '🔒 Mở khóa Tài khoản Chủ quán';
      const maxLen = Math.max(4, String(state.settings.managerPin || '1234').length);
      const dots = Array.from({ length: maxLen }, (_, i) => `<span class="pin-dot ${i < pinBuffer.length ? 'filled' : ''}"></span>`).join('');
      body.innerHTML = `
        <div style="text-align:center;font-size:13.5px;color:var(--text-muted)">
          Đang đăng nhập: <strong>👤 ${esc(user.name)}</strong> (Không được hủy món / hủy đơn).<br>
          Nhập <strong>Mã PIN Chủ quán</strong> để mở khóa toàn quyền:
        </div>
        <div class="pin-dots">${dots}</div>
        <div class="pin-pad">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" class="pin-key" data-pk="${n}">${n}</button>`).join('')}
          <button type="button" class="pin-key action" data-pk="clear">Xóa hết</button>
          <button type="button" class="pin-key" data-pk="0">0</button>
          <button type="button" class="pin-key action" data-pk="back">⌫</button>
        </div>
        <button type="button" class="btn btn-primary" id="btn-submit-owner-pin" style="width:100%">👑 Xác nhận mở khóa Chủ quán</button>
        <button type="button" id="btn-open-forgot-pin" style="border:none;background:transparent;color:var(--primary);font-weight:700;font-size:13.5px;cursor:pointer;padding:6px">🔑 Quên mã PIN Chủ quán?</button>`;

      const tryLogin = () => {
        const res = Store.loginOwner(pinBuffer);
        if (!res.ok) {
          pinBuffer = '';
          toast(res.error, 'warn');
          renderRoleModal();
          return;
        }
        $('modal-role').classList.remove('open');
        renderAll();
        toast('👑 Đã mở khóa tài khoản Chủ quán!', 'success');
      };

      body.querySelectorAll('[data-pk]').forEach((b) => {
        b.onclick = () => {
          const k = b.dataset.pk;
          if (k === 'clear') pinBuffer = '';
          else if (k === 'back') pinBuffer = pinBuffer.slice(0, -1);
          else if (pinBuffer.length < 8) pinBuffer += k;

          if (pinBuffer.length === String(state.settings.managerPin || '1234').length) {
            tryLogin();
          } else {
            renderRoleModal();
          }
        };
      });
      $('btn-submit-owner-pin').onclick = tryLogin;
      $('btn-open-forgot-pin').onclick = () => {
        roleModalMode = 'forgot';
        renderRoleModal();
      };
    }
  }

  function renderSettingsQrPreview() {
    const payload = QR.buildVietQrPayload({
      bankBin: $('set-bank-bin').value,
      accountNo: $('set-acc-no').value,
      amountVnd: 50000,
      description: 'TESTPOS50K'
    });
    QR.renderQrToCanvas($('set-qr-preview'), payload, 150);
  }

  // ==================== PARKED ORDERS & MOVE TABLE ====================
  function openParkedModal() {
    const state = Store.getState();
    const list = state.parkedOrders;
    $('parked-list').innerHTML = list.length ? list.map((po) => {
      const totals = Store.computeTotals(po.items, po.discountType, po.discountValue, state.settings.vatPercent);
      return `
        <div class="cart-item">
          <div class="ci-top">
            <strong>${esc(po.label)}</strong>
            <strong style="color:var(--primary)">${Store.formatVnd(totals.total)}</strong>
          </div>
          <div style="font-size:12px;color:var(--text-muted)">${totals.cupCount} món • Lưu lúc ${new Date(po.createdAt).toLocaleTimeString('vi-VN')}</div>
          <div style="display:flex;gap:8px;margin-top:6px">
            <button class="btn btn-primary btn-sm" style="flex:1" data-recall="${po.id}">↩ Gọi lại đơn này</button>
            ${Store.isOwner() ? `<button class="btn btn-secondary btn-sm" style="color:var(--danger)" data-del-park="${po.id}">🗑</button>` : ''}
          </div>
        </div>`;
    }).join('') : `<div style="text-align:center;padding:24px;color:var(--text-muted)">Không có đơn tạm giữ nào.</div>`;

    $('parked-list').querySelectorAll('[data-recall]').forEach((b) => {
      b.onclick = () => {
        const idx = state.parkedOrders.findIndex((x) => x.id === b.dataset.recall);
        if (idx < 0) return;
        const [po] = state.parkedOrders.splice(idx, 1);
        ui.orderType = po.orderType || 'TAKEAWAY';
        ui.activeTableId = null;
        ui.cart = { items: po.items, discountType: po.discountType, discountValue: po.discountValue, note: po.note || '' };
        Store.saveState();
        $('modal-parked').classList.remove('open');
        switchView('pos');
        toast('Đã khôi phục đơn tạm giữ', 'success');
      };
    });
    $('parked-list').querySelectorAll('[data-del-park]').forEach((b) => {
      b.onclick = () => {
        const idx = state.parkedOrders.findIndex((x) => x.id === b.dataset.delPark);
        if (idx >= 0) {
          state.parkedOrders.splice(idx, 1);
          Store.saveState();
          openParkedModal();
          renderBadges();
        }
      };
    });
    $('modal-parked').classList.add('open');
  }

  // ==================== WIRE EVENTS & INIT ====================
  function bindEvents() {
    // Navigation rail
    document.querySelectorAll('.nav-btn[data-view]').forEach((b) => {
      b.onclick = () => switchView(b.dataset.view);
    });

    // Search
    const searchInput = $('pos-search');
    const searchClear = $('pos-search-clear');
    searchInput.oninput = () => {
      ui.search = searchInput.value;
      searchClear.classList.toggle('show', ui.search.length > 0);
      renderProducts();
    };
    searchClear.onclick = () => {
      ui.search = '';
      searchInput.value = '';
      searchClear.classList.remove('show');
      renderProducts();
    };

    // Channel selector
    document.querySelectorAll('.ch-btn').forEach((b) => {
      b.onclick = () => {
        ui.orderType = b.dataset.ch;
        if (ui.orderType === 'DINE_IN' && !ui.activeTableId) {
          switchView('tables');
          return;
        }
        renderAll();
        syncCustomerDisplayCart();
      };
    });

    // Clear cart (Owner only!)
    $('btn-cart-clear').onclick = () => {
      if (!Store.isOwner()) {
        toast('🔒 Chỉ tài khoản Chủ quán mới có quyền xóa giỏ hàng / hủy món!', 'warn');
        return;
      }
      const cart = getCurrentCart();
      if (!cart.items.length) return;
      if (!confirm('Xóa toàn bộ món trong giỏ hiện tại?')) return;
      if (cart.items.some((i) => (i.sentQty || 0) > 0)) {
        Store.addAudit('CLEAR_CART', `Chủ quán xóa toàn bộ giỏ (${cart.items.length} dòng món)`, getActiveTableName() || 'Mang đi');
      }
      cart.items = [];
      cart.discountType = 'none';
      cart.discountValue = 0;
      if (cart.provisionalPrintedAt) delete cart.provisionalPrintedAt;
      persistIfTable();
      renderAll();
    };

    // Park / Hold order button (in cart header)
    $('btn-cart-park').onclick = () => {
      const state = Store.getState();
      const cart = getCurrentCart();
      if (!cart.items.length) return;
      if (ui.orderType === 'DINE_IN') {
        Store.saveState();
        toast(`Đơn ${getActiveTableName()} đã tự động lưu trên sơ đồ bàn!`, 'success');
        return;
      }
      state.parkedOrders.unshift({
        id: Store.uuid(),
        label: `Đơn tạm #${state.parkedOrders.length + 1}`,
        orderType: ui.orderType,
        items: cart.items,
        discountType: cart.discountType,
        discountValue: cart.discountValue,
        createdAt: Date.now()
      });
      ui.cart = { items: [], discountType: 'none', discountValue: 0, note: '' };
      Store.saveState();
      syncCustomerDisplayCart();
      renderAll();
      toast('Đã tạm giữ đơn hàng', 'success');
    };

    // Discount button
    $('btn-open-discount').onclick = () => {
      const cart = getCurrentCart();
      $('disc-type').value = cart.discountType === 'none' ? 'percent' : cart.discountType;
      $('disc-value').value = cart.discountValue || 0;
      $('modal-discount').classList.add('open');
    };
    document.querySelectorAll('[data-quick-disc]').forEach((b) => {
      b.onclick = () => {
        const cart = getCurrentCart();
        const pct = Number(b.dataset.quickDisc);
        cart.discountType = pct > 0 ? 'percent' : 'none';
        cart.discountValue = pct;
        persistIfTable();
        $('modal-discount').classList.remove('open');
        renderAll();
      };
    });
    $('disc-apply-btn').onclick = () => {
      const cart = getCurrentCart();
      const val = Math.max(0, Math.round(Number($('disc-value').value) || 0));
      cart.discountType = val > 0 ? $('disc-type').value : 'none';
      cart.discountValue = val;
      persistIfTable();
      $('modal-discount').classList.remove('open');
      renderAll();
    };

    // Prominent Pay-After Button 1: Báo Pha Chế (Bar)
    $('btn-print-bar').onclick = sendOrderToBar;

    // Prominent Pay-After Button 2: In Phiếu Tạm Tính (with VietQR, marks table Chờ thanh toán)
    $('btn-print-provisional').onclick = () => {
      const state = Store.getState();
      const cart = getCurrentCart();
      if (!cart.items.length) return;
      const totals = Store.computeTotals(cart.items, cart.discountType, cart.discountValue, state.settings.vatPercent);
      cart.provisionalPrintedAt = Date.now();
      persistIfTable();
      renderAll();

      const tableName = getActiveTableName();
      const transferRef = tableName
        ? ('TT' + stripAccent(tableName).replace(/[^a-z0-9]/g, '').toUpperCase().slice(0, 12))
        : 'TAMTINH';

      const provPayload = {
        displayNo: tableName ? `TẠM TÍNH • ${tableName}` : 'TẠM TÍNH',
        transferCode: transferRef,
        orderType: ui.orderType,
        tableName,
        cashierName: state.settings.cashierName,
        items: cart.items,
        ...totals,
        vatPercent: state.settings.vatPercent,
        createdAt: Date.now()
      };

      if (Cloud && Cloud.shouldRoutePrintRemotely()) {
        Cloud.enqueueRemotePrint('PROVISIONAL', provPayload, { provisional: true }).then((ok) => {
          toast(ok ? `📡 Đã gửi lệnh In tạm tính ${tableName || ''} về máy POS tại quầy!` : 'Đang in tạm tính trực tiếp...', ok ? 'success' : 'warn');
          if (!ok) Printer.printOrderReceipt(provPayload, state.settings, { provisional: true });
        });
        return;
      }

      toast(tableName ? `Đã in tạm tính ${tableName} (Chờ thanh toán)` : 'Đã in phiếu tạm tính kèm VietQR', 'success');
      Printer.printOrderReceipt(provPayload, state.settings, { provisional: true });
    };

    // Pay button
    $('btn-cart-pay').onclick = openCheckoutModal;

    // Top bar actions
    $('btn-parked').onclick = openParkedModal;
    $('btn-shift-status').onclick = openShiftModal;
    $('btn-cloud-status').onclick = () => {
      const cfg = (Store.getState().settings || {}).cloud || {};
      if (!cfg.enabled) {
        if (Store.isOwner()) {
          switchView('settings');
          toast('Bật đồng bộ Supabase + Firebase trong mục Cài đặt để đồng bộ đa thiết bị!');
        } else {
          toast('⚪ Máy chưa bật đồng bộ Cloud. Nhờ Chủ quán bật trong Cài đặt.');
        }
        return;
      }
      toast('🔄 Đang đồng bộ dữ liệu Cloud ngay...');
      if (Cloud) Cloud.pullNow().then(() => Cloud.pushNow()).then(() => { renderAll(); toast('✅ Đã đồng bộ xong!', 'success'); });
    };
    $('btn-role-badge').onclick = openRoleModal;
    $('btn-unlock-settings').onclick = openRoleModal;
    $('btn-quick-lock-staff').onclick = openRoleModal;
    $('btn-customer-display').onclick = () => {
      window.open('./customer.html', 'CoffeePOSCustomerDisplay', 'width=960,height=640');
      setTimeout(syncCustomerDisplayCart, 500);
      toast('Đã mở Màn hình phụ cho khách hàng');
    };

    // Mobile order bar: Báo pha chế directly OR open cart drawer
    $('mobile-btn-bar').onclick = sendOrderToBar;
    $('mobile-btn-cart').onclick = () => {
      ui.mobileCartOpen = true;
      $('pos-cart-pane').classList.add('mobile-open');
      renderCart();
    };
    $('btn-mobile-cart-close').onclick = () => {
      ui.mobileCartOpen = false;
      $('pos-cart-pane').classList.remove('mobile-open');
      renderCart();
    };

    // Modifier modal controls
    $('mod-qty-minus').onclick = () => {
      if (ui.modModal && ui.modModal.qty > 1) { ui.modModal.qty--; renderModifierModal(); }
    };
    $('mod-qty-plus').onclick = () => {
      if (ui.modModal) { ui.modModal.qty++; renderModifierModal(); }
    };
    $('mod-confirm-btn').onclick = () => confirmModifierModal(false);
    $('mod-bar-btn').onclick = () => confirmModifierModal(true);

    // Per-item Note modal controls
    $('item-note-input').oninput = renderItemNoteChips;
    $('item-note-clear').onclick = () => {
      $('item-note-input').value = '';
      renderItemNoteChips();
    };
    $('item-note-save').onclick = () => {
      const cart = getCurrentCart();
      const item = cart.items[activeNoteItemIndex];
      if (item) {
        item.note = $('item-note-input').value.trim();
        item.sig = makeSignature(item.productId, item.modifiers, item.note);
        persistIfTable();
        renderAll();
        toast(item.note ? `Đã lưu ghi chú cho ${item.name}` : `Đã xóa ghi chú của ${item.name}`, 'success');
      }
      $('modal-item-note').classList.remove('open');
      activeNoteItemIndex = -1;
    };

    // Checkout modal controls
    document.querySelectorAll('.pay-method-btn').forEach((b) => {
      b.onclick = () => {
        if (!ui.checkout) return;
        ui.checkout.method = b.dataset.method;
        renderCheckoutModal();
      };
    });
    $('ck-cash-input').oninput = (e) => {
      if (!ui.checkout) return;
      ui.checkout.receivedCash = Math.max(0, Math.round(Number(e.target.value) || 0));
      renderCheckoutModal();
    };
    $('ck-confirm-btn').onclick = completeCheckout;

    // Order Success modal print buttons
    $('suc-print-bill').onclick = () => {
      if (ui.lastPaidOrder) Printer.printOrderReceipt(ui.lastPaidOrder, Store.getState().settings);
    };
    $('suc-print-stickers').onclick = () => {
      if (ui.lastPaidOrder) Printer.printCupStickers(ui.lastPaidOrder);
    };
    $('suc-new-order').onclick = () => {
      $('modal-success').classList.remove('open');
    };

    // Open Shift modal confirm
    $('sh-confirm-btn').onclick = () => {
      const name = $('sh-cashier').value.trim() || 'Thu ngân 01';
      const flt = Math.max(0, Math.round(Number($('sh-float').value) || 0));
      Store.openShift(flt, name);
      $('modal-shift').classList.remove('open');
      renderAll();
      toast(`Đã mở ca cho ${name}`, 'success');
    };

    // Void Order modal confirm
    $('void-confirm-btn').onclick = () => {
      const res = Store.voidOrder($('void-order-id').value, $('void-reason').value.trim(), $('void-pin').value.trim());
      if (!res.ok) {
        toast(res.error, 'warn');
        return;
      }
      $('modal-void').classList.remove('open');
      renderAll();
      toast(`Đã hủy đơn ${res.order.displayNo} & lưu nhật ký`, 'warn');
    };

    // Orders search & CSV export
    $('orders-search').oninput = renderOrdersView;
    $('btn-export-csv').onclick = () => {
      const csv = Store.exportOrdersCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `bao-cao-ban-hang-${Store.todayKey()}.csv`;
      a.click();
      toast('Đã xuất file Excel/CSV!', 'success');
    };

    // Menu Add / Save Product
    $('btn-add-product').onclick = () => openProductModal(null);
    $('pm-save-btn').onclick = () => {
      const state = Store.getState();
      const id = $('pm-id').value;
      const name = $('pm-name').value.trim();
      const price = Math.max(0, Math.round(Number($('pm-price').value) || 0));
      if (!name) { toast('Vui lòng nhập tên món!', 'warn'); return; }
      const payload = {
        id: id || Store.uuid(),
        name,
        shortName: $('pm-short').value.trim() || name.slice(0, 18),
        categoryId: $('pm-cat').value,
        price,
        emoji: $('pm-emoji').value.trim() || '☕',
        hasModifiers: $('pm-has-mod').checked,
        modifierGroups: $('pm-has-mod').checked ? ['size', 'sugar', 'ice', 'topping'] : [],
        available: true
      };
      if (id) {
        const idx = state.products.findIndex((x) => x.id === id);
        if (idx >= 0) state.products[idx] = { ...state.products[idx], ...payload };
      } else {
        state.products.unshift(payload);
      }
      Store.saveState();
      $('modal-product').classList.remove('open');
      renderAll();
      toast(id ? 'Đã cập nhật món' : 'Đã thêm món mới', 'success');
    };

    // Settings Save & Backup/Restore
    $('set-bank-bin').onchange = renderSettingsQrPreview;
    $('set-acc-no').oninput = renderSettingsQrPreview;

    $('btn-save-settings').onclick = () => {
      if (!Store.isOwner()) { toast('🔒 Chỉ Chủ quán mới được lưu cài đặt!', 'warn'); return; }
      const state = Store.getState();
      const s = state.settings;
      s.storeName = $('set-store-name').value.trim() || 'QUÁN CÀ PHÊ';
      s.storeAddress = $('set-store-addr').value.trim();
      s.storePhone = $('set-store-phone').value.trim();
      s.wifiPass = $('set-wifi').value.trim();
      s.receiptFooter = $('set-footer').value.trim();
      s.cashierName = $('set-cashier').value.trim() || 'Chủ quán';
      const newPin = $('set-pin').value.trim();
      if (newPin.length >= 4) s.managerPin = newPin;
      s.strictNoItemCancel = $('set-strict-cancel').value !== 'false';
      const parsedStaff = $('set-staff-list').value.split(',').map((x) => x.trim()).filter(Boolean);
      if (parsedStaff.length) state.staffList = parsedStaff;
      if (!s.recovery) s.recovery = {};
      s.recovery.question = $('set-rec-question').value.trim() || '4 số cuối CCCD hoặc SĐT riêng của chủ quán?';
      s.recovery.answer = $('set-rec-answer').value.trim();
      s.recovery.ownerEmail = $('set-rec-email').value.trim();
      s.vatPercent = Number($('set-vat').value) || 0;
      s.paperWidth = $('set-paper').value;
      s.printMode = $('set-print-mode').value;
      if ($('set-auto-print')) s.autoPrintBill = $('set-auto-print').checked;
      const bank = QR.VN_BANKS.find((b) => b.bin === $('set-bank-bin').value);
      s.vietqr = {
        bankBin: $('set-bank-bin').value,
        bankName: bank ? bank.name : 'Ngân hàng',
        accountNo: $('set-acc-no').value.trim(),
        accountName: $('set-acc-name').value.trim().toUpperCase()
      };
      s.cloud = {
        enabled: $('set-cloud-enabled').checked,
        storeId: $('set-cloud-store').value.trim() || 'quan-cafe-01',
        primary: $('set-cloud-primary').value || 'nas',
        dualWrite: $('set-cloud-dual').checked,
        nasUrl: $('set-nas-url').value.trim(),
        nasSecret: $('set-nas-secret').value.trim(),
        supabaseUrl: $('set-sb-url').value.trim(),
        supabaseKey: $('set-sb-key').value.trim(),
        firebaseUrl: $('set-fb-url').value.trim(),
        firebaseSecret: $('set-fb-secret').value.trim()
      };
      if (Cloud) {
        Cloud.saveDeviceCfg({
          isPrintStation: $('set-dev-print-station').checked,
          remotePrintEnabled: $('set-dev-remote-print').checked
        });
      }
      Store.saveState();
      if (Cloud) Cloud.start();
      renderAll();
      toast('Đã lưu cài đặt hệ thống & cấu hình Đồng bộ!', 'success');
    };

    // Auto-fill NAS URL when opened directly from Synology NAS
    $('btn-use-current-nas').onclick = () => {
      if (location.hostname.endsWith('github.io')) {
        toast('Bạn đang mở từ GitHub Pages. Hãy nhập IP NAS (VD: http://192.168.1.100:8088) hoặc mở trực tiếp từ NAS!', 'warn');
        return;
      }
      $('set-nas-url').value = location.origin;
      $('set-cloud-enabled').checked = true;
      $('set-cloud-primary').value = 'nas';
      toast('⚡ Đã tự điền địa chỉ NAS: ' + location.origin, 'success');
    };

    // Triple-Cloud helper buttons
    $('btn-copy-sb-sql').onclick = () => {
      if (Cloud && navigator.clipboard) {
        navigator.clipboard.writeText(Cloud.SUPABASE_SETUP_SQL).then(() => toast('📋 Đã copy SQL! Dán vào Supabase → SQL Editor → Run.', 'success'));
      }
    };
    $('btn-test-cloud').onclick = async () => {
      if (!Cloud) return;
      const s = Store.getState().settings;
      s.cloud = {
        enabled: $('set-cloud-enabled').checked,
        storeId: $('set-cloud-store').value.trim() || 'quan-cafe-01',
        primary: $('set-cloud-primary').value || 'nas',
        dualWrite: $('set-cloud-dual').checked,
        nasUrl: $('set-nas-url').value.trim(),
        nasSecret: $('set-nas-secret').value.trim(),
        supabaseUrl: $('set-sb-url').value.trim(),
        supabaseKey: $('set-sb-key').value.trim(),
        firebaseUrl: $('set-fb-url').value.trim(),
        firebaseSecret: $('set-fb-secret').value.trim()
      };
      Store.saveState(true);
      $('cloud-test-output').textContent = '⏳ Đang kiểm tra Synology NAS, Supabase & Firebase...';
      const r = await Cloud.testConnections();
      $('cloud-test-output').innerHTML =
        `<div>🖥️ Synology NAS: <span style="color:${r.nas.ok ? '#047857' : '#C2410C'}">${esc(r.nas.message)}</span></div>` +
        `<div>1️⃣ Supabase: <span style="color:${r.supabase.ok ? '#047857' : '#C2410C'}">${esc(r.supabase.message)}</span></div>` +
        `<div>2️⃣ Firebase: <span style="color:${r.firebase.ok ? '#047857' : '#C2410C'}">${esc(r.firebase.message)}</span></div>`;
      renderCloudStatusPill();
    };
    $('btn-copy-pairing').onclick = () => {
      if (!Cloud) return;
      const code = Cloud.exportPairingCode();
      if (navigator.clipboard) {
        navigator.clipboard.writeText(code).then(() => toast('🔗 Đã copy Mã kết nối nhanh! Gửi qua Zalo rồi dán sang điện thoại khác.', 'success'));
      } else {
        prompt('Copy mã kết nối này sang điện thoại khác:', code);
      }
    };
    $('btn-paste-pairing').onclick = () => {
      if (!Cloud) return;
      const raw = prompt('Dán Mã kết nối nhanh (bắt đầu bằng POSYNC:...) từ máy chủ:');
      if (!raw) return;
      try {
        const parsed = Cloud.parsePairingCode(raw);
        Store.getState().settings.cloud = parsed;
        Store.saveState(true);
        Cloud.start();
        renderAll();
        toast('✅ Đã kết nối đồng bộ Cloud thành công!', 'success');
      } catch (err) {
        toast('Mã kết nối không hợp lệ: ' + err.message, 'warn');
      }
    };

    $('btn-copy-recovery').onclick = () => {
      const code = (Store.getState().settings.recovery || {}).code || '';
      if (navigator.clipboard && code) {
        navigator.clipboard.writeText(code).then(() => toast(`Đã sao chép mã khôi phục: ${code}`, 'success')).catch(() => toast(`Mã khôi phục: ${code}`));
      } else {
        toast(`Mã khôi phục: ${code}`);
      }
    };
    $('btn-print-recovery').onclick = () => {
      const s = Store.getState().settings;
      Printer.printRecoverySlip((s.recovery || {}).code || '', s);
    };
    $('btn-regen-recovery').onclick = () => {
      if (!confirm('Tạo Mã Khôi Phục Khẩn Cấp mới? Mã cũ sẽ không còn hiệu lực.')) return;
      const newCode = Store.regenerateRecoveryCode();
      if (newCode) {
        $('set-recovery-code').textContent = newCode;
        toast(`Đã tạo mã mới: ${newCode} — Nhớ chụp lưu hoặc in cất ví!`, 'success');
      }
    };
    $('btn-email-recovery').onclick = () => {
      const s = Store.getState().settings;
      const email = $('set-rec-email').value.trim();
      if (!email) { toast('Nhập Email cá nhân của Chủ quán trước!', 'warn'); return; }
      if (!s.recovery) s.recovery = {};
      s.recovery.ownerEmail = email;
      Store.saveState();
      const code = s.recovery.code || '';
      const subject = encodeURIComponent(`[BẢO MẬT] Mã Khôi Phục PIN Chủ Quán - ${s.storeName}`);
      const body = encodeURIComponent(`Mã Khôi Phục Khẩn Cấp POS (${s.storeName}):\n\n${code}\n\nGiữ kín email này để đặt lại mã PIN Chủ quán bất cứ lúc nào khi quên (hoạt động 100% offline).`);
      window.location.href = `mailto:${encodeURIComponent(email)}?subject=${subject}&body=${body}`;
    };

    $('btn-test-print').onclick = () => {
      const s = Store.getState().settings;
      Printer.printOrderReceipt({
        displayNo: '#TEST',
        transferCode: 'TEST001',
        orderType: 'TAKEAWAY',
        cashierName: s.cashierName,
        items: [{
          name: 'Cà Phê Sữa Đá',
          shortName: 'CF Sữa Đá',
          unitPrice: 36000,
          qty: 1,
          modifiers: [{ shortLabel: 'L' }, { shortLabel: '50Đ' }, { shortLabel: 'Ít đá' }]
        }],
        subtotal: 36000, discount: 0, vat: 0, vatPercent: 0, total: 36000, cupCount: 1,
        paymentMethod: 'VIETQR', receivedCash: 36000, changeVnd: 0, createdAt: Date.now()
      }, s);
    };

    $('btn-backup-json').onclick = () => {
      const blob = new Blob([Store.exportBackupJson()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `coffee-pos-backup-${Store.todayKey()}.json`;
      a.click();
      toast('Đã tải file sao lưu JSON', 'success');
    };

    $('btn-restore-json').onclick = () => $('file-restore-json').click();
    $('file-restore-json').onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          Store.importBackupJson(reader.result);
          renderAll();
          toast('Đã khôi phục dữ liệu thành công!', 'success');
        } catch (err) {
          toast('Lỗi đọc file sao lưu: ' + err.message, 'warn');
        }
      };
      reader.readAsText(file);
    };

    // Generic modal close buttons & backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((b) => {
      b.onclick = () => b.closest('.modal-backdrop').classList.remove('open');
    });
    document.querySelectorAll('.modal-backdrop').forEach((bg) => {
      bg.onclick = (e) => { if (e.target === bg) bg.classList.remove('open'); };
    });

    // PWA Install Prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      ui.deferredPwaPrompt = e;
      const btn = $('btn-install-pwa');
      if (btn) btn.style.display = 'inline-flex';
    });
    if ($('btn-install-pwa')) {
      $('btn-install-pwa').onclick = async () => {
        if (!ui.deferredPwaPrompt) {
          toast('Mở menu trình duyệt → "Thêm vào màn hình chính" để cài thành App!');
          return;
        }
        ui.deferredPwaPrompt.prompt();
        await ui.deferredPwaPrompt.userChoice;
        ui.deferredPwaPrompt = null;
      };
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    registerServiceWorker();
    renderAll();
    syncCustomerDisplayCart();
    if (Cloud) {
      Cloud.onStatusChange((st, evt) => {
        renderCloudStatusPill();
        if (evt === 'remote-changed') {
          renderAll();
        } else if (evt && evt.type === 'remote-printed') {
          toast(`🖨️ Trạm in vừa tự in lệnh từ điện thoại (${evt.job.order && evt.job.order.displayNo ? evt.job.order.displayNo : 'Đơn mới'})!`, 'success');
        }
      });
      Cloud.start();
    }
  });
})();
