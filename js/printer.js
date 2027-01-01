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

  // RawBT plain UTF-8 ESC/POS fallback for Android POS terminals with RawBT installed
  function buildRawTextForRawBt(order, settings) {
    const formatVnd = global.PosStore.formatVnd;
    const width = settings.paperWidth === '58mm' ? 32 : 46;
    const line = '-'.repeat(width);
    const rows = [
      settings.storeName,
      settings.storeAddress,
      line,
      `HOA DON ${order.displayNo} - ${orderTypeLabel(order.orderType, order.tableName)}`,
      `Gio: ${formatTime(order.createdAt)} | TN: ${order.cashierName}`,
      line
    ];
    for (const it of order.items) {
      rows.push(`${it.qty}x ${it.name} : ${formatVnd(it.unitPrice * it.qty)}`);
      const modText = (it.modifiers || []).map((m) => m.shortLabel || m.name).join(', ');
      if (modText) rows.push(`   (${modText})`);
      if (it.note) rows.push(`   * ${it.note}`);
    }
    rows.push(line);
    rows.push(`Tam tinh: ${formatVnd(order.subtotal)}`);
    if (order.discount > 0) rows.push(`Giam gia: -${formatVnd(order.discount)}`);
    if (order.vat > 0) rows.push(`VAT (${order.vatPercent}%): ${formatVnd(order.vat)}`);
    rows.push(`TONG CONG: ${formatVnd(order.total)}`);
    rows.push(`Thanh toan: ${paymentLabel(order.paymentMethod)}`);
    if (order.paymentMethod === 'CASH') {
      rows.push(`Khach dua: ${formatVnd(order.receivedCash)} | Thoi: ${formatVnd(order.changeVnd)}`);
    }
    rows.push(line);
    rows.push(settings.receiptFooter || 'Cam on quy khach!');
    rows.push('\n\n\n');
    return rows.join('\n');
  }

  function printViaRawBt(text) {
    const utf8 = unescape(encodeURIComponent(text));
    const b64 = btoa(utf8);
    window.location.href = 'rawbt:base64,' + b64;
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
    // 2. RawBT Android app bridge
    if (settings.printMode === 'rawbt' && !(options && options.forceBrowser)) {
      printViaRawBt(buildRawTextForRawBt(order, settings));
      return;
    }
    // 3. Standard browser / Android Print Service
    const html = buildReceiptHtml(order, settings, options);
    triggerBrowserPrint(html, settings.paperWidth === '58mm' ? '58mm' : '80mm');
  }

  function buildBarRawTextForRawBt(order, settings, options) {
    const opts = options || {};
    const width = settings.paperWidth === '58mm' ? 32 : 46;
    const line = '-'.repeat(width);
    const title = opts.isAddon ? 'BAO PHA CHE (GOI THEM)' : (opts.isReprint ? 'BAO PHA CHE (IN LAI)' : 'PHIEU BAO PHA CHE (BAR)');
    const rows = [
      title,
      `${order.displayNo} - ${orderTypeLabel(order.orderType, order.tableName)}`,
      `Gio: ${formatTime(order.createdAt)}`,
      line
    ];
    for (const it of order.items) {
      rows.push(`[ ${it.qty} ] ${it.name}`);
      const modText = (it.modifiers || []).map((m) => m.shortLabel || m.name).join(' | ');
      if (modText) rows.push(`   -> ${modText}`);
      if (it.note) rows.push(`   * ${it.note}`);
    }
    rows.push(line);
    rows.push(`Tong so ly: ${order.cupCount}`);
    rows.push('\n\n\n');
    return rows.join('\n');
  }

  function printBarTicket(order, settings, options) {
    if (global.AndroidPOS && typeof global.AndroidPOS.printBarTicketJson === 'function') {
      global.AndroidPOS.printBarTicketJson(JSON.stringify({ order, settings, options: options || {} }));
      return;
    }
    if (settings.printMode === 'rawbt' && !(options && options.forceBrowser)) {
      printViaRawBt(buildBarRawTextForRawBt(order, settings, options));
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
