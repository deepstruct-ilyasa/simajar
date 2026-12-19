const ExcelJS = require('exceljs');
const sharp = require('sharp');
const net = require('net');
const db = require('../db');
const { logAudit } = require('../utils/auditLogger');

function escapeLikePattern(str) {
  return String(str).replace(/[\\%_]/g, '\\$&');
}

function normalizeIpAddress(rawIp) {
  if (rawIp === undefined || rawIp === null) return { valid: true, value: null };
  const trimmed = String(rawIp).trim();
  if (trimmed === '') return { valid: true, value: null };
  // Izinkan IPv4/IPv6 murni atau dengan CIDR prefix (mis. 192.168.1.1 atau 192.168.1.1/24)
  const ipPart = trimmed.split('/')[0];
  if (net.isIP(ipPart) === 0) {
    return { valid: false, value: trimmed };
  }
  return { valid: true, value: trimmed.slice(0, 45) };
}

exports.index = (req, res) => {
  const selectedBranchId = req.selectedBranchId || 'all';
  const branches = req.accessibleBranches || [];

  let deviceQuery = `
    SELECT d.id, d.asset_id, d.hostname, d.ip_address, d.room_location, d.created_at,
      a.branch_id, a.device_type_id, a.brand_id, a.model_id,
      a.asset_code, a.serial_number, a.mac_address,
      a.status AS asset_status,
      a.condition AS asset_condition,
      a.physical_photo, a.sn_photo,
      b.branch_code, b.branch_name,
      dt.type_name, dt.is_switch,
      br.brand_name AS display_brand,
      dm.model_name AS display_model,
      COALESCE(dm.switch_management, 'Managed') AS switch_management,
      COALESCE(dm.is_poe, 0) AS is_poe,
      COALESCE(dm.port_layout, '2_row') AS port_layout,
      COALESCE(dm.faceplate_template, 'rackmount') AS faceplate_template,
      COALESCE(ps.total_ports, 0) AS total_ports,
      COALESCE(ps.rj45_count, 0) AS rj45_count,
      ps.rj45_capacity,
      COALESCE(ps.sfp_count, 0) AS sfp_count,
      ps.sfp_capacity,
      COALESCE(ps.sfp_plus_count, 0) AS sfp_plus_count,
      ps.sfp_plus_capacity,
      COALESCE(ps.qsfp_plus_count, 0) AS qsfp_plus_count,
      ps.qsfp_plus_capacity,
      COALESCE(ps.qsfp28_count, 0) AS qsfp28_count,
      ps.qsfp28_capacity
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    JOIN branches b ON a.branch_id = b.id
    JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    LEFT JOIN (
      SELECT
        device_id,
        COUNT(*) AS total_ports,
        SUM(CASE WHEN port_type = 'RJ45' THEN 1 ELSE 0 END) AS rj45_count,
        MAX(CASE WHEN port_type = 'RJ45' THEN port_capacity END) AS rj45_capacity,
        SUM(CASE WHEN port_type = 'SFP' THEN 1 ELSE 0 END) AS sfp_count,
        MAX(CASE WHEN port_type = 'SFP' THEN port_capacity END) AS sfp_capacity,
        SUM(CASE WHEN port_type = 'SFP+' THEN 1 ELSE 0 END) AS sfp_plus_count,
        MAX(CASE WHEN port_type = 'SFP+' THEN port_capacity END) AS sfp_plus_capacity,
        SUM(CASE WHEN port_type = 'QSFP+' THEN 1 ELSE 0 END) AS qsfp_plus_count,
        MAX(CASE WHEN port_type = 'QSFP+' THEN port_capacity END) AS qsfp_plus_capacity,
        SUM(CASE WHEN port_type = 'QSFP28' THEN 1 ELSE 0 END) AS qsfp28_count,
        MAX(CASE WHEN port_type = 'QSFP28' THEN port_capacity END) AS qsfp28_capacity
      FROM device_ports
      GROUP BY device_id
    ) ps ON ps.device_id = d.id
  `;

  let spareQuery = `
    SELECT a.*, b.branch_code, b.branch_name, dt.type_name, dt.is_switch,
      br.brand_name, dm.model_name,
      COALESCE(dm.switch_management, 'Managed') AS model_switch_management,
      COALESCE(dm.is_poe, 0) AS model_is_poe,
      COALESCE(dm.port_layout, '2_row') AS model_port_layout,
      COALESCE(dm.faceplate_template, 'rackmount') AS model_faceplate_template,
      COALESCE(dm.rj45_count, 0) AS model_rj45_count,
      COALESCE(dm.rj45_capacity, '1G') AS model_rj45_capacity,
      COALESCE(dm.sfp_count, 0) AS model_sfp_count,
      COALESCE(dm.sfp_capacity, '1G') AS model_sfp_capacity,
      COALESCE(dm.sfp_plus_count, 0) AS model_sfp_plus_count,
      COALESCE(dm.sfp_plus_capacity, '10G') AS model_sfp_plus_capacity,
      COALESCE(dm.qsfp_plus_count, 0) AS model_qsfp_plus_count,
      COALESCE(dm.qsfp_plus_capacity, '40G') AS model_qsfp_plus_capacity,
      COALESCE(dm.qsfp28_count, 0) AS model_qsfp28_count,
      COALESCE(dm.qsfp28_capacity, '100G') AS model_qsfp28_capacity
    FROM assets a
    JOIN branches b ON a.branch_id = b.id
    JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN brands br ON a.brand_id = br.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    LEFT JOIN devices d_exist ON d_exist.asset_id = a.id
    WHERE a.status = 'spare' AND d_exist.id IS NULL
  `;

  const params = [];
  const spareParams = [];

  if (selectedBranchId === 'none' || branches.length === 0) {
    deviceQuery += ' WHERE 1 = 0';
    spareQuery += ' AND 1 = 0';
  } else if (selectedBranchId !== 'all') {
    deviceQuery += ' WHERE a.branch_id = ?';
    params.push(selectedBranchId);
    spareQuery += ' AND a.branch_id = ?';
    spareParams.push(selectedBranchId);
  } else {
    const placeholders = branches.map(() => '?').join(',');
    deviceQuery += ` WHERE a.branch_id IN (${placeholders})`;
    params.push(...branches.map(b => b.id));
    spareQuery += ` AND a.branch_id IN (${placeholders})`;
    spareParams.push(...branches.map(b => b.id));
  }

  deviceQuery += ' ORDER BY d.id DESC';
  spareQuery += ' ORDER BY a.asset_code ASC';

  const devices = db.prepare(deviceQuery).all(...params);
  const spareAssets = db.prepare(spareQuery).all(...spareParams);

  res.render('devices', {
    title: 'Master Devices',
    activeMenu: 'devices',
    devices,
    spareAssets,
    successMsg: req.query.success || null,
    errorMsg: req.query.error || null
  });
};

exports.store = (req, res) => {
  const { asset_id, hostname, ip_address, room_location } = req.body;

  if (!asset_id) {
    return res.redirect('/devices?error=Silakan+pilih+unit+aset+dari+Master+Assets+terlebih+dahulu');
  }

  const targetAssetId = Number(asset_id);
  if (!Number.isInteger(targetAssetId) || targetAssetId <= 0) {
    return res.redirect('/devices?error=ID+aset+tidak+valid');
  }

  if (!hostname || String(hostname).trim() === '') {
    return res.redirect('/devices?error=Hostname+perangkat+wajib+diisi');
  }

  const ipCheck = normalizeIpAddress(ip_address);
  if (!ipCheck.valid) {
    return res.redirect('/devices?error=Format+IP+Address+tidak+valid');
  }

  const cleanHostname = String(hostname).trim().slice(0, 100);
  const cleanRoom = room_location && String(room_location).trim() !== ''
    ? String(room_location).trim().slice(0, 100)
    : null;

  let newDeviceId;
  let assetSnapshot;
  let finalIp = null;

  const insertTransaction = db.transaction(() => {
    const existingAsset = db.prepare(`
      SELECT a.*, dt.is_switch,
        dm.switch_management, dm.is_poe,
        dm.rj45_count, dm.rj45_capacity,
        dm.sfp_count, dm.sfp_capacity,
        dm.sfp_plus_count, dm.sfp_plus_capacity,
        dm.qsfp_plus_count, dm.qsfp_plus_capacity,
        dm.qsfp28_count, dm.qsfp28_capacity
      FROM assets a
      JOIN device_types dt ON a.device_type_id = dt.id
      LEFT JOIN device_models dm ON a.model_id = dm.id
      WHERE a.id = ?
    `).get(targetAssetId);

    if (!existingAsset) {
      throw new Error('Data aset tidak ditemukan');
    }

    if (existingAsset.status !== 'spare') {
      throw new Error(`Aset ${existingAsset.asset_code} tidak berstatus Spare`);
    }

    if (!req.canAccessBranch(existingAsset.branch_id)) {
      const forbiddenErr = new Error('FORBIDDEN_BRANCH');
      forbiddenErr.code = 'FORBIDDEN_BRANCH';
      throw forbiddenErr;
    }

    assetSnapshot = existingAsset;
    const isUnmanagedSwitch = existingAsset.is_switch === 1 && existingAsset.switch_management === 'Unmanaged';
    finalIp = isUnmanagedSwitch ? null : ipCheck.value;

    const updated = db.prepare(`UPDATE assets SET status = 'use' WHERE id = ? AND status = 'spare'`).run(targetAssetId);
    if (updated.changes === 0) {
      throw new Error(`Aset ${existingAsset.asset_code} sudah dipasang oleh pengguna lain`);
    }

    db.prepare(`
      INSERT INTO asset_movements (
        asset_id, movement_type, from_branch_id, to_branch_id,
        from_location, to_location, moved_by, notes
      ) VALUES (?, 'DEPLOY', ?, ?, 'Gudang / Spare', ?, ?, ?)
    `).run(
      targetAssetId,
      existingAsset.branch_id,
      existingAsset.branch_id,
      cleanRoom || '-',
      req.user.full_name,
      `Dipasang ke jaringan sebagai ${cleanHostname} (${finalIp || 'No IP'})`
    );

    const info = db.prepare(`
      INSERT INTO devices (
        asset_id, hostname, ip_address, room_location
      ) VALUES (?, ?, ?, ?)
    `).run(
      targetAssetId,
      cleanHostname,
      finalIp,
      cleanRoom
    );

    newDeviceId = info.lastInsertRowid;
    const insertPort = db.prepare(`
      INSERT INTO device_ports (device_id, port_number, port_name, port_type, port_capacity)
      VALUES (?, ?, ?, ?, ?)
    `);

    const generateGroup = (count, prefixName, portType, capacity) => {
      const total = parseInt(count, 10) || 0;
      for (let i = 1; i <= total; i++) {
        insertPort.run(newDeviceId, i, `${prefixName} ${i}`, portType, capacity);
      }
    };

    generateGroup(existingAsset.rj45_count, 'LAN', 'RJ45', existingAsset.rj45_capacity || '1G');
    generateGroup(existingAsset.sfp_count, 'SFP', 'SFP', existingAsset.sfp_capacity || '1G');
    generateGroup(existingAsset.sfp_plus_count, 'SFP+', 'SFP+', existingAsset.sfp_plus_capacity || '10G');
    generateGroup(existingAsset.qsfp_plus_count, 'QSFP+', 'QSFP+', existingAsset.qsfp_plus_capacity || '40G');
    generateGroup(existingAsset.qsfp28_count, 'QSFP28', 'QSFP28', existingAsset.qsfp28_capacity || '100G');
  });

  try {
    insertTransaction();
  } catch (err) {
    if (err.code === 'FORBIDDEN_BRANCH') {
      return res.status(403).render('forbidden', {
        title: '403 Akses Ditolak',
        message: 'Anda tidak memiliki hak akses untuk memasang perangkat di cabang tersebut.'
      });
    }
    return res.redirect(`/devices?error=${encodeURIComponent(err.message)}`);
  }

  logAudit(req, {
    action: 'CREATE',
    entityType: 'device',
    entityId: newDeviceId,
    branchId: assetSnapshot.branch_id,
    description: `Memasang aset ${assetSnapshot.asset_code} ke jaringan sebagai "${cleanHostname}".`
  });

  res.redirect('/devices?success=Perangkat+berhasil+dipasang+ke+topologi');
};

exports.update = (req, res) => {
  const deviceId = Number(req.params.id);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    return res.redirect('/devices?error=ID+perangkat+tidak+valid');
  }

  const existingDevice = db.prepare(`
    SELECT d.*, a.branch_id, a.model_id, dt.is_switch, dm.switch_management
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    JOIN device_types dt ON a.device_type_id = dt.id
    LEFT JOIN device_models dm ON a.model_id = dm.id
    WHERE d.id = ?
  `).get(deviceId);

  if (!existingDevice) {
    return res.redirect('/devices?error=Perangkat+tidak+ditemukan');
  }

  if (!req.canAccessBranch(existingDevice.branch_id)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Anda tidak memiliki hak akses untuk mengubah perangkat pada cabang tersebut.'
    });
  }

  const { hostname, ip_address, room_location, resync_from_model } = req.body;
  if (!hostname || String(hostname).trim() === '') {
    return res.redirect('/devices?error=Hostname+perangkat+wajib+diisi');
  }

  const ipCheck = normalizeIpAddress(ip_address);
  if (!ipCheck.valid) {
    return res.redirect('/devices?error=Format+IP+Address+tidak+valid');
  }

  const cleanHostname = String(hostname).trim().slice(0, 100);
  const cleanRoom = room_location && String(room_location).trim() !== ''
    ? String(room_location).trim().slice(0, 100)
    : null;
  const isUnmanagedSwitch = existingDevice.is_switch === 1 && existingDevice.switch_management === 'Unmanaged';
  const finalIp = isUnmanagedSwitch ? null : ipCheck.value;

  const updateTransaction = db.transaction(() => {
    db.prepare(`
      UPDATE devices SET
        hostname = ?, ip_address = ?, room_location = ?
      WHERE id = ?
    `).run(
      cleanHostname,
      finalIp,
      cleanRoom,
      deviceId
    );

    const oldRoom = (existingDevice.room_location || '').trim();
    const newRoom = (cleanRoom || '').trim();
    if (oldRoom !== newRoom) {
      db.prepare(`
        INSERT INTO asset_movements (
          asset_id, movement_type, from_branch_id, to_branch_id,
          from_location, to_location, moved_by, notes
        ) VALUES (?, 'PINDAH_RUANG', ?, ?, ?, ?, ?, ?)
      `).run(
        existingDevice.asset_id,
        existingDevice.branch_id,
        existingDevice.branch_id,
        oldRoom || '-',
        newRoom || '-',
        req.user.full_name,
        `Perubahan ruangan penempatan pada perangkat ${cleanHostname}`
      );
    }

    if (resync_from_model === '1' && existingDevice.model_id) {
      const modelSpec = db.prepare('SELECT * FROM device_models WHERE id = ?').get(existingDevice.model_id);
      if (modelSpec) {
        const selectTypePortsStmt = db.prepare(
          'SELECT * FROM device_ports WHERE device_id = ? AND port_type = ? ORDER BY port_number ASC'
        );
        const insertPortStmt = db.prepare(
          'INSERT INTO device_ports (device_id, port_number, port_name, port_type, port_capacity) VALUES (?, ?, ?, ?, ?)'
        );
        const delPortStmt = db.prepare('DELETE FROM device_ports WHERE id = ?');
        const updateCapStmt = db.prepare('UPDATE device_ports SET port_capacity = ? WHERE device_id = ? AND port_type = ?');

        const syncPorts = (portType, prefixName, targetCount, capacity) => {
          const currentPorts = selectTypePortsStmt.all(deviceId, portType);

          if (targetCount > currentPorts.length) {
            for (let i = currentPorts.length + 1; i <= targetCount; i++) {
              insertPortStmt.run(deviceId, i, `${prefixName} ${i}`, portType, capacity);
            }
          } else if (targetCount < currentPorts.length) {
            const portsToDelete = currentPorts.slice(targetCount);
            for (const p of portsToDelete) {
              delPortStmt.run(p.id);
            }
          }

          updateCapStmt.run(capacity, deviceId, portType);
        };

        syncPorts('RJ45', 'LAN', modelSpec.rj45_count || 0, modelSpec.rj45_capacity || '1G');
        syncPorts('SFP', 'SFP', modelSpec.sfp_count || 0, modelSpec.sfp_capacity || '1G');
        syncPorts('SFP+', 'SFP+', modelSpec.sfp_plus_count || 0, modelSpec.sfp_plus_capacity || '10G');
        syncPorts('QSFP+', 'QSFP+', modelSpec.qsfp_plus_count || 0, modelSpec.qsfp_plus_capacity || '40G');
        syncPorts('QSFP28', 'QSFP28', modelSpec.qsfp28_count || 0, modelSpec.qsfp28_capacity || '100G');
      }
    }
  });

  updateTransaction();
  logAudit(req, {
    action: 'UPDATE',
    entityType: 'device',
    entityId: deviceId,
    branchId: existingDevice.branch_id,
    description: `Memperbarui konfigurasi perangkat "${cleanHostname}" (IP: ${finalIp || '-'}).`
  });

  res.redirect('/devices?success=Konfigurasi+perangkat+berhasil+diperbarui');
};

exports.destroy = (req, res) => {
  const deviceId = Number(req.params.id);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    return res.redirect('/devices?error=ID+perangkat+tidak+valid');
  }

  const device = db.prepare(`
    SELECT d.id, d.asset_id, d.hostname, d.room_location, a.branch_id
    FROM devices d
    JOIN assets a ON d.asset_id = a.id
    WHERE d.id = ?
  `).get(deviceId);

  if (!device) return res.redirect('/devices?error=Perangkat+tidak+ditemukan');

  if (!req.canAccessBranch(device.branch_id)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Anda tidak memiliki hak akses untuk menghapus perangkat di cabang ini.'
    });
  }

  db.transaction(() => {
    db.prepare(`UPDATE assets SET status = 'spare' WHERE id = ?`).run(device.asset_id);
    db.prepare(`
      INSERT INTO asset_movements (
        asset_id, movement_type, from_branch_id, to_branch_id,
        from_location, to_location, moved_by, notes
      ) VALUES (?, 'DISMANTLE', ?, ?, ?, 'Gudang / Spare', ?, ?)
    `).run(
      device.asset_id,
      device.branch_id,
      device.branch_id,
      device.room_location || '-',
      req.user.full_name,
      `Dilepas dari perangkat jaringan (${device.hostname})`
    );

    db.prepare('DELETE FROM devices WHERE id = ?').run(deviceId);
  })();

  logAudit(req, {
    action: 'DELETE',
    entityType: 'device',
    entityId: device.id,
    branchId: device.branch_id,
    description: `Menghapus perangkat "${device.hostname}" dari jaringan (aset dikembalikan ke status Spare).`
  });

  res.redirect('/devices?success=Perangkat+dibongkar+dari+jaringan+dan+aset+kembali+ke+stok+Spare');
};

async function buildExcelPortIcons() {
  const rj45Svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 22" width="34" height="23" fill="none">
    <path d="M3 6H10V3H22V6H29V19H3V6Z" fill="#090d16" stroke="#94a3b8" stroke-width="1.5"/>
    <line x1="7" y1="15" x2="7" y2="18.5" stroke="#f59e0b" stroke-width="1.2"/>
    <line x1="9.5" y1="15" x2="9.5" y2="18.5" stroke="#f59e0b" stroke-width="1.2"/>
    <line x1="12" y1="15" x2="12" y2="18.5" stroke="#f59e0b" stroke-width="1.2"/>
    <line x1="14.5" y1="15" x2="14.5" y2="18.5" stroke="#f59e0b" stroke-width="1.2"/>
    <line x1="17.5" y1="15" x2="17.5" y2="18.5" stroke="#f59e0b" stroke-width="1.2"/>
    <line x1="20" y1="15" x2="20" y2="18.5" stroke="#f59e0b" stroke-width="1.2"/>
    <line x1="22.5" y1="15" x2="22.5" y2="18.5" stroke="#f59e0b" stroke-width="1.2"/>
    <line x1="25" y1="15" x2="25" y2="18.5" stroke="#f59e0b" stroke-width="1.2"/>
  </svg>`;

  const sfpSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 20" width="36" height="20" fill="none">
    <rect x="4" y="3" width="28" height="14" rx="1.5" fill="#090d16" stroke="#94a3b8" stroke-width="1.5"/>
    <rect x="8" y="6" width="8" height="8" rx="0.5" fill="#1e293b" stroke="#475569" stroke-width="1"/>
    <rect x="18" y="6" width="8" height="8" rx="0.5" fill="#1e293b" stroke="#475569" stroke-width="1"/>
    <path d="M32 5H34.5V15H32" stroke="#94a3b8" stroke-width="1.5"/>
  </svg>`;

  const qsfpSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 20" width="42" height="15" fill="none">
    <rect x="3" y="3" width="46" height="14" rx="1.5" fill="#090d16" stroke="#94a3b8" stroke-width="1.5"/>
    <rect x="7" y="6" width="7" height="8" rx="0.5" fill="#1e293b" stroke="#64748b" stroke-width="1"/>
    <rect x="16" y="6" width="7" height="8" rx="0.5" fill="#1e293b" stroke="#64748b" stroke-width="1"/>
    <rect x="25" y="6" width="7" height="8" rx="0.5" fill="#1e293b" stroke="#64748b" stroke-width="1"/>
    <rect x="34" y="6" width="7" height="8" rx="0.5" fill="#1e293b" stroke="#64748b" stroke-width="1"/>
    <rect x="49" y="6" width="5" height="8" rx="1" fill="#334155" stroke="#94a3b8" stroke-width="1.2"/>
  </svg>`;

  // Kanvas transparan seukuran area atas sel (56x30 px) -> ikon otomatis di tengah!
  const wrapCenter = async (svg, w, h) => {
    const iconBuf = await sharp(Buffer.from(svg)).resize(w, h).png().toBuffer();
    return sharp({
      create: { width: 52, height: 34, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
    })
      .composite([{
        input: iconBuf,
        left: Math.round((52 - w) / 2) - 1, // -1 px biar makin pas di tengah
        top: 34 - h - 2                     // mentok bawah, jarak 2px dari angka
      }])
      .png()
      .toBuffer();
  };

  const [rj45Buf, sfpBuf, qsfpBuf] = await Promise.all([
    wrapCenter(rj45Svg, 34, 23),
    wrapCenter(sfpSvg, 36, 20),
    wrapCenter(qsfpSvg, 42, 15)
  ]);

  return { rj45Buf, sfpBuf, qsfpBuf };
}

exports.exportExcel = async (req, res) => {
  try {
    const deviceId = Number(req.params.id);
    if (!Number.isInteger(deviceId) || deviceId <= 0) {
      return res.status(400).send('ID perangkat tidak valid.');
    }

    const device = db.prepare(`
      SELECT d.id, d.asset_id, d.hostname, d.ip_address, d.room_location,
        a.branch_id, a.asset_code, a.serial_number, a.mac_address,
        b.branch_code, b.branch_name,
        dt.type_name, dt.is_switch,
        br.brand_name AS display_brand,
        dm.model_name AS display_model,
        COALESCE(dm.switch_management, 'Managed') AS switch_management,
        COALESCE(dm.is_poe, 0) AS is_poe,
        COALESCE(dm.port_layout, '2_row') AS port_layout
      FROM devices d
      JOIN assets a ON d.asset_id = a.id
      JOIN branches b ON a.branch_id = b.id
      JOIN device_types dt ON a.device_type_id = dt.id
      LEFT JOIN brands br ON a.brand_id = br.id
      LEFT JOIN device_models dm ON a.model_id = dm.id
      WHERE d.id = ?
    `).get(deviceId);

    if (!device) {
      return res.status(404).send('Perangkat tidak ditemukan.');
    }

    if (typeof req.canAccessBranch === 'function' && !req.canAccessBranch(device.branch_id)) {
      return res.status(403).render('forbidden', {
        title: '403 Akses Ditolak',
        message: 'Anda tidak memiliki hak akses untuk mengekspor laporan perangkat pada cabang tersebut.'
      });
    }

    const isSwitch = device.is_switch === 1 || String(device.type_name || '').toLowerCase().includes('switch');
    if (!isSwitch) {
      return res.status(400).send('Export laporan faceplate Excel hanya tersedia untuk perangkat Switch.');
    }

    const ports = db.prepare(`
      SELECT
        dp.id AS port_id,
        dp.port_number,
        dp.port_name,
        dp.port_type,
        dp.port_capacity,
        c.id AS connection_id,
        c.source_port_id,
        c.target_port_id,
        c.end_device_info,
        c.link_speed,
        c.cable_type,
        c.vlan_info,
        c.notes,
        CASE
          WHEN c.id IS NULL THEN 'KOSONG'
          WHEN c.target_port_id = dp.id AND c.source_port_id IS NOT NULL THEN 'DOWNLINK'
          ELSE 'UPLINK'
        END AS status_port,
        COALESCE(peer_dev.hostname, c.end_device_info, '-') AS perangkat_tujuan,
        COALESCE(peer_dev.ip_address, '-') AS ip_tujuan,
        COALESCE(
          peer_port.port_name,
          CASE WHEN c.end_device_info IS NOT NULL AND TRIM(c.end_device_info) != '' THEN 'NIC' ELSE '-' END
        ) AS port_tujuan
      FROM device_ports dp
      LEFT JOIN connections c
        ON (c.source_port_id = dp.id OR c.target_port_id = dp.id)
      LEFT JOIN device_ports peer_port
        ON peer_port.id = CASE
          WHEN c.source_port_id = dp.id THEN c.target_port_id
          WHEN c.target_port_id = dp.id THEN c.source_port_id
          ELSE NULL
        END
      LEFT JOIN devices peer_dev
        ON peer_dev.id = peer_port.device_id
      WHERE dp.device_id = ?
      ORDER BY
        CASE dp.port_type
          WHEN 'RJ45' THEN 1
          WHEN 'SFP' THEN 2
          WHEN 'SFP+' THEN 3
          WHEN 'QSFP+' THEN 4
          WHEN 'QSFP28' THEN 5
          ELSE 6
        END,
        dp.port_number ASC
    `).all(deviceId);

    ports.forEach((p, idx) => {
      p.rowIndexInTable = idx;
    });

    const isTwoRowLayout = device.port_layout !== '1_row';
    const TYPE_META = {
      RJ45:   { labelColor: 'FF94A3B8' },
      SFP:    { labelColor: 'FF7DD3FC' },
      'SFP+': { labelColor: 'FFA5B4FC' },
      'QSFP+':{ labelColor: 'FFD8B4FE' },
      QSFP28: { labelColor: 'FFFCD34D' }
    };

    const faceplateBlocks = [];
    const typeOrder = ['RJ45', 'SFP', 'SFP+', 'QSFP+', 'QSFP28'];

    typeOrder.forEach(tKey => {
      const grp = ports.filter(p => String(p.port_type || '').toUpperCase() === tKey);
      if (grp.length === 0) return;

      const cap = grp[0].port_capacity ? ` (${grp[0].port_capacity})` : '';
      const meta = TYPE_META[tKey] || { labelColor: 'FFCBD5E1' };

      if (tKey === 'RJ45' && grp.length > 24) {
        for (let i = 0; i < grp.length; i += 24) {
          const chunk = grp.slice(i, i + 24);
          faceplateBlocks.push({
            type: tKey,
            label: `${tKey}${cap}`,
            labelColor: meta.labelColor,
            ports: chunk
          });
        }
      } else {
        faceplateBlocks.push({
          type: tKey,
          label: `${tKey}${cap}`,
          labelColor: meta.labelColor,
          ports: grp
        });
      }
    });

    let usedFaceplateCols = 0;
    faceplateBlocks.forEach((blk, i) => {
      const cols = isTwoRowLayout ? Math.ceil(blk.ports.length / 2) : blk.ports.length;
      blk.colSpan = Math.max(1, cols);
      usedFaceplateCols += blk.colSpan + (i > 0 ? 1 : 0);
    });

    const totalGridCols = Math.max(20, usedFaceplateCols + 2);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'SIMAJAR Network Inventory';
    workbook.created = new Date();

    // Generate & daftarkan ikon socket PNG dari SVG faceplate asli
    const { rj45Buf, sfpBuf, qsfpBuf } = await buildExcelPortIcons();
    const rj45IconId = workbook.addImage({ buffer: rj45Buf, extension: 'png' });
    const sfpIconId = workbook.addImage({ buffer: sfpBuf, extension: 'png' });
    const qsfpIconId = workbook.addImage({ buffer: qsfpBuf, extension: 'png' });

    const sheetName = 'Faceplate & Port';
    const sheet = workbook.addWorksheet(sheetName, {
      views: [{ showGridLines: true }]
    });

    for (let c = 1; c <= totalGridCols; c++) {
      sheet.getColumn(c).width = 7.2;
    }

    const SPEED_PALETTE = {
      '100M': {
        bg: 'FFD97706',
        softBg: 'FFFEF3C7',
        text: 'FF0F172A',
        badgeText: 'FFB45309'
      },
      '1G': {
        bg: 'FF059669',
        softBg: 'FFD1FAE5',
        text: 'FF0F172A',
        badgeText: 'FF047857'
      },
      HIGH_10G: {
        bg: 'FF0891B2',
        softBg: 'FFCFFAFE',
        text: 'FF0F172A',
        badgeText: 'FF0E7490'
      },
      ULTRA_25G_PLUS: {
        bg: 'FF9333EA',
        softBg: 'FFF3E8FF',
        text: 'FF0F172A',
        badgeText: 'FF7E22CE'
      },
      KOSONG: {
        bg: 'FF94A3B8',
        softBg: 'FFF1F5F9',
        text: 'FF0F172A',
        badgeText: 'FF475569'
      }
    };

    function getPortSpeedStyle(portObj) {
      if (!portObj.connection_id) return SPEED_PALETTE.KOSONG;
      const spd = String(portObj.link_speed || '1G').toUpperCase();
      if (spd === '100M') return SPEED_PALETTE['100M'];
      if (spd === '2.5G' || spd === '10G' || spd === '4X10G') return SPEED_PALETTE.HIGH_10G;
      if (spd === '25G' || spd === '40G' || spd === '100G') return SPEED_PALETTE.ULTRA_25G_PLUS;
      return SPEED_PALETTE['1G'];
    }

    // 1. HEADER JUDUL & IDENTITAS SWITCH
    sheet.mergeCells(1, 1, 1, totalGridCols);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `DOKUMENTASI FACEPLATE & PEMETAAN PORT — ${String(device.hostname || '').toUpperCase()}`;
    titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    sheet.getRow(1).height = 30;
    sheet.getRow(2).height = 8;

    const totalCount = ports.length;
    const uplinkSources = ports.filter(p => p.status_port === 'DOWNLINK');
    const usedCount = ports.filter(p => p.status_port !== 'KOSONG').length;
    const freeCount = totalCount - usedCount;
    const uplinkSummary = uplinkSources.length > 0
      ? uplinkSources.map(u => `${u.perangkat_tujuan} [${u.port_tujuan}]`).join(', ')
      : 'Belum ada sumber uplink';

    const metaRows = [
      {
        r: 3,
        l1: 'Hostname | IP',
        v1: `${device.hostname || '-'} | ${device.ip_address || 'No IP'}`,
        l2: 'Cabang | Lokasi',
        v2: `${device.branch_name || '-'} | ${device.room_location || '-'}`
      },
      {
        r: 4,
        l1: 'Brand | Model',
        v1: `${device.display_brand || ''} | ${device.display_model || ''}`.trim() || '-',
        l2: 'Kode Aset | SN',
        v2: `${device.asset_code || '-'}  |  SN: ${device.serial_number || '-'}`
      },
      {
        r: 5,
        l1: 'Spesifikasi',
        v1: `${device.switch_management}${device.is_poe === 1 ? ' • PoE Supported' : ''}`,
        l2: 'Uplink | Kapasitas',
        v2: `${uplinkSummary} | Kapasitas: ${usedCount}/${totalCount} Terpakai (${freeCount} Kosong)`
      }
    ];

    metaRows.forEach(item => {
      const row = sheet.getRow(item.r);
      row.height = 20;

      sheet.mergeCells(item.r, 1, item.r, 2);
      sheet.mergeCells(item.r, 3, item.r, 7);
      sheet.mergeCells(item.r, 8, item.r, 10);
      sheet.mergeCells(item.r, 11, item.r, totalGridCols);

      const cL1 = sheet.getCell(item.r, 1);
      const cV1 = sheet.getCell(item.r, 3);
      const cL2 = sheet.getCell(item.r, 8);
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
        c.font = { size: 10, color: { argb: 'FF0F172A' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      });
    });

    sheet.getRow(6).height = 10;

    // 2. VISUAL FACEPLATE INTERAKTIF
    const chassisStartRow = 7;
    const topPortRow = 9;
    const spacerPortRow = isTwoRowLayout ? 10 : null;
    const bottomPortRow = isTwoRowLayout ? 11 : null;
    const groupLabelRow = isTwoRowLayout ? 12 : 10;
    const chassisEndRow = groupLabelRow + 1;
    const chassisEndCol = totalGridCols;

    sheet.mergeCells(chassisStartRow, 1, chassisStartRow, chassisEndCol);
    const chassisBanner = sheet.getCell(chassisStartRow, 1);
    chassisBanner.value = `  SWITCH CHASSIS: ${device.hostname}   •   [Klik kotak angka port untuk melompat ke baris detail koneksinya]`;
    chassisBanner.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFE2E8F0' } };
    chassisBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    chassisBanner.alignment = { vertical: 'middle', horizontal: 'left' };
    sheet.getRow(chassisStartRow).height = 23;

    for (let r = chassisStartRow + 1; r <= chassisEndRow; r++) {
      if (r === chassisStartRow + 1 || r === chassisEndRow) {
        sheet.getRow(r).height = 12;
      } else if (spacerPortRow && r === spacerPortRow) {
        sheet.getRow(r).height = 10;
      } else if (r === groupLabelRow) {
        sheet.getRow(r).height = 18;
      } else {
        sheet.getRow(r).height = 36;
      }

      for (let c = 1; c <= chassisEndCol; c++) {
        sheet.getCell(r, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF090D16' } };
      }
    }

    const legendRowNum = chassisEndRow + 1;
    const detailTitleRow = legendRowNum + 2;
    const detailHeaderRow = detailTitleRow + 1;
    const detailFirstDataRow = detailHeaderRow + 1;

    function renderFaceplatePortCell(portObj, rowNum, colNum) {
      const cell = sheet.getCell(rowNum, colNum);
      const style = getPortSpeedStyle(portObj);
      const targetDetailRow = detailFirstDataRow + portObj.rowIndexInTable;

      portObj.faceplateAddress = cell.address;

      const portNumberLabel = String(portObj.port_number ?? String(portObj.port_name || '').replace(/^\D+/g, ''));
      const speedTooltip = portObj.connection_id
        ? `Terpakai (${portObj.link_speed || '1G'}) ➔ ${portObj.perangkat_tujuan}`
        : 'Kosong';

      cell.value = {
        text: portNumberLabel,
        hyperlink: `#'${sheetName}'!A${targetDetailRow}`,
        tooltip: `${portObj.port_name} [${portObj.port_type} Max ${portObj.port_capacity}] — ${speedTooltip}`
      };
      cell.font = {
        name: 'Consolas',
        size: 9.5,
        bold: true,
        underline: false,
        color: { argb: style.text }
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: style.bg }
      };
      cell.alignment = { vertical: 'bottom', horizontal: 'center' };
      cell.border = {
        top: { style: 'thick', color: { argb: 'FFFFFFFF' } },
        bottom: { style: 'thick', color: { argb: 'FFFFFFFF' } },
        left: { style: 'thick', color: { argb: 'FFFFFFFF' } },
        right: { style: 'thick', color: { argb: 'FFFFFFFF' } }
      };

      const pType = String(portObj.port_type || '').toUpperCase();
      let iconId = rj45IconId;
      if (pType === 'QSFP+' || pType === 'QSFP28') {
        iconId = qsfpIconId;
      } else if (pType === 'SFP' || pType === 'SFP+') {
        iconId = sfpIconId;
      }

      sheet.addImage(iconId, {
        tl: { col: colNum - 1, row: rowNum - 1 },
        ext: { width: 52, height: 34 },
        editAs: 'oneCell'
      });
    }

    let currentCol = 2;
    faceplateBlocks.forEach((blk, bIdx) => {
      if (bIdx > 0) currentCol += 1;

      const startCol = currentCol;
      const endCol = startCol + blk.colSpan - 1;

      blk.ports.forEach((p, idx) => {
        if (isTwoRowLayout) {
          const r = (idx % 2 === 0) ? topPortRow : bottomPortRow;
          const c = startCol + Math.floor(idx / 2);
          renderFaceplatePortCell(p, r, c);
        } else {
          renderFaceplatePortCell(p, topPortRow, startCol + idx);
        }
      });

      if (endCol > startCol) {
        sheet.mergeCells(groupLabelRow, startCol, groupLabelRow, endCol);
      }
      const grpCell = sheet.getCell(groupLabelRow, startCol);
      grpCell.value = blk.label;
      grpCell.font = {
        name: 'Consolas',
        size: 8.5,
        bold: true,
        color: { argb: blk.labelColor }
      };
      grpCell.alignment = { vertical: 'bottom', horizontal: 'center' };

      currentCol = endCol + 1;
    });

    sheet.getRow(legendRowNum).height = 22;
    sheet.mergeCells(legendRowNum, 1, legendRowNum, 3);
    const legLabel = sheet.getCell(legendRowNum, 1);
    legLabel.value = 'Kapasitas Link Terpakai:';
    legLabel.font = { bold: true, size: 10, color: { argb: 'FF334155' } };
    legLabel.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    const legendItems = [
      { c1: 4,  c2: 5,  label: '100M',        style: SPEED_PALETTE['100M'] },
      { c1: 6,  c2: 7,  label: '1G',          style: SPEED_PALETTE['1G'] },
      { c1: 8,  c2: 9,  label: '2.5G / 10G',  style: SPEED_PALETTE.HIGH_10G },
      { c1: 10, c2: 11, label: '25G - 100G',  style: SPEED_PALETTE.ULTRA_25G_PLUS },
      { c1: 12, c2: 13, label: 'Kosong',      style: SPEED_PALETTE.KOSONG }
    ];
    legendItems.forEach(item => {
      sheet.mergeCells(legendRowNum, item.c1, legendRowNum, item.c2);
      const box = sheet.getCell(legendRowNum, item.c1);
      box.value = item.label;
      box.font = { bold: true, size: 9.5, color: { argb: item.style.text } };
      box.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: item.style.bg } };
      box.alignment = { vertical: 'middle', horizontal: 'center' };
    });

    // 3. TABEL DETAIL PEMETAAN PORT
    sheet.mergeCells(detailTitleRow, 1, detailTitleRow, totalGridCols);
    const secTitle = sheet.getCell(detailTitleRow, 1);
    secTitle.value = 'DETAIL PEMETAAN PORT (Klik Nama Port untuk kembali menyorot posisi pada Faceplate atas)';
    secTitle.font = { bold: true, size: 11, color: { argb: 'FF0F172A' } };
    secTitle.alignment = { vertical: 'middle', horizontal: 'left' };
    sheet.getRow(detailTitleRow).height = 22;

    const ROLE_BADGE = {
      DOWNLINK: { softBg: 'FFFEF3C7', badgeText: 'FFB45309' },
      UPLINK:   { softBg: 'FFE0F2FE', badgeText: 'FF0369A1' },
      KOSONG:   { softBg: 'FFF8FAFC', badgeText: 'FF94A3B8' }
    };

    const tableCols = [
      { c1: 1,  c2: 1,  title: 'No', align: 'center' },
      { c1: 2,  c2: 3,  title: 'Nama Port', align: 'center' },
      { c1: 4,  c2: 5,  title: 'Tipe / Kapasitas', align: 'center' },
      { c1: 6,  c2: 7,  title: 'Peran Koneksi', align: 'center' },
      { c1: 8,  c2: 11, title: 'Perangkat Tujuan', align: 'left' },
      { c1: 12, c2: 13, title: 'IP Tujuan', align: 'center' },
      { c1: 14, c2: 15, title: 'Port Tujuan', align: 'center' },
      { c1: 16, c2: 16, title: 'Speed', align: 'center' },
      { c1: 17, c2: 18, title: 'Media', align: 'center' },
      { c1: 19, c2: totalGridCols, title: 'VLAN & Catatan', align: 'left' }
    ];

    const headerRow = sheet.getRow(detailHeaderRow);
    headerRow.height = 25;
    tableCols.forEach(col => {
      if (col.c2 > col.c1) {
        sheet.mergeCells(detailHeaderRow, col.c1, detailHeaderRow, col.c2);
      }
      const cell = sheet.getCell(detailHeaderRow, col.c1);
      cell.value = col.title;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
        left: { style: 'thin', color: { argb: 'FF475569' } },
        right: { style: 'thin', color: { argb: 'FF475569' } }
      };
    });

    sheet.views = [
      {
        state: 'frozen',
        xSplit: 0,
        ySplit: detailFirstDataRow - 1,
        topLeftCell: `A${detailFirstDataRow}`,
        activeCell: `A${detailFirstDataRow}`,
        showGridLines: true
      }
    ];

    ports.forEach((p, idx) => {
      const rNum = detailFirstDataRow + idx;
      const row = sheet.getRow(rNum);
      row.height = 21;

      const isUsed = p.status_port !== 'KOSONG';
      const roleStyle = ROLE_BADGE[p.status_port] || ROLE_BADGE.KOSONG;
      const speedStyle = getPortSpeedStyle(p);

      const speedText = isUsed ? (p.link_speed || p.port_capacity || '1G') : '-';
      const mediaText = isUsed ? (p.cable_type || '-') : '-';
      const vlanNotes = [
        p.vlan_info ? `${p.vlan_info}` : '',
        p.notes || ''
      ].filter(Boolean).join(' | ') || '-';

      const rowValues = [
        idx + 1,
        p.port_name,
        `${p.port_type} (${p.port_capacity || '-'})`,
        isUsed ? p.status_port : '-',
        isUsed ? p.perangkat_tujuan : '-',
        isUsed ? p.ip_tujuan : '-',
        isUsed ? p.port_tujuan : '-',
        speedText,
        mediaText,
        vlanNotes
      ];

      tableCols.forEach((col, colIdx) => {
        if (col.c2 > col.c1) {
          sheet.mergeCells(rNum, col.c1, rNum, col.c2);
        }
        const cell = sheet.getCell(rNum, col.c1);
        cell.value = rowValues[colIdx];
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

        if (colIdx === 1) {
          if (p.faceplateAddress) {
            cell.value = {
              text: `${p.port_name}  ⬆`,
              hyperlink: `#'${sheetName}'!${p.faceplateAddress}`,
              tooltip: `Kembali ke posisi fisik ${p.port_name} di Faceplate`
            };
          }
          cell.font = { name: 'Consolas', size: 10, bold: true, color: { argb: 'FF0369A1' }, underline: true };
        }

        if (colIdx === 3 && isUsed) {
          cell.font = { bold: true, size: 9.5, color: { argb: roleStyle.badgeText } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: roleStyle.softBg } };
        }

        if (colIdx === 7 && isUsed) {
          cell.font = { bold: true, size: 9.5, color: { argb: speedStyle.badgeText } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: speedStyle.softBg } };
        }

        if (colIdx === 8 && isUsed && p.cable_type) {
          cell.font = { name: 'Consolas', size: 9.5, bold: true, color: { argb: 'FF334155' } };
        }
      });
    });

    logAudit(req, {
      action: 'EXPORT',
      entityType: 'device',
      entityId: device.id,
      branchId: device.branch_id,
      description: `Mengekspor laporan faceplate & port Excel untuk switch "${device.hostname}".`
    });

    const safeHostname = String(device.hostname || 'switch').replace(/[^a-zA-Z0-9_-]+/g, '_');
    const dateTag = new Date().toISOString().slice(0, 10);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Faceplate_${safeHostname}_${dateTag}.xlsx"`
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Gagal membuat laporan Excel Switch:', err);
    res.status(500).send('Terjadi kesalahan saat mengekspor laporan Excel.');
  }
};

exports.exportDevicesExcel = async (req, res) => {
  try {
    const selectedBranchId = req.selectedBranchId || 'all';
    const branches = req.accessibleBranches || [];
    const rawSearch = String(req.query.q || '').trim().slice(0, 100);
    const searchFilter = rawSearch.toLowerCase();

    const conditions = [];
    const params = [];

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

    if (searchFilter) {
      const escapedSearch = escapeLikePattern(searchFilter);
      const likeTerm = `%${escapedSearch}%`;
      conditions.push(`(
        LOWER(COALESCE(d.hostname, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(a.asset_code, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(b.branch_code, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(b.branch_name, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(d.room_location, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(dt.type_name, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(br.brand_name, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(dm.model_name, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(d.ip_address, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(a.mac_address, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(a.serial_number, '')) LIKE ? ESCAPE '\\' OR
        LOWER(COALESCE(dm.switch_management, '')) LIKE ? ESCAPE '\\'
      )`);
      params.push(
        likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm,
        likeTerm, likeTerm, likeTerm, likeTerm, likeTerm, likeTerm
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // 1x LEFT JOIN agregasi ke device_ports + connections
    const devices = db.prepare(`
      SELECT
        d.id, d.asset_id, d.hostname, d.ip_address, d.room_location, d.created_at,
        a.branch_id, a.asset_code, a.serial_number, a.mac_address,
        b.branch_code, b.branch_name,
        dt.type_name, dt.is_switch,
        br.brand_name AS display_brand,
        dm.model_name AS display_model,
        COALESCE(dm.switch_management, 'Managed') AS switch_management,
        COALESCE(dm.is_poe, 0) AS is_poe,
        COALESCE(ps.total_ports, 0) AS total_ports,
        COALESCE(ps.used_ports, 0) AS used_ports
      FROM devices d
      JOIN assets a ON d.asset_id = a.id
      JOIN branches b ON a.branch_id = b.id
      JOIN device_types dt ON a.device_type_id = dt.id
      LEFT JOIN brands br ON a.brand_id = br.id
      LEFT JOIN device_models dm ON a.model_id = dm.id
      LEFT JOIN (
        SELECT
          dp.device_id,
          COUNT(DISTINCT dp.id) AS total_ports,
          COUNT(DISTINCT CASE WHEN c.id IS NOT NULL THEN dp.id END) AS used_ports
        FROM device_ports dp
        LEFT JOIN connections c ON (c.source_port_id = dp.id OR c.target_port_id = dp.id)
        GROUP BY dp.device_id
      ) ps ON ps.device_id = d.id
      ${whereClause}
      ORDER BY b.branch_code ASC, d.hostname ASC
    `).all(...params);

    let orgName = res.locals?.appSettings?.organization_name || 'SIMAJAR Network Inventory';
    try {
      const settingRow = db.prepare(`
        SELECT setting_value FROM app_settings 
        WHERE setting_key IN ('organization_name', 'org_name', 'company_name') 
        LIMIT 1
      `).get();
      if (settingRow?.setting_value) {
        orgName = settingRow.setting_value;
      }
    } catch (_) {
      // Gunakan fallback orgName
    }

    let branchScopeLabel = 'Semua Cabang Terakses';
    if (selectedBranchId !== 'all' && selectedBranchId !== 'none') {
      const activeBr = branches.find(b => String(b.id) === String(selectedBranchId));
      if (activeBr) branchScopeLabel = `${activeBr.branch_name}`;
    }

    const totalDevices = devices.length;
    const totalSwitches = devices.filter(d => d.is_switch === 1).length;
    const totalAllPorts = devices.reduce((sum, d) => sum + (Number(d.total_ports) || 0), 0);
    const totalUsedPorts = devices.reduce((sum, d) => sum + (Number(d.used_ports) || 0), 0);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = orgName;
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Master Perangkat', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 7, topLeftCell: 'C8', activeCell: 'A8', showGridLines: true }]
    });

    const columns = [
      { key: 'no', header: 'No', width: 6, align: 'center' },
      { key: 'hostname', header: 'Hostname', width: 24, align: 'left' },
      { key: 'asset_code', header: 'Kode Aset', width: 22, align: 'center' },
      { key: 'branch', header: 'Cabang', width: 20, align: 'center' },
      { key: 'room_location', header: 'Lokasi Ruangan', width: 22, align: 'left' },
      { key: 'type_name', header: 'Jenis Perangkat', width: 18, align: 'left' },
      { key: 'spec', header: 'Spesifikasi Switch', width: 20, align: 'center' },
      { key: 'brand', header: 'Brand / Merk', width: 16, align: 'left' },
      { key: 'model', header: 'Model / Type', width: 22, align: 'left' },
      { key: 'ip_address', header: 'IP Address', width: 17, align: 'center' },
      { key: 'mac_address', header: 'MAC Address', width: 19, align: 'center' },
      { key: 'serial_number', header: 'Serial Number (SN)', width: 20, align: 'center' },
      { key: 'used_ports', header: 'Port Terpakai', width: 14, align: 'center' },
      { key: 'total_ports', header: 'Total Port', width: 13, align: 'center' }
    ];

    columns.forEach((col, i) => {
      sheet.getColumn(i + 1).width = col.width;
    });

    const totalCols = columns.length;

    // 1. Banner Judul
    sheet.mergeCells(1, 1, 1, totalCols);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `LAPORAN MASTER PERANGKAT JARINGAN — ${String(orgName).toUpperCase()}`;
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
        l1: 'Cakupan Cabang',
        v1: branchScopeLabel,
        l2: 'Ringkasan Unit',
        v2: `${totalDevices} Perangkat  (Switch: ${totalSwitches}  |  Non-Switch: ${totalDevices - totalSwitches})`
      },
      {
        r: 4,
        l1: 'Filter Pencarian',
        v1: rawSearch ? `${rawSearch}` : 'Semua Perangkat Terpasang',
        l2: 'Utilisasi Port',
        v2: `${totalUsedPorts} / ${totalAllPorts} Total Port Terpakai (${totalAllPorts - totalUsedPorts} Kosong)`
      },
      {
        r: 5,
        l1: 'Diekspor Oleh',
        v1: `${req.user?.full_name || 'System Administrator'}  (${exportTimeStr} WIB)`,
        l2: 'Sumber Data',
        v2: 'Master Devices'
      }
    ];

    metaRows.forEach(item => {
      const row = sheet.getRow(item.r);
      row.height = 20;

      sheet.mergeCells(item.r, 1, item.r, 2);
      sheet.mergeCells(item.r, 3, item.r, 7);
      sheet.mergeCells(item.r, 8, item.r, 9);
      sheet.mergeCells(item.r, 10, item.r, totalCols);

      const cL1 = sheet.getCell(item.r, 1);
      const cV1 = sheet.getCell(item.r, 3);
      const cL2 = sheet.getCell(item.r, 8);
      const cV2 = sheet.getCell(item.r, 10);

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

    sheet.autoFilter = {
      from: { row: headerRowNum, column: 1 },
      to: { row: headerRowNum, column: totalCols }
    };

    // 4. Isi Baris Data Perangkat
    devices.forEach((dev, idx) => {
      const rNum = firstDataRowNum + idx;
      const row = sheet.getRow(rNum);
      row.height = 21;

      const isSwitch = dev.is_switch === 1;
      const specText = isSwitch
        ? `${dev.switch_management}${dev.is_poe === 1 ? ' • PoE' : ''}`
        : '-';
      const ipText = isSwitch && dev.switch_management === 'Unmanaged'
        ? 'Unmanaged'
        : (dev.ip_address || '-');

      const rowValues = [
        idx + 1,
        dev.hostname || '-',
        dev.asset_code || '-',
        dev.branch_code ? `${dev.branch_name || ''}`.trim() : '-',
        dev.room_location || '-',
        dev.type_name || '-',
        specText,
        dev.display_brand || '-',
        dev.display_model || '-',
        ipText,
        dev.mac_address || '-',
        dev.serial_number || '-',
        Number(dev.used_ports) || 0,
        Number(dev.total_ports) || 0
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

        if (col.key === 'hostname') {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF047857' } };
        } else if (col.key === 'asset_code') {
          cell.font = { name: 'Consolas', size: 10, bold: true, color: { argb: 'FF0369A1' } };
        } else if (col.key === 'ip_address' || col.key === 'mac_address' || col.key === 'serial_number') {
          cell.font = { name: 'Consolas', size: 9.5, color: { argb: 'FF1E293B' } };
        } else if (col.key === 'spec' && isSwitch) {
          cell.font = {
            size: 9.5,
            bold: dev.is_poe === 1,
            color: { argb: dev.is_poe === 1 ? 'FFB45309' : 'FF334155' }
          };
          if (dev.is_poe === 1) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
          }
        } else if (col.key === 'used_ports' || col.key === 'total_ports') {
          cell.numFmt = '#,##0';
          cell.font = { name: 'Consolas', size: 10, bold: col.key === 'used_ports', color: { argb: 'FF0F172A' } };
        }
      });
    });

    // 5. Baris Total (tanpa overlap kolom merge)
    const lastDataRowNum = firstDataRowNum + devices.length - 1;
    const totalRowNum = devices.length > 0 ? lastDataRowNum + 1 : firstDataRowNum;
    const totalRow = sheet.getRow(totalRowNum);
    totalRow.height = 24;

    // Kolom A - J (1 - 10): Label TOTAL
    sheet.mergeCells(totalRowNum, 1, totalRowNum, 10);
    const totalLabelCell = sheet.getCell(totalRowNum, 1);
    totalLabelCell.value = 'TOTAL';
    totalLabelCell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
    totalLabelCell.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

    // Kolom K - L (11 - 12): Jumlah Perangkat
    sheet.mergeCells(totalRowNum, 11, totalRowNum, 12);
    const totalDeviceCell = sheet.getCell(totalRowNum, 11);
    totalDeviceCell.value = devices.length > 0
      ? { formula: `COUNTA(B${firstDataRowNum}:B${lastDataRowNum})`, result: totalDevices }
      : 0;
    totalDeviceCell.numFmt = '#,##0" Perangkat"';
    totalDeviceCell.font = { name: 'Consolas', bold: true, size: 10, color: { argb: 'FF334155' } };
    totalDeviceCell.alignment = { vertical: 'middle', horizontal: 'center' };

    // Kolom M (13): Port Terpakai
    const totalUsedCell = sheet.getCell(totalRowNum, 13);
    totalUsedCell.value = devices.length > 0
      ? { formula: `SUM(M${firstDataRowNum}:M${lastDataRowNum})`, result: totalUsedPorts }
      : 0;
    totalUsedCell.numFmt = '#,##0';
    totalUsedCell.font = { name: 'Consolas', bold: true, size: 10.5, color: { argb: 'FF047857' } };
    totalUsedCell.alignment = { vertical: 'middle', horizontal: 'center' };

    // Kolom N (14): Total Port
    const totalAllCell = sheet.getCell(totalRowNum, 14);
    totalAllCell.value = devices.length > 0
      ? { formula: `SUM(N${firstDataRowNum}:N${lastDataRowNum})`, result: totalAllPorts }
      : 0;
    totalAllCell.numFmt = '#,##0';
    totalAllCell.font = { name: 'Consolas', bold: true, size: 10.5, color: { argb: 'FF0369A1' } };
    totalAllCell.alignment = { vertical: 'middle', horizontal: 'center' };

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
      entityType: 'device',
      branchId: selectedBranchId !== 'all' && selectedBranchId !== 'none' ? Number(selectedBranchId) : null,
      description: `Mengekspor data master perangkat jaringan ke Excel (${totalDevices} unit).`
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
      `attachment; filename="Master_Devices_${branchTag}_${dateTag}.xlsx"`
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Gagal mengekspor data perangkat ke Excel:', err);
    res.status(500).send('Terjadi kesalahan saat mengekspor data perangkat ke Excel.');
  }
};