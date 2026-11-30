const db = require('../db');
const { logAudit } = require('../utils/auditLogger');

// =========================================================
// HELPER NORMALISASI IKON SVG & WARNA AKSEN TOPOLOGI
// =========================================================
function sanitizeAccentColor(rawColor) {
  const val = String(rawColor || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(val) ? val.toLowerCase() : '#64748b';
}

function normalizeInnerSvg(rawSvg) {
  if (!rawSvg || !String(rawSvg).trim()) return null;
  let cleaned = String(rawSvg).trim();

  // Jika user menempelkan tag <svg ...>...</svg> lengkap, ambil bagian dalamnya saja
  const outerMatch = cleaned.match(/^<svg\b[^>]*>([\s\S]*?)<\/svg>$/i);
  if (outerMatch) {
    cleaned = outerMatch[1].trim();
  }

  // Hapus tag <script> atau atribut event handler berbahaya
  cleaned = cleaned
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*["'][^"']*["']/gi, '');

  return cleaned || null;
}

// =========================================================
// HELPER FILTER HAK AKSES CABANG (UNTUK HITUNGAN UNIT PERANGKAT)
// =========================================================
function buildDeviceBranchFilter(req, tableAlias = 'd') {
  const selectedBranchId = req.selectedBranchId || 'all';
  const accessibleBranches = req.accessibleBranches || [];

  if (selectedBranchId === 'none' || accessibleBranches.length === 0) {
    return { sql: 'AND 1 = 0', params: [] };
  }

  if (selectedBranchId !== 'all') {
    return {
      sql: `AND ${tableAlias}.branch_id = ?`,
      params: [selectedBranchId]
    };
  }

  const placeholders = accessibleBranches.map(() => '?').join(',');
  return {
    sql: `AND ${tableAlias}.branch_id IN (${placeholders})`,
    params: accessibleBranches.map(b => b.id)
  };
}

// =========================================================
// 1. MASTER DEVICE TYPES / JENIS PERANGKAT (/device-types)
// =========================================================
exports.indexDeviceTypes = (req, res) => {
  const errorMsg = req.query.error || null;
  const successMsg = req.query.success || null;
  const { sql: branchFilterSql, params: branchParams } = buildDeviceBranchFilter(req, 'd');

  const rawTypes = db.prepare(`
    SELECT dt.*,
      (SELECT COUNT(*) FROM devices d WHERE d.device_type_id = dt.id ${branchFilterSql}) AS device_count
    FROM device_types dt
    ORDER BY dt.type_name ASC
  `).all(...branchParams);

  const branchBreakdownRows = db.prepare(`
    SELECT
      d.device_type_id,
      b.branch_code,
      b.branch_name,
      COUNT(d.id) AS unit_count
    FROM devices d
    JOIN branches b ON d.branch_id = b.id
    WHERE 1 = 1 ${branchFilterSql}
    GROUP BY d.device_type_id, b.id, b.branch_code, b.branch_name
    ORDER BY b.branch_code ASC
  `).all(...branchParams);

  const deviceTypes = rawTypes.map(dt => {
    const branchItems = branchBreakdownRows.filter(r => r.device_type_id === dt.id);
    return {
      ...dt,
      rowspan: Math.max(branchItems.length, 1),
      branches: branchItems
    };
  });

  res.render('assets/device-types', {
    title: 'Master Jenis Perangkat',
    activeMenu: 'device-types',
    deviceTypes,
    errorMsg,
    successMsg
  });
};

exports.storeDeviceType = (req, res) => {
  const { type_name, is_switch, topology_accent_color, topology_icon_svg } = req.body;
  const switchFlag = is_switch === '1' ? 1 : 0;
  const accentColor = sanitizeAccentColor(topology_accent_color);
  const iconSvg = normalizeInnerSvg(topology_icon_svg);

  if (!type_name || !type_name.trim()) {
    return res.redirect('/device-types?error=' + encodeURIComponent('Nama jenis perangkat wajib diisi.'));
  }

  try {
    const info = db.prepare(`
      INSERT INTO device_types (type_name, is_switch, topology_accent_color, topology_icon_svg)
      VALUES (?, ?, ?, ?)
    `).run(type_name.trim(), switchFlag, accentColor, iconSvg);

    logAudit(req, {
      action: 'CREATE',
      entityType: 'device_type',
      entityId: info.lastInsertRowid,
      description: `Menambahkan jenis perangkat "${type_name.trim()}".`
    });
    res.redirect('/device-types?success=' + encodeURIComponent(`Jenis perangkat "${type_name.trim()}" berhasil ditambahkan.`));
  } catch (err) {
    res.redirect('/device-types?error=' + encodeURIComponent('Jenis perangkat sudah ada atau gagal disimpan.'));
  }
};

exports.updateDeviceType = (req, res) => {
  const { id } = req.params;
  const { type_name, is_switch, topology_accent_color, topology_icon_svg } = req.body;
  const switchFlag = is_switch === '1' ? 1 : 0;
  const accentColor = sanitizeAccentColor(topology_accent_color);
  const iconSvg = normalizeInnerSvg(topology_icon_svg);

  if (!type_name || !type_name.trim()) {
    return res.redirect('/device-types?error=' + encodeURIComponent('Nama jenis perangkat wajib diisi.'));
  }

  try {
    db.prepare(`
      UPDATE device_types
      SET type_name = ?, is_switch = ?, topology_accent_color = ?, topology_icon_svg = ?
      WHERE id = ?
    `).run(type_name.trim(), switchFlag, accentColor, iconSvg, id);

    logAudit(req, {
      action: 'UPDATE',
      entityType: 'device_type',
      entityId: id,
      description: `Memperbarui jenis perangkat menjadi "${type_name.trim()}".`
    });
    res.redirect('/device-types?success=' + encodeURIComponent(`Jenis perangkat berhasil diperbarui menjadi "${type_name.trim()}".`));
  } catch (err) {
    res.redirect('/device-types?error=' + encodeURIComponent('Gagal memperbarui jenis perangkat (nama duplikat).'));
  }
};

exports.destroyDeviceType = (req, res) => {
  const { id } = req.params;
  // Validasi tetap global lintas cabang agar tidak menghapus master yang dipakai cabang lain
  const usage = db.prepare('SELECT COUNT(*) AS total FROM devices WHERE device_type_id = ?').get(id);
  if (usage && usage.total > 0) {
    return res.redirect('/device-types?error=' + encodeURIComponent(`Jenis perangkat tidak dapat dihapus karena masih digunakan oleh ${usage.total} perangkat.`));
  }

  const target = db.prepare('SELECT type_name FROM device_types WHERE id = ?').get(id);
  db.prepare('DELETE FROM device_types WHERE id = ?').run(id);
  if (target) {
    logAudit(req, {
      action: 'DELETE',
      entityType: 'device_type',
      entityId: id,
      description: `Menghapus jenis perangkat "${target.type_name}".`
    });
  }
  res.redirect('/device-types?success=' + encodeURIComponent('Jenis perangkat berhasil dihapus.'));
};

// =========================================================
// 2. MASTER BRAND / MERK (/brands)
// =========================================================
exports.indexBrands = (req, res) => {
  const errorMsg = req.query.error || null;
  const successMsg = req.query.success || null;
  const { sql: branchFilterSql, params: branchParams } = buildDeviceBranchFilter(req, 'd');

  const brands = db.prepare(`
    SELECT b.*,
      (SELECT COUNT(*) FROM device_models dm WHERE dm.brand_id = b.id) AS model_count,
      (SELECT COUNT(*) FROM devices d WHERE d.brand_id = b.id ${branchFilterSql}) AS device_count
    FROM brands b
    ORDER BY b.brand_name ASC
  `).all(...branchParams);

  res.render('assets/brands', {
    title: 'Master Brand / Merk',
    activeMenu: 'brands',
    brands,
    errorMsg,
    successMsg
  });
};

exports.storeBrand = (req, res) => {
  const { brand_name } = req.body;
  if (!brand_name || !brand_name.trim()) {
    return res.redirect('/brands?error=' + encodeURIComponent('Nama brand wajib diisi.'));
  }

  try {
    const info = db.prepare('INSERT INTO brands (brand_name) VALUES (?)').run(brand_name.trim());
    logAudit(req, {
      action: 'CREATE',
      entityType: 'brand',
      entityId: info.lastInsertRowid,
      description: `Menambahkan master brand "${brand_name.trim()}".`
    });
    res.redirect('/brands?success=' + encodeURIComponent(`Brand "${brand_name.trim()}" berhasil ditambahkan.`));
  } catch (err) {
    res.redirect('/brands?error=' + encodeURIComponent('Brand sudah terdaftar atau gagal disimpan.'));
  }
};

exports.updateBrand = (req, res) => {
  const { id } = req.params;
  const { brand_name } = req.body;
  if (!brand_name || !brand_name.trim()) {
    return res.redirect('/brands?error=' + encodeURIComponent('Nama brand wajib diisi.'));
  }

  try {
    db.prepare('UPDATE brands SET brand_name = ? WHERE id = ?').run(brand_name.trim(), id);
    db.prepare('UPDATE devices SET brand = ? WHERE brand_id = ?').run(brand_name.trim(), id);

    logAudit(req, {
      action: 'UPDATE',
      entityType: 'brand',
      entityId: id,
      description: `Memperbarui nama brand menjadi "${brand_name.trim()}".`
    });
    res.redirect('/brands?success=' + encodeURIComponent(`Brand berhasil diperbarui menjadi "${brand_name.trim()}".`));
  } catch (err) {
    res.redirect('/brands?error=' + encodeURIComponent('Gagal memperbarui brand (nama sudah digunakan).'));
  }
};

exports.destroyBrand = (req, res) => {
  const { id } = req.params;
  // Validasi tetap global lintas cabang agar tidak menghapus master yang dipakai cabang lain
  const usedDevices = db.prepare('SELECT COUNT(*) AS total FROM devices WHERE brand_id = ?').get(id);
  if (usedDevices && usedDevices.total > 0) {
    return res.redirect('/brands?error=' + encodeURIComponent(`Brand tidak dapat dihapus karena masih digunakan oleh ${usedDevices.total} perangkat.`));
  }

  const target = db.prepare('SELECT brand_name FROM brands WHERE id = ?').get(id);
  db.prepare('DELETE FROM brands WHERE id = ?').run(id);
  if (target) {
    logAudit(req, {
      action: 'DELETE',
      entityType: 'brand',
      entityId: id,
      description: `Menghapus brand "${target.brand_name}".`
    });
  }
  res.redirect('/brands?success=' + encodeURIComponent('Brand berhasil dihapus.'));
};

// =========================================================
// 3. MASTER MODEL / TYPE (/device-models)
// =========================================================
exports.indexModels = (req, res) => {
  const errorMsg = req.query.error || null;
  const successMsg = req.query.success || null;
  const { sql: branchFilterSql, params: branchParams } = buildDeviceBranchFilter(req, 'd');

  const brands = db.prepare('SELECT id, brand_name FROM brands ORDER BY brand_name ASC').all();
  const deviceTypes = db.prepare('SELECT id, type_name FROM device_types ORDER BY type_name ASC').all();

  const models = db.prepare(`
    SELECT dm.*,
      b.brand_name,
      dt.type_name,
      (SELECT COUNT(*) FROM devices d WHERE d.model_id = dm.id ${branchFilterSql}) AS device_count
    FROM device_models dm
    JOIN brands b ON dm.brand_id = b.id
    LEFT JOIN device_types dt ON dm.device_type_id = dt.id
    ORDER BY b.brand_name ASC, dm.model_name ASC
  `).all(...branchParams);

  res.render('assets/device-models', {
    title: 'Master Model / Type',
    activeMenu: 'device-models',
    brands,
    deviceTypes,
    models,
    errorMsg,
    successMsg
  });
};

exports.storeModel = (req, res) => {
  const { brand_id, device_type_id, model_name } = req.body;
  if (!brand_id || !model_name || !model_name.trim()) {
    return res.redirect('/device-models?error=' + encodeURIComponent('Brand dan nama model wajib diisi.'));
  }

  try {
    const typeIdVal = device_type_id ? parseInt(device_type_id, 10) : null;
    const info = db.prepare(`
      INSERT INTO device_models (brand_id, device_type_id, model_name)
      VALUES (?, ?, ?)
    `).run(brand_id, typeIdVal, model_name.trim());

    logAudit(req, {
      action: 'CREATE',
      entityType: 'device_model',
      entityId: info.lastInsertRowid,
      description: `Menambahkan model perangkat "${model_name.trim()}".`
    });
    res.redirect('/device-models?success=' + encodeURIComponent(`Model "${model_name.trim()}" berhasil ditambahkan.`));
  } catch (err) {
    res.redirect('/device-models?error=' + encodeURIComponent('Model tersebut sudah ada pada brand yang dipilih.'));
  }
};

exports.updateModel = (req, res) => {
  const { id } = req.params;
  const { brand_id, device_type_id, model_name } = req.body;
  if (!brand_id || !model_name || !model_name.trim()) {
    return res.redirect('/device-models?error=' + encodeURIComponent('Brand dan nama model wajib diisi.'));
  }

  try {
    const typeIdVal = device_type_id ? parseInt(device_type_id, 10) : null;
    db.prepare(`
      UPDATE device_models
      SET brand_id = ?, device_type_id = ?, model_name = ?
      WHERE id = ?
    `).run(brand_id, typeIdVal, model_name.trim(), id);

    const brandRow = db.prepare('SELECT brand_name FROM brands WHERE id = ?').get(brand_id);
    if (brandRow) {
      db.prepare('UPDATE devices SET brand_id = ?, brand = ?, model = ? WHERE model_id = ?')
        .run(brand_id, brandRow.brand_name, model_name.trim(), id);
    }

    logAudit(req, {
      action: 'UPDATE',
      entityType: 'device_model',
      entityId: id,
      description: `Memperbarui model perangkat menjadi "${model_name.trim()}".`
    });
    res.redirect('/device-models?success=' + encodeURIComponent(`Model berhasil diperbarui menjadi "${model_name.trim()}".`));
  } catch (err) {
    res.redirect('/device-models?error=' + encodeURIComponent('Gagal memperbarui model (duplikat pada brand tersebut).'));
  }
};

exports.destroyModel = (req, res) => {
  const { id } = req.params;
  // Validasi tetap global lintas cabang agar tidak menghapus master yang dipakai cabang lain
  const usedDevices = db.prepare('SELECT COUNT(*) AS total FROM devices WHERE model_id = ?').get(id);
  if (usedDevices && usedDevices.total > 0) {
    return res.redirect('/device-models?error=' + encodeURIComponent(`Model tidak dapat dihapus karena masih digunakan oleh ${usedDevices.total} perangkat.`));
  }

  const target = db.prepare('SELECT model_name FROM device_models WHERE id = ?').get(id);
  db.prepare('DELETE FROM device_models WHERE id = ?').run(id);
  if (target) {
    logAudit(req, {
      action: 'DELETE',
      entityType: 'device_model',
      entityId: id,
      description: `Menghapus model perangkat "${target.model_name}".`
    });
  }
  res.redirect('/device-models?success=' + encodeURIComponent('Model perangkat berhasil dihapus.'));
};