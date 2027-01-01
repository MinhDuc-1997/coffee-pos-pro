/**
 * Thermal Receipt (58mm/80mm), Bar Ticket, Coffee Cup Sticker (50x30mm), and Shift Z-Report Printer Engine
 * Supports:
 *  1) Browser / Android Print Service (@media print with exact mm page sizing)
 *  2) RawBT Android App Bridge (rawbt:base64,...) for zero-dialog Sunmi/iMin/Bluetooth/USB ESC/POS printing
 *  3) Native WebView JSBridge hook (window.SunmiPOS / window.AndroidPOS) when wrapped as an Android APK
 */
(function (global) {
  'use strict';

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTime(ts) {
    const d = new Date(ts || Date.now());
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) +
      ' ' + d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function orderTypeLabel(type, tableName) {
    if (type === 'DINE_IN') return tableName ? `Tại bàn (${tableName})` : 'Tại bàn';
    if (type === 'DELIVERY') return 'Giao hàng / App';
    return 'Mang đi';
  }

  function paymentLabel(method) {
    if (method === 'VIETQR') return 'Chuyển khoản VietQR';
    if (method === 'CARD') return 'Thẻ / Ví điện tử';
    return 'Tiền mặt';
  }

  function buildReceiptHtml(order, settings, options) {
    const opts = options || {};
    const isProvisional = Boolean(opts.provisional);
    const widthClass = settings.paperWidth === '58mm' ? 'paper-58' : 'paper-80';
    const formatVnd = global.PosStore.formatVnd;

    let qrImgHtml = '';
    if (settings.vietqr && settings.vietqr.bankBin && settings.vietqr.accountNo && (isProvisional || order.paymentMethod === 'VIETQR')) {
      const payload = global.VietQR.buildVietQrPayload({
        bankBin: settings.vietqr.bankBin,
        accountNo: settings.vietqr.accountNo,
        amountVnd: order.total,
        description: order.transferCode || order.displayNo
      });
      if (payload) {
        const dataUrl = global.VietQR.renderQrToDataUrl(payload, 180);
        qrImgHtml = `
          <div class="rc-qr">
            <div class="rc-qr-title">Quét VietQR thanh toán</div>
            <img src="${dataUrl}" alt="VietQR" />
            <div class="rc-small">${escHtml(settings.vietqr.bankName || '')} • ${escHtml(settings.vietqr.accountNo)}</div>
            <div class="rc-small">${escHtml(settings.vietqr.accountName || '')}</div>
          </div>`;
      }
    }

    const itemsHtml = order.items.map((it) => {
      const modText = (it.modifiers || []).map((m) => m.shortLabel || m.name).join(', ');
      const lineTotal = it.unitPrice * it.qty;
      return `
        <div class="rc-item">
          <div class="rc-item-row">
            <span class="rc-item-name">${it.qty}x ${escHtml(it.name)}</span>
            <span class="rc-item-price">${formatVnd(lineTotal)}</span>
          </div>
          ${modText ? `<div class="rc-item-sub">${escHtml(modText)}</div>` : ''}
          ${it.note ? `<div class="rc-item-sub">Ghi chú: ${escHtml(it.note)}</div>` : ''}
        </div>`;
    }).join('');

    return `
      <div class="receipt-doc ${widthClass}">
        <div class="rc-center rc-store">${escHtml(settings.storeName)}</div>
        ${settings.storeAddress ? `<div class="rc-center rc-small">${escHtml(settings.storeAddress)}</div>` : ''}
        ${settings.storePhone ? `<div class="rc-center rc-small">ĐT: ${escHtml(settings.storePhone)}</div>` : ''}
        <div class="rc-dash"></div>
        <div class="rc-center rc-title">${isProvisional ? 'PHIẾU TẠM TÍNH' : 'HÓA ĐƠN BÁN HÀNG'}</div>
        <div class="rc-center rc-order-no">${escHtml(order.displayNo)} • ${escHtml(orderTypeLabel(order.orderType, order.tableName))}</div>
        <div class="rc-meta">
          <span>Giờ: ${formatTime(order.createdAt)}</span>
          <span>TN: ${escHtml(order.cashierName || settings.cashierName)}</span>
        </div>
        <div class="rc-dash"></div>
        <div class="rc-items">${itemsHtml}</div>
        <div class="rc-dash"></div>
        <div class="rc-sum-row"><span>Tạm tính (${order.cupCount} món)</span><span>${formatVnd(order.subtotal)}</span></div>
        ${order.discount > 0 ? `<div class="rc-sum-row"><span>Giảm giá</span><span>-${formatVnd(order.discount)}</span></div>` : ''}
        ${order.vat > 0 ? `<div class="rc-sum-row"><span>VAT (${order.vatPercent}%)</span><span>${formatVnd(order.vat)}</span></div>` : ''}
        <div class="rc-sum-row rc-grand"><span>TỔNG CỘNG</span><span>${formatVnd(order.total)}</span></div>
        ${!isProvisional ? `
          <div class="rc-sum-row"><span>Thanh toán</span><span>${paymentLabel(order.paymentMethod)}</span></div>
          ${order.paymentMethod === 'CASH' ? `
            <div class="rc-sum-row"><span>Khách đưa</span><span>${formatVnd(order.receivedCash)}</span></div>
            <div class="rc-sum-row"><span>Tiền thối</span><span>${formatVnd(order.changeVnd)}</span></div>
          ` : ''}
        ` : ''}
        ${qrImgHtml}
        <div class="rc-dash"></div>
        ${settings.wifiPass ? `<div class="rc-center rc-small">Wifi: ${escHtml(settings.wifiPass)}</div>` : ''}
        <div class="rc-center rc-small rc-footer">${escHtml(settings.receiptFooter || 'Cảm ơn quý khách!')}</div>
      </div>`;
  }

  function buildBarTicketHtml(order, settings, options) {
    const opts = options || {};
    const widthClass = settings.paperWidth === '58mm' ? 'paper-58' : 'paper-80';
    const title = opts.isAddon
      ? 'BÁO PHA CHẾ (GỌI THÊM)'
      : (opts.isReprint ? 'BÁO PHA CHẾ (IN LẠI)' : 'PHIẾU BÁO PHA CHẾ (BAR)');
    const itemsHtml = order.items.map((it) => {
      const modText = (it.modifiers || []).map((m) => m.shortLabel || m.name).join(' • ');
      return `
        <div class="rc-bar-item">
          <div class="rc-bar-name">[ ${it.qty} ] ${escHtml(it.name)}</div>
          ${modText ? `<div class="rc-bar-mod">→ ${escHtml(modText)}</div>` : ''}
          ${it.note ? `<div class="rc-bar-mod">★ ${escHtml(it.note)}</div>` : ''}
        </div>`;
    }).join('');

    return `
      <div class="receipt-doc ${widthClass}">
        <div class="rc-center rc-title">${title}</div>
        <div class="rc-center rc-order-no">${escHtml(order.displayNo)} • ${escHtml(orderTypeLabel(order.orderType, order.tableName))}</div>
        <div class="rc-center rc-small">${formatTime(order.createdAt)} • TN: ${escHtml(order.cashierName || settings.cashierName || '')}</div>
        <div class="rc-dash"></div>
        ${itemsHtml}
        <div class="rc-dash"></div>
        <div class="rc-center rc-small">Tổng số ly phiếu này: ${order.cupCount}</div>
      </div>`;
  }

  function buildCupStickersHtml(order) {
    // Expand quantity so every single cup gets its own 50x30mm sticker: 1/3, 2/3, 3/3
    const cups = [];
    for (const it of order.items) {
      for (let q = 0; q < it.qty; q++) {
        cups.push(it);
      }
    }
    const total = cups.length;
    const timeShort = new Date(order.createdAt || Date.now()).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    const channelBadge = order.orderType === 'DINE_IN' ? (order.tableName || 'TẠI BÀN') : (order.orderType === 'DELIVERY' ? 'GIAO HÀNG' : 'MANG ĐI');

    return cups.map((it, idx) => {
      const sizeMod = (it.modifiers || []).find((m) => m.groupId === 'size');
      const otherMods = (it.modifiers || []).filter((m) => m.groupId !== 'size').map((m) => m.shortLabel || m.name);
      return `
        <div class="sticker-50x30">
          <div class="st-top">
            <span class="st-no">${escHtml(order.displayNo)}</span>
            <span class="st-badge">${escHtml(channelBadge)}</span>
            <span class="st-idx">${idx + 1}/${total} • ${timeShort}</span>
          </div>
          <div class="st-name">${escHtml(it.shortName || it.name)}${sizeMod ? ` (${escHtml(sizeMod.shortLabel)})` : ''}</div>
          ${otherMods.length ? `<div class="st-mods">${escHtml(otherMods.join(' • '))}</div>` : ''}
          ${it.note ? `<div class="st-note">* ${escHtml(it.note)}</div>` : ''}
        </div>`;
    }).join('');
  }

  function buildShiftReportHtml(shiftData, settings) {
    const widthClass = settings.paperWidth === '58mm' ? 'paper-58' : 'paper-80';
    const formatVnd = global.PosStore.formatVnd;
    return `
      <div class="receipt-doc ${widthClass}">
        <div class="rc-center rc-store">${escHtml(settings.storeName)}</div>
        <div class="rc-dash"></div>
        <div class="rc-center rc-title">PHIẾU CHỐT CA (Z-REPORT)</div>
        <div class="rc-meta"><span>Thu ngân: ${escHtml(shiftData.cashierName)}</span></div>
        <div class="rc-meta"><span>Mở ca: ${formatTime(shiftData.openedAt)}</span></div>
        <div class="rc-meta"><span>Đóng ca: ${formatTime(shiftData.closedAt || Date.now())}</span></div>
        <div class="rc-dash"></div>
        <div class="rc-sum-row"><span>Số đơn thành công</span><span>${shiftData.orderCount}</span></div>
        <div class="rc-sum-row"><span>Số đơn đã hủy</span><span>${shiftData.voidCount}</span></div>
        <div class="rc-dash"></div>
        <div class="rc-sum-row"><span>Doanh thu Tiền mặt</span><span>${formatVnd(shiftData.cashSales)}</span></div>
        <div class="rc-sum-row"><span>Doanh thu VietQR</span><span>${formatVnd(shiftData.qrSales)}</span></div>
        <div class="rc-sum-row"><span>Doanh thu Thẻ/Ví</span><span>${formatVnd(shiftData.cardSales)}</span></div>
        <div class="rc-sum-row rc-grand"><span>TỔNG DOANH THU</span><span>${formatVnd(shiftData.totalRevenue)}</span></div>
        <div class="rc-dash"></div>
        <div class="rc-sum-row"><span>Tiền đầu ca</span><span>${formatVnd(shiftData.openingFloat)}</span></div>
        <div class="rc-sum-row"><span>Thu thêm trong ca</span><span>+${formatVnd(shiftData.cashIn)}</span></div>
        <div class="rc-sum-row"><span>Chi đột xuất</span><span>-${formatVnd(shiftData.cashOut)}</span></div>
        <div class="rc-sum-row"><span>Tiền két kỳ vọng</span><span>${formatVnd(shiftData.expectedCash)}</span></div>
        ${shiftData.actualCash != null ? `
          <div class="rc-sum-row"><span>Thực đếm két</span><span>${formatVnd(shiftData.actualCash)}</span></div>
          <div class="rc-sum-row rc-grand"><span>CHÊNH LỆCH</span><span>${formatVnd(shiftData.variance)}</span></div>
        ` : ''}
        ${shiftData.note ? `<div class="rc-small" style="margin-top:6px">Ghi chú: ${escHtml(shiftData.note)}</div>` : ''}
      </div>`;
  }

  // Render crisp Vietnamese receipt / Bar ticket onto offscreen Canvas (384px=58mm, 576px=80mm)
  // so RawBT prints 100% sharp Vietnamese diacritics + VietQR + auto-cut on iPOS iTP76 / Sunmi / Xprinter!
  function wrapCanvasText(ctx, text, maxWidth) {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (ctx.measureText(test).width > maxWidth && cur) {
        lines.push(cur);
        cur = w;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }

  function renderReceiptToPngBase64(order, settings, options) {
    const opts = options || {};
    const isProvisional = Boolean(opts.provisional);
    const is58 = settings.paperWidth === '58mm';
    const W = is58 ? 384 : 576;
    const pad = is58 ? 10 : 16;
    const fontBase = is58 ? 20 : 24;
    const fontSmall = is58 ? 17 : 20;
    const fontTitle = is58 ? 24 : 30;
    const formatVnd = global.PosStore.formatVnd;

    // First pass: collect drawing ops to compute exact height
    const ops = [];
    let y = 14;
    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');

    function addCenter(text, size, bold) {
      mctx.font = `${bold ? 'bold ' : ''}${size}px Arial, sans-serif`;
      const lines = wrapCanvasText(mctx, text, W - pad * 2);
      for (const ln of lines) {
        ops.push({ type: 'center', text: ln, size, bold, y: y + size });
        y += Math.round(size * 1.28);
      }
    }
    function addRow(left, right, size, bold) {
      ops.push({ type: 'row', left: String(left || ''), right: String(right || ''), size, bold, y: y + size });
      y += Math.round(size * 1.3);
    }
    function addLeft(text, size, bold, indent) {
      mctx.font = `${bold ? 'bold ' : ''}${size}px Arial, sans-serif`;
      const ind = indent || 0;
      const lines = wrapCanvasText(mctx, text, W - pad * 2 - ind);
      for (const ln of lines) {
        ops.push({ type: 'left', text: ln, size, bold, indent: ind, y: y + size });
        y += Math.round(size * 1.26);
      }
    }
    function addDash() {
      y += 6;
      ops.push({ type: 'dash', y });
      y += 10;
    }

    addCenter(settings.storeName || 'QUÁN CÀ PHÊ', fontTitle, true);
    if (settings.storeAddress) addCenter(settings.storeAddress, fontSmall, false);
    if (settings.storePhone) addCenter('ĐT: ' + settings.storePhone, fontSmall, false);
    addDash();
    addCenter(isProvisional ? 'PHIẾU TẠM TÍNH' : 'HÓA ĐƠN BÁN HÀNG', fontTitle, true);
    addCenter(`${order.displayNo} • ${orderTypeLabel(order.orderType, order.tableName)}`, fontBase, true);
    addRow(`Giờ: ${formatTime(order.createdAt)}`, `TN: ${order.cashierName || settings.cashierName || ''}`, fontSmall, false);
    addDash();

    for (const it of order.items) {
      const lineTotal = it.unitPrice * it.qty;
      addRow(`${it.qty}x ${it.name}`, formatVnd(lineTotal), fontBase, true);
      const modText = (it.modifiers || []).map((m) => m.shortLabel || m.name).join(', ');
      if (modText) addLeft(`(${modText})`, fontSmall, false, 14);
      if (it.note) addLeft(`* ${it.note}`, fontSmall, false, 14);
      y += 4;
    }
    addDash();
    addRow(`Tạm tính (${order.cupCount} món)`, formatVnd(order.subtotal), fontBase, false);
    if (order.discount > 0) addRow('Giảm giá', '-' + formatVnd(order.discount), fontBase, false);
    if (order.vat > 0) addRow(`VAT (${order.vatPercent}%)`, formatVnd(order.vat), fontBase, false);
    addRow('TỔNG CỘNG', formatVnd(order.total), fontTitle, true);

    if (!isProvisional) {
      addRow('Thanh toán', paymentLabel(order.paymentMethod), fontBase, false);
      if (order.paymentMethod === 'CASH') {
        addRow('Khách đưa', formatVnd(order.receivedCash), fontBase, false);
        addRow('Tiền thối', formatVnd(order.changeVnd), fontBase, true);
      }
    }

    // Embed VietQR for provisional or VietQR orders
    let qrCanvas = null;
    if (settings.vietqr && settings.vietqr.bankBin && settings.vietqr.accountNo && (isProvisional || order.paymentMethod === 'VIETQR')) {
      const payload = global.VietQR.buildVietQrPayload({
        bankBin: settings.vietqr.bankBin,
        accountNo: settings.vietqr.accountNo,
        amountVnd: order.total,
        description: order.transferCode || order.displayNo
      });
      if (payload) {
        addDash();
        addCenter('Quét VietQR thanh toán', fontBase, true);
        const qrPx = is58 ? 220 : 280;
        qrCanvas = document.createElement('canvas');
        global.VietQR.renderQrToCanvas(qrCanvas, payload, qrPx);
        ops.push({ type: 'qr', canvas: qrCanvas, size: qrPx, y: y + 6 });
        y += qrPx + 14;
        addCenter(`${settings.vietqr.bankName || ''} • ${settings.vietqr.accountNo}`, fontSmall, true);
        if (settings.vietqr.accountName) addCenter(settings.vietqr.accountName, fontSmall, false);
      }
    }

    addDash();
    if (settings.wifiPass) addCenter('Wifi: ' + settings.wifiPass, fontSmall, false);
    addCenter(settings.receiptFooter || 'Cảm ơn quý khách!', fontSmall, false);
    y += 24;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = y;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, y);
    ctx.fillStyle = '#000000';
    ctx.strokeStyle = '#000000';

    for (const op of ops) {
      if (op.type === 'center') {
        ctx.font = `${op.bold ? 'bold ' : ''}${op.size}px Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(op.text, W / 2, op.y);
      } else if (op.type === 'left') {
        ctx.font = `${op.bold ? 'bold ' : ''}${op.size}px Arial, sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillText(op.text, pad + (op.indent || 0), op.y);
      } else if (op.type === 'row') {
        ctx.font = `${op.bold ? 'bold ' : ''}${op.size}px Arial, sans-serif`;
        ctx.textAlign = 'right';
        ctx.fillText(op.right, W - pad, op.y);
        const rightW = ctx.measureText(op.right).width + 12;
        ctx.textAlign = 'left';
        const maxLeftW = W - pad * 2 - rightW;
        let leftTxt = op.left;
        while (leftTxt.length > 3 && ctx.measureText(leftTxt).width > maxLeftW) {
          leftTxt = leftTxt.slice(0, -2) + '…';
        }
        ctx.fillText(leftTxt, pad, op.y);
      } else if (op.type === 'dash') {
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(pad, op.y);
        ctx.lineTo(W - pad, op.y);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (op.type === 'qr') {
        ctx.drawImage(op.canvas, Math.floor((W - op.size) / 2), op.y);
      }
    }

    return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  }

  function renderBarTicketToPngBase64(order, settings, options) {
    const opts = options || {};
    const is58 = settings.paperWidth === '58mm';
    const W = is58 ? 384 : 576;
    const pad = is58 ? 10 : 16;
    const fontTitle = is58 ? 26 : 32;
    const fontItem = is58 ? 24 : 28;
    const fontSub = is58 ? 20 : 24;
    const title = opts.isAddon
      ? 'PHIẾU ĐẶT ĐỒ (GỌI THÊM)'
      : (opts.isReprint ? 'PHIẾU ĐẶT ĐỒ (IN LẠI)' : 'PHIẾU ĐẶT ĐỒ (BAR)');

    const ops = [];
    let y = 16;
    const mctx = document.createElement('canvas').getContext('2d');

    function addCenter(text, size, bold) {
      mctx.font = `${bold ? 'bold ' : ''}${size}px Arial, sans-serif`;
      for (const ln of wrapCanvasText(mctx, text, W - pad * 2)) {
        ops.push({ type: 'center', text: ln, size, bold, y: y + size });
        y += Math.round(size * 1.28);
      }
    }
    function addLeft(text, size, bold, indent) {
      mctx.font = `${bold ? 'bold ' : ''}${size}px Arial, sans-serif`;
      const ind = indent || 0;
      for (const ln of wrapCanvasText(mctx, text, W - pad * 2 - ind)) {
        ops.push({ type: 'left', text: ln, size, bold, indent: ind, y: y + size });
        y += Math.round(size * 1.28);
      }
    }
    function addDash() {
      y += 6;
      ops.push({ type: 'dash', y });
      y += 12;
    }

    addCenter(title, fontTitle, true);
    addCenter(`${order.displayNo} • ${orderTypeLabel(order.orderType, order.tableName)}`, fontItem, true);
    addCenter(`${formatTime(order.createdAt)} • NV: ${order.cashierName || settings.cashierName || ''}`, fontSub - 2, false);
    addDash();

    for (const it of order.items) {
      addLeft(`[ ${it.qty} ]  ${it.name}`, fontItem, true, 0);
      const modText = (it.modifiers || []).map((m) => m.shortLabel || m.name).join(' • ');
      if (modText) addLeft(`→ ${modText}`, fontSub, true, 16);
      if (it.note) addLeft(`★ Ghi chú: ${it.note}`, fontSub, false, 16);
      y += 10;
    }
    addDash();
    addCenter(`Tổng số ly phiếu này: ${order.cupCount}`, fontSub, true);
    y += 24;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = y;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, y);
    ctx.fillStyle = '#000000';
    ctx.strokeStyle = '#000000';

    for (const op of ops) {
      if (op.type === 'center') {
        ctx.font = `${op.bold ? 'bold ' : ''}${op.size}px Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(op.text, W / 2, op.y);
      } else if (op.type === 'left') {
        ctx.font = `${op.bold ? 'bold ' : ''}${op.size}px Arial, sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillText(op.text, pad + (op.indent || 0), op.y);
      } else if (op.type === 'dash') {
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(pad, op.y);
        ctx.lineTo(W - pad, op.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  }

  function sendPngToRawBt(pngBase64) {
    const payload = 'data:image/png;base64,' + pngBase64;
    // Android Intent scheme is most reliable across Chrome Android & Android WebView
    const intentUrl = 'intent:' + encodeURI(payload) + '#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;';
    window.location.href = intentUrl;
  }

  function triggerBrowserPrint(htmlContent, pageMode) {
    const area = document.getElementById('print-area');
    if (!area) return;
    document.body.classList.remove('print-mode-58', 'print-mode-80', 'print-mode-sticker');
    if (pageMode === 'sticker') document.body.classList.add('print-mode-sticker');
    else if (pageMode === '58mm') document.body.classList.add('print-mode-58');
    else document.body.classList.add('print-mode-80');

    area.innerHTML = htmlContent;
    setTimeout(() => {
      window.print();
    }, 60);
  }

  function printOrderReceipt(order, settings, options) {
    // 1. Native Android WebView bridge hook (Sunmi/iMin APK wrapper)
    if (global.AndroidPOS && typeof global.AndroidPOS.printOrderJson === 'function') {
      global.AndroidPOS.printOrderJson(JSON.stringify({ order, settings, options: options || {} }));
      return;
    }
    // 2. RawBT Android app bridge (Crisp Vietnamese PNG Bitmap + VietQR + Auto-Cut!)
    if (settings.printMode === 'rawbt' && !(options && options.forceBrowser)) {
      const pngB64 = renderReceiptToPngBase64(order, settings, options);
      sendPngToRawBt(pngB64);
      return;
    }
    // 3. Standard browser / Android Print Service
    const html = buildReceiptHtml(order, settings, options);
    triggerBrowserPrint(html, settings.paperWidth === '58mm' ? '58mm' : '80mm');
  }

  function printBarTicket(order, settings, options) {
    if (global.AndroidPOS && typeof global.AndroidPOS.printBarTicketJson === 'function') {
      global.AndroidPOS.printBarTicketJson(JSON.stringify({ order, settings, options: options || {} }));
      return;
    }
    if (settings.printMode === 'rawbt' && !(options && options.forceBrowser)) {
      const pngB64 = renderBarTicketToPngBase64(order, settings, options);
      sendPngToRawBt(pngB64);
      return;
    }
    const html = buildBarTicketHtml(order, settings, options);
    triggerBrowserPrint(html, settings.paperWidth === '58mm' ? '58mm' : '80mm');
  }

  function printCupStickers(order) {
    if (global.AndroidPOS && typeof global.AndroidPOS.printStickersJson === 'function') {
      global.AndroidPOS.printStickersJson(JSON.stringify({ order }));
      return;
    }
    const html = buildCupStickersHtml(order);
    triggerBrowserPrint(html, 'sticker');
  }

  function printShiftReport(shiftData, settings) {
    const html = buildShiftReportHtml(shiftData, settings);
    triggerBrowserPrint(html, settings.paperWidth === '58mm' ? '58mm' : '80mm');
  }

  function buildRecoverySlipHtml(code, settings) {
    const widthClass = settings.paperWidth === '58mm' ? 'paper-58' : 'paper-80';
    return `
      <div class="receipt-doc ${widthClass}">
        <div class="rc-center rc-store">${escHtml(settings.storeName)}</div>
        <div class="rc-dash"></div>
        <div class="rc-center rc-title">MÃ KHÔI PHỤC CHỦ QUÁN</div>
        <div class="rc-center rc-small">(BẢO MẬT — CẤT VÍ / KÉT SẮT)</div>
        <div class="rc-dash"></div>
        <div class="rc-center" style="font-size:20px;font-weight:900;letter-spacing:2px;margin:10px 0">${escHtml(code)}</div>
        <div class="rc-dash"></div>
        <div class="rc-small">• Dùng mã này để đặt lại PIN Chủ quán khi quên (hoạt động 100% offline).</div>
        <div class="rc-small">• Tuyệt đối KHÔNG để nhân viên chụp hoặc biết mã này.</div>
        <div class="rc-center rc-small" style="margin-top:6px">In lúc: ${formatTime(Date.now())}</div>
      </div>`;
  }

  function printRecoverySlip(code, settings) {
    const html = buildRecoverySlipHtml(code, settings);
    triggerBrowserPrint(html, settings.paperWidth === '58mm' ? '58mm' : '80mm');
  }

  global.PosPrinter = {
    buildReceiptHtml,
    buildBarTicketHtml,
    buildCupStickersHtml,
    buildShiftReportHtml,
    buildRecoverySlipHtml,
    printOrderReceipt,
    printBarTicket,
    printCupStickers,
    printShiftReport,
    printRecoverySlip
  };
})(typeof window !== 'undefined' ? window : globalThis);
