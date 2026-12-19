const ExcelJS = require('exceljs');
const db = require('../db');
const fs = require('fs');
const path = require('path');
const { getAssetSettings, generateNextAssetCode } = require('../utils/assetCodeHelper');
const { logAudit } = require('../utils/auditLogger');

const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB
const SAFE_SERVER_TARGET_BYTES = Math.floor(1.98 * 1024 * 1024); // ~1.98 MB
const PREFERRED_SERVER_MIN_BYTES = Math.floor(1.6 * 1024 * 1024); // ~1.60 MB

let sharpLib = null;
try {
  sharpLib = require('sharp');
} catch (_) {
  sharpLib = null;
}

function escapeLikePattern(str) {
  return String(str).replace(/[\\%_]/g, '\\$&');
}

function normalizeMacAddress(rawMac) {
  if (!rawMac) return null;
  const cleaned = String(rawMac).trim().toUpperCase().replace(/[^0-9A-F]/g, '');
  if (!cleaned) return null;
  if (cleaned.length === 12) {
    return cleaned.match(/.{1,2}/g).join(':');
  }
  return String(rawMac).trim().toUpperCase();
}

function findDuplicateAssetByField(field, rawValue, excludeId = null) {
  if (!rawValue) return null;

  let column = null;
  let normalizedValue = String(rawValue).trim();
  if (!normalizedValue) return null;

  if (field === 'asset_code') {
    column = 'a.asset_code';
    normalizedValue = normalizedValue.toUpperCase();
  } else if (field === 'serial_number') {
    column = 'a.serial_number';
  } else if (field === 'mac_address') {
    column = 'a.mac_address';
    normalizedValue = normalizeMacAddress(normalizedValue);
  } else {
    return null;
  }

  const isNormalizedHexOrCode = field === 'mac_address';
  const whereClause = isNormalizedHexOrCode
    ? `UPPER(REPLACE(REPLACE(${column}, ':', ''), '-', '')) = UPPER(REPLACE(REPLACE(?, ':', ''), '-', ''))`
    : `UPPER(TRIM(${column})) = UPPER(TRIM(?))`;

  const sql = `
    SELECT
      a.id,
      a.branch_id,
      a.asset_code,
      a.serial_number,
      a.mac_address,
      a.status,
      a.condition,
      b.branch_code,
      b.branch_name,
      dt.type_name,
      br.brand_name,
      dm.model_name
    FROM assets a
    LEFT JOIN branches b ON a.branch_id = b.id
    LEFT JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    WHERE ${column} IS NOT NULL
      AND TRIM(${column}) != ''
      AND ${whereClause}
      ${excludeId ? 'AND a.id != ?' : ''}
    LIMIT 1
  `;

  return excludeId
    ? db.prepare(sql).get(normalizedValue, excludeId)
    : db.prepare(sql).get(normalizedValue);
}

function deleteFileIfExists(publicRelativePath) {
  if (!publicRelativePath) return;
  const cleanRel = publicRelativePath.startsWith('/') ? publicRelativePath.slice(1) : publicRelativePath;
  const filePath = path.join(__dirname, '..', 'public', cleanRel);
  if (fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch (_) {}
  }
}

async function enforcePhotoMaxSize(uploadedFile) {
  if (!uploadedFile || !uploadedFile.path) return { ok: true };
  if (uploadedFile.size <= MAX_PHOTO_BYTES) return { ok: true };

  if (sharpLib) {
    const tempOut = `${uploadedFile.path}_compressed.jpg`;
    let low = 50;
    let high = 95;
    let bestSize = null;

    try {
      for (let i = 0; i < 6; i++) {
        const midQuality = Math.round((low + high) / 2);
        await sharpLib(uploadedFile.path)
          .rotate()
          .resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: midQuality, mozjpeg: true })
          .toFile(tempOut);

        const stat = fs.statSync(tempOut);
        if (stat.size <= SAFE_SERVER_TARGET_BYTES) {
          bestSize = stat.size;
          fs.copyFileSync(tempOut, `${tempOut}.best`);
          if (stat.size >= PREFERRED_SERVER_MIN_BYTES) break;
          low = midQuality + 1;
        } else {
          high = midQuality - 1;
        }
      }

      if (bestSize && fs.existsSync(`${tempOut}.best`)) {
        fs.unlinkSync(uploadedFile.path);
        fs.renameSync(`${tempOut}.best`, uploadedFile.path);
        uploadedFile.size = bestSize;
        uploadedFile.originalname = `${path.basename(uploadedFile.originalname || 'photo', path.extname(uploadedFile.originalname || '.jpg'))}.jpg`;
        return { ok: true };
      }
    } catch (err) {
      console.error('Gagal mengompres foto di server:', err);
    } finally {
      for (const f of [tempOut, `${tempOut}.best`]) {
        if (fs.existsSync(f)) {
          try { fs.unlinkSync(f); } catch (_) {}
        }
      }
    }
  }

  try {
    if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
  } catch (_) {}

  return {
    ok: false,
    message: 'Ukuran foto melebihi batas maksimal 2 MB setelah kompresi.'
  };
}

function renamePhotoWithAssetCode(uploadedFile, assetCode, suffixType) {
  if (!uploadedFile) return null;

  const safeCode = String(assetCode || 'ASSET')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const ext = path.extname(uploadedFile.originalname || uploadedFile.filename || '.jpg').toLowerCase() || '.jpg';
  const newFilename = `${safeCode}_${suffixType}_${Date.now()}${ext}`;
  const oldPath = uploadedFile.path;
  const newPath = path.join(path.dirname(oldPath), newFilename);

  try {
    fs.renameSync(oldPath, newPath);
    return '/uploads/' + newFilename;
  } catch (_) {
    return '/uploads/' + uploadedFile.filename;
  }
}

function copyAuditEvidencePhoto(existingPublicPath, assetCode) {
  if (!existingPublicPath) return null;
  const cleanRel = existingPublicPath.startsWith('/') ? existingPublicPath.slice(1) : existingPublicPath;
  const srcPath = path.join(__dirname, '..', 'public', cleanRel);
  if (!fs.existsSync(srcPath)) return existingPublicPath;

  const safeCode = String(assetCode || 'ASSET')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const ext = path.extname(srcPath).toLowerCase() || '.jpg';
  const newFilename = `${safeCode}_FISIK_${Date.now()}${ext}`;
  const destPath = path.join(path.dirname(srcPath), newFilename);

  try {
    fs.copyFileSync(srcPath, destPath);
    return '/uploads/' + newFilename;
  } catch (_) {
    return existingPublicPath;
  }
}

// 1. GET /assets - Daftar Master Aset & Statistik
exports.listAssets = (req, res) => {
  const selectedBranchId = req.selectedBranchId || 'all';
  const branches = req.accessibleBranches || [];

  let branchFilterSql = '';
  const params = [];

  if (selectedBranchId === 'none' || branches.length === 0) {
    branchFilterSql = 'WHERE 1 = 0';
  } else if (selectedBranchId !== 'all') {
    branchFilterSql = 'WHERE a.branch_id = ?';
    params.push(selectedBranchId);
  } else {
    const placeholders = branches.map(() => '?').join(',');
    branchFilterSql = `WHERE a.branch_id IN (${placeholders})`;
    params.push(...branches.map(b => b.id));
  }

  const assets = db.prepare(`
    SELECT
      a.*,
      b.branch_code,
      b.branch_name,
      dt.type_name,
      br.brand_name,
      dm.model_name,
      d.id AS linked_device_id,
      d.hostname AS linked_hostname,
      d.ip_address AS linked_ip,
      d.room_location AS linked_location
    FROM assets a
    LEFT JOIN branches b ON a.branch_id = b.id
    LEFT JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    LEFT JOIN devices d ON d.asset_id = a.id
    ${branchFilterSql}
    ORDER BY a.id DESC
  `).all(...params);

  let countUse = 0;
  let countSpare = 0;
  let countIssue = 0;
  let totalValue = 0;
  for (const a of assets) {
    if (a.status === 'use') countUse++;
    else if (a.status === 'spare') countSpare++;
    else if (a.status === 'maintenance' || a.status === 'broken') countIssue++;
    totalValue += Number(a.purchase_price) || 0;
  }

  const stats = {
    total: assets.length,
    use: countUse,
    spare: countSpare,
    issue: countIssue,
    totalValue
  };

  const globalCountRow = db.prepare(`SELECT COUNT(*) AS total FROM assets`).get();
  const totalAssetCount = globalCountRow ? Number(globalCountRow.total) : 0;

  const deviceTypes = db.prepare(`SELECT * FROM device_types ORDER BY type_name ASC`).all();
  const brands = db.prepare(`SELECT * FROM brands ORDER BY brand_name ASC`).all();
  const models = db.prepare(`SELECT * FROM device_models ORDER BY model_name ASC`).all();
  const settings = getAssetSettings();

  let auditPrefillItem = null;
  if (req.query.register_audit_item) {
    const auditItemId = Number(req.query.register_audit_item);
    if (auditItemId) {
      auditPrefillItem = db.prepare(`
        SELECT
          i.*,
          au.id AS audit_id,
          au.audit_code,
          au.branch_id AS audit_branch_id,
          b.branch_code AS audit_branch_code,
          b.branch_name AS audit_branch_name
        FROM asset_audit_items i
        JOIN asset_audits au ON i.audit_id = au.id
        LEFT JOIN branches b ON au.branch_id = b.id
        WHERE i.id = ? AND i.finding_type = 'unregistered'
      `).get(auditItemId) || null;
    }
  }

  const previewBranchId = auditPrefillItem
    ? auditPrefillItem.audit_branch_id
    : (selectedBranchId !== 'all' && selectedBranchId !== 'none'
      ? selectedBranchId
      : (branches[0] ? branches[0].id : 1));
  const sampleAssetCode = generateNextAssetCode(previewBranchId);

  res.render('assets/assets', {
    title: 'Master Assets',
    activeMenu: 'assets',
    assets,
    stats,
    totalAssetCount,
    branches,
    selectedBranchId,
    deviceTypes,
    brands,
    models,
    settings,
    sampleAssetCode,
    auditPrefillItem,
    successMsg: req.query.success || null,
    errorMsg: req.query.error || null
  });
};

// 2. GET /assets/:id - Detail Profil & Riwayat Mutasi + Maintenance
exports.detailAsset = (req, res) => {
  const assetId = Number(req.params.id);
  if (!Number.isInteger(assetId) || assetId <= 0) {
    return res.redirect('/assets?error=ID+aset+tidak+valid');
  }

  const asset = db.prepare(`
    SELECT
      a.*,
      b.branch_code,
      b.branch_name,
      dt.type_name,
      br.brand_name,
      dm.model_name,
      d.id AS linked_device_id,
      d.hostname AS linked_hostname,
      d.ip_address AS linked_ip,
      d.room_location AS linked_location
    FROM assets a
    LEFT JOIN branches b ON a.branch_id = b.id
    LEFT JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    LEFT JOIN devices d ON d.asset_id = a.id
    WHERE a.id = ?
  `).get(assetId);

  if (!asset) {
    return res.redirect('/assets?error=Data+aset+tidak+ditemukan');
  }

  if (!req.canAccessBranch(asset.branch_id)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Anda tidak memiliki hak akses untuk melihat aset pada cabang tersebut.'
    });
  }

  const movements = db.prepare(`
    SELECT
      m.*,
      fb.branch_code AS from_branch_code,
      fb.branch_name AS from_branch_name,
      tb.branch_code AS to_branch_code,
      tb.branch_name AS to_branch_name
    FROM asset_movements m
    LEFT JOIN branches fb ON m.from_branch_id = fb.id
    LEFT JOIN branches tb ON m.to_branch_id = tb.id
    WHERE m.asset_id = ?
    ORDER BY m.id DESC
  `).all(assetId);

  const maintenances = db.prepare(`
    SELECT * FROM asset_maintenances
    WHERE asset_id = ?
    ORDER BY id DESC
  `).all(assetId);

  const branches = req.accessibleBranches || [];
  const allBranches = db.prepare(`SELECT id, branch_code, branch_name FROM branches ORDER BY branch_code ASC`).all();
  const settings = getAssetSettings();

  res.render('assets/asset-detail', {
    title: `Detail Aset ${asset.asset_code}`,
    activeMenu: 'assets',
    asset,
    movements,
    maintenances,
    branches,
    allBranches,
    settings,
    successMsg: req.query.success || null,
    errorMsg: req.query.error || null
  });
};

// 3. POST /assets - Tambah Aset Baru (Termasuk Promosi dari Temuan Audit Unregistered)
exports.createAsset = async (req, res) => {
  const newlySavedPublicPaths = [];
  const cleanupUploadedFiles = () => {
    for (const field of ['physical_photo', 'sn_photo']) {
      const f = req.files?.[field]?.[0];
      if (f && f.path && fs.existsSync(f.path)) {
        try { fs.unlinkSync(f.path); } catch (_) {}
      }
    }
    for (const relPath of newlySavedPublicPaths) {
      deleteFileIfExists(relPath);
    }
  };

  try {
    const {
      code_mode,
      manual_asset_code,
      branch_id,
      device_type_id,
      brand_id,
      model_id,
      serial_number,
      mac_address,
      status,
      condition,
      purchase_date,
      warranty_end,
      vendor_name,
      purchase_price,
      notes,
      from_audit_item_id
    } = req.body;

    const auditItemId = from_audit_item_id ? Number(from_audit_item_id) : null;
    const auditItem = auditItemId
      ? db.prepare(`
          SELECT i.*, au.id AS audit_id, au.audit_code
          FROM asset_audit_items i
          JOIN asset_audits au ON i.audit_id = au.id
          WHERE i.id = ? AND i.finding_type = 'unregistered'
        `).get(auditItemId)
      : null;

    const errorRedirectBase = auditItem
      ? `/assets?register_audit_item=${auditItem.id}&error=`
      : '/assets?error=';

    if (!branch_id || !device_type_id) {
      cleanupUploadedFiles();
      return res.redirect(`${errorRedirectBase}${encodeURIComponent('Cabang dan Jenis Perangkat wajib diisi')}`);
    }

    if (!req.canAccessBranch(branch_id)) {
      cleanupUploadedFiles();
      return res.status(403).render('forbidden', {
        title: '403 Akses Ditolak',
        message: 'Anda tidak memiliki hak akses untuk menambah aset pada cabang tersebut.'
      });
    }

    for (const field of ['physical_photo', 'sn_photo']) {
      const f = req.files?.[field]?.[0];
      if (f) {
        const check = await enforcePhotoMaxSize(f);
        if (!check.ok) {
          cleanupUploadedFiles();
          return res.redirect(`${errorRedirectBase}${encodeURIComponent(check.message)}`);
        }
      }
    }

    const finalAssetCode =
      code_mode === 'manual' && manual_asset_code && manual_asset_code.trim() !== ''
        ? manual_asset_code.trim().toUpperCase()
        : generateNextAssetCode(branch_id, purchase_date || null);

    const existingCode = findDuplicateAssetByField('asset_code', finalAssetCode);
    if (existingCode) {
      cleanupUploadedFiles();
      return res.redirect(`${errorRedirectBase}${encodeURIComponent(
        `Kode aset ${finalAssetCode} sudah terdaftar (Cabang ${existingCode.branch_code || '-'})`
      )}`);
    }

    const cleanSN = serial_number && serial_number.trim() !== '' ? serial_number.trim() : null;
    if (cleanSN) {
      const existingSN = findDuplicateAssetByField('serial_number', cleanSN);
      if (existingSN) {
        cleanupUploadedFiles();
        return res.redirect(`${errorRedirectBase}${encodeURIComponent(
          `Serial Number ${cleanSN} sudah terdaftar pada aset ${existingSN.asset_code} (Cabang ${existingSN.branch_code || '-'})`
        )}`);
      }
    }

    const cleanMac = normalizeMacAddress(mac_address);
    if (cleanMac) {
      const existingMac = findDuplicateAssetByField('mac_address', cleanMac);
      if (existingMac) {
        cleanupUploadedFiles();
        return res.redirect(`${errorRedirectBase}${encodeURIComponent(
          `MAC Address ${cleanMac} sudah terdaftar pada aset ${existingMac.asset_code} (Cabang ${existingMac.branch_code || '-'})`
        )}`);
      }
    }

    let physicalPhoto = req.files?.['physical_photo']?.[0]
      ? renamePhotoWithAssetCode(req.files['physical_photo'][0], finalAssetCode, 'FISIK')
      : null;
    if (physicalPhoto) newlySavedPublicPaths.push(physicalPhoto);

    if (!physicalPhoto && auditItem && auditItem.photo_evidence) {
      physicalPhoto = copyAuditEvidencePhoto(auditItem.photo_evidence, finalAssetCode);
      if (physicalPhoto && physicalPhoto !== auditItem.photo_evidence) {
        newlySavedPublicPaths.push(physicalPhoto);
      }
    }

    const snPhoto = req.files?.['sn_photo']?.[0]
      ? renamePhotoWithAssetCode(req.files['sn_photo'][0], finalAssetCode, 'SN')
      : null;
    if (snPhoto) newlySavedPublicPaths.push(snPhoto);

    const allowedInitialStatuses = ['spare', 'maintenance', 'broken'];
    const finalStatus = allowedInitialStatuses.includes(status) ? status : 'spare';
    const finalCondition = ['good', 'fair', 'damaged'].includes(condition) ? condition : 'good';

    const insertTx = db.transaction(() => {
      const info = db.prepare(`
        INSERT INTO assets (
          asset_code, branch_id, device_type_id, brand_id, model_id,
          serial_number, mac_address, status, condition,
          purchase_date, warranty_end, vendor_name, purchase_price,
          physical_photo, sn_photo, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        finalAssetCode,
        branch_id,
        device_type_id,
        brand_id || null,
        model_id || null,
        cleanSN,
        cleanMac,
        finalStatus,
        finalCondition,
        purchase_date || null,
        warranty_end || null,
        vendor_name ? vendor_name.trim() : null,
        parseInt(purchase_price, 10) || 0,
        physicalPhoto,
        snPhoto,
        notes ? notes.trim() : null
      );

      const newAssetId = info.lastInsertRowid;

      db.prepare(`
        INSERT INTO asset_movements (
          asset_id, movement_type, to_branch_id, to_location, moved_by, notes
        ) VALUES (?, 'MASUK_GUDANG', ?, 'Gudang / Inventaris Cabang', ?, ?)
      `).run(
        newAssetId,
        branch_id,
        req.user.full_name,
        auditItem
          ? `Registrasi aset dari temuan Audit ${auditItem.audit_code} (${finalAssetCode})`
          : `Registrasi aset baru (${finalAssetCode})`
      );

      if (auditItem) {
        const isDamaged = finalStatus === 'broken' || finalCondition === 'damaged' || finalCondition === 'fair';
        const auditCondLabel = finalCondition === 'damaged'
          ? 'rusak_berat'
          : (finalCondition === 'fair' ? 'rusak_ringan' : 'baik');
        const nextFindingType = isDamaged ? 'condition_mismatch' : 'matched';

        db.prepare(`
          UPDATE asset_audit_items
          SET asset_id = ?,
              expected_branch_id = ?,
              expected_status = ?,
              expected_condition = ?,
              actual_condition = ?,
              finding_type = ?,
              notes = ?
          WHERE id = ?
        `).run(
          newAssetId,
          branch_id,
          finalStatus,
          auditCondLabel,
          auditCondLabel,
          nextFindingType,
          notes ? notes.trim() : auditItem.notes,
          auditItem.id
        );
      }

      return newAssetId;
    });

    const newId = insertTx();

    logAudit(req, {
      branchId: branch_id,
      action: 'CREATE',
      entityType: 'asset',
      entityId: newId,
      description: auditItem
        ? `Mendaftarkan temuan audit ${auditItem.audit_code} menjadi aset baru: ${finalAssetCode} (SN: ${cleanSN || '-'})`
        : `Menambahkan aset baru: ${finalAssetCode} (SN: ${cleanSN || '-'})`
    });

    if (auditItem) {
      return res.redirect(
        `/assets/audits/${auditItem.audit_id}?msg=` +
        encodeURIComponent(`Temuan audit berhasil didaftarkan ke Master Aset dengan kode ${finalAssetCode}.`)
      );
    }

    res.redirect(`/assets?success=Aset+${encodeURIComponent(finalAssetCode)}+berhasil+ditambahkan`);
  } catch (err) {
    console.error(err);
    cleanupUploadedFiles();
    res.redirect('/assets?error=Gagal+menambahkan+data+aset');
  }
};

// 4. POST /assets/:id/update - Edit Data Administrasi & Fisik Aset
exports.updateAsset = async (req, res) => {
  const newlySavedPublicPaths = [];
  const cleanupUploadedFiles = () => {
    for (const field of ['physical_photo', 'sn_photo']) {
      const f = req.files?.[field]?.[0];
      if (f && f.path && fs.existsSync(f.path)) {
        try { fs.unlinkSync(f.path); } catch (_) {}
      }
    }
    for (const relPath of newlySavedPublicPaths) {
      deleteFileIfExists(relPath);
    }
  };

  try {
    const assetId = Number(req.params.id);
    const redirectTarget = req.body.redirect_to || '/assets';
    const oldAsset = db.prepare(`SELECT * FROM assets WHERE id = ?`).get(assetId);
    if (!oldAsset) {
      cleanupUploadedFiles();
      return res.redirect('/assets?error=Aset+tidak+ditemukan');
    }

    if (!req.canAccessBranch(oldAsset.branch_id)) {
      cleanupUploadedFiles();
      return res.status(403).render('forbidden', {
        title: '403 Akses Ditolak',
        message: 'Anda tidak memiliki hak akses untuk mengubah aset pada cabang tersebut.'
      });
    }

    for (const field of ['physical_photo', 'sn_photo']) {
      const f = req.files?.[field]?.[0];
      if (f) {
        const check = await enforcePhotoMaxSize(f);
        if (!check.ok) {
          cleanupUploadedFiles();
          return res.redirect(`${redirectTarget}?error=${encodeURIComponent(check.message)}`);
        }
      }
    }

    const {
      asset_code,
      device_type_id,
      brand_id,
      model_id,
      serial_number,
      mac_address,
      status,
      condition,
      purchase_date,
      warranty_end,
      vendor_name,
      purchase_price,
      notes,
      remove_physical_photo,
      remove_sn_photo
    } = req.body;

    const cleanCode = asset_code ? asset_code.trim().toUpperCase() : oldAsset.asset_code;
    const dupCode = findDuplicateAssetByField('asset_code', cleanCode, assetId);
    if (dupCode) {
      cleanupUploadedFiles();
      return res.redirect(`${redirectTarget}?error=${encodeURIComponent(
        `Kode aset ${cleanCode} sudah digunakan oleh unit lain`
      )}`);
    }

    const cleanSN = serial_number && serial_number.trim() !== '' ? serial_number.trim() : null;
    if (cleanSN) {
      const dupSN = findDuplicateAssetByField('serial_number', cleanSN, assetId);
      if (dupSN) {
        cleanupUploadedFiles();
        return res.redirect(`${redirectTarget}?error=${encodeURIComponent(
          `Serial Number ${cleanSN} sudah digunakan oleh aset ${dupSN.asset_code} (Cabang ${dupSN.branch_code || '-'})`
        )}`);
      }
    }

    const cleanMac = normalizeMacAddress(mac_address);
    if (cleanMac) {
      const dupMac = findDuplicateAssetByField('mac_address', cleanMac, assetId);
      if (dupMac) {
        cleanupUploadedFiles();
        return res.redirect(`${redirectTarget}?error=${encodeURIComponent(
          `MAC Address ${cleanMac} sudah digunakan oleh aset ${dupMac.asset_code} (Cabang ${dupMac.branch_code || '-'})`
        )}`);
      }
    }

    let physicalPhoto = oldAsset.physical_photo;
    if (req.files?.['physical_photo']?.[0]) {
      deleteFileIfExists(oldAsset.physical_photo);
      physicalPhoto = renamePhotoWithAssetCode(req.files['physical_photo'][0], cleanCode, 'FISIK');
      if (physicalPhoto) newlySavedPublicPaths.push(physicalPhoto);
    } else if (remove_physical_photo === '1') {
      deleteFileIfExists(oldAsset.physical_photo);
      physicalPhoto = null;
    }

    let snPhoto = oldAsset.sn_photo;
    if (req.files?.['sn_photo']?.[0]) {
      deleteFileIfExists(oldAsset.sn_photo);
      snPhoto = renamePhotoWithAssetCode(req.files['sn_photo'][0], cleanCode, 'SN');
      if (snPhoto) newlySavedPublicPaths.push(snPhoto);
    } else if (remove_sn_photo === '1') {
      deleteFileIfExists(oldAsset.sn_photo);
      snPhoto = null;
    }

    const linkedDevice = db.prepare(`SELECT * FROM devices WHERE asset_id = ?`).get(assetId);
    const requestedStatus = status || oldAsset.status;
    const newStatus = (!linkedDevice && requestedStatus === 'use') ? 'spare' : requestedStatus;

    const parsedBrandId = brand_id ? Number(brand_id) : null;
    const parsedModelId = model_id ? Number(model_id) : null;

    db.transaction(() => {
      db.prepare(`
        UPDATE assets SET
          asset_code = ?,
          device_type_id = ?,
          brand_id = ?,
          model_id = ?,
          serial_number = ?,
          mac_address = ?,
          status = ?,
          condition = ?,
          purchase_date = ?,
          warranty_end = ?,
          vendor_name = ?,
          purchase_price = ?,
          physical_photo = ?,
          sn_photo = ?,
          notes = ?
        WHERE id = ?
      `).run(
        cleanCode,
        device_type_id || oldAsset.device_type_id,
        parsedBrandId,
        parsedModelId,
        cleanSN,
        cleanMac,
        newStatus,
        condition || oldAsset.condition,
        purchase_date || null,
        warranty_end || null,
        vendor_name ? vendor_name.trim() : null,
        parseInt(purchase_price, 10) || 0,
        physicalPhoto,
        snPhoto,
        notes ? notes.trim() : null,
        assetId
      );

      if (linkedDevice && newStatus !== 'use') {
        db.prepare(`
          INSERT INTO asset_movements (
            asset_id, movement_type, from_branch_id, to_branch_id,
            from_location, to_location, moved_by, notes
          ) VALUES (?, 'DISMANTLE', ?, ?, ?, 'Gudang / Service', ?, ?)
        `).run(
          assetId,
          oldAsset.branch_id,
          oldAsset.branch_id,
          linkedDevice.room_location || '-',
          req.user.full_name,
          `Status aset diubah menjadi ${newStatus.toUpperCase()} (dilepas dari ${linkedDevice.hostname})`
        );
        db.prepare(`DELETE FROM devices WHERE id = ?`).run(linkedDevice.id);
      }
    })();

    logAudit(req, {
      branchId: oldAsset.branch_id,
      action: 'UPDATE',
      entityType: 'asset',
      entityId: assetId,
      description: `Memperbarui data aset: ${cleanCode}`
    });

    res.redirect(`${redirectTarget}?success=Data+aset+${encodeURIComponent(cleanCode)}+berhasil+diperbarui`);
  } catch (err) {
    console.error(err);
    cleanupUploadedFiles();
    res.redirect('/assets?error=Gagal+memperbarui+data+aset');
  }
};

// 4b. POST /assets/:id/delete-photo - Hapus Foto Fisik atau Foto SN Aset
exports.deleteAssetPhoto = (req, res) => {
  try {
    const assetId = Number(req.params.id);
    const { photo_type } = req.body;

    const asset = db.prepare(`SELECT * FROM assets WHERE id = ?`).get(assetId);
    if (!asset) {
      return res.redirect('/assets?error=Aset+tidak+ditemukan');
    }

    if (!req.canAccessBranch(asset.branch_id)) {
      return res.status(403).render('forbidden', {
        title: '403 Akses Ditolak',
        message: 'Anda tidak memiliki hak akses untuk menghapus foto aset pada cabang tersebut.'
      });
    }

    if (photo_type !== 'physical' && photo_type !== 'sn') {
      return res.redirect('/assets?error=Tipe+foto+tidak+valid');
    }

    const column = photo_type === 'physical' ? 'physical_photo' : 'sn_photo';
    const currentPhotoPath = asset[column];

    deleteFileIfExists(currentPhotoPath);

    db.prepare(`UPDATE assets SET ${column} = NULL WHERE id = ?`).run(assetId);

    logAudit(req, {
      branchId: asset.branch_id,
      action: 'DELETE',
      entityType: 'asset_photo',
      entityId: assetId,
      description: `Menghapus foto ${photo_type === 'physical' ? 'fisik' : 'SN'} aset ${asset.asset_code}`
    });

    const redirectTarget = req.body.redirect_to || '/assets';
    const labelJenis = photo_type === 'physical' ? 'Foto+fisik' : 'Foto+SN';
    res.redirect(`${redirectTarget}?success=${labelJenis}+aset+${encodeURIComponent(asset.asset_code)}+berhasil+dihapus`);
  } catch (err) {
    console.error(err);
    res.redirect('/assets?error=Gagal+menghapus+foto+aset');
  }
};

// 5. POST /assets/:id/move - Mutasi Cabang / Pindah Lokasi / Tarik ke Gudang
exports.moveAsset = (req, res) => {
  try {
    const assetId = req.params.id || req.body.asset_id;
    const asset = db.prepare(`SELECT * FROM assets WHERE id = ?`).get(assetId);
    if (!asset) return res.redirect('/assets?error=Aset+tidak+ditemukan');

    if (!req.canAccessBranch(asset.branch_id)) {
      return res.status(403).render('forbidden', {
        title: '403 Akses Ditolak',
        message: 'Anda tidak memiliki hak akses pada cabang aset asal ini.'
      });
    }

    const { movement_type, to_branch_id, to_location, notes } = req.body;
    const allowedMovements = ['MUTASI_CABANG', 'PINDAH_LOKASI', 'DISMANTLE', 'DISPOSAL', 'MASUK_GUDANG'];
    const safeMovementType = allowedMovements.includes(movement_type) ? movement_type : 'MUTASI_CABANG';
    const targetBranchId = to_branch_id ? parseInt(to_branch_id, 10) : asset.branch_id;

    const targetBranch = db.prepare(`SELECT id FROM branches WHERE id = ?`).get(targetBranchId);
    if (!targetBranch) {
      const errRedirect = req.body.redirect_to || '/asset-movements';
      return res.redirect(`${errRedirect}?error=Cabang+tujuan+mutasi+tidak+valid`);
    }

    const linkedDevice = db.prepare(`SELECT * FROM devices WHERE asset_id = ?`).get(assetId);

    db.transaction(() => {
      db.prepare(`
        INSERT INTO asset_movements (
          asset_id, movement_type, from_branch_id, to_branch_id,
          from_location, to_location, moved_by, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        assetId,
        safeMovementType,
        asset.branch_id,
        targetBranchId,
        linkedDevice ? linkedDevice.room_location : 'Gudang',
        to_location ? String(to_location).trim() : '-',
        req.user.full_name,
        notes ? String(notes).trim() : null
      );

      let nextStatus = asset.status;
      if (safeMovementType === 'DISMANTLE') nextStatus = 'spare';
      if (safeMovementType === 'DISPOSAL') nextStatus = 'disposed';

      db.prepare(`UPDATE assets SET branch_id = ?, status = ? WHERE id = ?`).run(
        targetBranchId,
        nextStatus,
        assetId
      );

      if (linkedDevice) {
        if (safeMovementType === 'DISMANTLE' || safeMovementType === 'DISPOSAL') {
          db.prepare(`DELETE FROM devices WHERE id = ?`).run(linkedDevice.id);
        } else if (to_location && String(to_location).trim() !== '') {
          db.prepare(`UPDATE devices SET room_location = ? WHERE id = ?`).run(
            String(to_location).trim(),
            linkedDevice.id
          );
        }
      }
    })();

    logAudit(req, {
      branchId: targetBranchId,
      action: 'UPDATE',
      entityType: 'asset',
      entityId: assetId,
      description: `Mutasi aset ${asset.asset_code} (${safeMovementType})`
    });

    let redirectTarget = req.body.redirect_to || `/assets/${assetId}`;
    if (redirectTarget === `/assets/${assetId}` && !req.canAccessBranch(targetBranchId)) {
      redirectTarget = '/asset-movements';
    }

    res.redirect(`${redirectTarget}?success=Riwayat+mutasi+aset+berhasil+dicatat`);
  } catch (err) {
    console.error(err);
    res.redirect('/assets?error=Gagal+mencatat+mutasi+aset');
  }
};

// 6. POST /assets/:id/maintenance - Catat Log Perbaikan / Service
exports.addMaintenance = (req, res) => {
  try {
    const assetId = req.params.id || req.body.asset_id;
    const asset = db.prepare(`SELECT * FROM assets WHERE id = ?`).get(assetId);
    if (!asset) return res.redirect('/assets?error=Aset+tidak+ditemukan');

    if (!req.canAccessBranch(asset.branch_id)) {
      return res.status(403).render('forbidden', {
        title: '403 Akses Ditolak',
        message: 'Anda tidak memiliki hak akses pada cabang aset ini.'
      });
    }

    const {
      issue_date,
      resolved_date,
      problem_description,
      action_taken,
      service_vendor,
      cost,
      maintenance_status,
      asset_status_after
    } = req.body;

    const linkedDevice = db.prepare(`SELECT * FROM devices WHERE asset_id = ?`).get(assetId);

    db.transaction(() => {
      db.prepare(`
        INSERT INTO asset_maintenances (
          asset_id, issue_date, resolved_date, problem_description,
          action_taken, service_vendor, cost, status, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        assetId,
        issue_date,
        resolved_date || null,
        problem_description,
        action_taken || null,
        service_vendor || 'Internal IT',
        parseInt(cost, 10) || 0,
        maintenance_status || 'open',
        req.user.full_name
      );

      if (asset_status_after) {
        const finalAfterStatus = (!linkedDevice && asset_status_after === 'use') ? 'spare' : asset_status_after;
        const nextCond = finalAfterStatus === 'broken' ? 'damaged' : asset.condition;
        db.prepare(`UPDATE assets SET status = ?, condition = ? WHERE id = ?`).run(
          finalAfterStatus,
          nextCond,
          assetId
        );

        if (linkedDevice && finalAfterStatus !== 'use') {
          db.prepare(`DELETE FROM devices WHERE id = ?`).run(linkedDevice.id);
        }
      }
    })();

    logAudit(req, {
      branchId: asset.branch_id,
      action: 'CREATE',
      entityType: 'asset_maintenance',
      entityId: assetId,
      description: `Mencatat perbaikan aset ${asset.asset_code}: ${problem_description}`
    });

    const redirectTarget = req.body.redirect_to || `/assets/${assetId}`;
    res.redirect(`${redirectTarget}?success=Catatan+perbaikan+aset+berhasil+disimpan`);
  } catch (err) {
    console.error(err);
    res.redirect('/assets?error=Gagal+menyimpan+catatan+perbaikan');
  }
};

// 7. POST /assets/:id/delete - Hapus Aset
exports.deleteAsset = (req, res) => {
  try {
    const assetId = Number(req.params.id);
    const asset = db.prepare(`SELECT * FROM assets WHERE id = ?`).get(assetId);
    if (!asset) return res.redirect('/assets?error=Aset+tidak+ditemukan');

    if (!req.canAccessBranch(asset.branch_id)) {
      return res.status(403).render('forbidden', {
        title: '403 Akses Ditolak',
        message: 'Anda tidak memiliki hak akses untuk menghapus aset di cabang ini.'
      });
    }

    const linkedDevice = db.prepare(`SELECT hostname FROM devices WHERE asset_id = ?`).get(assetId);
    if (linkedDevice) {
      return res.redirect(
        `/assets?error=Aset+masih+terpasang+pada+perangkat+${encodeURIComponent(linkedDevice.hostname)}.+Hapus/bongkar+perangkat+terlebih+dahulu.`
      );
    }

    deleteFileIfExists(asset.physical_photo);
    deleteFileIfExists(asset.sn_photo);

    db.prepare(`DELETE FROM assets WHERE id = ?`).run(assetId);

    logAudit(req, {
      branchId: asset.branch_id,
      action: 'DELETE',
      entityType: 'asset',
      entityId: assetId,
      description: `Menghapus data aset: ${asset.asset_code}`
    });

    res.redirect(`/assets?success=Aset+${encodeURIComponent(asset.asset_code)}+berhasil+dihapus`);
  } catch (err) {
    console.error(err);
    res.redirect('/assets?error=Gagal+menghapus+aset');
  }
};

// 8. POST /assets/settings - Update Format Kode Aset & Nama Instansi
exports.updateAssetSettings = (req, res) => {
  try {
    const { asset_code_format, organization_name } = req.body;
    const currentSettings = getAssetSettings();

    const globalCountRow = db.prepare(`SELECT COUNT(*) AS total FROM assets`).get();
    const totalAssetCount = globalCountRow ? Number(globalCountRow.total) : 0;

    const upsert = db.prepare(`
      INSERT INTO app_settings (setting_key, setting_value, updated_at)
      VALUES (?, ?, datetime('now', '+7 hours'))
      ON CONFLICT(setting_key) DO UPDATE SET
        setting_value = excluded.setting_value,
        updated_at = excluded.updated_at
    `);

    if (organization_name && organization_name.trim() !== '') {
      upsert.run('organization_name', organization_name.trim());
    }

    const isFormatChanged = asset_code_format && asset_code_format.trim() !== currentSettings.asset_code_format;
    if (totalAssetCount === 0 && asset_code_format && asset_code_format.trim() !== '') {
      upsert.run('asset_code_format', asset_code_format.trim());
    }

    logAudit(req, {
      action: 'UPDATE',
      entityType: 'settings',
      description: totalAssetCount > 0
        ? `Memperbarui nama instansi menjadi: ${organization_name} (pola kode aset terkunci)`
        : `Mengubah pengaturan aset (Instansi: ${organization_name}, Format: ${asset_code_format})`
    });

    if (totalAssetCount > 0 && isFormatChanged) {
      return res.redirect('/assets?success=Nama+instansi+diperbarui.+Format+kode+aset+tetap+dikunci+karena+sudah+ada+data+aset+terdaftar.');
    }

    res.redirect('/assets?success=Pengaturan+aset+berhasil+disimpan');
  } catch (err) {
    console.error(err);
    res.redirect('/assets?error=Gagal+menyimpan+pengaturan+aset');
  }
};

// 9. GET /asset-movements - Menu Khusus Riwayat Mutasi & Distribusi Aset
exports.listMovements = (req, res) => {
  const selectedBranchId = req.selectedBranchId || 'all';
  const branches = req.accessibleBranches || [];

  let branchFilterSql = '';
  const params = [];

  if (selectedBranchId === 'none' || branches.length === 0) {
    branchFilterSql = 'WHERE 1 = 0';
  } else if (selectedBranchId !== 'all') {
    branchFilterSql = 'WHERE (m.from_branch_id = ? OR m.to_branch_id = ? OR a.branch_id = ?)';
    params.push(selectedBranchId, selectedBranchId, selectedBranchId);
  } else {
    const placeholders = branches.map(() => '?').join(',');
    branchFilterSql = `WHERE (m.from_branch_id IN (${placeholders}) OR m.to_branch_id IN (${placeholders}) OR a.branch_id IN (${placeholders}))`;
    const ids = branches.map(b => b.id);
    params.push(...ids, ...ids, ...ids);
  }

  const movements = db.prepare(`
    SELECT
      m.*,
      a.asset_code,
      a.serial_number,
      dt.type_name,
      br.brand_name,
      dm.model_name,
      fb.branch_code AS from_branch_code,
      fb.branch_name AS from_branch_name,
      tb.branch_code AS to_branch_code,
      tb.branch_name AS to_branch_name
    FROM asset_movements m
    INNER JOIN assets a ON m.asset_id = a.id
    LEFT JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    LEFT JOIN branches fb ON m.from_branch_id = fb.id
    LEFT JOIN branches tb ON m.to_branch_id = tb.id
    ${branchFilterSql}
    ORDER BY m.id DESC
  `).all(...params);

  let assetWhere = '';
  const assetParams = [];
  if (selectedBranchId === 'none' || branches.length === 0) {
    assetWhere = 'WHERE 1 = 0';
  } else if (selectedBranchId !== 'all') {
    assetWhere = 'WHERE a.branch_id = ?';
    assetParams.push(selectedBranchId);
  } else {
    const placeholders = branches.map(() => '?').join(',');
    assetWhere = `WHERE a.branch_id IN (${placeholders})`;
    assetParams.push(...branches.map(b => b.id));
  }

  const accessibleAssets = db.prepare(`
    SELECT a.id, a.asset_code, a.serial_number, b.branch_code, dt.type_name, br.brand_name, dm.model_name
    FROM assets a
    LEFT JOIN branches b ON a.branch_id = b.id
    LEFT JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    ${assetWhere}
    ORDER BY a.asset_code ASC
  `).all(...assetParams);

  const allBranches = db.prepare(`SELECT id, branch_code, branch_name FROM branches ORDER BY branch_code ASC`).all();

  const stats = {
    total: movements.length,
    mutasiCabang: movements.filter(m => m.movement_type === 'MUTASI_CABANG').length,
    masukGudang: movements.filter(m => m.movement_type === 'MASUK_GUDANG').length,
    dismantleDisposal: movements.filter(m => ['DISMANTLE', 'DISPOSAL'].includes(m.movement_type)).length
  };

  res.render('assets/asset-movements', {
    title: 'Riwayat Mutasi Aset',
    activeMenu: 'asset-movements',
    movements,
    stats,
    branches,
    allBranches,
    accessibleAssets,
    successMsg: req.query.success || null,
    errorMsg: req.query.error || null
  });
};

// 10. GET /asset-maintenances - Menu Khusus Riwayat Service & Perbaikan Aset
exports.listMaintenances = (req, res) => {
  const selectedBranchId = req.selectedBranchId || 'all';
  const branches = req.accessibleBranches || [];

  let branchFilterSql = '';
  const params = [];

  if (selectedBranchId === 'none' || branches.length === 0) {
    branchFilterSql = 'WHERE 1 = 0';
  } else if (selectedBranchId !== 'all') {
    branchFilterSql = 'WHERE a.branch_id = ?';
    params.push(selectedBranchId);
  } else {
    const placeholders = branches.map(() => '?').join(',');
    branchFilterSql = `WHERE a.branch_id IN (${placeholders})`;
    params.push(...branches.map(b => b.id));
  }

  const maintenances = db.prepare(`
    SELECT
      m.*,
      a.asset_code,
      a.serial_number,
      a.status AS current_asset_status,
      b.branch_code,
      b.branch_name,
      dt.type_name,
      br.brand_name,
      dm.model_name
    FROM asset_maintenances m
    INNER JOIN assets a ON m.asset_id = a.id
    LEFT JOIN branches b ON a.branch_id = b.id
    LEFT JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    ${branchFilterSql}
    ORDER BY m.id DESC
  `).all(...params);

  const accessibleAssets = db.prepare(`
    SELECT a.id, a.asset_code, a.serial_number, b.branch_code, dt.type_name, br.brand_name, dm.model_name
    FROM assets a
    LEFT JOIN branches b ON a.branch_id = b.id
    LEFT JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    ${branchFilterSql}
    ORDER BY a.asset_code ASC
  `).all(...params);

  const stats = {
    total: maintenances.length,
    open: maintenances.filter(m => m.status === 'open').length,
    inProgress: maintenances.filter(m => m.status === 'in_progress').length,
    resolved: maintenances.filter(m => m.status === 'resolved').length,
    totalCost: maintenances.reduce((sum, m) => sum + (Number(m.cost) || 0), 0)
  };

  res.render('assets/asset-maintenances', {
    title: 'Service & Maintenance',
    activeMenu: 'asset-maintenances',
    maintenances,
    stats,
    branches,
    accessibleAssets,
    successMsg: req.query.success || null,
    errorMsg: req.query.error || null
  });
};

// Helper internal untuk mencari data lengkap aset berdasarkan asset_code atau serial_number
function findAssetForValidation(rawQuery) {
  const cleanCode = String(rawQuery || '').trim();
  if (!cleanCode) return null;

  const asset = db.prepare(`
    SELECT
      a.*,
      b.branch_code,
      b.branch_name,
      dt.type_name,
      br.brand_name,
      dm.model_name,
      d.id AS linked_device_id,
      d.hostname AS linked_hostname,
      d.ip_address AS linked_ip,
      d.room_location AS linked_location
    FROM assets a
    LEFT JOIN branches b ON a.branch_id = b.id
    LEFT JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    LEFT JOIN devices d ON d.asset_id = a.id
    WHERE UPPER(a.asset_code) = UPPER(?) OR UPPER(a.serial_number) = UPPER(?)
    LIMIT 1
  `).get(cleanCode, cleanCode);

  if (!asset) return null;

  const lastMovement = db.prepare(`
    SELECT
      m.*,
      tb.branch_code AS to_branch_code,
      tb.branch_name AS to_branch_name
    FROM asset_movements m
    LEFT JOIN branches tb ON m.to_branch_id = tb.id
    WHERE m.asset_id = ?
    ORDER BY m.id DESC
    LIMIT 1
  `).get(asset.id);

  return { asset, lastMovement };
}

// 11. GET /assets/validate - Halaman Scan & Validasi QR Stiker Aset
exports.validateAssetPage = (req, res) => {
  const queryCode = req.query.code ? String(req.query.code).trim() : '';
  const settings = getAssetSettings();

  let result = null;
  if (queryCode) {
    result = findAssetForValidation(queryCode);
  }

  res.render('assets/asset-validate', {
    title: 'Validasi QR Aset — SIMAJAR',
    queryCode,
    asset: result ? result.asset : null,
    lastMovement: result ? result.lastMovement : null,
    settings,
    isAuthenticated: Boolean(req.user)
  });
};

// 12. GET /api/assets/validate?code=... - Endpoint JSON untuk hasil scan kamera real-time
exports.apiValidateAsset = (req, res) => {
  const queryCode = req.query.code ? String(req.query.code).trim() : '';
  if (!queryCode) {
    return res.status(400).json({ valid: false, message: 'Kode aset atau Serial Number wajib diisi.' });
  }

  const result = findAssetForValidation(queryCode);
  if (!result) {
    return res.json({
      valid: false,
      queryCode,
      message: `Kode "${queryCode}" tidak terdaftar dalam database inventaris.`
    });
  }

  return res.json({
    valid: true,
    queryCode,
    asset: result.asset,
    lastMovement: result.lastMovement
  });
};

// 13. GET /api/assets/check-duplicate?field=...&value=...&exclude_id=...
exports.apiCheckDuplicate = (req, res) => {
  const field = String(req.query.field || '').trim();
  const rawValue = String(req.query.value || '').trim();
  const excludeId = req.query.exclude_id ? Number(req.query.exclude_id) : null;

  if (!rawValue) {
    return res.json({ duplicate: false });
  }

  if (!['asset_code', 'serial_number', 'mac_address'].includes(field)) {
    return res.status(400).json({ duplicate: false, message: 'Field tidak valid' });
  }

  const conflict = findDuplicateAssetByField(field, rawValue, excludeId);
  if (!conflict) {
    return res.json({ duplicate: false });
  }

  const deviceLabel = [conflict.brand_name, conflict.model_name].filter(Boolean).join(' ')
    || conflict.type_name
    || 'Perangkat';

  const canAccess = typeof req.canAccessBranch === 'function'
    ? Boolean(req.canAccessBranch(conflict.branch_id))
    : false;

  return res.json({
    duplicate: true,
    conflict: {
      id: conflict.id,
      asset_code: conflict.asset_code,
      branch_code: conflict.branch_code || '-',
      branch_name: conflict.branch_name || '-',
      type_name: conflict.type_name || '-',
      device_label: deviceLabel,
      serial_number: conflict.serial_number || '-',
      mac_address: conflict.mac_address || '-',
      status: conflict.status || 'spare',
      condition: conflict.condition || 'good',
      can_access: canAccess,
      detail_url: canAccess ? `/assets/${conflict.id}` : null
    }
  });
};

// 14. GET /assets/export-excel - Export Data Master Aset ke Excel (.xlsx)
exports.exportAssetsExcel = async (req, res) => {
  try {
    const selectedBranchId = req.selectedBranchId || 'all';
    const branches = req.accessibleBranches || [];
    const statusFilter = String(req.query.status || 'all').trim().toLowerCase();
    const rawSearch = String(req.query.q || '').trim().slice(0, 100);
    const searchFilter = rawSearch.toLowerCase();

    const conditions = [];
    const params = [];

    // 1. Filter hak akses cabang (sama persis dengan listAssets)
    if (selectedBranchId === 'none' || branches.length === 0) {
      conditions.push('1 = 0');
    } else if (selectedBranchId !== 'all') {
      conditions.push('a.branch_id = ?');
      params.push(selectedBranchId);
    } else {
      const placeholders = branches.map(() => '?').join(',');
      conditions.push(`a.branch_id IN (${placeholders})`);
      params.push(...branches.map(b => b.id));
    }

    // 2. Filter status opsional dari UI
    const allowedStatuses = ['use', 'spare', 'maintenance', 'broken', 'disposed'];
    if (statusFilter && statusFilter !== 'all' && allowedStatuses.includes(statusFilter)) {
      conditions.push('LOWER(a.status) = ?');
      params.push(statusFilter);
    }

    // 3. Filter pencarian teks opsional dari UI (dengan escape wildcard)
    if (searchFilter) {
      const escapedSearch = escapeLikePattern(searchFilter);
      const likeTerm = `%${escapedSearch}%`;
      conditions.push(`(
        LOWER(COALESCE(a.asset_code, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(a.serial_number, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(a.mac_address, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(b.branch_code, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(b.branch_name, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(dt.type_name, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(br.brand_name, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(dm.model_name, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(d.hostname, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(d.ip_address, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(a.vendor_name, '')) LIKE ? ESCAPE '\\'
      )`);
      params.push(
        likeTerm, likeTerm, likeTerm, likeTerm, likeTerm,
        likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const assets = db.prepare(`
      SELECT
        a.*,
        b.branch_code,
        b.branch_name,
        dt.type_name,
        br.brand_name,
        dm.model_name,
        d.hostname AS linked_hostname,
        d.ip_address AS linked_ip,
        d.room_location AS linked_location
      FROM assets a
      LEFT JOIN branches b ON a.branch_id = b.id
      LEFT JOIN device_types dt ON a.device_type_id = dt.id
      LEFT JOIN brands br ON a.brand_id = br.id
      LEFT JOIN device_models dm ON a.model_id = dm.id
      LEFT JOIN devices d ON d.asset_id = a.id
      ${whereClause}
      ORDER BY b.branch_code ASC, a.asset_code ASC
    `).all(...params);

    const settings = getAssetSettings();
    const orgName = settings.organization_name || 'SIMAJAR Network Inventory';

    let branchScopeLabel = 'Semua Cabang Terakses';
    if (selectedBranchId !== 'all' && selectedBranchId !== 'none') {
      const activeBr = branches.find(b => String(b.id) === String(selectedBranchId));
      if (activeBr) branchScopeLabel = `[${activeBr.branch_code}] ${activeBr.branch_name}`;
    }

    const totalUnit = assets.length;
    const countUse = assets.filter(a => a.status === 'use').length;
    const countSpare = assets.filter(a => a.status === 'spare').length;
    const countIssue = assets.filter(a => ['maintenance', 'broken'].includes(a.status)).length;
    const totalValue = assets.reduce((sum, a) => sum + (Number(a.purchase_price) || 0), 0);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = orgName;
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Master Data Aset', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 7, topLeftCell: 'C8', activeCell: 'A8', showGridLines: true }]
    });

    const columns = [
      { key: 'no', header: 'No', width: 6, align: 'center' },
      { key: 'asset_code', header: 'Kode Aset', width: 22, align: 'center' },
      { key: 'branch', header: 'Cabang', width: 18, align: 'center' },
      { key: 'type_name', header: 'Jenis Perangkat', width: 18, align: 'left' },
      { key: 'brand_name', header: 'Brand / Merk', width: 16, align: 'left' },
      { key: 'model_name', header: 'Model / Type', width: 22, align: 'left' },
      { key: 'serial_number', header: 'Serial Number (SN)', width: 20, align: 'center' },
      { key: 'mac_address', header: 'MAC Address', width: 19, align: 'center' },
      { key: 'status', header: 'Status', width: 13, align: 'center' },
      { key: 'condition', header: 'Kondisi Fisik', width: 15, align: 'center' },
      { key: 'linked_device', header: 'Terpasang Sebagai', width: 28, align: 'left' },
      { key: 'location', header: 'Lokasi / Ruangan', width: 22, align: 'left' },
      { key: 'purchase_date', header: 'Tanggal Beli', width: 14, align: 'center' },
      { key: 'warranty_end', header: 'Akhir Garansi', width: 16, align: 'center' },
      { key: 'vendor_name', header: 'Vendor / Supplier', width: 20, align: 'left' },
      { key: 'purchase_price', header: 'Harga Perolehan (Rp)', width: 20, align: 'right' },
      { key: 'notes', header: 'Catatan Kelengkapan', width: 32, align: 'left' }
    ];

    columns.forEach((col, i) => {
      sheet.getColumn(i + 1).width = col.width;
    });

    const totalCols = columns.length;

    // 1. Banner Judul
    sheet.mergeCells(1, 1, 1, totalCols);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `LAPORAN INVENTARIS & MASTER DATA ASET IT — ${String(orgName).toUpperCase()}`;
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
    const filterInfoParts = [
      statusFilter !== 'all' ? `Status: ${statusFilter.toUpperCase()}` : 'Semua Status',
      rawSearch ? `Pencarian: "${rawSearch}"` : ''
    ].filter(Boolean).join('  |  ');

    const metaRows = [
      {
        r: 3,
        l1: 'Cakupan Cabang',
        v1: branchScopeLabel,
        l2: 'Ringkasan Unit',
        v2: `${totalUnit} Unit  ( Use: ${countUse}  |  Spare: ${countSpare}  |  Service/Rusak: ${countIssue} )`
      },
      {
        r: 4,
        l1: 'Filter Aktif',
        v1: filterInfoParts,
        l2: 'Total Nilai Aset',
        v2: `Rp ${totalValue.toLocaleString('id-ID')}`
      },
      {
        r: 5,
        l1: 'Diekspor Oleh',
        v1: `${req.user?.full_name || 'System Administrator'}  (${exportTimeStr} WIB)`,
        l2: 'Format Kode Aset',
        v2: settings.asset_code_format || '-'
      }
    ];

    metaRows.forEach(item => {
      const row = sheet.getRow(item.r);
      row.height = 20;

      sheet.mergeCells(item.r, 1, item.r, 2);
      sheet.mergeCells(item.r, 3, item.r, 8);
      sheet.mergeCells(item.r, 9, item.r, 10);
      sheet.mergeCells(item.r, 11, item.r, totalCols);

      const cL1 = sheet.getCell(item.r, 1);
      const cV1 = sheet.getCell(item.r, 3);
      const cL2 = sheet.getCell(item.r, 9);
      const cV2 = sheet.getCell(item.r, 11);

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
        c.font = { size: 10, bold: item.r === 4 && c === cV2, color: { argb: 'FF0F172A' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      });
    });

    sheet.getRow(6).height = 10;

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

    // Aktifkan AutoFilter Excel pada baris header
    sheet.autoFilter = {
      from: { row: headerRowNum, column: 1 },
      to: { row: headerRowNum, column: totalCols }
    };

    const STATUS_STYLES = {
      use:         { label: 'USE',     bg: 'FFD1FAE5', text: 'FF047857' },
      spare:       { label: 'SPARE',   bg: 'FFFEF3C7', text: 'FFB45309' },
      maintenance: { label: 'SERVICE', bg: 'FFE0F2FE', text: 'FF0369A1' },
      broken:      { label: 'RUSAK',   bg: 'FFFFE4E6', text: 'FFBE123C' },
      disposed:    { label: 'AFKIR',   bg: 'FFF1F5F9', text: 'FF475569' }
    };

    const CONDITION_LABELS = {
      good: 'Baik',
      fair: 'Kurang Baik',
      damaged: 'Rusak'
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // 4. Isi Baris Data Aset
    assets.forEach((a, idx) => {
      const rNum = firstDataRowNum + idx;
      const row = sheet.getRow(rNum);

      const stInfo = STATUS_STYLES[a.status] || STATUS_STYLES.spare;
      const condLabel = CONDITION_LABELS[a.condition] || (a.condition || '-');
      const linkedInfo = a.linked_hostname
        ? `${a.linked_hostname}${a.linked_ip ? ` (${a.linked_ip})` : ''}`
        : 'Gudang / Belum Terpasang';
      const locationText = a.linked_location || (a.status === 'use' ? '-' : 'Gudang IT');
      const cleanNotes = String(a.notes || '').trim() || '-';

      let warrantyText = '-';
      let isWarrantyExpired = false;
      if (a.warranty_end) {
        const wDate = new Date(a.warranty_end);
        isWarrantyExpired = !Number.isNaN(wDate.getTime()) && wDate < today;
        warrantyText = `${a.warranty_end}${isWarrantyExpired ? ' (Expired)' : ''}`;
      }

      row.height = cleanNotes.length > 38 ? 30 : 21;

      const rowValues = [
        idx + 1,
        a.asset_code || '-',
        a.branch_code ? `${a.branch_name || ''}`.trim() : '-',
        a.type_name || '-',
        a.brand_name || '-',
        a.model_name || '-',
        a.serial_number || '-',
        a.mac_address || '-',
        stInfo.label,
        condLabel,
        linkedInfo,
        locationText,
        a.purchase_date || '-',
        warrantyText,
        a.vendor_name || '-',
        Number(a.purchase_price) || 0,
        cleanNotes
      ];

      columns.forEach((col, colIdx) => {
        const cell = sheet.getCell(rNum, colIdx + 1);
        cell.value = rowValues[colIdx];
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: col.align,
          indent: col.align === 'left' ? 1 : 0,
          wrapText: col.key === 'notes'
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

        // Styling khusus per kolom
        if (col.key === 'asset_code') {
          cell.font = { name: 'Consolas', size: 10, bold: true, color: { argb: 'FF047857' } };
        } else if (col.key === 'serial_number' || col.key === 'mac_address') {
          cell.font = { name: 'Consolas', size: 9.5, color: { argb: 'FF1E293B' } };
        } else if (col.key === 'status') {
          cell.font = { bold: true, size: 9.5, color: { argb: stInfo.text } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: stInfo.bg } };
        } else if (col.key === 'linked_device' && !a.linked_hostname) {
          cell.font = { italic: true, size: 9.5, color: { argb: 'FF64748B' } };
        } else if (col.key === 'warranty_end' && a.warranty_end) {
          cell.font = {
            size: 9.5,
            bold: isWarrantyExpired,
            color: { argb: isWarrantyExpired ? 'FFBE123C' : 'FF047857' }
          };
        } else if (col.key === 'purchase_price') {
          cell.numFmt = '"Rp "#,##0';
          cell.font = { name: 'Consolas', size: 10, color: { argb: 'FF0F172A' } };
        }
      });
    });

    // 5. Baris Total Nilai Perolehan di Paling Bawah (TOTAL | Jumlah Unit | Total Harga)
    const lastDataRowNum = firstDataRowNum + assets.length - 1;
    const totalRowNum = assets.length > 0 ? lastDataRowNum + 1 : firstDataRowNum;
    const totalRow = sheet.getRow(totalRowNum);
    totalRow.height = 24;

    // Kolom A - N (1 - 14): Label TOTAL
    sheet.mergeCells(totalRowNum, 1, totalRowNum, 14);
    const totalLabelCell = sheet.getCell(totalRowNum, 1);
    totalLabelCell.value = 'TOTAL';
    totalLabelCell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
    totalLabelCell.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

    // Kolom O (15): Jumlah Unit Aset (otomatis hitung baris Kode Aset)
    sheet.mergeCells(totalRowNum, 15, totalRowNum, 15);
    const totalUnitCell = sheet.getCell(totalRowNum, 15);
    totalUnitCell.value = assets.length > 0
      ? { formula: `COUNTA(B${firstDataRowNum}:B${lastDataRowNum})`, result: totalUnit }
      : 0;
    totalUnitCell.numFmt = '#,##0" Unit"';
    totalUnitCell.font = { name: 'Consolas', bold: true, size: 10, color: { argb: 'FF334155' } };
    totalUnitCell.alignment = { vertical: 'middle', horizontal: 'center' };

    // Kolom P (16): Total Harga Perolehan (Rp)
    const totalSumCell = sheet.getCell(totalRowNum, 16);
    totalSumCell.value = assets.length > 0
      ? { formula: `SUM(P${firstDataRowNum}:P${lastDataRowNum})`, result: totalValue }
      : 0;
    totalSumCell.numFmt = '"Rp "#,##0';
    totalSumCell.font = { name: 'Consolas', bold: true, size: 10.5, color: { argb: 'FF047857' } };
    totalSumCell.alignment = { vertical: 'middle', horizontal: 'right' };

    // Styling background & border baris total (Kolom A - Q)
    for (let c = 1; c <= totalCols; c++) {
      const cell = sheet.getCell(totalRowNum, c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      cell.border = {
        top: { style: 'medium', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'double', color: { argb: 'FF0F172A' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
      };
    }

    logAudit(req, {
      action: 'EXPORT',
      entityType: 'asset',
      branchId: selectedBranchId !== 'all' && selectedBranchId !== 'none' ? Number(selectedBranchId) : null,
      description: `Mengekspor data inventaris aset ke Excel (${totalUnit} unit).`
    });

    const branchTag = selectedBranchId !== 'all' && selectedBranchId !== 'none'
      ? (branches.find(b => String(b.id) === String(selectedBranchId))?.branch_code || 'CABANG')
      : 'ALL_CABANG';
    const dateTag = new Date().toISOString().slice(0, 10);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Master_Aset_${branchTag}_${dateTag}.xlsx"`
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Gagal mengekspor data aset ke Excel:', err);
    res.status(500).send('Terjadi kesalahan saat mengekspor data aset ke Excel.');
  }
};