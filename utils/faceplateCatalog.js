const fs = require('fs');
const path = require('path');
const ejs = require('ejs');

const FACEPLATES_DIR = path.join(__dirname, '..', 'views', 'faceplates');
const CUSTOM_META_FILE = path.join(FACEPLATES_DIR, '_custom_meta.json');

// 8 Template Bawaan Sistem (Built-in)
const BUILTIN_FACEPLATE_META = {
  rackmount: {
    label: 'Rackmount',
    category: 'Rackmount',
    description: 'Chassis rackmount 19-inch dengan kuping rack kiri-kanan, indikator PWR/SYS & PoE, serta blok port RJ45 dan Fiber.',
    defaultLayout: '2_row',
    rj45Count: 8,
    sfpPlusCount: 2,
    sampleBrand: 'MikroTik',
    sampleModel: 'CRS326-24G-2S+RM',
    isPoe: 1
  },
  non_rackmount: {
    label: 'Non-Rackmount',
    category: 'Desktop',
    description: 'Chassis desktop tanpa rack ear dengan kaki karet di bagian bawah.',
    defaultLayout: '1_row',
    rj45Count: 5,
    sfpCount: 1,
    sampleBrand: 'Ruijie',
    sampleModel: 'RG-ES206GS-P',
    isPoe: 1
  },
  modem_ont: {
    label: 'Modem / ONT',
    category: 'CPE / ISP',
    description: 'Panel belakang Modem / ONT lengkap dengan indikator LED (POWER, PON, LOS, WLAN), antena, tombol ON/OFF, SC/UPC PON, TEL, dan port LAN.',
    defaultLayout: '1_row',
    rj45Count: 4,
    sampleBrand: 'ZTE',
    sampleModel: 'F609 / F670L',
    isPoe: 0
  },
  access_point: {
    label: 'Access Point',
    category: 'Wireless',
    description: 'Bodi Access Point dengan ring LED status, ceruk port ETH0/PoE & LAN, DC 12V, serta lubang Reset.',
    defaultLayout: '1_row',
    rj45Count: 2,
    sampleBrand: 'Ruijie Reyee',
    sampleModel: 'RG-RAP2200(F)',
    isPoe: 1
  },
  home_router: {
    label: 'Home Router',
    category: 'Wireless',
    description: 'Router WiFi dengan 4 antena eksternal, tombol WPS/Reset, serta port pertama otomatis sebagai WAN (biru) dan LAN (kuning).',
    defaultLayout: '1_row',
    rj45Count: 4,
    sampleBrand: 'Ruijie',
    sampleModel: 'RG-EW1200G PRO',
    isPoe: 0
  },
  voip: {
    label: 'VoIP / IP Phone',
    category: 'Voice',
    description: 'Bodi IP Phone lengkap dengan gagang handset, port Internet & PC passthrough, jack DC 5V, dan dudukan stand kaki.',
    defaultLayout: '1_row',
    rj45Count: 2,
    sampleBrand: 'Yealink',
    sampleModel: 'SIP-T31P',
    isPoe: 1
  },
  dvr_nvr: {
    label: 'DVR / NVR',
    category: 'Security',
    description: 'Panel belakang unit perekam CCTV lengkap dengan port output HDMI, VGA, Dual USB, dan blok port jaringan LAN.',
    defaultLayout: '2_row',
    rj45Count: 8,
    sampleBrand: 'Hikvision',
    sampleModel: 'DS-7608NI-Q1/8P',
    isPoe: 1
  },
  cctv: {
    label: 'CCTV / IP Camera',
    category: 'Security',
    description: 'Bodi kamera IP dengan lensa optik, kabel pigtail, port RJ45 PoE, dan konektor daya DC 12V.',
    defaultLayout: '1_row',
    rj45Count: 1,
    sampleBrand: 'Hikvision',
    sampleModel: 'DS-2CD1023G0E-I',
    isPoe: 1
  },
  server_voip: {
    label: 'Server VoIP',
    category: 'Voice',
    description: 'Template faceplate custom Gateway VoIP.',
    defaultLayout: '1_row',
    rj45Count: 3,
    sampleBrand: 'Generic',
    sampleModel: 'Gateway VoIP',
    isPoe: 0
  }
};

function readCustomMeta() {
  try {
    if (!fs.existsSync(CUSTOM_META_FILE)) return {};
    const raw = fs.readFileSync(CUSTOM_META_FILE, 'utf8');
    return JSON.parse(raw) || {};
  } catch (_) {
    return {};
  }
}

function writeCustomMeta(metaObj) {
  if (!fs.existsSync(FACEPLATES_DIR)) {
    fs.mkdirSync(FACEPLATES_DIR, { recursive: true });
  }
  fs.writeFileSync(CUSTOM_META_FILE, JSON.stringify(metaObj, null, 2), 'utf8');
}

function sanitizeTemplateKey(rawKey) {
  return String(rawKey || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function getPreviewHelpers() {
  const getPortStyle = (port) => {
    if (!port.connection_id) {
      return {
        box: 'bg-slate-800 border-slate-600 text-slate-300 hover:border-emerald-400',
        led: 'bg-slate-600',
        speedBadge: null
      };
    }
    const spd = (port.link_speed || '1G').toUpperCase();
    if (spd === '100M') {
      return {
        box: 'bg-amber-950/90 border-amber-400 text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.3)]',
        led: 'bg-amber-400',
        speedBadge: '100M'
      };
    }
    if (spd === '2.5G' || spd === '10G' || spd === '4X10G') {
      return {
        box: 'bg-cyan-950/90 border-cyan-400 text-cyan-200 shadow-[0_0_10px_rgba(34,211,238,0.3)]',
        led: 'bg-cyan-400',
        speedBadge: spd
      };
    }
    if (spd === '25G' || spd === '40G' || spd === '100G') {
      return {
        box: 'bg-purple-950/90 border-purple-400 text-purple-200 shadow-[0_0_10px_rgba(192,132,252,0.3)]',
        led: 'bg-purple-400',
        speedBadge: spd
      };
    }
    return {
      box: 'bg-emerald-950/90 border-emerald-400 text-emerald-200 shadow-[0_0_10px_rgba(16,185,129,0.28)]',
      led: 'bg-emerald-400',
      speedBadge: '1G'
    };
  };

  const fiberTypes = [
    { key: 'SFP', widthClass: 'w-14', badgeColor: 'text-sky-300', isQuad: false },
    { key: 'SFP+', widthClass: 'w-14', badgeColor: 'text-indigo-300', isQuad: false },
    { key: 'QSFP+', widthClass: 'w-20', badgeColor: 'text-purple-300', isQuad: true },
    { key: 'QSFP28', widthClass: 'w-20', badgeColor: 'text-amber-300', isQuad: true }
  ];

  return { getPortStyle, fiberTypes };
}

function buildDummyPortGroups(meta) {
  const rj45 = [];
  const totalRj45 = Math.max(0, Math.min(24, parseInt(meta.rj45Count, 10) || 1));

  for (let i = 1; i <= totalRj45; i++) {
    const isConnected = i === 1 || (totalRj45 >= 4 && i === 3);
    rj45.push({
      id: i,
      port_name: `Port ${i}`,
      port_type: 'RJ45',
      port_capacity: '1G',
      connection_id: isConnected ? i : null,
      link_speed: i === 1 ? '1G' : (i === 3 ? '100M' : null),
      peer_device_hostname: i === 1 ? 'SW-ACCESS-01' : null,
      peer_port_name: i === 1 ? 'Port 12' : null,
      end_device_info: i === 3 ? 'Workstation Admin' : null
    });
  }

  const sfp = [];
  for (let i = 1; i <= (parseInt(meta.sfpCount, 10) || 0); i++) {
    sfp.push({
      id: 100 + i,
      port_name: `SFP-${i}`,
      port_type: 'SFP',
      port_capacity: '1G',
      connection_id: i === 1 ? 101 : null,
      link_speed: i === 1 ? '1G' : null,
      peer_device_hostname: i === 1 ? 'DIST-SW-02' : null,
      peer_port_name: i === 1 ? 'SFP-1' : null,
      end_device_info: null
    });
  }

  const sfpPlus = [];
  for (let i = 1; i <= (parseInt(meta.sfpPlusCount, 10) || 0); i++) {
    sfpPlus.push({
      id: 200 + i,
      port_name: `SFP+-${i}`,
      port_type: 'SFP+',
      port_capacity: '10G',
      connection_id: i === 1 ? 201 : null,
      link_speed: i === 1 ? '10G' : null,
      peer_device_hostname: i === 1 ? 'CORE-ROUTER' : null,
      peer_port_name: i === 1 ? 'SFP+-1' : null,
      end_device_info: null
    });
  }

  return {
    RJ45: rj45,
    SFP: sfp,
    'SFP+': sfpPlus,
    'QSFP+': [],
    QSFP28: []
  };
}

/**
 * Uji render EJS di memori sebelum disimpan atau untuk Live Preview di modal
 */
function renderFaceplatePreview(rawCode, options = {}) {
  const key = sanitizeTemplateKey(options.key || 'preview');
  const label = String(options.label || 'Preview Device').trim();
  const category = String(options.category || 'End-Device').trim();
  const defaultLayout = options.defaultLayout === '2_row' ? '2_row' : '1_row';
  const rj45Count = Math.max(0, Math.min(24, parseInt(options.rj45Count, 10) || 1));

  const dummyDevice = {
    hostname: `DEMO-${(key || 'UNIT').toUpperCase()}`,
    brand: options.sampleBrand || 'Generic',
    model: options.sampleModel || label,
    type_name: category,
    is_poe: 0,
    port_layout: defaultLayout
  };

  const portGroups = buildDummyPortGroups({ rj45Count });
  const { getPortStyle, fiberTypes } = getPreviewHelpers();

  return ejs.render(rawCode, {
    device: dummyDevice,
    portGroups,
    isTwoRow: defaultLayout === '2_row',
    getPortStyle,
    fiberTypes
  });
}

function getFaceplateCatalog() {
  if (!fs.existsSync(FACEPLATES_DIR)) return [];

  const customMeta = readCustomMeta();
  const files = fs.readdirSync(FACEPLATES_DIR).filter(
    (f) => f.endsWith('.ejs') && f !== 'faceplates.ejs'
  );
  const builtinKeys = Object.keys(BUILTIN_FACEPLATE_META);

  files.sort((a, b) => {
    const keyA = a.replace(/\.ejs$/, '');
    const keyB = b.replace(/\.ejs$/, '');
    const idxA = builtinKeys.indexOf(keyA);
    const idxB = builtinKeys.indexOf(keyB);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return keyA.localeCompare(keyB);
  });

  return files.map((filename) => {
    const key = filename.replace(/\.ejs$/, '');
    const fullPath = path.join(FACEPLATES_DIR, filename);
    const rawCode = fs.readFileSync(fullPath, 'utf8');
    const isBuiltin = Boolean(BUILTIN_FACEPLATE_META[key]);

    const meta = BUILTIN_FACEPLATE_META[key] || customMeta[key] || {
      label: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      category: 'Custom',
      description: `Template faceplate custom dari views/faceplates/${filename}.`,
      defaultLayout: '1_row',
      rj45Count: 1,
      sampleBrand: 'Generic',
      sampleModel: key.toUpperCase(),
      isPoe: 0
    };

    const isTwoRow = meta.defaultLayout === '2_row';
    const dummyDevice = {
      hostname: `DEMO-${key.toUpperCase()}`,
      brand: meta.sampleBrand || 'Generic',
      model: meta.sampleModel || meta.label,
      type_name: meta.label,
      is_poe: meta.isPoe || 0,
      port_layout: isTwoRow ? '2_row' : '1_row'
    };

    return {
      key,
      filename,
      filepath: `views/faceplates/${filename}`,
      isBuiltin,
      label: meta.label,
      category: meta.category || 'Custom',
      description: meta.description || '',
      defaultLayout: isTwoRow ? '2_row' : '1_row',
      rj45Count: meta.rj45Count || 1,
      sampleBrand: meta.sampleBrand || '',
      sampleModel: meta.sampleModel || '',
      isTwoRow,
      dummyDevice,
      dummyPortGroups: buildDummyPortGroups(meta),
      rawCode
    };
  });
}

function saveCustomFaceplate(payload, isEdit = false) {
  const key = sanitizeTemplateKey(payload.key);
  if (!key || key.length < 2) {
    throw new Error('Key / nama file faceplate minimal 2 karakter (huruf kecil, angka, atau underscore).');
  }
  if (key === 'faceplates' || BUILTIN_FACEPLATE_META[key]) {
    throw new Error(`Key "${key}" dicadangkan atau merupakan template bawaan sistem dan tidak dapat ditimpa.`);
  }

  const label = String(payload.label || '').trim();
  if (!label) {
    throw new Error('Nama tampilan faceplate wajib diisi.');
  }

  const rawCode = String(payload.rawCode || '').trim();
  if (!rawCode) {
    throw new Error('Kode HTML / EJS faceplate tidak boleh kosong.');
  }

  const targetFile = path.join(FACEPLATES_DIR, `${key}.ejs`);
  if (!isEdit && fs.existsSync(targetFile)) {
    throw new Error(`File views/faceplates/${key}.ejs sudah ada. Gunakan key lain atau edit template yang sudah ada.`);
  }

  const defaultLayout = payload.defaultLayout === '2_row' ? '2_row' : '1_row';
  const rj45Count = Math.max(0, Math.min(24, parseInt(payload.rj45Count, 10) || 1));

  // Uji render terlebih dahulu agar tidak menyimpan kode EJS yang error
  try {
    renderFaceplatePreview(rawCode, {
      key,
      label,
      category: payload.category || 'End-Device',
      defaultLayout,
      rj45Count,
      sampleBrand: payload.sampleBrand,
      sampleModel: payload.sampleModel
    });
  } catch (err) {
    throw new Error(`Sintaks EJS/HTML tidak valid: ${err.message}`);
  }

  if (!fs.existsSync(FACEPLATES_DIR)) {
    fs.mkdirSync(FACEPLATES_DIR, { recursive: true });
  }
  fs.writeFileSync(targetFile, rawCode, 'utf8');

  const customMeta = readCustomMeta();
  customMeta[key] = {
    label,
    category: String(payload.category || 'End-Device').trim(),
    description: String(payload.description || '').trim() || `Template faceplate custom ${label}.`,
    defaultLayout,
    rj45Count,
    sampleBrand: String(payload.sampleBrand || 'Generic').trim(),
    sampleModel: String(payload.sampleModel || label).trim(),
    isPoe: 0
  };
  writeCustomMeta(customMeta);

  return key;
}

function deleteCustomFaceplate(rawKey) {
  const key = sanitizeTemplateKey(rawKey);
  if (!key || key === 'faceplates' || BUILTIN_FACEPLATE_META[key]) {
    throw new Error('Template bawaan sistem tidak dapat dihapus.');
  }

  const targetFile = path.join(FACEPLATES_DIR, `${key}.ejs`);
  if (fs.existsSync(targetFile)) {
    fs.unlinkSync(targetFile);
  }

  const customMeta = readCustomMeta();
  delete customMeta[key];
  writeCustomMeta(customMeta);
}

module.exports = {
  getFaceplateCatalog,
  renderFaceplatePreview,
  saveCustomFaceplate,
  deleteCustomFaceplate
};