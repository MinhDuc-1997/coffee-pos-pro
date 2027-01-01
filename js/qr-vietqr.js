/**
 * VietQR (EMVCo / NAPAS 247) Offline Encoder + Pure-JS QR Code Canvas Renderer
 * Zero external dependencies — works 100% offline on Web, PWA, and Android POS WebView.
 */
(function (global) {
  'use strict';

  // Popular Vietnamese Banks (NAPAS BINs)
  const VN_BANKS = [
    { bin: '970436', code: 'VCB', name: 'Vietcombank' },
    { bin: '970407', code: 'TCB', name: 'Techcombank' },
    { bin: '970422', code: 'MB', name: 'MB Bank' },
    { bin: '970416', code: 'ACB', name: 'ACB' },
    { bin: '970418', code: 'BIDV', name: 'BIDV' },
    { bin: '970415', code: 'ICB', name: 'VietinBank' },
    { bin: '970405', code: 'VBA', name: 'Agribank' },
    { bin: '970432', code: 'VPB', name: 'VPBank' },
    { bin: '970423', code: 'TPB', name: 'TPBank' },
    { bin: '970403', code: 'STB', name: 'Sacombank' },
    { bin: '970437', code: 'HDB', name: 'HDBank' },
    { bin: '970441', code: 'VIB', name: 'VIB' },
    { bin: '970448', code: 'OCB', name: 'OCB' },
    { bin: '970426', code: 'MSB', name: 'MSB' },
    { bin: '970443', code: 'SHB', name: 'SHB' },
    { bin: '970431', code: 'EIB', name: 'Eximbank' },
    { bin: '970454', code: 'VCCB', name: 'BVBank (Timo)' }
  ];

  function tlv(id, value) {
    const str = String(value);
    const len = str.length.toString().padStart(2, '0');
    return id + len + str;
  }

  function sanitizeAscii(text, maxLen) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, (m) => (m === 'đ' ? 'd' : 'D'))
      .replace(/[^A-Za-z0-9 \-_.]/g, '')
      .trim()
      .slice(0, maxLen || 25);
  }

  // CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF)
  function crc16CcittFalse(str) {
    let crc = 0xffff;
    for (let i = 0; i < str.length; i++) {
      crc ^= (str.charCodeAt(i) & 0xff) << 8;
      for (let b = 0; b < 8; b++) {
        if (crc & 0x8000) {
          crc = ((crc << 1) ^ 0x1021) & 0xffff;
        } else {
          crc = (crc << 1) & 0xffff;
        }
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  /**
   * Build EMVCo / NAPAS 247 Dynamic VietQR Payload
   * @param {Object} opts { bankBin, accountNo, amountVnd, description }
   */
  function buildVietQrPayload(opts) {
    const bankBin = String(opts.bankBin || '').replace(/\D/g, '');
    const accountNo = String(opts.accountNo || '').trim();
    const amount = Math.max(0, Math.round(Number(opts.amountVnd) || 0));
    const desc = sanitizeAscii(opts.description || '', 25);

    if (!bankBin || !accountNo) return '';

    const beneficiary = tlv('00', bankBin) + tlv('01', accountNo);
    const merchantInfo = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');

    let payload = '';
    payload += tlv('00', '01'); // Payload Format Indicator
    payload += tlv('01', amount > 0 ? '12' : '11'); // 12 = Dynamic QR, 11 = Static QR
    payload += tlv('38', merchantInfo);
    payload += tlv('53', '704'); // VND
    if (amount > 0) {
      payload += tlv('54', String(amount));
    }
    payload += tlv('58', 'VN');
    if (desc) {
      payload += tlv('62', tlv('08', desc));
    }
    payload += '6304';
    payload += crc16CcittFalse(payload);
    return payload;
  }

  // =========================================================================
  // Pure-JS ISO/IEC 18004 QR Code Generator (Byte Mode, ECC Level M, V1..V10)
  // =========================================================================
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ res[0];
      for (let j = 0; j < ecCount - 1; j++) res[j] = res[j + 1];
      res[ecCount - 1] = 0;
      for (let j = 0; j < ecCount; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return res;
  }

  // Version 1..10 tables for ECC Level M:
  // [totalCodewords, ecPerBlock, [[numBlocks, dataCodewordsPerBlock], ...], alignmentPositions]
  const QR_VERSIONS_M = {
    1:  [26,  10, [[1, 16]], []],
    2:  [44,  16, [[1, 28]], [6, 18]],
    3:  [70,  26, [[1, 44]], [6, 22]],
    4:  [100, 18, [[2, 32]], [6, 26]],
    5:  [134, 24, [[2, 43]], [6, 30]],
    6:  [172, 16, [[4, 27]], [6, 34]],
    7:  [196, 18, [[4, 31]], [6, 22, 38]],
    8:  [242, 22, [[2, 38], [2, 39]], [6, 24, 42]],
    9:  [292, 22, [[3, 36], [2, 37]], [6, 26, 46]],
    10: [346, 26, [[4, 43], [1, 44]], [6, 28, 50]]
  };

  function utf8Bytes(str) {
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function pickVersionM(byteLen) {
    for (let v = 1; v <= 10; v++) {
      const blocks = QR_VERSIONS_M[v][2];
      const dataCapacityBytes = blocks.reduce((s, b) => s + b[0] * b[1], 0);
      const headerBits = 4 + (v <= 9 ? 8 : 16);
      const neededBytes = Math.ceil((headerBits + byteLen * 8) / 8);
      if (neededBytes <= dataCapacityBytes) return v;
    }
    throw new Error('QR payload exceeds supported Version 10 capacity');
  }

  function encodeDataCodewords(bytes, version) {
    const blocks = QR_VERSIONS_M[version][2];
    const totalDataBytes = blocks.reduce((s, b) => s + b[0] * b[1], 0);
    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    }
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = totalDataBytes * 8;
    const termLen = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < termLen; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let val = 0;
      for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
      codewords.push(val);
    }
    const pads = [0xec, 0x11];
    let pi = 0;
    while (codewords.length < totalDataBytes) {
      codewords.push(pads[pi++ % 2]);
    }
    return codewords;
  }

  function interleaveBlocks(dataCodewords, version) {
    const ecPerBlock = QR_VERSIONS_M[version][1];
    const blockSpecs = QR_VERSIONS_M[version][2];
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (const [count, len] of blockSpecs) {
      for (let i = 0; i < count; i++) {
        const slice = dataCodewords.slice(offset, offset + len);
        offset += len;
        dataBlocks.push(slice);
        ecBlocks.push(Array.from(rsRemainder(slice, ecPerBlock)));
      }
    }
    const result = [];
    const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (const b of dataBlocks) if (i < b.length) result.push(b[i]);
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const b of ecBlocks) result.push(b[i]);
    }
    return result;
  }

  function makeMatrix(size) {
    const m = [];
    for (let y = 0; y < size; y++) m.push(new Int8Array(size)); // 0=unset, 1=dark, -1=light
    return m;
  }

  function makeBoolMatrix(size) {
    const m = [];
    for (let y = 0; y < size; y++) m.push(new Uint8Array(size));
    return m;
  }

  function computeFormatBits(eccBits, mask) {
    const data = (eccBits << 3) | mask;
    let rem = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) rem ^= poly << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function computeVersionBits(version) {
    let rem = version << 12;
    const poly = 0x1f25;
    for (let i = 17; i >= 12; i--) {
      if ((rem >> i) & 1) rem ^= poly << (i - 12);
    }
    return (version << 12) | rem;
  }

  function generateQrMatrix(text) {
    const bytes = utf8Bytes(String(text));
    const version = pickVersionM(bytes.length);
    const size = version * 4 + 17;
    const codewords = interleaveBlocks(encodeDataCodewords(bytes, version), version);

    const modules = makeMatrix(size);
    const isFunc = makeBoolMatrix(size);

    function setFunc(x, y, dark) {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      modules[y][x] = dark ? 1 : -1;
      isFunc[y][x] = 1;
    }

    function drawFinder(cx, cy) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          const dark = dist !== 2 && dist !== 4;
          setFunc(x, y, dark);
        }
      }
    }

    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);

    // Alignment patterns
    const aligns = QR_VERSIONS_M[version][3];
    for (let i = 0; i < aligns.length; i++) {
      for (let j = 0; j < aligns.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === aligns.length - 1) || (i === aligns.length - 1 && j === 0)) {
          continue;
        }
        const cx = aligns[i], cy = aligns[j];
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            setFunc(cx + dx, cy + dy, dist !== 1);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!isFunc[6][i]) setFunc(i, 6, i % 2 === 0);
      if (!isFunc[i][6]) setFunc(6, i, i % 2 === 0);
    }

    // Dark module + reserve format info
    setFunc(8, size - 8, true);
    for (let i = 0; i <= 8; i++) {
      if (!isFunc[8][i]) { isFunc[8][i] = 1; modules[8][i] = -1; }
      if (!isFunc[i][8]) { isFunc[i][8] = 1; modules[i][8] = -1; }
    }
    for (let i = size - 8; i < size; i++) {
      if (!isFunc[8][i]) { isFunc[8][i] = 1; modules[8][i] = -1; }
      if (!isFunc[i][8]) { isFunc[i][8] = 1; modules[i][8] = -1; }
    }

    // Version info for version >= 7
    if (version >= 7) {
      const vBits = computeVersionBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = ((vBits >> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    // Place data bits in zigzag
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let vert = 0; vert < size; vert++) {
        const y = upward ? size - 1 - vert : vert;
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          if (!isFunc[y][x]) {
            let dark = false;
            if (bitIdx < totalBits) {
              dark = ((codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1) === 1;
              bitIdx++;
            }
            modules[y][x] = dark ? 1 : -1;
          }
        }
      }
    }

    // Choose best mask (0..7) using penalty score
    const maskFns = [
      (x, y) => (x + y) % 2 === 0,
      (x, y) => y % 2 === 0,
      (x, y) => x % 3 === 0,
      (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
      (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
      (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
    ];

    function applyFormat(mat, mask) {
      // ECC Level M format indicator bits = 00
      const fBits = computeFormatBits(0b00, mask);
      for (let i = 0; i <= 5; i++) mat[8][i] = ((fBits >> (14 - i)) & 1) ? 1 : -1;
      mat[8][7] = ((fBits >> 8) & 1) ? 1 : -1;
      mat[8][8] = ((fBits >> 7) & 1) ? 1 : -1;
      mat[7][8] = ((fBits >> 6) & 1) ? 1 : -1;
      for (let i = 9; i < 15; i++) mat[14 - i][8] = ((fBits >> (14 - i)) & 1) ? 1 : -1;

      for (let i = 0; i < 8; i++) mat[size - 1 - i][8] = ((fBits >> (14 - i)) & 1) ? 1 : -1;
      for (let i = 8; i < 15; i++) mat[8][size - 15 + i] = ((fBits >> (14 - i)) & 1) ? 1 : -1;
    }

    function scoreMatrix(mat) {
      let penalty = 0;
      let darkCount = 0;
      for (let y = 0; y < size; y++) {
        let runColor = mat[y][0], runLen = 1;
        for (let x = 1; x < size; x++) {
          if (mat[y][x] === runColor) runLen++;
          else {
            if (runLen >= 5) penalty += 3 + (runLen - 5);
            runColor = mat[y][x];
            runLen = 1;
          }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
      }
      for (let x = 0; x < size; x++) {
        let runColor = mat[0][x], runLen = 1;
        for (let y = 1; y < size; y++) {
          if (mat[y][x] === runColor) runLen++;
          else {
            if (runLen >= 5) penalty += 3 + (runLen - 5);
            runColor = mat[y][x];
            runLen = 1;
          }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
      }
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (mat[y][x] === 1) darkCount++;
          if (x < size - 1 && y < size - 1) {
            const c = mat[y][x];
            if (c === mat[y][x + 1] && c === mat[y + 1][x] && c === mat[y + 1][x + 1]) {
              penalty += 3;
            }
          }
        }
      }
      const k = Math.floor(Math.abs((darkCount * 100) / (size * size) - 50) / 5);
      penalty += k * 10;
      return penalty;
    }

    let bestMat = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const candidate = modules.map((row) => new Int8Array(row));
      const fn = maskFns[m];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (!isFunc[y][x] && fn(x, y)) {
            candidate[y][x] = -candidate[y][x];
          }
        }
      }
      applyFormat(candidate, m);
      const sc = scoreMatrix(candidate);
      if (sc < bestScore) {
        bestScore = sc;
        bestMat = candidate;
      }
    }

    return { size, modules: bestMat };
  }

  function renderQrToCanvas(canvas, text, pixelSize) {
    const px = pixelSize || 240;
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, px, px);
    if (!text) return;

    const { size, modules } = generateQrMatrix(text);
    const quiet = 3;
    const totalModules = size + quiet * 2;
    const cell = Math.floor(px / totalModules);
    const offset = Math.floor((px - cell * totalModules) / 2);

    ctx.fillStyle = '#000000';
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (modules[y][x] === 1) {
          ctx.fillRect(offset + (x + quiet) * cell, offset + (y + quiet) * cell, cell, cell);
        }
      }
    }
  }

  function renderQrToDataUrl(text, pixelSize) {
    const c = document.createElement('canvas');
    renderQrToCanvas(c, text, pixelSize || 240);
    return c.toDataURL('image/png');
  }

  global.VietQR = {
    VN_BANKS,
    buildVietQrPayload,
    crc16CcittFalse,
    generateQrMatrix,
    renderQrToCanvas,
    renderQrToDataUrl
  };
})(typeof window !== 'undefined' ? window : globalThis);
