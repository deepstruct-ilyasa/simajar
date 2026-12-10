const ExcelJS = require('exceljs');
const db = require('../db');
const { logAudit } = require('../utils/auditLogger');
const { getFaceplateCatalog } = require('../utils/faceplateCatalog');

function resolveValidFaceplate(rawTemplate) {
  const catalog = getFaceplateCatalog();
  const validKeys = catalog.map((fp) => fp.key);
  return validKeys.includes(rawTemplate) ? rawTemplate : 'rackmount';
}

function parseModelPortPayload(body) {
  const validMgmt = ['Managed', 'Unmanaged', 'Smart Managed'];
  const rawMgmt = String(body.switch_management || '').trim();
  return {
    switch_management: validMgmt.includes(rawMgmt) ? rawMgmt : 'Managed',
    is_poe: body.is_poe === '1' ? 1 : 0,
    port_layout: body.port_layout === '1_row' ? '1_row' : '2_row',
    faceplate_template: resolveValidFaceplate(body.faceplate_template),
    rj45_count: Math.max(0, parseInt(body.rj45_count, 10) || 0),
    rj45_capacity: body.rj45_capacity || '1G',
    sfp_count: Math.max(0, parseInt(body.sfp_count, 10) || 0),
    sfp_capacity: body.sfp_capacity || '1G',
    sfp_plus_count: Math.max(0, parseInt(body.sfp_plus_count, 10) || 0),
    sfp_plus_capacity: body.sfp_plus_capacity || '10G',
    qsfp_plus_count: Math.max(0, parseInt(body.qsfp_plus_count, 10) || 0),
    qsfp_plus_capacity: body.qsfp_plus_capacity || '40G',
    qsfp28_count: Math.max(0, parseInt(body.qsfp28_count, 10) || 0),
    qsfp28_capacity: body.qsfp28_capacity || '100G'
  };
}

function sanitizeAccentColor(rawColor) {
  const val = String(rawColor || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(val) ? val.toLowerCase() : '#64748b';
}

function normalizeInnerSvg(rawSvg) {
  if (!rawSvg || !String(rawSvg).trim()) return null;
  let cleaned = String(rawSvg).trim();

  const outerMatch = cleaned.match(/^<svg\b[^>]*>([\s\S]*?)<\/svg>$/i);
  if (outerMatch) {
    cleaned = outerMatch[1].trim();
  }

  cleaned = cleaned
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*["'][^"']*["']/gi, '');

  return cleaned || null;
}

// Helper filter hak akses cabang melalui tabel assets (Single Source of Truth)
function buildAssetBranchFilter(req, tableAlias = 'a') {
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
  const { sql: branchFilterSql, params: branchParams } = buildAssetBranchFilter(req, 'a');

  const rawTypes = db.prepare(`
    SELECT dt.*,
      (SELECT COUNT(*) FROM devices d JOIN assets a ON d.asset_id = a.id WHERE a.device_type_id = dt.id ${branchFilterSql}) AS device_count
    FROM device_types dt
    ORDER BY dt.type_name ASC
  `).all(...branchParams);

  const branchBreakdownRows = db.prepare(`
    SELECT
      a.device_type_id,
      b.branch_code,
      b.branch_name,
      COUNT(d.id) AS unit_count
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    JOIN branches b ON a.branch_id = b.id
    WHERE 1 = 1 ${branchFilterSql}
    GROUP BY a.device_type_id, b.id, b.branch_code, b.branch_name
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
  const usage = db.prepare('SELECT COUNT(*) AS total FROM assets WHERE device_type_id = ?').get(id);
  if (usage && usage.total > 0) {
    return res.redirect('/device-types?error=' + encodeURIComponent(`Jenis perangkat tidak dapat dihapus karena masih digunakan oleh ${usage.total} aset.`));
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
  const { sql: branchFilterSql, params: branchParams } = buildAssetBranchFilter(req, 'a');

  const brands = db.prepare(`
    SELECT b.*,
      (SELECT COUNT(*) FROM device_models dm WHERE dm.brand_id = b.id) AS model_count,
      (SELECT COUNT(*) FROM devices d JOIN assets a ON d.asset_id = a.id WHERE a.brand_id = b.id ${branchFilterSql}) AS device_count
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
  const usedAssets = db.prepare('SELECT COUNT(*) AS total FROM assets WHERE brand_id = ?').get(id);
  if (usedAssets && usedAssets.total > 0) {
    return res.redirect('/brands?error=' + encodeURIComponent(`Brand tidak dapat dihapus karena masih digunakan oleh ${usedAssets.total} aset.`));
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
  const { sql: branchFilterSql, params: branchParams } = buildAssetBranchFilter(req, 'a');

  const brands = db.prepare('SELECT id, brand_name FROM brands ORDER BY brand_name ASC').all();
  const deviceTypes = db.prepare('SELECT id, type_name, is_switch FROM device_types ORDER BY type_name ASC').all();

  const models = db.prepare(`
    SELECT dm.*,
      b.brand_name,
      dt.type_name,
      COALESCE(dt.is_switch, 0) AS is_switch,
      (SELECT COUNT(*) FROM devices d JOIN assets a ON d.asset_id = a.id WHERE a.model_id = dm.id ${branchFilterSql}) AS device_count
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
    const typeRow = typeIdVal ? db.prepare('SELECT is_switch FROM device_types WHERE id = ?').get(typeIdVal) : null;
    const isSwitchType = !typeRow || typeRow.is_switch === 1;
    const portCfg = parseModelPortPayload(req.body);

    const info = db.prepare(`
      INSERT INTO device_models (
        brand_id, device_type_id, model_name,
        switch_management, is_poe,
        port_layout, faceplate_template,
        rj45_count, rj45_capacity,
        sfp_count, sfp_capacity,
        sfp_plus_count, sfp_plus_capacity,
        qsfp_plus_count, qsfp_plus_capacity,
        qsfp28_count, qsfp28_capacity
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      brand_id, typeIdVal, model_name.trim(),
      isSwitchType ? portCfg.switch_management : null,
      isSwitchType ? portCfg.is_poe : 0,
      portCfg.port_layout, portCfg.faceplate_template,
      portCfg.rj45_count, portCfg.rj45_capacity,
      portCfg.sfp_count, portCfg.sfp_capacity,
      portCfg.sfp_plus_count, portCfg.sfp_plus_capacity,
      portCfg.qsfp_plus_count, portCfg.qsfp_plus_capacity,
      portCfg.qsfp28_count, portCfg.qsfp28_capacity
    );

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
  const { brand_id, device_type_id, model_name, sync_existing_devices } = req.body;
  if (!brand_id || !model_name || !model_name.trim()) {
    return res.redirect('/device-models?error=' + encodeURIComponent('Brand dan nama model wajib diisi.'));
  }

  try {
    const typeIdVal = device_type_id ? parseInt(device_type_id, 10) : null;
    const typeRow = typeIdVal ? db.prepare('SELECT is_switch FROM device_types WHERE id = ?').get(typeIdVal) : null;
    const isSwitchType = !typeRow || typeRow.is_switch === 1;
    const portCfg = parseModelPortPayload(req.body);

    const updateTx = db.transaction(() => {
      db.prepare(`
        UPDATE device_models
        SET brand_id = ?, device_type_id = ?, model_name = ?,
            switch_management = ?, is_poe = ?,
            port_layout = ?, faceplate_template = ?,
            rj45_count = ?, rj45_capacity = ?,
            sfp_count = ?, sfp_capacity = ?,
            sfp_plus_count = ?, sfp_plus_capacity = ?,
            qsfp_plus_count = ?, qsfp_plus_capacity = ?,
            qsfp28_count = ?, qsfp28_capacity = ?
        WHERE id = ?
      `).run(
        brand_id, typeIdVal, model_name.trim(),
        isSwitchType ? portCfg.switch_management : null,
        isSwitchType ? portCfg.is_poe : 0,
        portCfg.port_layout, portCfg.faceplate_template,
        portCfg.rj45_count, portCfg.rj45_capacity,
        portCfg.sfp_count, portCfg.sfp_capacity,
        portCfg.sfp_plus_count, portCfg.sfp_plus_capacity,
        portCfg.qsfp_plus_count, portCfg.qsfp_plus_capacity,
        portCfg.qsfp28_count, portCfg.qsfp28_capacity,
        id
      );

      // Sinkronkan brand_id dan device_type_id pada assets yang menggunakan model ini
      if (typeIdVal !== null) {
        db.prepare('UPDATE assets SET brand_id = ?, device_type_id = ? WHERE model_id = ?')
          .run(brand_id, typeIdVal, id);
      } else {
        db.prepare('UPDATE assets SET brand_id = ? WHERE model_id = ?')
          .run(brand_id, id);
      }

      if (sync_existing_devices === '1') {
        const linkedDevices = db.prepare(`
          SELECT d.id
          FROM devices d
          JOIN assets a ON d.asset_id = a.id
          WHERE a.model_id = ?
        `).all(id);

        for (const dev of linkedDevices) {
          const syncGroup = (portType, prefixName, targetCount, capacity) => {
            const currentPorts = db.prepare(
              'SELECT * FROM device_ports WHERE device_id = ? AND port_type = ? ORDER BY port_number ASC'
            ).all(dev.id, portType);

            if (targetCount > currentPorts.length) {
              const ins = db.prepare(
                'INSERT INTO device_ports (device_id, port_number, port_name, port_type, port_capacity) VALUES (?, ?, ?, ?, ?)'
              );
              for (let i = currentPorts.length + 1; i <= targetCount; i++) {
                ins.run(dev.id, i, `${prefixName} ${i}`, portType, capacity);
              }
            } else if (targetCount < currentPorts.length) {
              const delStmt = db.prepare('DELETE FROM device_ports WHERE id = ?');
              for (const p of currentPorts.slice(targetCount)) delStmt.run(p.id);
            }

            db.prepare('UPDATE device_ports SET port_capacity = ? WHERE device_id = ? AND port_type = ?')
              .run(capacity, dev.id, portType);
          };

          syncGroup('RJ45', 'Port', portCfg.rj45_count, portCfg.rj45_capacity);
          syncGroup('SFP', 'SFP', portCfg.sfp_count, portCfg.sfp_capacity);
          syncGroup('SFP+', 'SFP+', portCfg.sfp_plus_count, portCfg.sfp_plus_capacity);
          syncGroup('QSFP+', 'QSFP+', portCfg.qsfp_plus_count, portCfg.qsfp_plus_capacity);
          syncGroup('QSFP28', 'QSFP28', portCfg.qsfp28_count, portCfg.qsfp28_capacity);
        }
      }
    });

    updateTx();

    logAudit(req, {
      action: 'UPDATE',
      entityType: 'device_model',
      entityId: id,
      description: `Memperbarui model perangkat menjadi "${model_name.trim()}".`
    });
    res.redirect('/device-models?success=' + encodeURIComponent(`Model berhasil diperbarui menjadi "${model_name.trim()}".`));
  } catch (err) {
    console.error('[updateModel Error]:', err);
    const msg = String(err.message || '').includes('UNIQUE')
      ? 'Gagal memperbarui model (duplikat pada brand tersebut).'
      : `Gagal memperbarui model: ${err.message}`;
    res.redirect('/device-models?error=' + encodeURIComponent(msg));
  }
};

exports.destroyModel = (req, res) => {
  const { id } = req.params;
  const usedAssets = db.prepare('SELECT COUNT(*) AS total FROM assets WHERE model_id = ?').get(id);
  if (usedAssets && usedAssets.total > 0) {
    return res.redirect('/device-models?error=' + encodeURIComponent(`Model tidak dapat dihapus karena masih digunakan oleh ${usedAssets.total} aset.`));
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

exports.exportModelsExcel = async (req, res) => {
  try {
    const searchFilter = String(req.query.q || '').trim().toLowerCase();

    const conditions = [];
    const params = [];

    if (searchFilter) {
      const likeTerm = `%${searchFilter}%`;
      conditions.push(`(
        LOWER(COALESCE(b.brand_name, '')) LIKE ? OR
        LOWER(COALESCE(dm.model_name, '')) LIKE ? OR
        LOWER(COALESCE(dt.type_name, 'semua jenis')) LIKE ? OR
        LOWER(COALESCE(dm.switch_management, '')) LIKE ?
      )`);
      params.push(likeTerm, likeTerm, likeTerm, likeTerm);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const models = db.prepare(`
      SELECT dm.*,
        b.brand_name,
        dt.type_name,
        COALESCE(dt.is_switch, 0) AS is_switch
      FROM device_models dm
      JOIN brands b ON dm.brand_id = b.id
      LEFT JOIN device_types dt ON dm.device_type_id = dt.id
      ${whereClause}
      ORDER BY b.brand_name ASC, dm.model_name ASC
    `).all(...params);

    const catalog = getFaceplateCatalog();
    const faceplateLabelMap = Object.fromEntries(catalog.map(fp => [fp.key, fp.label]));

    let orgName = res.locals?.appSettings?.organization_name || 'SIMAJAR Network Inventory';
    try {
      const settingRow = db.prepare(`
        SELECT setting_value FROM app_settings 
        WHERE setting_key IN ('organization_name', 'org_name', 'company_name') 
        LIMIT 1
      `).get();
      if (settingRow?.setting_value) orgName = settingRow.setting_value;
    } catch (_) {}

    const totalModels = models.length;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = orgName;
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Master Model Perangkat', {
      views: [{ state: 'frozen', xSplit: 3, ySplit: 7, topLeftCell: 'D8', activeCell: 'A8', showGridLines: true }]
    });

    const columns = [
      { key: 'no', header: 'No', width: 6, align: 'center' },
      { key: 'brand_name', header: 'Brand / Merk', width: 18, align: 'left' },
      { key: 'model_name', header: 'Model / Type', width: 26, align: 'left' },
      { key: 'type_name', header: 'Jenis Perangkat', width: 18, align: 'left' },
      { key: 'spec', header: 'Spesifikasi', width: 20, align: 'center' },
      { key: 'faceplate', header: 'Faceplate', width: 24, align: 'center' },
      { key: 'rj45', header: 'RJ45', width: 15, align: 'center' },
      { key: 'sfp', header: 'SFP', width: 14, align: 'center' },
      { key: 'sfp_plus', header: 'SFP+', width: 14, align: 'center' },
      { key: 'qsfp_plus', header: 'QSFP+', width: 14, align: 'center' },
      { key: 'qsfp28', header: 'QSFP28', width: 14, align: 'center' },
      { key: 'total_ports', header: 'Total Port', width: 14, align: 'center' }
    ];

    columns.forEach((col, i) => {
      sheet.getColumn(i + 1).width = col.width;
    });

    const totalCols = columns.length;

    // 1. Banner Judul
    sheet.mergeCells(1, 1, 1, totalCols);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `LAPORAN MASTER MODEL & SPESIFIKASI PERANGKAT — ${String(orgName).toUpperCase()}`;
    titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    sheet.getRow(1).height = 30;
    sheet.getRow(2).height = 8;

    // 2. Metadata & Ringkasan Statistik
    const exportTimeStr = new Date().toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Jakarta'
    });

    const metaRows = [
      {
        r: 3,
        l1: 'Ringkasan Data',
        v1: `${totalModels} Model Perangkat`,
        l2: 'Filter Pencarian',
        v2: searchFilter ? `"${req.query.q}"` : 'Semua Model Perangkat'
      },
      {
        r: 4,
        l1: 'Diekspor Oleh',
        v1: `${req.user?.full_name || 'System Administrator'}  (${exportTimeStr} WIB)`,
        l2: 'Sumber Data',
        v2: 'Master Device Models'
      }
    ];

    metaRows.forEach(item => {
      const row = sheet.getRow(item.r);
      row.height = 20;

      sheet.mergeCells(item.r, 1, item.r, 2);
      sheet.mergeCells(item.r, 3, item.r, 6);
      sheet.mergeCells(item.r, 7, item.r, 8);
      sheet.mergeCells(item.r, 9, item.r, totalCols);

      const cL1 = sheet.getCell(item.r, 1);
      const cV1 = sheet.getCell(item.r, 3);
      const cL2 = sheet.getCell(item.r, 7);
      const cV2 = sheet.getCell(item.r, 9);

      cL1.value = item.l1;
      cV1.value = `:  ${item.v1}`;
      cL2.value = item.l2;
      cV2.value = `:  ${item.v2}`;

      [cL1, cL2].forEach(c => {
        c.font = { bold: true, size: 10, color: { argb: 'FF334155' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        c.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      });
      [cV1, cV2].forEach(c => {
        c.font = { size: 10, color: { argb: 'FF0F172A' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      });
    });

    sheet.getRow(5).height = 8;
    sheet.getRow(6).height = 8;

    // 3. Header Tabel Data (Baris 7)
    const headerRowNum = 7;
    const firstDataRowNum = 8;
    const headerRow = sheet.getRow(headerRowNum);
    headerRow.height = 26;

    columns.forEach((col, idx) => {
      const cell = sheet.getCell(headerRowNum, idx + 1);
      cell.value = col.header;
      cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
        left: { style: 'thin', color: { argb: 'FF475569' } },
        right: { style: 'thin', color: { argb: 'FF475569' } }
      };
    });

    sheet.autoFilter = {
      from: { row: headerRowNum, column: 1 },
      to: { row: headerRowNum, column: totalCols }
    };

    const formatPortCell = (count, cap) => {
      const n = Number(count) || 0;
      return n > 0 ? `${n} (${cap})` : '-';
    };

    // 4. Isi Baris Data Model
    models.forEach((m, idx) => {
      const rNum = firstDataRowNum + idx;
      const row = sheet.getRow(rNum);
      row.height = 22;

      const isSwitchModel = m.is_switch === 1 || (!m.device_type_id && m.switch_management);
      const specText = isSwitchModel
        ? `${m.switch_management || 'Managed'}${m.is_poe === 1 ? ' • PoE' : ''}`
        : '-';

      const fpLabel = faceplateLabelMap[m.faceplate_template] || m.faceplate_template || '-';

      const totalPorts =
        (Number(m.rj45_count) || 0) +
        (Number(m.sfp_count) || 0) +
        (Number(m.sfp_plus_count) || 0) +
        (Number(m.qsfp_plus_count) || 0) +
        (Number(m.qsfp28_count) || 0);

      const rowValues = [
        idx + 1,
        m.brand_name || '-',
        m.model_name || '-',
        m.type_name || 'Semua Jenis',
        specText,
        `${fpLabel}`,
        formatPortCell(m.rj45_count, m.rj45_capacity || '-'),
        formatPortCell(m.sfp_count, m.sfp_capacity || '-'),
        formatPortCell(m.sfp_plus_count, m.sfp_plus_capacity || '-'),
        formatPortCell(m.qsfp_plus_count, m.qsfp_plus_capacity || '-'),
        formatPortCell(m.qsfp28_count, m.qsfp28_capacity || '-'),
        totalPorts
      ];

      columns.forEach((col, colIdx) => {
        const cell = sheet.getCell(rNum, colIdx + 1);
        cell.value = rowValues[colIdx];
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: col.align,
          indent: col.align === 'left' ? 1 : 0
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };

        if (idx % 2 === 1) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        }

        if (col.key === 'brand_name') {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF047857' } };
        } else if (col.key === 'model_name') {
          cell.font = { name: 'Consolas', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        } else if (['rj45', 'sfp', 'sfp_plus', 'qsfp_plus', 'qsfp28'].includes(col.key)) {
          const isEmpty = rowValues[colIdx] === '-';
          cell.font = {
            name: 'Consolas',
            size: 9.5,
            bold: !isEmpty,
            color: { argb: isEmpty ? 'FF94A3B8' : 'FF334155' }
          };
        } else if (col.key === 'total_ports') {
          cell.numFmt = '#,##0';
          cell.font = { name: 'Consolas', size: 10, bold: true, color: { argb: 'FF0369A1' } };
        }
      });
    });

    logAudit(req, {
      action: 'EXPORT',
      entityType: 'device_model',
      description: `Mengekspor data master model perangkat ke Excel (${totalModels} model).`
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Master_Model_Perangkat_${dateTag}.xlsx"`
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Gagal mengekspor data model perangkat ke Excel:', err);
    res.status(500).send('Terjadi kesalahan saat mengekspor data model perangkat ke Excel.');
  }
};